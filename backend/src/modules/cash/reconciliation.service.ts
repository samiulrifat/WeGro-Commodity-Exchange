import {
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, ILike, In, Repository } from 'typeorm';
import { ContractsRegistry } from '../../blockchain/contracts.registry';
import { poishaToTaka, takaToPoisha } from '../../blockchain/utils/money';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import { bdDate } from '../../common/time/bd-dates';
import type { AuthUser } from '../auth/auth-user';
import {
  NotificationCategory,
  NotificationKind,
} from '../notifications/notification.enums';
import { NotificationWriter } from '../notifications/notification-writer';
import { PaymentAccount } from '../payment-accounts/entities/payment-account.entity';
import { PeopleNames } from '../users/people-names';
import { Role } from '../users/roles';
import type {
  ListReconciliationsQueryDto,
  ReconciliationDto,
  RecordReconciliationDto,
} from './dto/cash.dto';
import { ReconciliationLine } from './entities/reconciliation-line.entity';
import { Reconciliation } from './entities/reconciliation.entity';

/**
 * The daily reconciliation: Accounts records what each of the exchange's
 * balance accounts holds; it is compared with the cash ledger at that
 * moment. The bank should hold every trader's balance: one Accounts person
 * records a pay-in and it is credited, pays a withdrawal and it leaves, in
 * one ledger step. Pay-ins recorded but not credited and payouts paid but
 * not settled are still counted for the moment between the ledger's two
 * events (and for rows from before the single step). Anything else is a
 * mismatch, and admins are told at once. Auditors read every result.
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Reconciliation)
    private readonly reconciliations: Repository<Reconciliation>,
    @InjectRepository(PaymentAccount)
    private readonly accounts: Repository<PaymentAccount>,
    private readonly contracts: ContractsRegistry,
    private readonly people: PeopleNames,
    private readonly writer: NotificationWriter,
  ) {}

  async record(
    actor: AuthUser,
    dto: RecordReconciliationDto,
  ): Promise<ReconciliationDto> {
    const inUse = await this.accounts.find({
      where: { active: true, holdsBalances: true },
      select: { id: true },
    });
    const given = dto.balances.map((b) => b.paymentAccountId);
    const known = new Set(inUse.map((a) => a.id));
    const missing = inUse.map((a) => a.id).filter((id) => !given.includes(id));
    const unknown = given.filter(
      (id, i) => !known.has(id) || given.indexOf(id) !== i,
    );
    if (missing.length > 0 || unknown.length > 0) {
      throw new UnprocessableEntityException({
        message:
          'Give one balance for each balance account in use, and only those',
        code: ErrorCode.RECONCILIATION_ACCOUNTS_MISMATCH,
        details: { missing, unknown },
      });
    }

    const bankTotal = dto.balances.reduce(
      (sum, b) => sum + takaToPoisha(b.balance),
      0n,
    );
    const { ledgerTotal, pendingPayIns, unconfirmedPayouts, owed } =
      await this.expected();
    const difference = bankTotal - owed;
    const status = difference === 0n ? 'matched' : 'mismatch';

    const id = await this.dataSource.transaction(async (m) => {
      const row = await m.save(
        m.create(Reconciliation, {
          day: bdDate(new Date()),
          bankTotal,
          ledgerTotal,
          pendingPayIns,
          unconfirmedPayouts,
          difference,
          status,
          note: dto.note?.trim() || null,
          recordedById: actor.id,
        }),
      );
      await m.insert(
        ReconciliationLine,
        dto.balances.map((b) => ({
          reconciliationId: row.id,
          paymentAccountId: b.paymentAccountId,
          balance: takaToPoisha(b.balance),
        })),
      );
      return row.id;
    });

    if (status === 'mismatch') {
      try {
        const m = this.dataSource.manager;
        await this.writer.send(
          m,
          await this.writer.withRole(
            m,
            [Role.SUPER_ADMIN, Role.ADMIN],
            [actor.id],
          ),
          {
            category: NotificationCategory.ACTION,
            kind: NotificationKind.RECONCILIATION_MISMATCH,
            title: `The bank and the cash ledger differ by ৳${signedTaka(difference)}`,
            body: 'Check the latest count against the bank statements.',
            params: { difference: signedTaka(difference) },
            subject: { type: 'reconciliation', id },
            key: `reconciliation:${id}:mismatch`,
          },
        );
      } catch (error) {
        this.logger.error(
          `Notification reconciliation.mismatch failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return this.one(id);
  }

  /**
   * What the bank should hold now: every trader's balance on the ledger,
   * plus pay-ins recorded but not yet credited, less payouts paid but not
   * yet settled (both normally none). Not shown to Accounts before they
   * count.
   */
  async expected(): Promise<{
    ledgerTotal: bigint;
    pendingPayIns: bigint;
    unconfirmedPayouts: bigint;
    owed: bigint;
  }> {
    const [ledgerTotal, [pending], [unconfirmed]] = await Promise.all([
      this.contracts.get('CashLedger').total(),
      this.dataSource.query<Array<{ sum: string | null }>>(
        `SELECT SUM("credited_amount") AS "sum" FROM "pay_ins" WHERE "status" = 'recorded'`,
      ),
      this.dataSource.query<Array<{ sum: string | null }>>(
        `SELECT SUM("amount") AS "sum" FROM "withdrawals" WHERE "status" = 'paid'`,
      ),
    ]);
    const pendingPayIns = BigInt(pending?.sum ?? 0);
    const unconfirmedPayouts = BigInt(unconfirmed?.sum ?? 0);
    return {
      ledgerTotal,
      pendingPayIns,
      unconfirmedPayouts,
      owed: ledgerTotal + pendingPayIns - unconfirmedPayouts,
    };
  }

  /** Newest first, matched or not. */
  async list(
    q: ListReconciliationsQueryDto,
  ): Promise<Paginated<ReconciliationDto>> {
    const text = q.q?.trim() ?? '';
    const day = /^\d{4}-\d{2}-\d{2}$/.test(text);
    const [rows, total] = await this.reconciliations.findAndCount({
      where: {
        ...(q.status && { status: q.status }),
        ...(text && day && { day: text }),
        ...(text && !day && { note: ILike(`%${escapeLike(text)}%`) }),
      },
      relations: { lines: true },
      order: { recordedAt: 'DESC', id: 'ASC' },
      skip: q.skip,
      take: q.limit,
    });
    return new Paginated(await this.dtos(rows), total, q);
  }

  async one(id: string): Promise<ReconciliationDto> {
    const row = await this.reconciliations.findOne({
      where: { id },
      relations: { lines: true },
    });
    if (!row) {
      throw new NotFoundException({
        message: 'Reconciliation not found',
        code: ErrorCode.RECONCILIATION_NOT_FOUND,
      });
    }
    return (await this.dtos([row]))[0]!;
  }

  private async dtos(rows: Reconciliation[]): Promise<ReconciliationDto[]> {
    if (rows.length === 0) return [];
    const lines = rows.flatMap((r) => r.lines ?? []);
    const [names, accounts] = await Promise.all([
      this.people.names(rows.map((r) => r.recordedById)),
      this.accounts.findBy({
        id: In([...new Set(lines.map((l) => l.paymentAccountId))]),
      }),
    ]);
    const accountOf = new Map(accounts.map((a) => [a.id, a]));
    return rows.map((r) => ({
      id: r.id,
      day: r.day,
      bankTotal: poishaToTaka(r.bankTotal),
      ledgerTotal: poishaToTaka(r.ledgerTotal),
      pendingPayIns: poishaToTaka(r.pendingPayIns),
      unconfirmedPayouts: poishaToTaka(r.unconfirmedPayouts),
      difference: signedTaka(r.difference),
      status: r.status,
      note: r.note,
      recordedBy: {
        id: r.recordedById,
        fullName: names.get(r.recordedById) ?? '',
      },
      recordedAt: r.recordedAt,
      lines: (r.lines ?? []).map((l) => {
        const a = accountOf.get(l.paymentAccountId)!;
        return {
          paymentAccount: {
            id: a.id,
            bankName: a.bankName,
            branchName: a.branchName,
            districtName: a.districtName,
            routingNumber: a.routingNumber,
            accountName: a.accountName,
            accountNumber: a.accountNumber,
            active: a.active,
            sortOrder: a.sortOrder,
            holdsBalances: a.holdsBalances,
            updatedAt: a.updatedAt,
          },
          balance: poishaToTaka(l.balance),
        };
      }),
    }));
  }
}

/** Text to find as is inside a LIKE pattern. */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Taka with a sign: the bank may hold less than it should. */
export function signedTaka(poisha: bigint): string {
  return poisha < 0n ? `-${poishaToTaka(-poisha)}` : poishaToTaka(poisha);
}
