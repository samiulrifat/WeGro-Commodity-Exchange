import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { ContractTransaction } from 'ethers';
import { QueryFailedError, Repository } from 'typeorm';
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
import type { EnvironmentVariables } from '../../config/env.validation';
import type { AuthUser } from '../auth/auth-user';
import { BankAccountsService } from '../bank-accounts/bank-accounts.service';
import { ChainState, User } from '../users/entities/user.entity';
import { PeopleNames } from '../users/people-names';
import { PersonSearch } from '../users/person-search';
import { holdsRole, ParticipantStatus, Role } from '../users/roles';
import { WithdrawalStatus } from './cash.enums';
import type { ListWithdrawalsQueryDto, WithdrawalDto } from './dto/cash.dto';
import { CashBalance } from './entities/cash-balance.entity';
import { Withdrawal } from './entities/withdrawal.entity';
import { personOrAmount } from './statement.service';

/** Who sees every withdrawal. */
const OFFICE: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);
/** Who sees account numbers in full (the trader sees their own). */
const SEES_FULL: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
]);

/**
 * Traders taking money out of their balance (CashLedger).
 *
 * A trader with verified bank details asks for an amount, signing with
 * their own key; the ledger locks it at once. Until it is paid they may
 * cancel, and Accounts may refuse it with a reason; either unlocks it. One
 * Accounts person pays it and records the reference (fingerprinted on the
 * ledger, used once); a second, never the same, confirms it and the money
 * leaves the balance, or sends it back to be paid again.
 */
