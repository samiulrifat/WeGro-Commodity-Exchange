import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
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
import { Role } from '../users/roles';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { WarehouseSite } from '../warehouse/entities/warehouse-site.entity';
import { ReceiptPurpose, ReceiptStatus } from '../warehouse/warehouse.enums';
import type { LoanReceiptDto } from './dto/loans.dto';
import type {
  ListSettlementsQueryDto,
  ListWaitingQueryDto,
  PriceGuideDto,
  ReceiptSettlementDto,
  ReturnReceiptDto,
  SettleLoanDto,
  SettlementDto,
  SettleableLoanDto,
  SettlementWaitingDto,
} from './dto/settlements.dto';
import { Loan } from './entities/loan.entity';
import { LoanSettlement } from './entities/loan-settlement.entity';
import { LoanStatus, SettlementStatus } from './loans.enums';
import { daysBetween, simpleInterest } from './loans.service';

/** Who sees every settlement: the super admin and the office. */
const SEES_ALL: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
]);
/** Who sees the loan's reference: the office (not auditors) and the seller. */
const SEES_REFERENCE: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
]);
/** Crop is taken in whole units of this many kilograms, as the ledger stores it. */
export const UNIT_KG = 100;

/**
 * The kilograms WeGro takes for `owed` at `pricePerKg` (both in poisha):
 * the whole units it needs, rounded up, at most all of `available`; and what
 * is still owed after. The ledger works it out the same way.
 */
export function settlementPortion(
  owed: bigint,
  pricePerKg: bigint,
  available: number,
): { quantity: number; stillOwed: bigint } {
  const unitValue = pricePerKg * BigInt(UNIT_KG);
  const units = (owed + unitValue - 1n) / unitValue;
  const quantity = Number(units) * UNIT_KG;
  if (quantity < available) return { quantity, stillOwed: 0n };
  const worth = BigInt(available) * pricePerKg;
  return { quantity: available, stillOwed: worth < owed ? owed - worth : 0n };
}

