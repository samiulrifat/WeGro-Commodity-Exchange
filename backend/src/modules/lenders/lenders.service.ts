import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { id as keccakText, type ContractTransaction } from 'ethers';
import { Brackets, Repository } from 'typeorm';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import type { LoanBook } from '../../blockchain/generated';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { TransactionService } from '../../blockchain/tx/transaction.service';
import { fingerprint } from '../../blockchain/utils/fingerprint';
import { uuidToBytes32 } from '../../blockchain/utils/ids';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import { searchWords, wordPattern } from '../../common/search/words';
import type { AuthUser } from '../auth/auth-user';
import { ListedBank } from '../bank-list/entities/listed-bank.entity';
import { User } from '../users/entities/user.entity';
import { PeopleNames } from '../users/people-names';
import { Role } from '../users/roles';
import type {
  AddLenderDto,
  LenderDto,
  ListLendersQueryDto,
} from './dto/lenders.dto';
import { Lender, LenderKind } from './entities/lender.entity';

/** Who sees every lender: the super admin and the office. */
const SEES_ALL: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);

/**
 * Lenders: WeGro, which Accounts acts for, and the partner banks the super
 * admin adds from the bank list, each with its own staff placed there for
 * good. Each change is kept here and its fingerprint sent to LoanBook; if
 * the ledger refuses, the change is undone.
 */
@Injectable()
export class LendersService {
  constructor(
    @InjectRepository(Lender) private readonly lenders: Repository<Lender>,
    @InjectRepository(ListedBank)
    private readonly banks: Repository<ListedBank>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
    private readonly people: PeopleNames,
  ) {}

  /** WeGro first, then the banks by name; searched by words of either name. */
  async list(q: ListLendersQueryDto): Promise<Paginated<LenderDto>> {
    const qb = this.lenders.createQueryBuilder('l');
    searchWords(q.q).forEach((w, i) => {
      qb.andWhere(
        new Brackets((b) =>
          b
            .where(`l.name ~* :w${i}`, { [`w${i}`]: wordPattern(w) })
            .orWhere(`l.name_bn ~* :w${i}`),
        ),
      );
    });
    const [rows, total] = await qb
      .orderBy(`CASE WHEN l.kind = '${LenderKind.WEGRO}' THEN 0 ELSE 1 END`)
      .addOrderBy('l.name', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.dtos(rows), total, q);
  }

  /** One lender: for the office, or the lender's own staff. */
  async one(actor: AuthUser, id: string): Promise<LenderDto> {
    if (!SEES_ALL.has(actor.role) && (await this.lenderOf(actor)) !== id) {
      throw notFound();
    }
    return this.shown(id);
  }

  /** The lender a lender's staff member works for. */
  async mine(actor: AuthUser): Promise<LenderDto> {
    const id = await this.lenderOf(actor);
    if (!id) throw notFound();
    return this.shown(id);
  }

  /** A partner bank from the bank list, its name as listed there. */
  async add(actor: AuthUser, dto: AddLenderDto): Promise<LenderDto> {
    const bank = await this.banks.findOneBy({ code: dto.bankCode });
    if (!bank) {
      throw new UnprocessableEntityException({
        message: 'This bank is not on the bank list',
        code: ErrorCode.LENDER_BANK_UNKNOWN,
      });
    }
    if (await this.lenders.existsBy({ bankCode: dto.bankCode })) {
      throw bankTaken();
    }
    const row = this.lenders.create({
      id: randomUUID(),
      kind: LenderKind.BANK,
      bankCode: bank.code,
      name: bank.name,
      nameBn: dto.nameBn,
      active: true,
      onLedger: false,
      addedById: actor.id,
    });
    row.detailsHash = lenderFingerprint(row);
    try {
      await this.lenders.insert(row);
    } catch (error) {
      if (
        (error as { driverError?: { code?: string } }).driverError?.code ===
        '23505'
      ) {
        throw bankTaken();
      }
      throw error;
    }
    try {
      await this.send(actor, (c) =>
        c.addLender.populateTransaction(uuidToBytes32(row.id), row.detailsHash),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.lenders.delete({ id: row.id });
      }
      throw error;
    }
    return this.shown(row.id);
  }

  /** The partner bank for a bank on the list, added if it is not one yet. */
  async ensureBank(
    actor: AuthUser,
    bankCode: number,
    nameBn: string,
  ): Promise<string> {
    const row = await this.lenders.findOneBy({ bankCode });
    return row ? row.id : (await this.add(actor, { bankCode, nameBn })).id;
  }

  /** A partner bank's Bengali name; the ledger gets the new fingerprint. */
  async rename(
    actor: AuthUser,
    id: string,
    nameBn: string,
  ): Promise<LenderDto> {
    const row = await this.bank(id);
    const before = { nameBn: row.nameBn, detailsHash: row.detailsHash };
    const detailsHash = lenderFingerprint({
      id: row.id,
      bankCode: row.bankCode,
      name: row.name,
      nameBn,
    });
    if (detailsHash === row.detailsHash) return this.shown(id);
    await this.lenders.update({ id }, { nameBn, detailsHash });
    try {
      await this.send(actor, (c) =>
        c.updateLender.populateTransaction(uuidToBytes32(id), detailsHash),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.lenders.update({ id }, before);
      }
      throw error;
    }
    return this.shown(id);
  }