@Injectable()
export class WithdrawalsService {
  private readonly paymentRefSecret: string;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    @InjectRepository(Withdrawal)
    private readonly withdrawals: Repository<Withdrawal>,
    @InjectRepository(CashBalance)
    private readonly balances: Repository<CashBalance>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly bankAccounts: BankAccountsService,
    private readonly crypto: IdentityCryptoService,
    private readonly people: PeopleNames,
    private readonly search: PersonSearch,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
  ) {
    this.paymentRefSecret = config.get('PAYMENT_REF_SECRET', { infer: true });
  }

  // --- Traders ---

  async request(actor: AuthUser, amountTaka: string): Promise<WithdrawalDto> {
    await this.trader(actor.id);
    const amount = takaToPoisha(amountTaka);
    const balance = await this.balances.findOneBy({ participantId: actor.id });
    const available = balance?.available ?? 0n;
    if (amount <= 0n || amount > available) {
      throw new UnprocessableEntityException({
        message: `The amount must be above zero and at most ${poishaToTaka(available)}, what is available`,
        code: ErrorCode.INSUFFICIENT_BALANCE,
        details: { available: poishaToTaka(available) },
      });
    }
    const account = (
      await this.bankAccounts.forPayout([actor.id])
    ).verified.get(actor.id);
    if (!account) {
      throw new UnprocessableEntityException({
        message:
          'Add your bank account, and have it verified, to take money out',
        code: ErrorCode.NO_VERIFIED_BANK_ACCOUNT,
      });
    }
    const id = randomUUID();
    await this.withdrawals.insert({
      id,
      participantId: actor.id,
      amount,
      holderName: account.holderName,
      bankName: account.bankName,
      branchName: account.branchName,
      districtName: account.districtName,
      routingNumber: account.routingNumber,
      accountNumberEnc: this.crypto.encrypt(
        account.accountNumber,
        accountContext(id),
      ),
      status: WithdrawalStatus.SUBMITTED,
    });
    try {
      await this.send(actor, (c) =>
        c.requestWithdrawal.populateTransaction(uuidToBytes32(id), amount),
      );
    } catch (error) {
      if (error instanceof ContractRevertException)
        await this.withdrawals.delete({ id });
      throw error;
    }
    return this.one(actor, id);
  }

  /** The trader takes back one not yet paid: unlocked. */
  async cancel(actor: AuthUser, id: string): Promise<WithdrawalDto> {
    const w = await this.inStatus(id, WithdrawalStatus.REQUESTED);
    if (w.participantId !== actor.id) throw notFound();
    await this.send(actor, (c) =>
      c.cancelWithdrawal.populateTransaction(uuidToBytes32(id)),
    );
    return this.one(actor, id);
  }

  // --- Accounts ---

  async list(
    actor: AuthUser,
    q: ListWithdrawalsQueryDto,
  ): Promise<Paginated<WithdrawalDto>> {
    const qb = this.withdrawals.createQueryBuilder('w');
    if (!OFFICE.has(actor.role)) {
      qb.where('w.participant_id = :me', { me: actor.id });
    }
    if (q.status) qb.andWhere('w.status = :st', { st: q.status });
    else qb.andWhere(`w.status <> 'submitted'`);
    if (q.q?.trim()) {
      const found = personOrAmount(
        this.search.condition('w.participant_id', q.q, 'Trader'),
        q.q,
        ['w.amount'],
      );
      if (!found) return new Paginated([], 0, q);
      qb.andWhere(found.sql, found.params);
    }
    const open =
      q.status === WithdrawalStatus.REQUESTED ||
      q.status === WithdrawalStatus.PAID;
    const [rows, total] = await qb
      .orderBy('w.created_at', open ? 'ASC' : 'DESC')
      .addOrderBy('w.id', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.dtos(actor, rows), total, q);
  }

  async one(actor: AuthUser, id: string): Promise<WithdrawalDto> {
    const row = await this.withdrawals.findOneBy({ id });
    if (!row || (!OFFICE.has(actor.role) && row.participantId !== actor.id)) {
      throw notFound();
    }
    return (await this.dtos(actor, [row]))[0]!;
  }

  /** One Accounts person pays it and records the payment's reference. */
  async pay(
    actor: AuthUser,
    id: string,
    paymentReference: string,
  ): Promise<WithdrawalDto> {
    await this.inStatus(id, WithdrawalStatus.REQUESTED);
    const ref = normaliseRef(paymentReference);
    const refHash = hashPaymentRef(ref, this.paymentRefSecret);
    // Checked here first for a clear answer; the ledger is the final word.
    const taken = await this.withdrawals
      .createQueryBuilder('w')
      .where('w.payout_ref_hash = :h', { h: refHash })
      .andWhere(`w.status IN ('paid', 'confirmed')`)
      .getExists();
    if (taken) throw refTaken();
    await this.withdrawals.update(
      { id },
      {
        payoutRefEnc: this.crypto.encrypt(ref, refContext(id)),
        payoutRefHash: refHash,
        paidById: actor.id,
        paidAt: new Date(),
      },
    );
    try {
      await this.send(actor, (c) =>
        c.recordPayout.populateTransaction(uuidToBytes32(id), refHash),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) await this.unpaid(id);
      throw error;
    }
    return this.one(actor, id);
  }

  /** A second Accounts person confirms the payout: the money leaves the balance. */
  async confirm(actor: AuthUser, id: string): Promise<WithdrawalDto> {
    const w = await this.inStatus(id, WithdrawalStatus.PAID);
    notThePayer(w, actor);
    await this.send(actor, (c) =>
      c.confirmPayout.populateTransaction(uuidToBytes32(id)),
    );
    return this.one(actor, id);
  }

  /** Accounts refuses one not yet paid, saying why: unlocked. */
  async refuse(
    actor: AuthUser,
    id: string,
    reason: string,
  ): Promise<WithdrawalDto> {
    await this.inStatus(id, WithdrawalStatus.REQUESTED);
    await this.withdrawals.update({ id }, { refusalReason: reason });
    try {
      await this.send(actor, (c) =>
        c.refuseWithdrawal.populateTransaction(
          uuidToBytes32(id),
          reasonFingerprint('refusal', id, reason),
        ),
      );
    } catch (error) {
      await this.withdrawals.update({ id }, { refusalReason: null });
      throw error;
    }
    return this.one(actor, id);
  }

  /**
   * The second Accounts person sends a recorded payout back (it did not go
   * through, or was recorded wrong), saying why: it waits to be paid again.
   */
  async sendBack(
    actor: AuthUser,
    id: string,
    reason: string,
  ): Promise<WithdrawalDto> {
    const w = await this.inStatus(id, WithdrawalStatus.PAID);
    notThePayer(w, actor);
    await this.withdrawals.update({ id }, { returnReason: reason });
    try {
      await this.send(actor, (c) =>
        c.returnPayout.populateTransaction(
          uuidToBytes32(id),
          reasonFingerprint('return', id, reason),
        ),
      );
    } catch (error) {
      await this.withdrawals.update({ id }, { returnReason: w.returnReason });
      throw error;
    }
    await this.unpaid(id);
    return this.one(actor, id);
  }

  // --- Internals ---

  /** A verified buyer or seller, confirmed on the ledger: who may hold money here. */
  private async trader(id: string): Promise<void> {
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
  }

  private async inStatus(
    id: string,
    status: WithdrawalStatus,
  ): Promise<Withdrawal> {
    const w = await this.withdrawals.findOneBy({ id });
    if (!w || w.status === WithdrawalStatus.SUBMITTED) throw notFound();
    if (w.status !== status) {
      throw new ConflictException({
        message: `This withdrawal is ${w.status}`,
        code: ErrorCode.WITHDRAWAL_WRONG_STATUS,
        details: { status: w.status },
      });
    }
    return w;
  }

  /** Forgets a payment that did not stand. */
  private async unpaid(id: string): Promise<void> {
    await this.withdrawals.update(
      { id },
      { payoutRefEnc: null, payoutRefHash: null, paidById: null, paidAt: null },
    );
  }

  private async send(
    actor: AuthUser,
    build: (c: CashLedger) => Promise<ContractTransaction>,
  ) {
    try {
      const result = await this.tx.send(actor.keyIndex, 'CashLedger', build);
      await this.applier.apply(result);
      return result;
    } catch (error) {
      throw duplicateRef(error);
    }
  }

  private async dtos(
    actor: AuthUser,
    rows: Withdrawal[],
  ): Promise<WithdrawalDto[]> {
    if (rows.length === 0) return [];
    const names = await this.people.names(
      rows.flatMap((w) =>
        [w.participantId, w.paidById, w.decidedById].filter(
          (x): x is string => x !== null,
        ),
      ),
    );
    const person = (id: string | null) =>
      id ? { id, fullName: names.get(id) ?? '' } : null;
    return rows.map((w) => {
      const number = this.crypto.decrypt(
        w.accountNumberEnc,
        accountContext(w.id),
      );
      const full = SEES_FULL.has(actor.role) || w.participantId === actor.id;
      return {
        id: w.id,
        trader: person(w.participantId)!,
        amount: poishaToTaka(w.amount),
        account: {
          holderName: w.holderName,
          bankName: w.bankName,
          branchName: w.branchName,
          districtName: w.districtName,
          routingNumber: w.routingNumber,
          accountNumber: full ? number : `••••${number.slice(-4)}`,
        },
        status: w.status,
        requestedAt: w.createdAt,
        paymentReference: w.payoutRefEnc
          ? this.crypto.decrypt(w.payoutRefEnc, refContext(w.id))
          : null,
        paidBy: person(w.paidById),
        paidAt: w.paidAt,
        decidedBy: person(w.decidedById),
        decidedAt: w.decidedAt,
        refusalReason: w.refusalReason,
        returnReason: w.returnReason,
      };
    });
  }
}

