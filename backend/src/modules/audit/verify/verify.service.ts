import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, type EntityTarget, type ObjectLiteral } from 'typeorm';
import { ContractsRegistry } from '../../../blockchain/contracts.registry';
import {
  codeToBytes32,
  uuidToBytes32,
  ZERO_BYTES32,
} from '../../../blockchain/utils/ids';
import { ErrorCode } from '../../../common/errors/error-code';
import type { ProductRegistry } from '../../../blockchain/generated';
import { CODE_PATTERN } from '../../catalog/catalog.enums';
import { Product } from '../../products/entities/product.entity';
import { ProductStatus } from '../../products/product.enums';
import { productFingerprint } from '../../products/products.service';
import { ParticipantsService } from '../../participants/participants.service';
import { QualityCheck } from '../../warehouse/entities/quality-check.entity';
import { WarehouseReceipt } from '../../warehouse/entities/warehouse-receipt.entity';
import { qcFingerprint } from '../../warehouse/quality-checks.service';
import { PURPOSE_ORDER } from '../../warehouse/warehouse.enums';
import { WarehouseSite } from '../../warehouse/entities/warehouse-site.entity';
import {
  intakeFingerprint,
  siteFingerprint,
} from '../../warehouse/warehouse.service';
import { Order } from '../../orders/entities/order.entity';
import { Trade } from '../../orders/entities/trade.entity';
import { Release } from '../../releases/entities/release.entity';
import { Lender } from '../../lenders/entities/lender.entity';
import { lenderHash } from '../../lenders/lenders.service';
import { LoanSettlement } from '../../loans/entities/loan-settlement.entity';
import { Loan } from '../../loans/entities/loan.entity';
import {
  LoanStatus,
  OPEN_LOAN,
  SettlementStatus,
} from '../../loans/loans.enums';
import { WEGRO_LENDER_ID } from '../../lenders/entities/lender.entity';
import {
  applicationFingerprint,
  loanTermsFingerprint,
  recommendationFingerprint,
} from '../../loans/loans.service';
import {
  settlementFingerprint,
  settlementReturnFingerprint,
} from '../../loans/settlements.service';
import { bdDayEnd } from '../../../common/time/bd-dates';
import { User } from '../../users/entities/user.entity';
import { CHAIN_RELEASE_STATUS } from '../../releases/releases.enums';
import {
  collectorFingerprint,
  handoverFingerprint,
} from '../../releases/releases.service';
import { IdentityCryptoService } from '../../../common/crypto/identity-crypto.service';
import { CHAIN_SIDE } from '../../orders/orders.enums';

/** A record checked against the ledger. */
export interface Verification {
  onLedger: boolean;
  /** What differs; empty when the database and the ledger agree. */
  mismatches: string[];
}

/** Chain enum index -> database status name, for the ledgers' status enums. */
/** WarehouseReceipt.QcStatus, as QCs name them. */
const QC_STATUS = ['none', 'issued', 'used', 'withdrawn'];

const RECEIPT_STATUS = ['none', 'issued', 'collected', 'sold_out'];
/** LoanBook's LoanStatus, in the contract's order. */
const LOAN_STATUS = [
  'none',
  'applied',
  'withdrawn',
  'declined',
  'active',
  'repaid',
  'defaulted',
  'recorded',
  'recommended',
  'accepted',
];
/** LoanBook's SettlementStatus, in the contract's order. */
const SETTLEMENT_STATUS = [
  'none',
  'settled',
  'returned',
  'offered',
  'countered',
  'agreed',
];
/** OrderBook's TradeStatus, in the contract's order. */
const TRADE_STATUS = ['none', 'awaiting_payment', 'paid', 'expired'];

const ORDER_STATUS = [
  'none',
  'open',
  'filled',
  'cancelled',
  'expired',
  'stopped',
];

export const VERIFY_TYPES = [
  'participant',
  'warehouse-site',
  'receipt',
  'quality-check',
  'product',
  'order',
  'trade',
  'release',
  'lender',
  'loan',
  'settlement',
] as const;
export type VerifyType = (typeof VERIFY_TYPES)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BYTES32 = /^0x[0-9a-f]{64}$/i;

/**
 * Checks one record against the ledger: its fingerprint is recomputed from
 * the database and compared with what the
 * ledger holds, along with the figures and status the ledger keeps. Each
 * check is a handful of reads, so a sweep over everything is linear.
 */
