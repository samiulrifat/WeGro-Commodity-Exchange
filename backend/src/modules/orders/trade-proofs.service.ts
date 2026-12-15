import { createHash, randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, QueryFailedError, Repository } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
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
import type { ListProofsQueryDto } from '../payment-proofs/dto/payment-proof.dto';
import {
  PaymentMethod,
  ProofStatus,
} from '../payment-proofs/payment-proof.enums';
import { ProofFiles } from '../payment-proofs/proof-files';
import { Product } from '../products/entities/product.entity';
import { PeopleNames } from '../users/people-names';
import { PersonSearch } from '../users/person-search';
import { Role } from '../users/roles';
import type { SubmitTradeProofDto, TradeProofDto } from './dto/trade-proof.dto';
import { TradeProof } from './entities/trade-proof.entity';
import { TradeProofFile } from './entities/trade-proof-file.entity';
import { Trade } from './entities/trade.entity';
import { TradeStatus } from './orders.enums';
import { OrdersService } from './orders.service';
import { TradePaymentsService } from './trade-payments.service';

/** Who reads every proof and its references. */
const SEES_PAYMENTS: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);

/** Methods that go through a bank, which is then named. */
const BANKED: ReadonlySet<PaymentMethod> = new Set([
  PaymentMethod.BANK_DEPOSIT,
  PaymentMethod.CHEQUE,
]);

/**
 * Buyers' proofs of payment for their trades, and Accounts' review, as in
 * WeGro's marketplace.
 *
 * A proof sent before the deadline stops the trade's clock on the ledger
 * (signed by the buyer), so a slow review never costs them the crop.
 * Accounts accepts each proof with the reference on the bank statement, or
 * rejects it with a reason; when no proof is left under review the clock
 * runs on, and when accepted proofs add up to the trade's total the trade
 * is confirmed on the ledger and the crop becomes the buyer's. Money
 * accepted for a trade that then lapsed unpaid is refunded, recorded here
 * with its reference. Sellers never see proofs.
 */
