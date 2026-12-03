import { createHash, randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { ContractTransaction } from 'ethers';
import { DataSource, In, QueryFailedError, Repository } from 'typeorm';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import type { CashLedger } from '../../blockchain/generated';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { TransactionService } from '../../blockchain/tx/transaction.service';
import { fingerprint } from '../../blockchain/utils/fingerprint';
import { uuidToBytes32 } from '../../blockchain/utils/ids';
import { poishaToTaka, takaToPoisha } from '../../blockchain/utils/money';
import {
  hashPaymentRef,
  normalisePaymentRef,
} from '../../blockchain/utils/payment-ref';
import { IdentityCryptoService } from '../../common/crypto/identity-crypto.service';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import { bdDate } from '../../common/time/bd-dates';
import type { EnvironmentVariables } from '../../config/env.validation';
import type { AuthUser } from '../auth/auth-user';
import { BankListService } from '../bank-list/bank-list.service';
import {
  NotificationCategory,
  NotificationKind,
} from '../notifications/notification.enums';
import {
  type Note,
  NotificationWriter,
} from '../notifications/notification-writer';
import { PaymentAccount } from '../payment-accounts/entities/payment-account.entity';
import { PaymentMethod } from '../payment-proofs/payment-proof.enums';
import { ProofFiles } from '../payment-proofs/proof-files';
import { ChainState, User } from '../users/entities/user.entity';
import { PeopleNames } from '../users/people-names';
import { PersonSearch } from '../users/person-search';
import { holdsRole, ParticipantStatus, Role } from '../users/roles';
import { PayInStatus } from './cash.enums';
import type {
  BalanceDto,
  ListPayInsQueryDto,
  PayInDto,
  RecordPayInDto,
  SubmitPayInDto,
} from './dto/cash.dto';
import { CashBalance } from './entities/cash-balance.entity';
import { PayIn } from './entities/pay-in.entity';
import { PayInFile } from './entities/pay-in-file.entity';
import { personOrAmount } from './statement.service';

/** Who sees every pay-in, with the bank statement's reference. */
const OFFICE: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);

const BANKED: ReadonlySet<PaymentMethod> = new Set([
  PaymentMethod.BANK_DEPOSIT,
  PaymentMethod.CHEQUE,
]);

/**
 * Traders' money held by the exchange (CashLedger): pay-ins now; taking
 * money out comes next.
 *
 * A trader pays into one of the exchange's balance accounts and sends the
 * proof. One Accounts person records it against the bank statement, with
 * the amount seen there and its reference (fingerprinted on the ledger); a
 * second, never the same, approves it and the trader's balance goes up.
 * Either may reject it with a reason: before it is recorded, here only;
 * after, on the ledger too.
 */
