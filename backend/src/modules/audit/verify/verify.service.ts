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
import { Photo } from '../../photos/entities/photo.entity';
import { photoHash, PhotosService } from '../../photos/photos.service';
import { BuyerRequest } from '../../trade/entities/buyer-request.entity';
import { Delivery } from '../../trade/entities/delivery.entity';
import { Listing } from '../../trade/entities/listing.entity';
import { ListingDetails } from '../../trade/entities/listing-details.entity';
import { Offer } from '../../trade/entities/offer.entity';
import {
  deliveryFingerprint,
  listingFingerprint,
} from '../../trade/trade.service';
import { DeliverySide, RequestStatus } from '../../trade/trade.enums';
import { WarehouseReceipt } from '../../warehouse/entities/warehouse-receipt.entity';
import { WarehouseSite } from '../../warehouse/entities/warehouse-site.entity';
import {
  intakeFingerprint,
  siteFingerprint,
} from '../../warehouse/warehouse.service';
import { PayIn } from '../../cash/entities/pay-in.entity';
import { Withdrawal } from '../../cash/entities/withdrawal.entity';
import { Order } from '../../orders/entities/order.entity';
import { CHAIN_SIDE } from '../../orders/orders.enums';

/** A record checked against the ledger. */
export interface Verification {
  onLedger: boolean;
  /** What differs; empty when the database and the ledger agree. */
  mismatches: string[];
}

/** Chain enum index -> database status name, for the ledgers' status enums. */
const LISTING_STATUS = [
  'none',
  'open',
  'cancelled',
  'sold_out',
  'pending',
  'rejected',
];
const OFFER_STATUS = [
  'none',
  'pending',
  'withdrawn',
  'rejected',
  'approved',
  'cancelled',
  'paid',
  'delivered',
  'expired',
  'seller_paid',
];
/** WarehouseReceipt.IntakeStatus; a confirmed intake is checked as its receipt. */
const INTAKE_STATUS = ['none', 'pending', 'issued', 'rejected'];

/** CashLedger.WithdrawalStatus, as withdrawals name them. */
const WITHDRAWAL_STATUS = [
  'none',
  'requested',
  'paid',
  'confirmed',
  'refused',
  'cancelled',
];

/** CashLedger.DepositStatus, as pay-ins name them. */
const DEPOSIT_STATUS = ['none', 'recorded', 'approved', 'rejected'];

const RECEIPT_STATUS = [
  'none',
  'issued',
  'listed',
  'sold',
  'collected',
  'sold_out',
];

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
  'listing',
  'offer',
  'buyer-request',
  'product',
  'pay-in',
  'withdrawal',
  'order',
] as const;
export type VerifyType = (typeof VERIFY_TYPES)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMBER = /^\d{1,15}$/;
const BYTES32 = /^0x[0-9a-f]{64}$/i;

/**
 * Checks one record against the ledger: its fingerprint is recomputed from
 * the database (photos from the files on disk) and compared with what the
 * ledger holds, along with the figures and status the ledger keeps. Each
 * check is a handful of reads, so a sweep over everything is linear.
 */