@Injectable()
export class VerifyService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly contracts: ContractsRegistry,
    private readonly participants: ParticipantsService,
    private readonly crypto: IdentityCryptoService,
  ) {}

  /** 404 when the id cannot be such a record or no such record exists. */
  async verify(type: VerifyType, id: string): Promise<Verification> {
    switch (type) {
      case 'participant': {
        const r = await this.participants.integrity(uuid(id));
        return result(r.mismatches);
      }
      case 'warehouse-site':
        return this.site(uuid(id));
      case 'receipt':
        return this.receipt(bytes32(id));
      case 'quality-check':
        return this.qualityCheck(bytes32(id));
      case 'product':
        return this.product(code(id));
      case 'order':
        return this.order(uuid(id));
      case 'trade':
        return this.trade(tradeNumber(id));
      case 'release':
        return this.release(uuid(id));
      case 'lender':
        return this.lender(uuid(id));
      case 'loan':
        return this.loan(uuid(id));
      case 'settlement':
        return this.settlement(uuid(id));
    }
  }

  // --- Lending ---

  /** A lender: its fingerprint, whether it lends, and where its staff work. */
  private async lender(id: string): Promise<Verification> {
    const l = await this.row(Lender, { id });
    const book = this.c('LoanBook');
    const c = await book.getLender(uuidToBytes32(id));
    if (c.addedAt === 0n) return missing();
    const m = new Mismatches();
    m.fingerprint(lenderHash(l), l.detailsHash, c.detailsHash);
    m.check('active', l.active, c.active);
    const staff = await this.dataSource
      .getRepository(User)
      .find({ where: { lenderId: id }, select: { id: true } });
    const placed = await Promise.all(
      staff.map((s) => book.lenderOf(uuidToBytes32(s.id))),
    );
    m.check(
      'staff',
      true,
      placed.every((p) => p.toLowerCase() === uuidToBytes32(id).toLowerCase()),
    );
    return m.done();
  }

  /**
   * A loan: what was applied for and the terms (fingerprints), the figures
   * and status the ledger keeps, and that the receipt is held while it is open.
   */
  private async loan(id: string): Promise<Verification> {
    const l = await this.row(Loan, { id });
    const c = await this.c('LoanBook').getLoan(uuidToBytes32(id));
    if (Number(c.status) === 0) return missing();
    const m = new Mismatches();
    m.fingerprint(applicationFingerprint(l), l.detailsHash, c.detailsHash);
    m.check('status', l.status, LOAN_STATUS[Number(c.status)]);
    m.check('receiptId', l.receiptId, c.receiptId);
    m.check('borrower', uuidToBytes32(l.borrowerId), c.borrower);
    m.check('lenderId', uuidToBytes32(l.lenderId), c.lenderId);
    if (l.termsHash) {
      // WeGro's are CRM's terms, the payment reference on its own.
      const wegro = l.lenderId === WEGRO_LENDER_ID;
      m.fingerprint(
        wegro
          ? recommendationFingerprint({
              id: l.id,
              amount: l.amount ?? 0n,
              rateBps: l.rateBps,
              dueOn: l.dueOn ?? '',
            })
          : loanTermsFingerprint(l, l.paymentRefHash ?? ''),
        l.termsHash,
        c.termsHash,
        'terms',
      );
      if (wegro && l.status === LoanStatus.ACTIVE) {
        m.check('payment', l.paymentRefHash ?? '', c.paymentHash);
      }
      m.check('amount', l.amount ?? 0n, c.amount);
      m.check('rateBps', BigInt(l.rateBps ?? 0), c.rateBps);
      m.check('dueAt', BigInt(l.dueOn ? bdDayEnd(l.dueOn) : 0), c.dueAt);
    }
    m.check('asked', l.amountAsked, c.asked);
    const open = OPEN_LOAN.includes(l.status);
    m.check(
      'pledged',
      open,
      await this.c('WarehouseReceipt').pledged(l.receiptId),
    );
    return m.done();
  }

  /** A Loan Settlement: its fingerprint, and what the ledger took and left owed. */
  private async settlement(id: string): Promise<Verification> {
    const s = await this.row(LoanSettlement, { id });
    const c = await this.c('LoanBook').getSettlement(uuidToBytes32(id));
    if (Number(c.status) === 0) return missing();
    const m = new Mismatches();
    const returned = s.status === SettlementStatus.RETURNED;
    m.fingerprint(
      returned
        ? settlementReturnFingerprint({
            id: s.id,
            receiptId: s.receiptId,
            reason: s.returnReason ?? '',
          })
        : settlementFingerprint({
            id: s.id,
            receiptId: s.receiptId,
            sellerId: s.sellerId,
            amountOwed: s.amountOwed ?? 0n,
            pricePerKg: s.pricePerKg ?? 0n,
            loanId: s.loanId,
            loanRefHash: s.loanRefHash,
          }),
      s.termsHash,
      c.termsHash,
    );
    // Turned down by the seller is returned on the ledger.
    m.check(
      'status',
      s.status === SettlementStatus.REJECTED ? 'returned' : s.status,
      SETTLEMENT_STATUS[Number(c.status)],
    );
    m.check('receiptId', s.receiptId, c.receiptId);
    m.check('seller', uuidToBytes32(s.sellerId), c.seller);
    m.check(
      'loanId',
      s.loanId ? uuidToBytes32(s.loanId) : ZERO_BYTES32,
      c.loanId,
    );
    if (!returned) {
      m.check('owed', s.amountOwed ?? 0n, c.owed);
      m.check('pricePerKg', s.pricePerKg ?? 0n, c.pricePerKg);
    }
    // What confirming it worked out, and the payout of what was over.
    if (s.status === SettlementStatus.SETTLED) {
      m.check('quantityTaken', BigInt(s.quantityTaken ?? 0), c.quantityTaken);
      m.check('stillOwed', s.stillOwed ?? 0n, c.stillOwed);
      m.check('takenReceiptId', s.takenReceiptId, c.takenReceiptId);
      m.check('commission', s.commission ?? 0n, c.commission);
      m.check('extra', s.extra ?? 0n, c.extra);
      m.check('payoutHash', s.payoutHash ?? ZERO_BYTES32, c.payoutHash);
    }
    return m.done();
  }

  // --- Catalog ---

  private async product(id: string): Promise<Verification> {
    const p = await this.row(Product, { code: id });
    let c: Awaited<ReturnType<ProductRegistry['getProduct']>>;
    try {
      c = await this.c('ProductRegistry').getProduct(codeToBytes32(id));
    } catch (error) {
      if (
        (error as { revert?: { name?: string } }).revert?.name ===
        'ProductNotFound'
      )
        return missing();
      throw error;
    }
    const [product, terms] = c;
    const m = new Mismatches();
    m.fingerprint(productFingerprint(p), p.detailsHash, product.detailsHash);
    m.check('produceCode', codeToBytes32(p.produceCode), product.produceCode);
    m.check('siteId', uuidToBytes32(p.siteId), product.siteId);
    m.check('version', BigInt(p.version), product.version);
    m.check('lotSize', BigInt(p.lotSize), terms.lotSize);
    m.check('priceUnitSize', BigInt(p.priceUnitSize), terms.priceUnitSize);
    m.check('tick', BigInt(p.tickPoisha), terms.tick);
    m.check('priceLimitBps', BigInt(p.priceLimitBps), terms.priceLimitBps);
    m.check('active', p.status === ProductStatus.ACTIVE, terms.active);
    return m.done();
  }

  // --- Warehouse ---

  private async site(id: string): Promise<Verification> {
    const s = await this.row(WarehouseSite, { id });
    const ledger = await this.c('WarehouseReceipt').siteDetails(
      uuidToBytes32(id),
    );
    if (ledger === ZERO_BYTES32) return missing();
    const m = new Mismatches();
    m.fingerprint(siteFingerprint(s), s.detailsHash, ledger);
    return m.done();
  }

  private async receipt(id: string): Promise<Verification> {
    const r = await this.row(WarehouseReceipt, { id });
    const c = await this.c('WarehouseReceipt').getReceipt(id);
    if (Number(c.status) === 0) return missing();
    const m = new Mismatches();
    // A part moved to a new holder carries its original receipt's intake record.
    let intake = r;
    while (intake.parentId) {
      intake = await this.row(WarehouseReceipt, { id: intake.parentId });
    }
    // Deposited by the seller on its QC, whoever holds it now (a lender may, on default).
    const qc = intake.qualityCheckId
      ? await this.dataSource
          .getRepository(QualityCheck)
          .findOneBy({ id: intake.qualityCheckId })
      : null;
    m.fingerprint(
      intakeFingerprint(intake, qc?.sellerId ?? intake.ownerId),
      r.detailsHash,
      c.detailsHash,
    );
    m.check('status', r.status, RECEIPT_STATUS[Number(c.status)]);
    m.check('quantity', BigInt(r.quantity), c.quantity);
    m.check(
      'unitKg',
      BigInt(r.unitKg),
      await this.c('WarehouseReceipt').unitSizeOf(id),
    );
    m.check('owner', uuidToBytes32(r.ownerId), c.owner);
    m.check('siteId', uuidToBytes32(r.siteId), c.siteId);
    m.check('parentId', r.parentId ?? ZERO_BYTES32, c.parentId);
    m.check(
      'productId',
      r.productCode ? codeToBytes32(r.productCode) : ZERO_BYTES32,
      c.productId,
    );
    m.check(
      'purpose',
      r.purpose,
      PURPOSE_ORDER[Number(await this.c('WarehouseReceipt').purposeOf(id))],
    );
    return m.done();
  }

  /** A QC: the check's fingerprint, whose, what, how much, where it stands. */
  private async qualityCheck(id: string): Promise<Verification> {
    const q = await this.row(QualityCheck, { id });
    const c = await this.c('WarehouseReceipt').getQualityCheck(id);
    if (Number(c.status) === 0) return missing();
    const m = new Mismatches();
    m.fingerprint(qcFingerprint(q), q.detailsHash, c.detailsHash);
    m.check('status', q.status, QC_STATUS[Number(c.status)]);
    m.check('quantity', BigInt(q.quantity), c.quantity);
    m.check('unitKg', BigInt(q.unitKg), c.unitSize);
    m.check('owner', uuidToBytes32(q.sellerId), c.owner);
    m.check('siteId', uuidToBytes32(q.siteId), c.siteId);
    m.check('productId', codeToBytes32(q.productCode), c.productId);
    m.check('inspectorId', uuidToBytes32(q.inspectorId), c.inspectorId);
    m.check('receiptId', q.receiptId ?? ZERO_BYTES32, c.receiptId);
    return m.done();
  }

  // --- Orders ---

  /** An order in the book: whose, what, its terms, what is left, where it stands. */
  private async order(id: string): Promise<Verification> {
    const o = await this.row(Order, { id });
    const c = await this.c('OrderBook').getOrder(uuidToBytes32(id));
    if (Number(c.status) === 0) return missing();
    const m = new Mismatches();
    m.check('participantId', uuidToBytes32(o.participantId), c.owner);
    m.check('productCode', codeToBytes32(o.productCode), c.productId);
    m.check('side', CHAIN_SIDE[o.side], Number(c.side));
    m.check('receiptId', o.receiptId ?? ZERO_BYTES32, c.receiptId);
    m.check('price', o.price, c.price);
    m.check('quantity', BigInt(o.quantity), c.quantity);
    m.check('remaining', BigInt(o.remaining), c.remaining);
    m.check('minQuantity', BigInt(o.minQuantity), c.minQuantity);
    m.check('expiresAt', BigInt(o.expiresAt.getTime() / 1000), c.expiresAt);
    m.check('status', o.status, ORDER_STATUS[Number(c.status)]);
    return m.done();
  }

  /** A trade: who, what, its payment's deadline and reference, where it stands. */
  private async trade(id: number): Promise<Verification> {
    const t = await this.row(Trade, { id });
    const c = await this.c('OrderBook').getTrade(id);
    if (Number(c.status) === 0) return missing();
    const m = new Mismatches();
    m.check('productCode', codeToBytes32(t.productCode), c.productId);
    m.check('buyerId', uuidToBytes32(t.buyerId), c.buyer);
    m.check('sellerId', uuidToBytes32(t.sellerId), c.seller);
    m.check('receiptId', t.receiptId, c.receiptId);
    m.check('newReceiptId', t.newReceiptId ?? ZERO_BYTES32, c.newReceiptId);
    m.check(
      'paymentRefHash',
      t.status === 'paid' ? t.paymentRefHash : ZERO_BYTES32,
      c.paymentRefHash,
    );
    m.check('quantity', BigInt(t.quantity), c.quantity);
    m.check('price', t.price, c.price);
    m.check('total', t.total, c.total);
    m.check('dueAt', BigInt(t.dueAt.getTime() / 1000), c.dueAt);
    m.check('status', t.status, TRADE_STATUS[Number(c.status)]);
    return m.done();
  }

  // --- Collection ---

  /** A request to collect crop: whose, what, who collects, the hand-over, where it stands. */
  private async release(id: string): Promise<Verification> {
    const r = await this.row(Release, { id });
    const c = await this.c('WarehouseReceipt').getRelease(uuidToBytes32(id));
    if (Number(c.status) === 0) return missing();
    const m = new Mismatches();
    const open = (column: string, value: string | null) =>
      value && this.crypto.decrypt(value, `releases.${column}:${id}`);
    const name = open('collectorName', r.collectorNameEnc);
    const phone = open('collectorPhone', r.collectorPhoneEnc);
    m.fingerprint(
      collectorFingerprint(id, name && phone ? { name, phone } : null),
      r.collectorHash,
      c.collectorHash,
      'collector',
    );
    m.fingerprint(
      r.handoverNotes === null
        ? ZERO_BYTES32
        : handoverFingerprint(id, r.handoverNotes),
      r.handoverHash ?? ZERO_BYTES32,
      c.handoverHash,
      'handover',
    );
    m.check('receiptId', r.receiptId, c.receiptId);
    m.check('holder', uuidToBytes32(r.holderId), c.holder);
    m.check('quantity', BigInt(r.quantity), c.quantity);
    m.check('handedOver', BigInt(r.handedOver ?? 0), c.handedOver);
    m.check(
      'operatorId',
      r.operatorId ? uuidToBytes32(r.operatorId) : ZERO_BYTES32,
      c.operatorId,
    );
    m.check('status', r.status, CHAIN_RELEASE_STATUS[Number(c.status)]);
    return m.done();
  }

  // --- Helpers ---

  private c<N extends Parameters<ContractsRegistry['get']>[0]>(name: N) {
    return this.contracts.get(name);
  }

  private async row<T extends ObjectLiteral>(
    entity: EntityTarget<T>,
    where: Partial<T>,
  ): Promise<T> {
    const row = await this.dataSource
      .getRepository(entity)
      .findOneBy(where as never);
    if (!row)
      throw new NotFoundException({
        message: 'Record not found',
        code: ErrorCode.RECORD_NOT_FOUND,
      });
    return row;
  }
}

