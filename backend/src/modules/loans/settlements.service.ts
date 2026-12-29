import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { ContractTransaction } from 'ethers';
import {
  Brackets,
  DataSource,
  In,
  QueryFailedError,
  Repository,
  type SelectQueryBuilder,
} from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import type { LoanBook } from '../../blockchain/generated';
import { ReceiptApplier } from '../../blockchain/indexer/receipt-applier';
import { TransactionService } from '../../blockchain/tx/transaction.service';
import { fingerprint } from '../../blockchain/utils/fingerprint';
import { uuidToBytes32, ZERO_BYTES32 } from '../../blockchain/utils/ids';
import { poishaToTaka, takaToPoisha } from '../../blockchain/utils/money';
import {
  hashPaymentRef,
  normalisePaymentRef,
} from '../../blockchain/utils/payment-ref';
import { IdentityCryptoService } from '../../common/crypto/identity-crypto.service';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import { searchWords, wordPattern } from '../../common/search/words';
import { bdDate } from '../../common/time/bd-dates';
import type { EnvironmentVariables } from '../../config/env.validation';
import type { AuthUser } from '../auth/auth-user';
import { Lender, WEGRO_LENDER_ID } from '../lenders/entities/lender.entity';
import {
  NotificationCategory,
  NotificationKind,
} from '../notifications/notification.enums';
import { NotificationWriter } from '../notifications/notification-writer';
import { ProductMarket } from '../orders/entities/product-market.entity';
import { Product } from '../products/entities/product.entity';
import { PeopleNames } from '../users/people-names';
import { PersonSearch } from '../users/person-search';
import { actsAs, Role } from '../users/roles';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { WarehouseSite } from '../warehouse/entities/warehouse-site.entity';
import { ReceiptPurpose, ReceiptStatus } from '../warehouse/warehouse.enums';
import { ExchangeSetting } from '../payouts/entities/exchange-setting.entity';
import { shareOf } from '../payouts/expected-payable';
import type { LoanReceiptDto } from './dto/loans.dto';
import type {
  CounterSettlementDto,
  ListSettlementsQueryDto,
  ListWaitingQueryDto,
  OfferSettlementDto,
  PriceGuideDto,
  ReceiptSettlementDto,
  ReturnReceiptDto,
  SettlementDto,
  SettleableLoanDto,
  SettlementWaitingDto,
} from './dto/settlements.dto';
import { Loan } from './entities/loan.entity';
import { LoanSettlement } from './entities/loan-settlement.entity';
import { SettlementCost } from './entities/settlement-cost.entity';
import { SettlementStepRow } from './entities/settlement-step.entity';
import {
  LoanStatus,
  OPEN_SETTLEMENT,
  SettlementStatus,
  SettlementStep,
} from './loans.enums';
import { daysBetween, simpleInterest } from './loans.service';

/** Who sees every settlement: the super admin and the office. */
const SEES_ALL: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
  Role.OUTPUT,
]);
/** Who sees the loan's reference: the office (not auditors) and the seller. */
const SEES_REFERENCE: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.OUTPUT,
]);
/** Being agreed, after the ledger has the first offer. */
const BARGAINING = [
  SettlementStatus.OFFERED,
  SettlementStatus.COUNTERED,
  SettlementStatus.AGREED,
];

/** What WeGro takes for a settlement, and what it leaves, in poisha. */
export interface Portion {
  /** Kilograms. */
  quantity: number;
  worth: bigint;
  commission: bigint;
  /** Owed still after the crop taken. */
  stillOwed: bigint;
  /** Worth beyond the commission and what was owed: the seller's. */
  extra: bigint;
}

/**
 * The kilograms WeGro takes for `owed` at `pricePerKg` (both in poisha)
 * with its commission at `bps` taken off their worth first: the whole
 * units of the receipt (`unitKg` kg each) it needs, rounded up, at most all
 * of `available`; then what is still owed, or over for the seller. The
 * ledger works it out the same way.
 */
export function settlementPortion(
  owed: bigint,
  pricePerKg: bigint,
  available: number,
  unitKg: number,
  bps = 0,
): Portion {
  const unitNet = pricePerKg * BigInt(unitKg) * BigInt(10_000 - bps);
  const units = (owed * 10_000n + unitNet - 1n) / unitNet;
  const quantity = Math.min(Number(units) * unitKg, available);
  const worth = BigInt(quantity) * pricePerKg;
  const commission = shareOf(worth, bps);
  const net = worth - commission;
  return {
    quantity,
    worth,
    commission,
    stillOwed: net < owed ? owed - net : 0n,
    extra: net > owed ? net - owed : 0n,
  };
}