@Injectable()
export class CashService {
  private readonly logger = new Logger(CashService.name);
  private readonly paymentRefSecret: string;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    private readonly dataSource: DataSource,
    @InjectRepository(PayIn) private readonly payIns: Repository<PayIn>,
    @InjectRepository(PayInFile)
    private readonly files: Repository<PayInFile>,
    @InjectRepository(CashBalance)
    private readonly balances: Repository<CashBalance>,
    @InjectRepository(PaymentAccount)
    private readonly accounts: Repository<PaymentAccount>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly store: ProofFiles,
    private readonly crypto: IdentityCryptoService,
    private readonly bankList: BankListService,
    private readonly people: PeopleNames,
    private readonly writer: NotificationWriter,
    private readonly search: PersonSearch,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
  ) {
    this.paymentRefSecret = config.get('PAYMENT_REF_SECRET', { infer: true });
  }

  // --- Traders ---

  /** A trader's balance: available, locked, and pay-ins not yet credited. */
  async balance(actor: AuthUser): Promise<BalanceDto> {
    const [row, waiting] = await Promise.all([
      this.balances.findOneBy({ participantId: actor.id }),
      this.payIns.find({
        where: {
          participantId: actor.id,
          status: In([PayInStatus.SUBMITTED, PayInStatus.RECORDED]),
        },
        select: { id: true, amount: true, creditedAmount: true },
      }),
    ]);
    const awaiting = waiting.reduce(
      (sum, p) => sum + (p.creditedAmount ?? p.amount),
      0n,
    );
    return {
      available: poishaToTaka(row?.available ?? 0n),
      locked: poishaToTaka(row?.locked ?? 0n),
      awaiting: poishaToTaka(awaiting),
    };
  }

  async submit(
    actor: AuthUser,
    dto: SubmitPayInDto,
    uploads: Buffer[],
  ): Promise<PayInDto> {
    await this.trader(actor.id);
    const account = await this.accounts.findOneBy({
      id: dto.paymentAccountId,
    });
    if (!account || !account.active || !account.holdsBalances) {
      throw new UnprocessableEntityException({
        message: 'Pay into one of the exchange’s balance accounts',
        code: ErrorCode.NOT_A_BALANCE_ACCOUNT,
      });
    }
    const types = this.store.check(uploads);
    const amount = takaToPoisha(dto.amount);
    if (amount <= 0n) {
      throw new UnprocessableEntityException({
        message: 'The amount must be above zero',
        code: ErrorCode.PROOF_AMOUNT_INVALID,
        details: {},
      });
    }
    if (dto.transferredOn > bdDate(new Date())) {
      throw new UnprocessableEntityException({
        message: 'The transfer date cannot be in the future',
        code: ErrorCode.PROOF_DATE_FUTURE,
      });
    }
    let paidFrom: Pick<
      PayIn,
      'bankName' | 'branchName' | 'districtName' | 'routingNumber'
    > = {
      bankName: null,
      branchName: null,
      districtName: null,
      routingNumber: null,
    };
    if (BANKED.has(dto.method)) {
      const branch = dto.routingNumber
        ? await this.bankList.find(dto.routingNumber)
        : null;
      if (!branch) {
        throw new UnprocessableEntityException({
          message:
            'Choose the bank, district and branch the money was paid from',
          code: ErrorCode.PROOF_BANK_REQUIRED,
        });
      }
      paidFrom = {
        bankName: branch.bank.name,
        branchName: branch.name,
        districtName: branch.district.name,
        routingNumber: branch.routingNumber,
      };
    }

    // Files first (encrypted); a row only points at files that exist.
    const sealed = await Promise.all(
      uploads.map((data, i) => this.store.store(data, types[i]!)),
    );
    const id = randomUUID();
    await this.dataSource
      .transaction(async (m) => {
        await m.insert(PayIn, {
          id,
          participantId: actor.id,
          paymentAccountId: account.id,
          amount,
          transferredOn: dto.transferredOn,
          method: dto.method,
          ...paidFrom,
          referenceEnc: dto.reference
            ? this.crypto.encrypt(dto.reference, referenceContext(id))
            : null,
          note: dto.note ?? null,
          status: PayInStatus.SUBMITTED,
        });
        await m.insert(
          PayInFile,
          sealed.map((f) => ({ ...f, payInId: id })),
        );
      })
      .catch(async (error: unknown) => {
        await Promise.all(sealed.map((f) => this.store.remove(f.storagePath)));
        throw error;
      });

    await this.notify(
      await this.writer.withRole(this.dataSource.manager, [Role.ACCOUNTS], []),
      {
        category: NotificationCategory.ACTION,
        kind: NotificationKind.PAY_IN_SUBMITTED,
        title: `A pay-in of ৳${dto.amount} waits to be checked against the bank statement`,
        params: { amount: poishaToTaka(amount) },
        subject: { type: 'pay-in', id },
        key: `pay-in:${id}:submitted`,
      },
    );
    return this.one(actor, id);
  }

  // --- Accounts ---

  /** Traders see their own; the office sees all, the oldest waiting first. */
  async list(
    actor: AuthUser,
    q: ListPayInsQueryDto,
  ): Promise<Paginated<PayInDto>> {
    const qb = this.payIns
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.files', 'f');
    if (!OFFICE.has(actor.role)) {
      qb.where('p.participant_id = :me', { me: actor.id });
    }
    if (q.status) qb.andWhere('p.status = :st', { st: q.status });
    if (q.q?.trim()) {
      const found = personOrAmount(
        this.search.condition('p.participant_id', q.q, 'Trader'),
        q.q,
        ['p.amount', 'p.credited_amount'],
      );
      if (!found) return new Paginated([], 0, q);
      qb.andWhere(found.sql, found.params);
    }
    const open =
      q.status === PayInStatus.SUBMITTED || q.status === PayInStatus.RECORDED;
    const [rows, total] = await qb
      .orderBy('p.created_at', open ? 'ASC' : 'DESC')
      .addOrderBy('p.id', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.dtos(actor, rows), total, q);
  }

  async one(actor: AuthUser, id: string): Promise<PayInDto> {
    const row = await this.payIns.findOne({
      where: { id },
      relations: { files: true },
    });
    if (!row || (!OFFICE.has(actor.role) && row.participantId !== actor.id)) {
      throw notFound();
    }
    return (await this.dtos(actor, [row]))[0]!;
  }

  /**
   * One Accounts person matches a pay-in to the bank statement: the amount
   * found there and its reference go on the ledger, waiting for a second.
   */
  async record(
    actor: AuthUser,
    id: string,
    dto: RecordPayInDto,
  ): Promise<PayInDto> {
    const payIn = await this.inStatus(id, PayInStatus.SUBMITTED);
    const amount = takaToPoisha(dto.amount);
    if (amount <= 0n) {
      throw new UnprocessableEntityException({
        message: 'The amount must be above zero',
        code: ErrorCode.PROOF_AMOUNT_INVALID,
        details: {},
      });
    }
    const ref = normaliseRef(dto.statementReference);
    const refHash = hashPaymentRef(ref, this.paymentRefSecret);
    try {
      const done = await this.payIns.update(
        { id, status: PayInStatus.SUBMITTED },
        {
          creditedAmount: amount,
          statementRefEnc: this.crypto.encrypt(ref, statementContext(id)),
          statementRefHash: refHash,
          recordedById: actor.id,
          recordedAt: new Date(),
        },
      );
      if (done.affected !== 1) throw changedMeanwhile();
    } catch (error) {
      throw duplicateRef(error);
    }
    try {
      await this.send(actor, (c) =>
        c.recordDeposit.populateTransaction(
          uuidToBytes32(id),
          uuidToBytes32(payIn.participantId),
          amount,
          refHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.payIns.update(
          { id },
          {
            creditedAmount: null,
            statementRefEnc: null,
            statementRefHash: null,
            recordedById: null,
            recordedAt: null,
          },
        );
      }
      throw error;
    }
    return this.one(actor, id);
  }

  /** A second Accounts person approves a recorded pay-in: the balance goes up. */
  async approve(actor: AuthUser, id: string): Promise<PayInDto> {
    const payIn = await this.inStatus(id, PayInStatus.RECORDED);
    if (payIn.recordedById === actor.id) {
      throw new ForbiddenException({
        message: 'A second Accounts person approves what one recorded',
        code: ErrorCode.SAME_ACCOUNTS_PERSON,
      });
    }
    await this.send(actor, (c) =>
      c.approveDeposit.populateTransaction(uuidToBytes32(id)),
    );
    return this.one(actor, id);
  }

  /**
   * Rejects a pay-in with a reason the trader reads: one not yet recorded,
   * here; one recorded, on the ledger too (its reference may be used again).
   */
  async reject(actor: AuthUser, id: string, reason: string): Promise<PayInDto> {
    const payIn = await this.payIns.findOneBy({ id });
    if (!payIn) throw notFound();
    if (payIn.status === PayInStatus.SUBMITTED) {
      const done = await this.payIns.update(
        { id, status: PayInStatus.SUBMITTED },
        {
          status: PayInStatus.REJECTED,
          rejectionReason: reason,
          decidedById: actor.id,
          decidedAt: new Date(),
        },
      );
      if (done.affected !== 1) throw changedMeanwhile();
      await this.notify([payIn.participantId], {
        category: NotificationCategory.OUTCOME,
        kind: NotificationKind.PAY_IN_REJECTED,
        title: 'Your pay-in was not accepted',
        body: reason,
        params: { amount: poishaToTaka(payIn.amount), reason },
        subject: { type: 'pay-in', id },
        key: `pay-in:${id}:rejected`,
      });
      return this.one(actor, id);
    }
    if (payIn.status !== PayInStatus.RECORDED) throw wrongStatus(payIn);
    await this.payIns.update({ id }, { rejectionReason: reason });
    try {
      await this.send(actor, (c) =>
        c.rejectDeposit.populateTransaction(
          uuidToBytes32(id),
          rejectionFingerprint(id, reason),
        ),
      );
    } catch (error) {
      await this.payIns.update({ id }, { rejectionReason: null });
      throw error;
    }
    return this.one(actor, id);
  }

  /** A proof file, for its trader or the office; checked against its hash. */
  async file(
    actor: AuthUser,
    fileId: string,
  ): Promise<{ data: Buffer; mimeType: string }> {
    const file = await this.files.findOne({
      where: { id: fileId },
      relations: { payIn: true },
    });
    if (
      !file ||
      (!OFFICE.has(actor.role) && file.payIn!.participantId !== actor.id)
    ) {
      throw new NotFoundException({
        message: 'File not found',
        code: ErrorCode.PROOF_FILE_MISSING,
      });
    }
    const data = await this.store.read(file);
    if (
      !data ||
      createHash('sha256').update(data).digest('hex') !== file.sha256
    ) {
      this.logger.error(
        `Pay-in file ${fileId} will not open or does not match its hash`,
      );
      throw new ConflictException({
        message:
          'The file no longer matches the one that was sent, so it is not shown',
        code: ErrorCode.PROOF_FILE_ALTERED,
      });
    }
    return { data, mimeType: file.mimeType };
  }

  // --- Internals ---

  /** A verified buyer or seller, confirmed on the ledger: who may hold money here. */
  private async trader(id: string): Promise<User> {
    const user = await this.users.findOneBy({ id });
    if (
      !user ||
      !(holdsRole(user, Role.BUYER) || holdsRole(user, Role.SELLER)) ||
      user.status !== ParticipantStatus.VERIFIED ||
      user.chainState !== ChainState.CONFIRMED
    ) {
      throw new ForbiddenException({
        message: 'Only a verified buyer or seller holds money here',
        code: ErrorCode.NOT_A_TRADER,
      });
    }
    return user;
  }

  private async inStatus(id: string, status: PayInStatus): Promise<PayIn> {
    const payIn = await this.payIns.findOneBy({ id });
    if (!payIn) throw notFound();
    if (payIn.status !== status) throw wrongStatus(payIn);
    return payIn;
  }

  private async send(
    actor: AuthUser,
    build: (c: CashLedger) => Promise<ContractTransaction>,
  ) {
    const result = await this.tx.send(actor.keyIndex, 'CashLedger', build);
    await this.applier.apply(result);
    return result;
  }

  private async dtos(actor: AuthUser, rows: PayIn[]): Promise<PayInDto[]> {
    if (rows.length === 0) return [];
    const office = OFFICE.has(actor.role);
    const [names, accounts] = await Promise.all([
      this.people.names(
        rows.flatMap((p) =>
          [p.participantId, p.recordedById, p.decidedById].filter(
            (x): x is string => x !== null,
          ),
        ),
      ),
      this.accounts.findBy({
        id: In([...new Set(rows.map((p) => p.paymentAccountId))]),
      }),
    ]);
    const accountOf = new Map(accounts.map((a) => [a.id, a]));
    const person = (id: string | null) =>
      id ? { id, fullName: names.get(id) ?? '' } : null;
    return rows.map((p) => {
      const a = accountOf.get(p.paymentAccountId)!;
      return {
        id: p.id,
        trader: person(p.participantId)!,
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
        amount: poishaToTaka(p.amount),
        transferredOn: p.transferredOn,
        method: p.method,
        bankName: p.bankName,
        branchName: p.branchName,
        districtName: p.districtName,
        reference: p.referenceEnc
          ? this.crypto.decrypt(p.referenceEnc, referenceContext(p.id))
          : null,
        note: p.note,
        files: (p.files ?? [])
          .sort((x, y) => +x.createdAt - +y.createdAt)
          .map((f) => ({
            id: f.id,
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            url: `/api/pay-ins/files/${f.id}`,
          })),
        status: p.status,
        submittedAt: p.createdAt,
        creditedAmount:
          p.creditedAmount === null ? null : poishaToTaka(p.creditedAmount),
        statementReference:
          office && p.statementRefEnc
            ? this.crypto.decrypt(p.statementRefEnc, statementContext(p.id))
            : null,
        recordedBy: person(p.recordedById),
        recordedAt: p.recordedAt,
        decidedBy: person(p.decidedById),
        decidedAt: p.decidedAt,
        rejectionReason: p.rejectionReason,
      };
    });
  }

  private async notify(to: string[], note: Note): Promise<void> {
    try {
      await this.writer.send(this.dataSource.manager, to, note);
    } catch (error) {
      this.logger.error(
        `Notification ${note.kind} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** What the ledger keeps of a reason for rejecting a pay-in. */
export function rejectionFingerprint(id: string, reason: string): string {
  return fingerprint('cash.pay-in-rejection', { v: 1, payInId: id, reason });
}

const referenceContext = (id: string) => `pay_ins.reference:${id}`;
const statementContext = (id: string) => `pay_ins.statement_ref:${id}`;

function normaliseRef(ref: string): string {
  try {
    return normalisePaymentRef(ref);
  } catch (error) {
    throw new UnprocessableEntityException({
      message: (error as Error).message,
      code: ErrorCode.PAYMENT_REF_INVALID,
    });
  }
}

function notFound(): NotFoundException {
  return new NotFoundException({
    message: 'Pay-in not found',
    code: ErrorCode.PAY_IN_NOT_FOUND,
  });
}

function wrongStatus(p: PayIn): ConflictException {
  return new ConflictException({
    message: `This pay-in is ${p.status}`,
    code: ErrorCode.PAY_IN_WRONG_STATUS,
    details: { status: p.status },
  });
}

function changedMeanwhile(): ConflictException {
  return new ConflictException({
    message: 'Someone else changed this meanwhile; open it again',
    code: ErrorCode.CHANGED_MEANWHILE,
  });
}

/** A statement reference already recorded, as the error the client reads. */
function duplicateRef(error: unknown): unknown {
  return error instanceof QueryFailedError &&
    (error.driverError as { code?: string }).code === '23505'
    ? new ConflictException({
        message: 'This bank reference is already recorded',
        code: ErrorCode.PAYMENT_REF_ALREADY_USED,
      })
    : error;
}