/** What the ledger keeps of a reason for refusing or sending back a withdrawal. */
export function reasonFingerprint(
  kind: 'refusal' | 'return',
  id: string,
  reason: string,
): string {
  return fingerprint(`cash.withdrawal-${kind}`, {
    v: 1,
    withdrawalId: id,
    reason,
  });
}

const accountContext = (id: string) => `withdrawals.account_number:${id}`;
const refContext = (id: string) => `withdrawals.payout_ref:${id}`;

function notThePayer(w: Withdrawal, actor: AuthUser): void {
  if (w.paidById === actor.id) {
    throw new ForbiddenException({
      message: 'A second Accounts person confirms what one paid',
      code: ErrorCode.SAME_ACCOUNTS_PERSON,
    });
  }
}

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
    message: 'Withdrawal not found',
    code: ErrorCode.WITHDRAWAL_NOT_FOUND,
  });
}

function refTaken(): ConflictException {
  return new ConflictException({
    message: 'This payment reference is already recorded',
    code: ErrorCode.PAYMENT_REF_ALREADY_USED,
  });
}

/** A reference used twice, as the error the client reads. */
function duplicateRef(error: unknown): unknown {
  return error instanceof QueryFailedError &&
    (error.driverError as { code?: string }).code === '23505'
    ? refTaken()
    : error;
}