/**
 * Loan Settlement: a seller who owes WeGro a loan chooses Loan Settlement
 * for a receipt. Output offers terms: the loan (one of the seller's running
 * WeGro loans on the exchange, or the reference of one made outside it),
 * what is owed and a price a kg (the market's last price as a guide). The
 * seller accepts, turns them down (the receipt is theirs to choose again),
 * or asks a higher price, which Output accepts or answers with new terms.
 * Output confirms what both agreed: WeGro takes the whole units the loan
 * and its commission (as on trades) need, and the rest stays the seller's,
 * For Sale. A loan on the exchange the crop covers is closed and its
 * receipt is For Sale again; one it doesn't cover keeps running. What the
 * crop is worth beyond the loan Accounts pays the seller (Settlement
 * Payouts). A seller who owes WeGro nothing gets the receipt back.
 */
@Injectable()
export class SettlementsService {
  private readonly logger = new Logger(SettlementsService.name);
  private readonly refSecret: string;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    private readonly dataSource: DataSource,
    @InjectRepository(LoanSettlement)
    private readonly settlements: Repository<LoanSettlement>,
    @InjectRepository(SettlementStepRow)
    private readonly steps: Repository<SettlementStepRow>,
    @InjectRepository(SettlementCost)
    private readonly costs: Repository<SettlementCost>,
    @InjectRepository(WarehouseReceipt)
    private readonly receipts: Repository<WarehouseReceipt>,
    @InjectRepository(WarehouseSite)
    private readonly sites: Repository<WarehouseSite>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(ProductMarket)
    private readonly markets: Repository<ProductMarket>,
    @InjectRepository(Lender) private readonly lenders: Repository<Lender>,
    @InjectRepository(Loan) private readonly loans: Repository<Loan>,
    @InjectRepository(ExchangeSetting)
    private readonly exchange: Repository<ExchangeSetting>,
    private readonly clock: ChainClock,
    private readonly crypto: IdentityCryptoService,
    private readonly tx: TransactionService,
    private readonly applier: ReceiptApplier,
    private readonly people: PeopleNames,
    private readonly search: PersonSearch,
    private readonly writer: NotificationWriter,
  ) {
    this.refSecret = config.get('PAYMENT_REF_SECRET', { infer: true });
  }

  // --- Reading ---

  /** Loan Settlement receipts held by sellers, nothing being agreed: oldest first. */
  async waiting(
    q: ListWaitingQueryDto,
  ): Promise<Paginated<SettlementWaitingDto>> {
    const qb = this.receipts.createQueryBuilder('r');
    waitingWhere(qb);
    this.searchFor(qb, 'r.owner_id', 'r.product_code', q.q);
    const [rows, total] = await qb
      .orderBy('r.issued_at', 'ASC')
      .addOrderBy('r.id', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    const [receiptOf, names] = await Promise.all([
      this.receiptDtos(rows),
      this.people.names(rows.map((r) => r.ownerId)),
    ]);
    return new Paginated(
      rows.map((r) => ({
        receipt: receiptOf.get(r.id)!,
        seller: { id: r.ownerId, fullName: names.get(r.ownerId) ?? '' },
        issuedAt: r.issuedAt ?? r.createdAt,
      })),
      total,
      q,
    );
  }

  /**
   * Settlements being agreed (waiting longest first), settled, or handed
   * back by Output or turned down by the seller (newest first).
   */
  async list(
    actor: AuthUser,
    q: ListSettlementsQueryDto,
  ): Promise<Paginated<SettlementDto>> {
    const statuses =
      q.tab === 'open'
        ? BARGAINING
        : q.tab === 'returned'
          ? [SettlementStatus.RETURNED, SettlementStatus.REJECTED]
          : [SettlementStatus.SETTLED];
    const qb = this.settlements
      .createQueryBuilder('s')
      .where('s.status IN (:...statuses)', { statuses });
    this.searchFor(
      qb,
      's.seller_id',
      '(SELECT r.product_code FROM warehouse_receipts r WHERE r.id = s.receipt_id)',
      q.q,
    );
    if (q.tab === 'open') qb.orderBy('s.step_at', 'ASC', 'NULLS LAST');
    else qb.orderBy('s.created_at', 'DESC');
    const [rows, total] = await qb
      .addOrderBy('s.id', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.dtos(actor, rows), total, q);
  }

  async one(actor: AuthUser, id: string): Promise<SettlementDto> {
    return (await this.dtos(actor, [await this.seen(actor, id)]))[0]!;
  }

  /**
   * A receipt as Output settles it: whether terms may be offered now, the
   * price guide, and what was done with it (or what it was taken by). A
   * seller sees only their own.
   */
  async forReceipt(
    actor: AuthUser,
    receiptId: string,
  ): Promise<ReceiptSettlementDto> {
    const id = receiptId.toLowerCase();
    const receipt = await this.receipts.findOneBy({ id });
    const office = SEES_ALL.has(actor.role);
    const done = receipt
      ? await this.settlements.find({
          where: [{ receiptId: id }, { takenReceiptId: id }],
          order: { createdAt: 'DESC', id: 'ASC' },
        })
      : [];
    const mine = office ? done : done.filter((s) => s.sellerId === actor.id);
    if (!receipt || (!office && receipt.ownerId !== actor.id && !mine.length)) {
      throw new NotFoundException({
        message: 'Receipt not found',
        code: ErrorCode.RECEIPT_NOT_FOUND,
      });
    }
    const byLender = await this.lenders.existsBy({ id: receipt.ownerId });
    const open = done.find(
      (s) => s.receiptId === id && OPEN_SETTLEMENT.includes(s.status),
    );
    const settleable =
      receipt.status === ReceiptStatus.ISSUED &&
      receipt.purpose === ReceiptPurpose.LOAN_SETTLEMENT &&
      !byLender &&
      !open;
    // Output names the loan and price for a first offer, or answers the
    // seller's price with new terms.
    const offering =
      office && (settleable || open?.status === SettlementStatus.COUNTERED);
    const [receiptOf, names, settlements, loans, bps] = await Promise.all([
      this.receiptDtos([receipt]),
      this.people.names(byLender ? [] : [receipt.ownerId]),
      this.dtos(actor, mine),
      offering ? this.runningLoans(receipt.ownerId) : [],
      this.commissionBps(),
    ]);
    return {
      receipt: receiptOf.get(id)!,
      seller: byLender
        ? null
        : { id: receipt.ownerId, fullName: names.get(receipt.ownerId) ?? '' },
      settleable,
      commissionBps: bps,
      guide: offering ? await this.guide(receipt) : null,
      loans,
      settlements,
    };
  }

  // --- Output ---

  /**
   * Output offers terms for a Loan Settlement receipt: the loan, what is
   * owed and a price a kg. A first offer, or new terms in answer to the
   * seller's price.
   */
  async offer(
    actor: AuthUser,
    dto: OfferSettlementDto,
  ): Promise<SettlementDto> {
    if ((dto.loanId === undefined) === (dto.loanReference === undefined)) {
      throw new BadRequestException({
        message:
          'Give either a loan on the exchange or an outside loan’s reference, not both',
        code: ErrorCode.SETTLEMENT_ONE_LOAN,
      });
    }
    const receipt = await this.ready(dto.receiptId);
    const open = await this.settlements.findOneBy({
      receiptId: receipt.id,
      status: In(OPEN_SETTLEMENT),
    });
    if (open && open.status !== SettlementStatus.COUNTERED) {
      throw this.wrongStep(open);
    }
    const loan = dto.loanId
      ? await this.runningLoan(dto.loanId, receipt.ownerId)
      : null;
    const amountOwed = takaToPoisha(dto.amountOwed);
    const pricePerKg = takaToPoisha(dto.pricePerKg);
    const ref = loan ? null : normalisePaymentRef(dto.loanReference!);
    const loanRefHash = ref ? hashPaymentRef(ref, this.refSecret) : null;
    const id = open?.id ?? randomUUID();
    const terms = {
      loanId: loan?.id ?? null,
      loanRefEnc: ref ? this.crypto.encrypt(ref, loanRefContext(id)) : null,
      loanRefHash,
    };
    const termsHash = settlementFingerprint({
      id,
      receiptId: receipt.id,
      sellerId: receipt.ownerId,
      amountOwed,
      pricePerKg,
      loanId: terms.loanId,
      loanRefHash,
    });
    // New terms in answer to the seller's price: the earlier ones, to put back if refused.
    const before = open && {
      loanId: open.loanId,
      loanRefEnc: open.loanRefEnc,
      loanRefHash: open.loanRefHash,
    };
    if (open) {
      // The loan's reference is kept here; the ledger has the rest.
      await this.settlements.update(
        { id, status: SettlementStatus.COUNTERED },
        terms,
      );
    } else {
      await this.record({
        id,
        receiptId: receipt.id,
        sellerId: receipt.ownerId,
        ...terms,
        amountOwed,
        pricePerKg,
        termsHash,
        decidedById: actor.id,
      });
    }
    let hash: string;
    try {
      hash = await this.send(actor, (c) =>
        c.offerSettlement.populateTransaction(
          uuidToBytes32(id),
          receipt.id,
          loan ? uuidToBytes32(loan.id) : ZERO_BYTES32,
          amountOwed,
          pricePerKg,
          termsHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        if (before) {
          await this.settlements.update(
            { id, status: SettlementStatus.COUNTERED },
            before,
          );
        } else {
          await this.settlements.delete({
            id,
            status: SettlementStatus.SUBMITTED,
          });
        }
      }
      throw error;
    }
    const done = await this.settlements.findOneByOrFail({ id });
    await this.tell(actor, done, receipt, [done.sellerId], {
      kind: NotificationKind.SETTLEMENT_OFFERED,
      title: `WeGro offers ৳${poishaToTaka(pricePerKg)} a kg to settle your loan`,
      params: {
        pricePerKg: poishaToTaka(pricePerKg),
        amountOwed: poishaToTaka(amountOwed),
      },
      key: `settlement:${id}:offered:${hash}`,
    });
    return this.one(actor, id);
  }

  /** Hands the receipt back to a seller who owes WeGro nothing, with the reason. */
  async returnReceipt(
    actor: AuthUser,
    dto: ReturnReceiptDto,
  ): Promise<SettlementDto> {
    const receipt = await this.ready(dto.receiptId);
    const id = randomUUID();
    const termsHash = settlementReturnFingerprint({
      id,
      receiptId: receipt.id,
      reason: dto.reason,
    });
    await this.record({
      id,
      receiptId: receipt.id,
      sellerId: receipt.ownerId,
      returnReason: dto.reason,
      termsHash,
      decidedById: actor.id,
    });
    try {
      await this.send(actor, (c) =>
        c.returnSettlement.populateTransaction(
          uuidToBytes32(id),
          receipt.id,
          termsHash,
        ),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.settlements.delete({
          id,
          status: SettlementStatus.SUBMITTED,
        });
      }
      throw error;
    }
    const done = await this.settlements.findOneByOrFail({ id });
    await this.tell(actor, done, receipt, [done.sellerId], {
      kind: NotificationKind.SETTLEMENT_RETURNED,
      title: 'Your Loan Settlement receipt was returned to you',
      params: { reason: dto.reason },
      key: `settlement:${id}:returned`,
    });
    return this.one(actor, id);
  }

  /**
   * Output confirms what both agreed: WeGro takes the whole units the loan
   * and its commission need; what is over is the seller's, paid by Accounts.
   */
  async confirm(actor: AuthUser, id: string): Promise<SettlementDto> {
    const row = await this.at(id, SettlementStatus.AGREED);
    const [receipt, bps] = await Promise.all([
      this.receipts.findOneByOrFail({ id: row.receiptId }),
      this.commissionBps(),
    ]);
    const loan = row.loanId
      ? await this.runningLoan(row.loanId, row.sellerId)
      : null;
    // What the ledger will take; it says so itself once it has.
    const portion = settlementPortion(
      row.amountOwed!,
      row.pricePerKg!,
      receipt.quantity,
      receipt.unitKg,
      bps,
    );
    // Covered, the loan closes: who closed it is kept here, as Mark Repaid does.
    const closes = loan !== null && portion.stillOwed === 0n;
    await this.settlements.update(
      { id, status: SettlementStatus.AGREED },
      { confirmedById: actor.id },
    );
    if (closes) {
      await this.loans.update(
        { id: loan.id, status: LoanStatus.ACTIVE },
        { closedById: actor.id },
      );
    }
    try {
      await this.send(actor, (c) =>
        c.confirmSettlement.populateTransaction(uuidToBytes32(id)),
      );
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.settlements.update(
          { id, status: SettlementStatus.AGREED },
          { confirmedById: null },
        );
        if (closes) {
          await this.loans.update(
            { id: loan.id, status: LoanStatus.ACTIVE },
            { closedById: null },
          );
        }
      }
      throw error;
    }
    const done = await this.settlements.findOneByOrFail({ id });
    await this.tell(actor, done, receipt, [done.sellerId], {
      kind: NotificationKind.LOAN_SETTLED,
      title: `WeGro took ${done.quantityTaken} kg to settle your loan`,
      params: {
        quantity: String(done.quantityTaken),
        amountOwed: poishaToTaka(done.amountOwed!),
        pricePerKg: poishaToTaka(done.pricePerKg!),
        stillOwed: poishaToTaka(done.stillOwed ?? 0n),
        extra: poishaToTaka(done.extra ?? 0n),
      },
      key: `settlement:${id}:settled`,
    });
    if (closes) await this.tellRepaid(loan);
    return this.one(actor, id);
  }

  // --- The seller, and Output's answer ---

  /** The seller asks a higher price than Output offered. */
  async counter(
    actor: AuthUser,
    id: string,
    dto: CounterSettlementDto,
  ): Promise<SettlementDto> {
    const row = await this.sellers(actor, id, [SettlementStatus.OFFERED]);
    const pricePerKg = takaToPoisha(dto.pricePerKg);
    if (pricePerKg <= row.pricePerKg!) {
      throw new UnprocessableEntityException({
        message: `Ask a higher price than ৳${poishaToTaka(row.pricePerKg!)} a kg`,
        code: ErrorCode.SETTLEMENT_PRICE_NOT_HIGHER,
        details: { offered: poishaToTaka(row.pricePerKg!) },
      });
    }
    const termsHash = settlementFingerprint({
      id,
      receiptId: row.receiptId,
      sellerId: row.sellerId,
      amountOwed: row.amountOwed!,
      pricePerKg,
      loanId: row.loanId,
      loanRefHash: row.loanRefHash,
    });
    const hash = await this.send(actor, (c) =>
      c.counterSettlement.populateTransaction(
        uuidToBytes32(id),
        pricePerKg,
        termsHash,
      ),
    );
    await this.tellOutput(actor, row, {
      kind: NotificationKind.SETTLEMENT_COUNTERED,
      title: `A seller asks ৳${poishaToTaka(pricePerKg)} a kg to settle their loan`,
      params: { pricePerKg: poishaToTaka(pricePerKg) },
      key: `settlement:${id}:countered:${hash}`,
    });
    return this.one(actor, id);
  }

  /** The seller accepts Output's terms, or Output the seller's price. */
  async accept(actor: AuthUser, id: string): Promise<SettlementDto> {
    const row = await this.seen(actor, id);
    const seller = row.sellerId === actor.id;
    if (!seller && !actsAs(actor.role, Role.OUTPUT)) throw notFound();
    const waiting = seller
      ? SettlementStatus.OFFERED
      : SettlementStatus.COUNTERED;
    if (row.status !== waiting) throw this.wrongStep(row);
    await this.send(actor, (c) =>
      c.acceptSettlement.populateTransaction(uuidToBytes32(id)),
    );
    const note = {
      kind: NotificationKind.SETTLEMENT_AGREED,
      title: `Settlement agreed at ৳${poishaToTaka(row.pricePerKg!)} a kg`,
      params: {
        pricePerKg: poishaToTaka(row.pricePerKg!),
        by: seller ? 'seller' : 'output',
      },
      key: `settlement:${id}:agreed`,
    };
    if (seller) await this.tellOutput(actor, row, note);
    else
      await this.tell(
        actor,
        row,
        await this.receipts.findOneByOrFail({ id: row.receiptId }),
        [row.sellerId],
        note,
      );
    return this.one(actor, id);
  }

  /** The seller turns the terms down: the receipt is theirs to choose again. */
  async reject(actor: AuthUser, id: string): Promise<SettlementDto> {
    const row = await this.sellers(actor, id, [
      SettlementStatus.OFFERED,
      SettlementStatus.COUNTERED,
    ]);
    await this.send(actor, (c) =>
      c.rejectSettlement.populateTransaction(uuidToBytes32(id)),
    );
    await this.tellOutput(actor, row, {
      kind: NotificationKind.SETTLEMENT_REJECTED,
      title: 'A seller turned down the terms to settle their loan',
      params: { pricePerKg: poishaToTaka(row.pricePerKg!) },
      key: `settlement:${id}:rejected`,
    });
    return this.one(actor, id);
  }

  // --- Internals ---

  /** A settlement the actor may see: the office's, or the seller's own. */
  private async seen(actor: AuthUser, id: string): Promise<LoanSettlement> {
    const row = await this.settlements.findOneBy({ id });
    if (!row || (!SEES_ALL.has(actor.role) && row.sellerId !== actor.id)) {
      throw notFound();
    }
    return row;
  }

  /** A settlement waiting for `status`'s step. */
  private async at(
    id: string,
    status: SettlementStatus,
  ): Promise<LoanSettlement> {
    const row = await this.settlements.findOneBy({ id });
    if (!row) throw notFound();
    if (row.status !== status) throw this.wrongStep(row);
    return row;
  }

  /** The seller's own settlement, waiting for their answer. */
  private async sellers(
    actor: AuthUser,
    id: string,
    statuses: readonly SettlementStatus[],
  ): Promise<LoanSettlement> {
    const row = await this.settlements.findOneBy({ id });
    if (!row || row.sellerId !== actor.id) throw notFound();
    if (!statuses.includes(row.status)) throw this.wrongStep(row);
    return row;
  }

  private wrongStep(row: LoanSettlement): ConflictException {
    return new ConflictException({
      message:
        row.status === SettlementStatus.SUBMITTED
          ? 'Someone is settling this receipt already'
          : 'This settlement is not waiting for that',
      code:
        row.status === SettlementStatus.SUBMITTED
          ? ErrorCode.SETTLEMENT_SENDING
          : ErrorCode.SETTLEMENT_WRONG_STEP,
      details: { status: row.status },
    });
  }

  /** WeGro's commission rate now, as the order book keeps it. */
  private async commissionBps(): Promise<number> {
    const row = await this.exchange.findOneBy({ id: 1 });
    return row?.commissionBps ?? 0;
  }

  /** One of the seller's running WeGro loans on the exchange; anything else is refused. */
  private async runningLoan(loanId: string, sellerId: string): Promise<Loan> {
    const loan = await this.loans.findOneBy({ id: loanId });
    if (
      !loan ||
      loan.status !== LoanStatus.ACTIVE ||
      loan.lenderId !== WEGRO_LENDER_ID ||
      loan.borrowerId !== sellerId
    ) {
      throw new ConflictException({
        message: "This is not a running WeGro loan of this receipt's seller",
        code: ErrorCode.SETTLEMENT_LOAN_NOT_RUNNING,
      });
    }
    return loan;
  }

  /**
   * The seller's running WeGro loans on the exchange, oldest first, each
   * with what is owed today: what the last settlement left owed, else the
   * amount lent with simple interest from the day lent.
   */
  private async runningLoans(sellerId: string): Promise<SettleableLoanDto[]> {
    const rows = await this.loans.find({
      where: {
        borrowerId: sellerId,
        lenderId: WEGRO_LENDER_ID,
        status: LoanStatus.ACTIVE,
      },
      order: { decidedAt: 'ASC', id: 'ASC' },
    });
    if (rows.length === 0) return [];
    const [receipts, paid, now] = await Promise.all([
      this.receipts.findBy({ id: In(rows.map((l) => l.receiptId)) }),
      this.settlements.find({
        where: {
          loanId: In(rows.map((l) => l.id)),
          status: SettlementStatus.SETTLED,
        },
        order: { decidedAt: 'DESC', id: 'ASC' },
      }),
      this.clock.now(),
    ]);
    const receiptOf = await this.receiptDtos(receipts);
    const today = bdDate(now);
    return rows.map((l) => {
      const last = paid.find((s) => s.loanId === l.id);
      const owed = last
        ? last.stillOwed!
        : l.amount! +
          simpleInterest(
            l.amount!,
            l.rateBps!,
            daysBetween(bdDate(l.decidedAt!), today),
          );
      return {
        id: l.id,
        receipt: receiptOf.get(l.receiptId)!,
        amount: poishaToTaka(l.amount!),
        dueOn: l.dueOn!,
        amountOwed: poishaToTaka(owed),
        partlySettled: last !== undefined,
      };
    });
  }

  /** An issued Loan Settlement receipt held by a seller; anything else may not be settled. */
  private async ready(receiptId: string): Promise<WarehouseReceipt> {
    const id = receiptId.toLowerCase();
    const receipt = await this.receipts.findOneBy({ id });
    if (!receipt) {
      throw new NotFoundException({
        message: 'Receipt not found',
        code: ErrorCode.RECEIPT_NOT_FOUND,
      });
    }
    if (
      receipt.status !== ReceiptStatus.ISSUED ||
      receipt.purpose !== ReceiptPurpose.LOAN_SETTLEMENT ||
      (await this.lenders.existsBy({ id: receipt.ownerId }))
    ) {
      throw new ConflictException({
        message:
          'Only an issued receipt a seller chose for Loan Settlement can be settled or returned',
        code: ErrorCode.SETTLEMENT_RECEIPT_NOT_READY,
        details: { status: receipt.status, purpose: receipt.purpose },
      });
    }
    return receipt;
  }

  /** Kept before it is sent; one being agreed per receipt. */
  private async record(row: Partial<LoanSettlement>): Promise<void> {
    try {
      await this.settlements.insert(this.settlements.create(row));
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === '23505'
      ) {
        throw new ConflictException({
          message: 'Someone is settling this receipt already',
          code: ErrorCode.SETTLEMENT_SENDING,
        });
      }
      throw error;
    }
  }

  /** Sends it to the loan book and applies what the ledger did; its hash. */
  private async send(
    actor: AuthUser,
    build: (c: LoanBook) => Promise<ContractTransaction>,
  ): Promise<string> {
    const result = await this.tx.send(actor.keyIndex, 'LoanBook', build);
    await this.applier.apply(result);
    return result.hash;
  }

  /** The market's price a kilogram: the last trade's, else the reference price. */
  private async guide(
    receipt: WarehouseReceipt,
  ): Promise<PriceGuideDto | null> {
    if (!receipt.productCode) return null;
    const [market, product] = await Promise.all([
      this.markets.findOneBy({ productCode: receipt.productCode }),
      this.products.findOneBy({ code: receipt.productCode }),
    ]);
    const last = market?.traded ? market.lastPrice : null;
    const price = last ?? market?.openingPrice ?? null;
    if (price === null || !product) return null;
    const unit = BigInt(product.priceUnitSize);
    return {
      pricePerKg: poishaToTaka((price + unit / 2n) / unit),
      basis: last !== null ? 'last' : 'reference',
    };
  }

  /** Those connected are told what was done; the one who did it is not. */
  private async tell(
    actor: AuthUser,
    s: LoanSettlement,
    receipt: WarehouseReceipt,
    to: string[],
    note: {
      kind: NotificationKind;
      title: string;
      params: Record<string, string>;
      key: string;
    },
  ): Promise<void> {
    const recipients = to.filter((id) => id !== actor.id);
    if (recipients.length === 0) return;
    const product = receipt.productCode
      ? await this.products.findOneBy({ code: receipt.productCode })
      : null;
    try {
      await this.writer.send(this.dataSource.manager, recipients, {
        category: NotificationCategory.OUTCOME,
        kind: note.kind,
        title: note.title,
        params: {
          product: product?.name ?? receipt.produceCode,
          productBn: product?.nameBn ?? product?.name ?? receipt.produceCode,
          kg: String(receipt.quantity),
          ...note.params,
        },
        subject: { type: 'receipt', id: s.receiptId },
        key: note.key,
      });
    } catch (error) {
      this.logger.error(
        `Notification ${note.kind} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Output is told the seller's answer (everyone in it, not the one who acted). */
  private async tellOutput(
    actor: AuthUser,
    s: LoanSettlement,
    note: Parameters<SettlementsService['tell']>[4],
  ): Promise<void> {
    const [receipt, output] = await Promise.all([
      this.receipts.findOneByOrFail({ id: s.receiptId }),
      this.writer.withRole(this.dataSource.manager, [Role.OUTPUT], [actor.id]),
    ]);
    await this.tell(actor, s, receipt, output, note);
  }

  /**
   * A loan the settlement closed: the seller hears it as Mark Repaid tells
   * it (Output, who settled it, never borrows).
   */
  private async tellRepaid(loan: Loan): Promise<void> {
    const wegro = await this.lenders.findOneBy({ id: WEGRO_LENDER_ID });
    const lender = wegro?.name ?? 'WeGro';
    try {
      await this.writer.send(this.dataSource.manager, [loan.borrowerId], {
        category: NotificationCategory.OUTCOME,
        kind: NotificationKind.LOAN_REPAID,
        title: `Loan of ৳${poishaToTaka(loan.amountAsked)} from ${lender}: repaid`,
        params: {
          lender,
          lenderBn: wegro?.nameBn ?? lender,
          amountAsked: poishaToTaka(loan.amountAsked),
        },
        subject: { type: 'loan', id: loan.id },
        key: `loan:${loan.id}:repaid`,
      });
    } catch (error) {
      this.logger.error(
        `Notification ${NotificationKind.LOAN_REPAID} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * The seller (mobile number, NID or words of the name), or words of the
   * crop's name, in either language.
   */
  private searchFor<T extends object>(
    qb: SelectQueryBuilder<T>,
    sellerCol: string,
    productExpr: string,
    q: string | undefined,
  ): void {
    const words = searchWords(q);
    if (words.length === 0) return;
    const person = this.search.condition(sellerCol, q);
    const named = words.map((w, i) => {
      qb.setParameter(`sw${i}`, wordPattern(w));
      return `EXISTS (SELECT 1 FROM products p WHERE p.code = ${productExpr}
                 AND (p.name ~* :sw${i} OR p.name_bn ~* :sw${i}))`;
    });
    qb.andWhere(
      new Brackets((b) => {
        b.where(named.join(' AND '));
        if (person) b.orWhere(person.sql, person.params);
      }),
    );
  }

  private async receiptDtos(
    rows: WarehouseReceipt[],
  ): Promise<Map<string, LoanReceiptDto>> {
    const [products, sites] = await Promise.all([
      this.products.findBy({
        code: In([...new Set(rows.map((r) => r.productCode ?? ''))]),
      }),
      this.sites.findBy({ id: In([...new Set(rows.map((r) => r.siteId))]) }),
    ]);
    const productOf = new Map(products.map((p) => [p.code, p]));
    const siteOf = new Map(sites.map((s) => [s.id, s]));
    return new Map(
      rows.map((r) => {
        const product = productOf.get(r.productCode ?? '');
        return [
          r.id,
          {
            id: r.id,
            product: {
              code: product?.code ?? r.produceCode,
              name: product?.name ?? r.produceCode,
              nameBn: product?.nameBn,
            },
            kg: r.quantity,
            unitKg: r.unitKg,
            site: siteOf.get(r.siteId)?.name ?? '',
          },
        ];
      }),
    );
  }

  private async dtos(
    actor: AuthUser,
    rows: LoanSettlement[],
  ): Promise<SettlementDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [receipts, steps, costs, bps] = await Promise.all([
      this.receipts.findBy({
        id: In([...new Set(rows.map((r) => r.receiptId))]),
      }),
      this.steps.find({
        where: { settlementId: In(ids) },
        order: { at: 'ASC', chainEventBlock: 'ASC', chainEventLog: 'ASC' },
      }),
      this.costs.findBy({ settlementId: In(ids) }),
      this.commissionBps(),
    ]);
    const [receiptOf, names] = await Promise.all([
      this.receiptDtos(receipts),
      this.people.names([
        ...rows.flatMap((r) => [
          r.sellerId,
          r.decidedById,
          r.confirmedById ?? r.sellerId,
        ]),
        ...steps.flatMap((t) => (t.byId ? [t.byId] : [])),
      ]),
    ]);
    const rowOf = new Map(receipts.map((r) => [r.id, r]));
    const person = (id: string) => ({ id, fullName: names.get(id) ?? '' });
    const taka = (v: bigint | null | undefined) =>
      v === null || v === undefined ? null : poishaToTaka(v);
    return rows.map((s) => {
      const settled = s.status === SettlementStatus.SETTLED;
      const open = OPEN_SETTLEMENT.includes(s.status);
      // While it is being agreed: what it would take at today's rate.
      const receipt = rowOf.get(s.receiptId);
      const preview =
        open && s.amountOwed !== null && s.pricePerKg !== null && receipt
          ? settlementPortion(
              s.amountOwed,
              s.pricePerKg,
              receipt.quantity,
              receipt.unitKg,
              bps,
            )
          : null;
      const figures = settled
        ? {
            quantity: s.quantityTaken!,
            worth: BigInt(s.quantityTaken!) * s.pricePerKg!,
            commission: s.commission ?? 0n,
            stillOwed: s.stillOwed ?? 0n,
            extra: s.extra ?? 0n,
          }
        : preview;
      // A return has no terms; terms turned down keep the last ones.
      const terms = s.status !== SettlementStatus.RETURNED;
      const seesRef = SEES_REFERENCE.has(actor.role) || s.sellerId === actor.id;
      const costsTotal = costs
        .filter((c) => c.settlementId === s.id)
        .reduce((sum, c) => sum + c.amount, 0n);
      const paid = !!s.paidOutAt;
      return {
        id: s.id,
        status: s.status,
        receipt: receiptOf.get(s.receiptId)!,
        seller: person(s.sellerId),
        loanReference:
          s.loanRefEnc && seesRef
            ? this.crypto.decrypt(s.loanRefEnc, loanRefContext(s.id))
            : null,
        loanId: s.loanId,
        amountOwed: terms ? taka(s.amountOwed) : null,
        pricePerKg: terms ? taka(s.pricePerKg) : null,
        quantityTaken: figures?.quantity ?? null,
        worth: taka(figures?.worth),
        commissionBps: settled ? (s.commissionBps ?? 0) : preview ? bps : null,
        commission: taka(figures?.commission),
        stillOwed: taka(figures?.stillOwed),
        extra: taka(figures?.extra),
        steps: steps
          .filter((t) => t.settlementId === s.id)
          .map((t) => ({
            step: t.step,
            side:
              t.step === SettlementStep.COUNTERED ||
              t.step === SettlementStep.REJECTED ||
              (t.step === SettlementStep.AGREED && t.byId === s.sellerId)
                ? ('seller' as const)
                : ('output' as const),
            by: t.byId ? person(t.byId) : null,
            pricePerKg: taka(t.pricePerKg),
            amountOwed: taka(t.amountOwed),
            at: t.at,
          })),
        payout:
          settled && (s.extra ?? 0n) > 0n
            ? {
                status: paid ? ('paid' as const) : ('to_pay' as const),
                finalPayable: poishaToTaka(
                  paid && s.payoutAmount !== null
                    ? s.payoutAmount
                    : s.extra! - costsTotal,
                ),
                paidOutAt: s.paidOutAt,
              }
            : null,
        takenReceiptId: s.takenReceiptId,
        reason: s.returnReason,
        decidedBy: person(s.decidedById),
        confirmedBy: s.confirmedById ? person(s.confirmedById) : null,
        decidedAt: s.decidedAt,
        createdAt: s.createdAt,
      };
    });
  }
}

const notFound = () =>
  new NotFoundException({
    message: 'This settlement could not be found',
    code: ErrorCode.SETTLEMENT_NOT_FOUND,
  });

/** Loan Settlement receipts waiting: issued, held by a seller (not a lender), nothing being agreed. */
export function waitingWhere<T extends object>(
  qb: SelectQueryBuilder<T>,
): void {
  qb.where('r.status = :issued', { issued: ReceiptStatus.ISSUED })
    .andWhere('r.purpose = :settling', {
      settling: ReceiptPurpose.LOAN_SETTLEMENT,
    })
    .andWhere('NOT EXISTS (SELECT 1 FROM lenders k WHERE k.id = r.owner_id)')
    .andWhere(
      `NOT EXISTS (SELECT 1 FROM loan_settlements s
                    WHERE s.receipt_id = r.id
                      AND s.status IN ('submitted', 'offered', 'countered', 'agreed'))`,
    );
}

/**
 * What the ledger keeps of a settlement: the loan on the exchange it paid,
 * or an outside loan's reference as its keyed hash.
 */
export function settlementFingerprint(s: {
  id: string;
  receiptId: string;
  sellerId: string;
  amountOwed: bigint;
  pricePerKg: bigint;
  loanId: string | null;
  loanRefHash: string | null;
}): string {
  return fingerprint('lending.settlement', {
    v: 1,
    settlementId: s.id,
    receiptId: s.receiptId,
    sellerId: s.sellerId,
    amountOwed: s.amountOwed.toString(),
    pricePerKg: s.pricePerKg.toString(),
    ...(s.loanId ? { loanId: s.loanId } : { loanRefHash: s.loanRefHash }),
  });
}

/** What the ledger keeps of a receipt handed back: the reason. */
export function settlementReturnFingerprint(s: {
  id: string;
  receiptId: string;
  reason: string;
}): string {
  return fingerprint('lending.settlement-return', {
    v: 1,
    settlementId: s.id,
    receiptId: s.receiptId,
    reason: s.reason,
  });
}

export const loanRefContext = (settlementId: string) =>
  `loan_settlements.loan_ref:${settlementId}`;