/** Collects what differs between the database and the ledger. */
export class Mismatches {
  private readonly found: string[] = [];

  check(name: string, database: unknown, ledger: unknown): void {
    if (normal(database) !== normal(ledger)) this.found.push(name);
  }

  /** Recomputed, stored and on the ledger must all be the same fingerprint. */
  fingerprint(
    computed: string,
    stored: string | null,
    ledger: string,
    name = 'fingerprint',
  ): void {
    if (normal(computed) !== normal(ledger)) this.found.push(name);
    else if (normal(stored) !== normal(ledger))
      this.found.push(`${name}Stored`);
  }

  done(): Verification {
    return { onLedger: true, mismatches: this.found };
  }
}

function normal(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return v.trim().toLowerCase();
  if (typeof v === 'bigint' || typeof v === 'number' || typeof v === 'boolean')
    return String(v);
  return JSON.stringify(v);
}

const missing = (): Verification => ({
  onLedger: false,
  mismatches: ['notOnLedger'],
});

function result(mismatches: string[]): Verification {
  return {
    onLedger: !mismatches.some((x) => /^not(OnLedger|Published)$/.test(x)),
    mismatches,
  };
}

function uuid(id: string): string {
  if (!UUID.test(id))
    throw new NotFoundException({
      message: 'Record not found',
      code: ErrorCode.RECORD_NOT_FOUND,
    });
  return id.toLowerCase();
}

/** A trade's number: the ledger's, from 1. */
function tradeNumber(id: string): number {
  if (!/^[1-9]\d{0,9}$/.test(id))
    throw new NotFoundException({
      message: 'Record not found',
      code: ErrorCode.RECORD_NOT_FOUND,
    });
  return Number(id);
}

function code(id: string): string {
  if (!CODE_PATTERN.test(id))
    throw new NotFoundException({
      message: 'Record not found',
      code: ErrorCode.RECORD_NOT_FOUND,
    });
  return id;
}

function bytes32(id: string): string {
  if (!BYTES32.test(id))
    throw new NotFoundException({
      message: 'Record not found',
      code: ErrorCode.RECORD_NOT_FOUND,
    });
  return id.toLowerCase();
}