/**
 * Loan Settlement: a seller who owes WeGro a loan chooses Loan Settlement
 * for a receipt. Accounts settles it with the crop, giving the loan (one of
 * the seller's running WeGro loans on the exchange, or the reference of one
 * made outside it), the amount owed and a price per kg (the market's last
 * price shown as a guide): WeGro takes the whole units the loan needs and
 * the rest stays the seller's, For Sale. A loan on the exchange the crop
 * covers is closed and its receipt is For Sale again; one it doesn't cover
 * keeps running. A seller who owes WeGro nothing gets the receipt back, Not
 * Chosen.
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
    @InjectRepository(WarehouseReceipt)
    private readonly receipts: Repository<WarehouseReceipt>,
    @InjectRepository(WarehouseSite)
    private readonly sites: Repository<WarehouseSite>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(ProductMarket)
    private readonly markets: Repository<ProductMarket>,
    @InjectRepository(Lender) private readonly lenders: Repository<Lender>,
    @InjectRepository(Loan) private readonly loans: Repository<Loan>,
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

  /** Loan Settlement receipts held by sellers, nothing on its way: oldest first. */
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

  /** Settlements done, newest first: those settled, or those returned. */
  async list(
    actor: AuthUser,
    q: ListSettlementsQueryDto,
  ): Promise<Paginated<SettlementDto>> {
    const qb = this.settlements
      .createQueryBuilder('s')
      .where('s.status = :status', {
        status:
          q.tab === 'returned'
            ? SettlementStatus.RETURNED
            : SettlementStatus.SETTLED,
      });
    this.searchFor(
      qb,
      's.seller_id',
      '(SELECT r.product_code FROM warehouse_receipts r WHERE r.id = s.receipt_id)',
      q.q,
    );
    const [rows, total] = await qb
      .orderBy('s.created_at', 'DESC')
      .addOrderBy('s.id', 'ASC')
      .skip(q.skip)
      .take(q.limit)
      .getManyAndCount();
    return new Paginated(await this.dtos(actor, rows), total, q);
  }

  async one(actor: AuthUser, id: string): Promise<SettlementDto> {
    const row = await this.settlements.findOneBy({ id });
    if (!row || (!SEES_ALL.has(actor.role) && row.sellerId !== actor.id)) {
      throw new NotFoundException({
        message: 'This settlement could not be found',
        code: ErrorCode.SETTLEMENT_NOT_FOUND,
      });
    }
    return (await this.dtos(actor, [row]))[0]!;
  }

  /**
   * A receipt as Accounts settles it: whether it may be settled now, the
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
    const settleable =
      receipt.status === ReceiptStatus.ISSUED &&
      receipt.purpose === ReceiptPurpose.LOAN_SETTLEMENT &&
      !byLender &&
      !done.some((s) => s.status === SettlementStatus.SUBMITTED);
    const [receiptOf, names, settlements, loans] = await Promise.all([
      this.receiptDtos([receipt]),
      this.people.names(byLender ? [] : [receipt.ownerId]),
      this.dtos(actor, mine),
      settleable && office ? this.runningLoans(receipt.ownerId) : [],
    ]);
    return {
      receipt: receiptOf.get(id)!,
      seller: byLender
        ? null
        : { id: receipt.ownerId, fullName: names.get(receipt.ownerId) ?? '' },
      settleable,
      guide: settleable && office ? await this.guide(receipt) : null,
      loans,
      settlements,
    };
  }

  // --- Accounts ---

  /**
   * Settles the seller's WeGro loan with the crop the loan needs: one of
   * their running loans on the exchange, or one made outside it.
   */
  async settle(actor: AuthUser, dto: SettleLoanDto): Promise<SettlementDto> {
    if ((dto.loanId === undefined) === (dto.loanReference === undefined)) {
      throw new BadRequestException({
        message:
          'Give either a loan on the exchange or an outside loan’s reference, not both',
        code: ErrorCode.SETTLEMENT_ONE_LOAN,
      });
    }
    const receipt = await this.ready(dto.receiptId);
    const loan = dto.loanId
      ? await this.runningLoan(dto.loanId, receipt.ownerId)
      : null;
    const amountOwed = takaToPoisha(dto.amountOwed);
    const pricePerKg = takaToPoisha(dto.pricePerKg);
    const ref = loan ? null : normalisePaymentRef(dto.loanReference!);
    const loanRefHash = ref ? hashPaymentRef(ref, this.refSecret) : null;
    const id = randomUUID();
    const termsHash = settlementFingerprint({
      id,
      receiptId: receipt.id,
      sellerId: receipt.ownerId,
      amountOwed,
      pricePerKg,
      loanId: loan?.id ?? null,
      loanRefHash,
    });
    // What the ledger will take; it says so itself once it has.
    const { quantity, stillOwed } = settlementPortion(
      amountOwed,
      pricePerKg,
      receipt.quantity,
    );
    await this.record({
      id,
      receiptId: receipt.id,
      sellerId: receipt.ownerId,
      loanId: loan?.id ?? null,
      loanRefEnc: ref ? this.crypto.encrypt(ref, loanRefContext(id)) : null,
      loanRefHash,
      amountOwed,
      pricePerKg,
      quantityTaken: quantity,
      stillOwed,
      termsHash,
      decidedById: actor.id,
    });
    // Covered, the loan closes: who closed it is kept here, as Mark Repaid does.
    const closes = loan !== null && stillOwed === 0n;
    if (closes) {
      await this.loans.update(
        { id: loan.id, status: LoanStatus.ACTIVE },
        { closedById: actor.id },
      );
    }
    try {
      await this.sendOrForget(actor, id, (c) =>
        c.settleWithCrop.populateTransaction(
          uuidToBytes32(id),
          receipt.id,
          loan ? uuidToBytes32(loan.id) : ZERO_BYTES32,
          amountOwed,
          pricePerKg,
          termsHash,
        ),
      );
    } catch (error) {
      if (closes && error instanceof ContractRevertException) {
        await this.loans.update(
          { id: loan.id, status: LoanStatus.ACTIVE },
          { closedById: null },
        );
      }
      throw error;
    }
    const done = await this.settlements.findOneByOrFail({ id });
    await this.tell(actor, done, receipt, NotificationKind.LOAN_SETTLED, {
      quantity: String(done.quantityTaken),
      amountOwed: poishaToTaka(amountOwed),
      pricePerKg: poishaToTaka(pricePerKg),
      stillOwed: poishaToTaka(done.stillOwed ?? 0n),
    });
    if (closes) await this.tellRepaid(loan);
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
    await this.sendOrForget(actor, id, (c) =>
      c.returnSettlement.populateTransaction(
        uuidToBytes32(id),
        receipt.id,
        termsHash,
      ),
    );
    const done = await this.settlements.findOneByOrFail({ id });
    await this.tell(
      actor,
      done,
      receipt,
      NotificationKind.SETTLEMENT_RETURNED,
      {
        reason: dto.reason,
      },
    );
    return this.one(actor, id);
  }

  // --- Internals ---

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

  /** Kept before it is sent; one on its way per receipt. */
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

  /** Sends it; refused by the ledger, it is forgotten here too. */
  private async sendOrForget(
    actor: AuthUser,
    id: string,
    build: (c: LoanBook) => Promise<ContractTransaction>,
  ): Promise<void> {
    try {
      const result = await this.tx.send(actor.keyIndex, 'LoanBook', build);
      await this.applier.apply(result);
    } catch (error) {
      if (error instanceof ContractRevertException) {
        await this.settlements.delete({
          id,
          status: SettlementStatus.SUBMITTED,
        });
      }
      throw error;
    }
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

  /** The seller is told what was done; the one in Accounts who did it is not. */
  private async tell(
    actor: AuthUser,
    s: LoanSettlement,
    receipt: WarehouseReceipt,
    kind: NotificationKind,
    params: Record<string, string>,
  ): Promise<void> {
    if (s.sellerId === actor.id) return;
    const product = receipt.productCode
      ? await this.products.findOneBy({ code: receipt.productCode })
      : null;
    const settled = kind === NotificationKind.LOAN_SETTLED;
    try {
      await this.writer.send(this.dataSource.manager, [s.sellerId], {
        category: NotificationCategory.OUTCOME,
        kind,
        title: settled
          ? `WeGro took ${params.quantity} kg to settle your loan`
          : 'Your Loan Settlement receipt was returned to you',
        params: {
          product: product?.name ?? receipt.produceCode,
          productBn: product?.nameBn ?? product?.name ?? receipt.produceCode,
          ...params,
        },
        subject: { type: 'receipt', id: receipt.id },
        key: `settlement:${s.id}:${settled ? 'settled' : 'returned'}`,
      });
    } catch (error) {
      this.logger.error(
        `Notification ${kind} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * A loan the settlement closed: the seller hears it as Mark Repaid tells
   * it (Accounts, who settled it, never borrows).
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
    const receipts = await this.receipts.findBy({
      id: In([...new Set(rows.map((r) => r.receiptId))]),
    });
    const [receiptOf, names] = await Promise.all([
      this.receiptDtos(receipts),
      this.people.names(rows.flatMap((r) => [r.sellerId, r.decidedById])),
    ]);
    const person = (id: string) => ({ id, fullName: names.get(id) ?? '' });
    return rows.map((s) => {
      // A return has no figures, whether or not the ledger has it yet.
      const settled =
        s.amountOwed !== null && s.status !== SettlementStatus.RETURNED;
      const seesRef = SEES_REFERENCE.has(actor.role) || s.sellerId === actor.id;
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
        amountOwed: settled ? poishaToTaka(s.amountOwed!) : null,
        pricePerKg: settled ? poishaToTaka(s.pricePerKg!) : null,
        quantityTaken: settled ? s.quantityTaken : null,
        worth: settled
          ? poishaToTaka(BigInt(s.quantityTaken!) * s.pricePerKg!)
          : null,
        stillOwed: settled ? poishaToTaka(s.stillOwed!) : null,
        takenReceiptId: s.takenReceiptId,
        reason: s.returnReason,
        decidedBy: person(s.decidedById),
        decidedAt: s.decidedAt,
        createdAt: s.createdAt,
      };
    });
  }
}

/** Loan Settlement receipts waiting: issued, held by a seller (not a lender), nothing on its way. */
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
                    WHERE s.receipt_id = r.id AND s.status = 'submitted')`,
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