@Injectable()
export class VerifyService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly contracts: ContractsRegistry,
    private readonly photos: PhotosService,
    private readonly participants: ParticipantsService,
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
      case 'listing':
        return this.listing(num(id));
      case 'offer':
        return this.offer(num(id));
      case 'buyer-request':
        return this.request(num(id));
      case 'product':
        return this.product(code(id));
      case 'pay-in':
        return this.payIn(uuid(id));
      case 'withdrawal':
        return this.withdrawal(uuid(id));
      case 'order':
        return this.order(uuid(id));
    }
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
    if (Number(c.status) === 0) return this.intake(r);
    const m = new Mismatches();
    // A part split off for a buyer carries its original receipt's intake record.
    let intake = r;
    while (intake.parentId) {
      intake = await this.row(WarehouseReceipt, { id: intake.parentId });
    }
    m.fingerprint(intakeFingerprint(intake), r.detailsHash, c.detailsHash);
    m.check('status', r.status, RECEIPT_STATUS[Number(c.status)]);
    m.check('quantity', BigInt(r.quantity), c.quantity);
    m.check('owner', uuidToBytes32(r.ownerId), c.owner);
    m.check('siteId', uuidToBytes32(r.siteId), c.siteId);
    m.check('parentId', r.parentId ?? ZERO_BYTES32, c.parentId);
    m.check(
      'productId',
      r.productCode ? codeToBytes32(r.productCode) : ZERO_BYTES32,
      c.productId,
    );
    return m.done();
  }

  /** An intake not (or never to be) issued: pending, or rejected. */
  private async intake(r: WarehouseReceipt): Promise<Verification> {
    const i = await this.c('WarehouseReceipt').getIntake(r.id);
    if (Number(i.status) === 0) return missing();
    const m = new Mismatches();
    m.fingerprint(intakeFingerprint(r), r.detailsHash, i.detailsHash);
    m.check('status', r.status, INTAKE_STATUS[Number(i.status)]);
    m.check('quantity', BigInt(r.originalQuantity), i.quantity);
    m.check('owner', uuidToBytes32(r.ownerId), i.owner);
    m.check('siteId', uuidToBytes32(r.siteId), i.siteId);
    m.check(
      'productId',
      r.productCode ? codeToBytes32(r.productCode) : ZERO_BYTES32,
      i.productId,
    );
    return m.done();
  }

  // --- Marketplace ---

  private async listing(id: number): Promise<Verification> {
    const l = await this.row(Listing, { id });
    const c = await this.c('TradeLedger').getListing(id);
    if (Number(c.status) === 0) return missing();
    const m = new Mismatches();
    m.check('status', l.status, LISTING_STATUS[Number(c.status)]);
    m.check('receiptId', l.receiptId ?? ZERO_BYTES32, c.receiptId);
    m.check('seller', uuidToBytes32(l.sellerId), c.seller);
    if (l.receiptId === null) {
      // An external seller's listing: what they wrote.
      const d = l.detailsId
        ? await this.dataSource
            .getRepository(ListingDetails)
            .findOneBy({ id: l.detailsId })
        : null;
      m.fingerprint(
        d ? listingFingerprint(d) : ZERO_BYTES32,
        d?.detailsHash ?? ZERO_BYTES32,
        c.detailsHash,
      );
    }
    m.check('quantity', BigInt(l.quantity), c.quantity);
    m.check('available', BigInt(l.available), c.available);
    m.check('askingUnitPrice', l.askingUnitPrice, c.askingUnitPrice);
    m.check('unpaidDeals', l.unpaidDeals, Number(c.unpaidDeals));
    return m.done();
  }

  private async offer(id: number): Promise<Verification> {
    const o = await this.row(Offer, { id });
    const trade = this.c('TradeLedger');
    const [c, d, deliveries] = await Promise.all([
      trade.getOffer(id),
      trade.getDelivery(id),
      this.dataSource
        .getRepository(Delivery)
        .findBy({ offerId: id, status: 'recorded' }),
    ]);
    if (Number(c.status) === 0) return missing();
    const m = new Mismatches();
    m.check('status', o.status, OFFER_STATUS[Number(c.status)]);
    m.check('listingId', BigInt(o.listingId), c.listingId);
    m.check('buyerId', uuidToBytes32(o.buyerId), c.buyerId);
    m.check('quantity', BigInt(o.quantity), c.quantity);
    m.check('unitPrice', o.unitPrice, c.unitPrice);
    m.check('paymentRef', o.paymentRefHash ?? ZERO_BYTES32, c.paymentRefHash);
    m.check('receiptPartId', o.receiptPartId ?? ZERO_BYTES32, c.receiptPartId);
    m.check('buyerFee', o.buyerFee ?? 0n, c.buyerFee);
    m.check('sellerFee', o.sellerFee ?? 0n, c.sellerFee);
    for (const side of [DeliverySide.BUYER, DeliverySide.HANDLER]) {
      const row = deliveries.find((x) => x.side === side);
      const [ledgerQty, ledgerHash] =
        side === DeliverySide.BUYER
          ? [d.buyerQuantity, d.buyerQualityHash]
          : [d.handlerQuantity, d.handlerQualityHash];
      if (!row) {
        m.check(`${side}Delivery`, ZERO_BYTES32, ledgerHash);
        continue;
      }
      m.fingerprint(
        deliveryFingerprint(row),
        row.qualityHash,
        ledgerHash,
        `${side}Delivery`,
      );
      m.check(`${side}Quantity`, BigInt(row.quantity), ledgerQty);
      if (row.photoId) {
        m.check(
          `${side}Photo`,
          row.photoHash,
          await this.diskPhotoHash(row.photoId),
        );
      }
    }
    return m.done();
  }

  // --- Cash ---

  /** A pay-in recorded on the ledger: whose, how much, its reference, where it stands. */
  private async payIn(id: string): Promise<Verification> {
    const p = await this.row(PayIn, { id });
    const c = await this.c('CashLedger').getDeposit(uuidToBytes32(id));
    if (Number(c.status) === 0) return missing();
    const m = new Mismatches();
    m.check('participantId', uuidToBytes32(p.participantId), c.participantId);
    m.check('amount', p.creditedAmount ?? 0n, c.amount);
    m.check('refHash', p.statementRefHash ?? ZERO_BYTES32, c.refHash);
    m.check('status', p.status, DEPOSIT_STATUS[Number(c.status)]);
    return m.done();
  }

  /** A withdrawal asked for on the ledger: whose, how much, its payment reference, where it stands. */
  private async withdrawal(id: string): Promise<Verification> {
    const w = await this.row(Withdrawal, { id });
    const c = await this.c('CashLedger').getWithdrawal(uuidToBytes32(id));
    if (Number(c.status) === 0) return missing();
    const m = new Mismatches();
    m.check('participantId', uuidToBytes32(w.participantId), c.participantId);
    m.check('amount', w.amount, c.amount);
    m.check('refHash', w.payoutRefHash ?? ZERO_BYTES32, c.refHash);
    m.check('status', w.status, WITHDRAWAL_STATUS[Number(c.status)]);
    return m.done();
  }

  /** An order in the book: whose, what, its terms, what is left and held, where it stands. */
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
    m.check('locked', o.locked, c.locked);
    m.check('expiresAt', BigInt(o.expiresAt.getTime() / 1000), c.expiresAt);
    m.check('status', o.status, ORDER_STATUS[Number(c.status)]);
    return m.done();
  }

  private async request(id: number): Promise<Verification> {
    const r = await this.row(BuyerRequest, { id });
    const c = await this.c('TradeLedger').getRequest(id);
    if (c.buyerId === ZERO_BYTES32) return missing();
    const m = new Mismatches();
    m.check('buyerId', uuidToBytes32(r.buyerId), c.buyerId);
    m.check('produceCode', codeToBytes32(r.produceCode), c.produceCode);
    m.check('quantity', BigInt(r.quantity), c.quantity);
    m.check('maxUnitPrice', r.maxUnitPrice, c.maxUnitPrice);
    m.check('validUntil', BigInt(r.validUntil.getTime() / 1000), c.validUntil);
    m.check('cancelled', r.status === RequestStatus.CANCELLED, c.cancelled);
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

  /** The photo's hash as the ledger has it, from the file on disk; null if missing. */
  private async diskPhotoHash(photoId: string): Promise<string | null> {
    const photo = await this.dataSource
      .getRepository(Photo)
      .findOneBy({ id: photoId });
    const sha = photo ? await this.photos.hashOnDisk(photo) : null;
    return sha ? photoHash(sha) : null;
  }
}

/** Collects what differs between the database and the ledger. */
export class Mismatches {
  private readonly found: string[] = [];

  check(
    name: string,
    database: unknown,
    ledger: unknown,
    opts: { onlyIf?: boolean } = {},
  ): void {
    if (opts.onlyIf === false) return;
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

function num(id: string): number {
  if (!NUMBER.test(id))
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