  /** Whether a partner bank takes new applications. */
  async setActive(
    actor: AuthUser,
    id: string,
    active: boolean,
  ): Promise<LenderDto> {
    const row = await this.bank(id);
    if (row.active !== active) {
      await this.send(actor, (c) =>
        c.setLenderActive.populateTransaction(uuidToBytes32(id), active),
      );
    }
    return this.shown(id);
  }

  /** Puts a lender's staff member at a partner bank, for good. */
  async placeStaff(
    actor: AuthUser,
    lenderId: string,
    staffId: string,
  ): Promise<LenderDto> {
    await this.bank(lenderId);
    const staff = await this.users.findOneBy({ id: staffId });
    if (!staff || staff.role !== Role.LENDER) {
      throw new UnprocessableEntityException({
        message:
          'Only someone registered as a lender’s staff can be placed at a bank',
        code: ErrorCode.LENDER_STAFF_ONLY,
      });
    }
    if (staff.lenderId) {
      throw new ConflictException({
        message: 'This staff member already works for a bank',
        code: ErrorCode.LENDER_STAFF_PLACED,
      });
    }
    await this.send(actor, (c) =>
      c.placeStaff.populateTransaction(
        uuidToBytes32(staffId),
        uuidToBytes32(lenderId),
      ),
    );
    return this.shown(lenderId);
  }

  /** A partner bank (WeGro's place is fixed), for registering its staff. */
  async bank(id: string): Promise<Lender> {
    const row = await this.lenders.findOneBy({ id });
    if (!row) throw notFound();
    if (row.kind !== LenderKind.BANK) {
      throw new UnprocessableEntityException({
        message:
          'WeGro’s place as a lender is fixed: only partner banks change',
        code: ErrorCode.LENDER_NOT_A_BANK,
      });
    }
    return row;
  }

  // --- Internals ---

  private async shown(id: string): Promise<LenderDto> {
    const row = await this.lenders.findOneBy({ id });
    if (!row) throw notFound();
    return (await this.dtos([row]))[0]!;
  }

  private async lenderOf(actor: AuthUser): Promise<string | null> {
    if (actor.role !== Role.LENDER) return null;
    const me = await this.users.findOneBy({ id: actor.id });
    return me?.lenderId ?? null;
  }

  private async send(
    actor: AuthUser,
    build: (c: LoanBook) => Promise<ContractTransaction>,
  ): Promise<void> {
    const result = await this.tx.send(actor.keyIndex, 'LoanBook', build);
    await this.applier.apply(result);
  }

  private async dtos(rows: Lender[]): Promise<LenderDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [staff, held] = await Promise.all([
      this.users
        .createQueryBuilder('u')
        .select(['u.id', 'u.lenderId'])
        .where('u.lender_id IN (:...ids)', { ids })
        .orderBy('u.created_at', 'ASC')
        .getMany(),
      this.lenders.query(
        `SELECT "owner_id" AS id, COUNT(*)::int AS receipts, COALESCE(SUM("quantity"), 0)::int AS kg
           FROM "warehouse_receipts" WHERE "owner_id" = ANY($1::uuid[]) AND "status" = 'issued'
          GROUP BY "owner_id"`,
        [ids],
      ) as Promise<Array<{ id: string; receipts: number; kg: number }>>,
    ]);
    const names = await this.people.names(staff.map((s) => s.id));
    const heldOf = new Map(held.map((h) => [h.id, h]));
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      bankCode: r.bankCode,
      name: r.name,
      nameBn: r.nameBn,
      active: r.active,
      onLedger: r.onLedger,
      holdings: {
        receipts: heldOf.get(r.id)?.receipts ?? 0,
        kg: heldOf.get(r.id)?.kg ?? 0,
      },
      staff: staff
        .filter((s) => s.lenderId === r.id)
        .map((s) => ({ id: s.id, fullName: names.get(s.id) ?? '' })),
    }));
  }
}

/** What the ledger keeps of a lender: its bank and both names. */
export function lenderFingerprint(
  l: Pick<Lender, 'id' | 'bankCode' | 'name' | 'nameBn'>,
): string {
  return fingerprint('lending.lender', {
    v: 1,
    lenderId: l.id,
    bankCode: l.bankCode,
    name: l.name,
    nameBn: l.nameBn,
  });
}

/** What the ledger should hold for a lender: WeGro's is fixed by the contract. */
export function lenderHash(
  l: Pick<Lender, 'id' | 'kind' | 'bankCode' | 'name' | 'nameBn'>,
): string {
  return l.kind === LenderKind.WEGRO
    ? keccakText('WeGro')
    : lenderFingerprint(l);
}

const notFound = () =>
  new NotFoundException({
    message: 'This lender could not be found',
    code: ErrorCode.LENDER_NOT_FOUND,
  });

const bankTaken = () =>
  new ConflictException({
    message: 'This bank is already a lender',
    code: ErrorCode.LENDER_BANK_TAKEN,
  });