@Injectable()
export class TradeProofsService {
  private readonly logger = new Logger(TradeProofsService.name);
  private readonly paymentRefSecret: string;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    private readonly dataSource: DataSource,
    @InjectRepository(TradeProof)
    private readonly proofs: Repository<TradeProof>,
    @InjectRepository(TradeProofFile)
    private readonly files: Repository<TradeProofFile>,
    @InjectRepository(Trade) private readonly trades: Repository<Trade>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(PaymentAccount)
    private readonly accounts: Repository<PaymentAccount>,
    private readonly orders: OrdersService,
    private readonly payments: TradePaymentsService,
    private readonly store: ProofFiles,
    private readonly crypto: IdentityCryptoService,
    private readonly bankList: BankListService,
    private readonly people: PeopleNames,
    private readonly writer: NotificationWriter,
    private readonly search: PersonSearch,
    private readonly clock: ChainClock,
  ) {
    this.paymentRefSecret = config.get('PAYMENT_REF_SECRET', { infer: true });
  }

  // --- Buyers ---

  async submit(
    actor: AuthUser,
    tradeId: number,
    dto: SubmitTradeProofDto,
    uploads: Buffer[],
  ): Promise<TradeProofDto> {
    const trade = await this.tradeOf(actor, tradeId);
    if (trade.buyerId !== actor.id) throw tradeNotFound();
    if (trade.status !== TradeStatus.AWAITING_PAYMENT) {
      throw new ConflictException({
        message: `This trade is ${trade.status}: it no longer waits for payment`,
        code: ErrorCode.TRADE_NOT_AWAITING_PAYMENT,
        details: { status: trade.status },
      });
    }
    if (
      trade.pausedRemaining === null &&
      trade.dueAt <= (await this.clock.now())
    ) {
      throw new ConflictException({
        message: 'The payment deadline for this trade has passed',
        code: ErrorCode.PAYMENT_OVERDUE,
      });
    }
    const account = await this.accounts.findOneBy({
      id: dto.paymentAccountId,
    });
    if (!account || !account.active || !account.holdsBalances) {
      throw new UnprocessableEntityException({
        message: 'Pay into one of WeGro’s accounts that take buyers’ payments',
        code: ErrorCode.NOT_A_BUYER_PAYMENT_ACCOUNT,
      });
    }
    const types = this.store.check(uploads);
    const amount = takaToPoisha(dto.amount);
    const { paid, underReview } =
      (await this.orders.payments([tradeId])).get(tradeId) ?? NONE;
    const left = trade.total - paid - underReview;
    if (amount <= 0n || amount > left) {
      throw new UnprocessableEntityException({
        message: `The amount must be above zero and at most ${poishaToTaka(left)}, what is left to pay`,
        code: ErrorCode.PROOF_AMOUNT_INVALID,
        details: { remaining: poishaToTaka(left > 0n ? left : 0n) },
      });
    }
    if (dto.transferredOn > bdDate(await this.clock.now())) {
      throw new UnprocessableEntityException({
        message: 'The transfer date cannot be in the future',
        code: ErrorCode.PROOF_DATE_FUTURE,
      });
    }
    // Deposits and cheques name the branch paid from; the list gives its
    // bank, district and routing number, kept as they were at the time.
    let paidFrom: Pick<
      TradeProof,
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
    const proofId = randomUUID();
    await this.dataSource
      .transaction(async (m) => {
        await m.insert(TradeProof, {
          id: proofId,
          tradeId,
          buyerId: actor.id,
          paymentAccountId: account.id,
          amount,
          transferredOn: dto.transferredOn,
          method: dto.method,
          ...paidFrom,
          // Bound to the row: the reference opens only for this proof.
          referenceEnc: dto.reference
            ? this.crypto.encrypt(dto.reference, referenceContext(proofId))
            : null,
          note: dto.note ?? null,
          status: ProofStatus.PENDING,
        });
        await m.insert(
          TradeProofFile,
          sealed.map((f) => ({ ...f, proofId })),
        );
      })
      .catch(async (error: unknown) => {
        await Promise.all(sealed.map((f) => this.store.remove(f.storagePath)));
        throw error;
      });

    // Stop the clock, unless an earlier proof already did.
    if (trade.pausedRemaining === null) {
      try {
        await this.payments.pause(actor, tradeId);
      } catch (error) {
        if (error instanceof ContractRevertException) {
          // Too late (the deadline passed) or no longer waiting: undo the proof.
          await this.proofs.delete({ id: proofId });
          await Promise.all(
            sealed.map((f) => this.store.remove(f.storagePath)),
          );
        }
        throw error;
      }
    }
    await this.notify(
      await this.writer.withRole(this.dataSource.manager, [Role.ACCOUNTS], []),
      {
        category: NotificationCategory.ACTION,
        kind: NotificationKind.TRADE_PROOF_SUBMITTED,
        title: `Payment proof of ৳${poishaToTaka(amount)} for trade #${tradeId} awaiting review`,
        params: { tradeId: String(tradeId), amount: poishaToTaka(amount) },
        subject: { type: 'trade', id: tradeId },
        key: `trade-proof:${proofId}:submitted`,
      },
    );
    return this.one(actor, proofId);
  }

  /** A trade's proofs, newest first: the buyer's own, or any for payment staff. */
  async forTrade(actor: AuthUser, tradeId: number): Promise<TradeProofDto[]> {
    await this.tradeOf(actor, tradeId);
    const rows = await this.proofs.find({
      where: { tradeId },
      relations: { files: true },
      order: { createdAt: 'DESC', id: 'ASC' },
    });
    return this.dtos(actor, rows);
  }

  // --- Accounts ---

  /** Accounts' queue: proofs by status (waiting ones oldest first), or refunds; searchable by buyer. */
  async list(
    actor: AuthUser,
    q: ListProofsQueryDto,
  ): Promise<Paginated<TradeProofDto>> {
    const qb = this.proofs
      .createQueryBuilder('pp')
      .leftJoinAndSelect('pp.files', 'f')
      .innerJoin(Trade, 't', 't.id = pp.trade_id');
    if (q.status) qb.andWhere('pp.status = :status', { status: q.status });
    if (q.refund) {
      qb.andWhere('pp.status = :accepted', { accepted: ProofStatus.ACCEPTED })
        .andWhere('t.status = :expired', { expired: TradeStatus.EXPIRED })
        .andWhere(
          q.refund === 'due'
            ? 'pp.refunded_at IS NULL'
            : 'pp.refunded_at IS NOT NULL',
        );
    }
    this.search.apply(qb, 'pp.buyer_id', q.q);
    const [rows, total] = await qb
      .orderBy(
        'pp.created_at',
        q.status === ProofStatus.PENDING || q.refund === 'due' ? 'ASC' : 'DESC',
      )
      .addOrderBy('pp.id', 'ASC')
      .addOrderBy('f.created_at', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.dtos(actor, rows), total, q);
  }

  /**
   * Accepts a proof against the statement. When accepted proofs cover the
   * trade's total the trade is confirmed on the ledger; otherwise, with
   * nothing else under review, its clock runs on for the rest.
   */
  async accept(
    actor: AuthUser,
    id: string,
    paymentReference: string,
  ): Promise<TradeProofDto> {
    const ref = normaliseRef(paymentReference);
    const proof = await this.pending(id);
    try {
      const done = await this.proofs.update(
        { id, status: ProofStatus.PENDING },
        {
          status: ProofStatus.ACCEPTED,
          verifiedRefEnc: this.crypto.encrypt(ref, verifiedContext(id)),
          verifiedRefHash: hashPaymentRef(ref, this.paymentRefSecret),
          decidedById: actor.id,
          decidedAt: new Date(),
        },
      );
      if (done.affected !== 1) throw changedMeanwhile();
    } catch (error) {
      throw duplicateRef(error);
    }

    const trade = await this.trades.findOneByOrFail({ id: proof.tradeId });
    if (trade.status === TradeStatus.AWAITING_PAYMENT) {
      const { paid, underReview } =
        (await this.orders.payments([trade.id])).get(trade.id) ?? NONE;
      if (paid >= trade.total) {
        await this.payments.confirm(
          actor,
          trade.id,
          await this.combinedReference(trade.id),
        );
      } else if (underReview === 0n && trade.pausedRemaining !== null) {
        await this.payments.resume(actor, trade.id);
      }
    }
    await this.notify([proof.buyerId], {
      category: NotificationCategory.OUTCOME,
      kind: NotificationKind.TRADE_PROOF_ACCEPTED,
      title: `Your payment of ৳${poishaToTaka(proof.amount)} for trade #${proof.tradeId} is accepted`,
      params: {
        tradeId: String(proof.tradeId),
        amount: poishaToTaka(proof.amount),
      },
      subject: { type: 'trade', id: proof.tradeId },
      key: `trade-proof:${id}:accepted`,
    });
    return this.one(actor, id);
  }

  /** Turns a proof down; with nothing else under review, the trade's clock runs on. */
  async reject(
    actor: AuthUser,
    id: string,
    reason: string,
  ): Promise<TradeProofDto> {
    const proof = await this.pending(id);
    const done = await this.proofs.update(
      { id, status: ProofStatus.PENDING },
      {
        status: ProofStatus.REJECTED,
        rejectionReason: reason,
        decidedById: actor.id,
        decidedAt: new Date(),
      },
    );
    if (done.affected !== 1) throw changedMeanwhile();
    const trade = await this.trades.findOneByOrFail({ id: proof.tradeId });
    if (
      trade.status === TradeStatus.AWAITING_PAYMENT &&
      trade.pausedRemaining !== null
    ) {
      const { underReview } =
        (await this.orders.payments([trade.id])).get(trade.id) ?? NONE;
      if (underReview === 0n) await this.payments.resume(actor, trade.id);
    }
    await this.notify([proof.buyerId], {
      category: NotificationCategory.OUTCOME,
      kind: NotificationKind.TRADE_PROOF_REJECTED,
      title: `Your payment proof for trade #${proof.tradeId} was not accepted`,
      body: reason,
      params: { tradeId: String(proof.tradeId), reason },
      subject: { type: 'trade', id: proof.tradeId },
      key: `trade-proof:${id}:rejected`,
    });
    return this.one(actor, id);
  }

  /** Money accepted for a trade that lapsed unpaid, paid back: its reference, used once. */
  async recordRefund(
    actor: AuthUser,
    id: string,
    paymentReference: string,
  ): Promise<TradeProofDto> {
    const ref = normaliseRef(paymentReference);
    const proof = await this.proofs.findOneBy({ id });
    if (!proof) throw notFound();
    const trade = await this.trades.findOneByOrFail({ id: proof.tradeId });
    if (
      proof.status !== ProofStatus.ACCEPTED ||
      trade.status !== TradeStatus.EXPIRED
    ) {
      throw new ConflictException({
        message:
          'Only money accepted for a trade that lapsed unpaid is refunded',
        code: ErrorCode.PROOF_NOT_REFUNDABLE,
      });
    }
    try {
      const done = await this.proofs
        .createQueryBuilder()
        .update()
        .set({
          refundRefEnc: this.crypto.encrypt(ref, refundContext(id)),
          refundRefHash: hashPaymentRef(ref, this.paymentRefSecret),
          refundedById: actor.id,
          refundedAt: new Date(),
        })
        .where('id = :id AND refunded_at IS NULL', { id })
        .execute();
      if (done.affected !== 1) {
        throw new ConflictException({
          message: 'This payment is already refunded',
          code: ErrorCode.PROOF_ALREADY_REFUNDED,
        });
      }
    } catch (error) {
      throw duplicateRef(error);
    }
    await this.notify([proof.buyerId], {
      category: NotificationCategory.OUTCOME,
      kind: NotificationKind.TRADE_PROOF_REFUNDED,
      title: `৳${poishaToTaka(proof.amount)} sent for trade #${proof.tradeId} was refunded`,
      params: {
        tradeId: String(proof.tradeId),
        amount: poishaToTaka(proof.amount),
      },
      subject: { type: 'trade', id: proof.tradeId },
      key: `trade-proof:${id}:refunded`,
    });
    return this.one(actor, id);
  }

  /**
   * A proof's file, decrypted: for the buyer who sent it and payment staff.
   * A file that will not open or no longer matches the hash taken when it
   * was sent is refused, and the super admin and admins are told once.
   */
  async file(
    actor: AuthUser,
    fileId: string,
  ): Promise<{ data: Buffer; mimeType: string }> {
    const file = await this.files.findOne({
      where: { id: fileId },
      relations: { proof: true },
    });
    if (
      !file ||
      (!SEES_PAYMENTS.has(actor.role) && file.proof!.buyerId !== actor.id)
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
        `Trade proof file ${fileId} will not open or does not match its hash`,
      );
      const tradeId = file.proof!.tradeId;
      await this.notify(
        await this.writer.withRole(this.dataSource.manager, [
          Role.SUPER_ADMIN,
          Role.ADMIN,
        ]),
        {
          category: NotificationCategory.ACTION,
          kind: NotificationKind.SYSTEM_TRADE_PROOF_FILE_ALTERED,
          title: `A payment proof file for trade #${tradeId} no longer matches the one sent`,
          params: { tradeId: String(tradeId) },
          subject: { type: 'trade', id: tradeId },
          key: `trade-proof-file:${fileId}:altered`,
        },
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

  private async one(actor: AuthUser, id: string): Promise<TradeProofDto> {
    const row = await this.proofs.findOneOrFail({
      where: { id },
      relations: { files: true },
    });
    return (await this.dtos(actor, [row]))[0]!;
  }

  private async dtos(
    actor: AuthUser,
    rows: TradeProof[],
  ): Promise<TradeProofDto[]> {
    if (rows.length === 0) return [];
    const trades = await this.trades.findBy({
      id: In([...new Set(rows.map((r) => r.tradeId))]),
    });
    const tradeOf = new Map(trades.map((t) => [t.id, t]));
    const [products, accounts, names] = await Promise.all([
      this.products.findBy({
        code: In([...new Set(trades.map((t) => t.productCode))]),
      }),
      this.accounts.findBy({
        id: In([...new Set(rows.map((r) => r.paymentAccountId))]),
      }),
      this.people.names(
        rows.flatMap((r) => [r.buyerId, r.decidedById ?? r.buyerId]),
      ),
    ]);
    const productOf = new Map(products.map((p) => [p.code, p]));
    const accountOf = new Map(accounts.map((a) => [a.id, a]));
    const seesPayments = SEES_PAYMENTS.has(actor.role);
    return rows.map((p) => {
      const t = tradeOf.get(p.tradeId)!;
      const product = productOf.get(t.productCode)!;
      const account = accountOf.get(p.paymentAccountId)!;
      return {
        id: p.id,
        tradeId: p.tradeId,
        product: {
          code: product.code,
          name: product.name,
          nameBn: product.nameBn,
        },
        quantity: t.quantity,
        buyer: { id: p.buyerId, fullName: names.get(p.buyerId) ?? '' },
        paymentAccount: {
          id: account.id,
          bankName: account.bankName,
          accountNumber: account.accountNumber,
        },
        amount: poishaToTaka(p.amount),
        tradeTotal: poishaToTaka(t.total),
        // Null only for a moment while the ledger is replayed.
        tradeStatus: t.status!,
        transferredOn: p.transferredOn,
        method: p.method,
        bankName: p.bankName,
        branchName: p.branchName,
        districtName: p.districtName,
        routingNumber: p.routingNumber,
        reference: p.referenceEnc
          ? this.crypto.decrypt(p.referenceEnc, referenceContext(p.id))
          : null,
        note: p.note,
        files: (p.files ?? [])
          .sort((a, b) => +a.createdAt - +b.createdAt)
          .map((f) => ({
            id: f.id,
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            url: `/api/trade-proofs/files/${f.id}`,
          })),
        status: p.status,
        submittedAt: p.createdAt,
        decided: {
          by: p.decidedById
            ? { id: p.decidedById, fullName: names.get(p.decidedById) ?? '' }
            : null,
          at: p.decidedAt,
        },
        rejectionReason: p.rejectionReason,
        refund:
          p.status === ProofStatus.ACCEPTED && t.status === TradeStatus.EXPIRED
            ? p.refundedAt
              ? 'refunded'
              : 'due'
            : 'none',
        refundedAt: p.refundedAt,
        ...(seesPayments && {
          verifiedReference: p.verifiedRefEnc
            ? this.crypto.decrypt(p.verifiedRefEnc, verifiedContext(p.id))
            : null,
          refundReference: p.refundRefEnc
            ? this.crypto.decrypt(p.refundRefEnc, refundContext(p.id))
            : null,
        }),
      };
    });
  }

  /** The buyer's own trade (others' are not found), or any for payment staff. */
  private async tradeOf(actor: AuthUser, id: number): Promise<Trade> {
    const row = await this.trades.findOneBy({ id });
    if (
      !row ||
      row.status === null ||
      (!SEES_PAYMENTS.has(actor.role) && row.buyerId !== actor.id)
    ) {
      throw tradeNotFound();
    }
    return row;
  }

  private async pending(id: string): Promise<TradeProof> {
    const proof = await this.proofs.findOneBy({ id });
    if (!proof) throw notFound();
    if (proof.status !== ProofStatus.PENDING) {
      throw new ConflictException({
        message: `This proof is already ${proof.status}`,
        code: ErrorCode.PROOF_ALREADY_DECIDED,
        details: { status: proof.status },
      });
    }
    return proof;
  }

  /**
   * One reference for the ledger from every accepted proof of a trade: the
   * single one as it is, several joined in order (hashed when too long for
   * the ledger's reference rules, the full list kept encrypted).
   */
  private async combinedReference(tradeId: number): Promise<string> {
    const accepted = await this.proofs.find({
      where: { tradeId, status: ProofStatus.ACCEPTED },
      order: { decidedAt: 'ASC', id: 'ASC' },
    });
    const refs = accepted.map((p) =>
      this.crypto.decrypt(p.verifiedRefEnc!, verifiedContext(p.id)),
    );
    const joined = refs.join(' + ');
    return joined.length <= 128
      ? joined
      : `PROOFS ${createHash('sha256').update(joined).digest('hex').toUpperCase()}`;
  }

  /** Best effort: the change itself stands even if the notice fails. */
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

const NONE = { paid: 0n, underReview: 0n };

const referenceContext = (id: string) => `trade_proofs.reference:${id}`;
const verifiedContext = (id: string) => `trade_proofs.verified_ref:${id}`;
const refundContext = (id: string) => `trade_proofs.refund_ref:${id}`;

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

function tradeNotFound(): NotFoundException {
  return new NotFoundException({
    message: 'Trade not found',
    code: ErrorCode.TRADE_NOT_FOUND,
  });
}

function notFound(): NotFoundException {
  return new NotFoundException({
    message: 'Payment proof not found',
    code: ErrorCode.PROOF_NOT_FOUND,
  });
}

function changedMeanwhile(): ConflictException {
  return new ConflictException({
    message: 'The proof changed meanwhile; try again',
    code: ErrorCode.CHANGED_MEANWHILE,
  });
}

function duplicateRef(error: unknown): unknown {
  if (
    error instanceof QueryFailedError &&
    (error.driverError as { code?: string }).code === '23505'
  ) {
    return new ConflictException({
      message: 'This payment reference was already used',
      code: ErrorCode.PAYMENT_REF_ALREADY_USED,
    });
  }
  return error;
}
