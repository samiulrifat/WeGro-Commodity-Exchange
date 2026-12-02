import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import {
  codeToBytes32,
  uuidToBytes32,
  ZERO_BYTES32,
} from '../../../blockchain/utils/ids';
import { matchesWhere } from '../../../../test/support/unit';
import { Photo } from '../../photos/entities/photo.entity';
import { photoHash } from '../../photos/photos.service';
import { Product } from '../../products/entities/product.entity';
import { BuyerRequest } from '../../trade/entities/buyer-request.entity';
import { Delivery } from '../../trade/entities/delivery.entity';
import { Listing } from '../../trade/entities/listing.entity';
import { ListingDetails } from '../../trade/entities/listing-details.entity';
import { Offer } from '../../trade/entities/offer.entity';
import {
  deliveryFingerprint,
  listingFingerprint,
} from '../../trade/trade.service';
import { WarehouseReceipt } from '../../warehouse/entities/warehouse-receipt.entity';
import { WarehouseSite } from '../../warehouse/entities/warehouse-site.entity';
import {
  intakeFingerprint,
  siteFingerprint,
} from '../../warehouse/warehouse.service';
import { Mismatches, VerifyService } from './verify.service';

const BUYER = randomUUID();
const FARMER = randomUUID();
const SELLER = randomUUID();
const SITE = randomUUID();

/** Rows by entity, and per-contract fakes. */
function build(
  rows: Map<unknown, object[]>,
  contracts: Record<string, Record<string, unknown>>,
) {
  const dataSource = {
    getRepository: (entity: unknown) => ({
      findOneBy: (where: Record<string, unknown>) =>
        Promise.resolve(
          (rows.get(entity) ?? []).find((r) =>
            matchesWhere(r as never, where),
          ) ?? null,
        ),
      findBy: (where: Record<string, unknown>) =>
        Promise.resolve(
          (rows.get(entity) ?? []).filter((r) =>
            matchesWhere(r as never, where),
          ),
        ),
    }),
  };
  const service = new VerifyService(
    dataSource as never,
    { get: (name: string) => contracts[name] } as never,
    {
      hashOnDisk: (p: Photo) =>
        Promise.resolve(p.sha256 === 'gone' ? null : p.sha256),
    } as never,
    {
      integrity: jest.fn(() =>
        Promise.resolve({ mismatches: ['notOnLedger'] }),
      ),
    } as never,
  );
  return { service };
}

describe('VerifyService', () => {
  it('passes participants to their own check', async () => {
    const { service } = build(new Map(), {});
    await expect(service.verify('participant', BUYER)).resolves.toEqual({
      onLedger: false,
      mismatches: ['notOnLedger'],
    });
  });

  it('answers 404 for an id that cannot be the record, or a record that does not exist', async () => {
    const { service } = build(new Map(), {
      TradeLedger: { getListing: jest.fn() },
    });
    await expect(service.verify('warehouse-site', 'nope')).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.verify('listing', '1e5')).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.verify('receipt', '0x12')).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.verify('listing', '7')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('tells an edited site from an edited stored fingerprint', async () => {
    const site = {
      id: SITE,
      name: 'Bogura Central',
      districtCode: 'BOGURA',
      address: 'Shibganj road',
      storageType: 'warehouse',
      capacityKg: null,
      detailsHash: '',
    };
    const genuine = siteFingerprint(site as never);
    const ledger = (details: string) => ({
      WarehouseReceipt: { siteDetails: () => Promise.resolve(details) },
    });
    const storedEdited = build(
      new Map([[WarehouseSite, [{ ...site, detailsHash: '0x1' }]]]),
      ledger(genuine),
    );
    await expect(
      storedEdited.service.verify('warehouse-site', SITE),
    ).resolves.toMatchObject({ mismatches: ['fingerprintStored'] });
    const dataEdited = build(
      new Map([
        [WarehouseSite, [{ ...site, name: 'Bogura', detailsHash: genuine }]],
      ]),
      ledger(genuine),
    );
    await expect(
      dataEdited.service.verify('warehouse-site', SITE),
    ).resolves.toMatchObject({ mismatches: ['fingerprint'] });
    const unknown = build(
      new Map([[WarehouseSite, [site]]]),
      ledger(ZERO_BYTES32),
    );
    await expect(
      unknown.service.verify('warehouse-site', SITE),
    ).resolves.toMatchObject({ onLedger: false });
  });

  it('calls a product the ledger does not know missing, and passes other ledger failures on', async () => {
    const rows = new Map([[Product, [{ code: 'MAIZE-BOG' }]]]);
    const failing = (error: object) =>
      build(rows, {
        ProductRegistry: { getProduct: () => Promise.reject(error) },
      }).service;
    await expect(
      failing({ revert: { name: 'ProductNotFound' } }).verify(
        'product',
        'MAIZE-BOG',
      ),
    ).resolves.toMatchObject({ onLedger: false });
    await expect(
      failing(new Error('node down')).verify('product', 'MAIZE-BOG'),
    ).rejects.toThrow('node down');
  });

  it('checks an intake that is not a receipt yet, or never will be, against the ledger’s intake', async () => {
    const id = '0x' + 'ab'.repeat(32);
    const row = {
      id,
      siteId: SITE,
      ownerId: FARMER,
      produceCode: 'MAIZE',
      productCode: 'MAIZE-BOG',
      readings: [{ measure: 'MOISTURE', value: '13.2' }],
      placements: [{ lot: 'MAIZE-BOG/1', quantity: 500 }],
      originalQuantity: 500,
      quantity: 500,
      intakeDate: '2026-10-01',
      bagCount: null,
      moisturePercent: null,
      storageBay: null,
      notes: null,
      parentId: null,
      status: 'pending',
      detailsHash: '',
    };
    row.detailsHash = intakeFingerprint(row as never);
    const check = (r: object, intake: object) =>
      build(new Map([[WarehouseReceipt, [r]]]), {
        WarehouseReceipt: {
          getReceipt: () => Promise.resolve({ status: 0n }),
          getIntake: () => Promise.resolve(intake),
        },
      }).service.verify('receipt', id);
    const ledger = {
      status: 1n,
      detailsHash: row.detailsHash,
      quantity: 500n,
      owner: uuidToBytes32(FARMER),
      siteId: uuidToBytes32(SITE),
      productId: codeToBytes32('MAIZE-BOG'),
    };
    await expect(check(row, ledger)).resolves.toEqual({
      onLedger: true,
      mismatches: [],
    });
    // Rejected there, still pending here; and the product changed here.
    await expect(
      check({ ...row, productCode: null }, { ...ledger, status: 3n }),
    ).resolves.toMatchObject({
      mismatches: ['fingerprint', 'status', 'productId'],
    });
    await expect(check(row, { status: 0n })).resolves.toMatchObject({
      onLedger: false,
    });
  });

  it('checks a receipt split off for a buyer against its original intake', async () => {
    const parentId = '0x' + 'cd'.repeat(32);
    const childId = '0x' + 'ef'.repeat(32);
    const base = {
      siteId: SITE,
      produceCode: 'MAIZE',
      productCode: 'MAIZE-BOG',
      readings: [],
      placements: [],
      intakeDate: '2026-10-01',
      expiresOn: '2027-01-31',
      bagCount: 10,
      moisturePercent: '13.5',
      storageBay: null,
      notes: null,
    };
    const parent = {
      ...base,
      id: parentId,
      parentId: null,
      quantity: 400,
      originalQuantity: 500,
      ownerId: FARMER,
      status: 'issued',
      detailsHash: '',
    };
    parent.detailsHash = intakeFingerprint(parent as never);
    const child = {
      ...base,
      id: childId,
      parentId,
      quantity: 100,
      ownerId: BUYER,
      status: 'sold',
      detailsHash: parent.detailsHash,
    };
    const ledger = (owner: string) => ({
      WarehouseReceipt: {
        getReceipt: () =>
          Promise.resolve({
            status: 3n,
            detailsHash: parent.detailsHash,
            quantity: 100n,
            owner,
            siteId: uuidToBytes32(SITE),
            parentId,
            productId: codeToBytes32('MAIZE-BOG'),
          }),
      },
    });
    const rows = new Map([[WarehouseReceipt, [parent, child]]]);
    await expect(
      build(rows, ledger(uuidToBytes32(BUYER))).service.verify(
        'receipt',
        childId,
      ),
    ).resolves.toEqual({ onLedger: true, mismatches: [] });
    await expect(
      build(rows, ledger(uuidToBytes32(FARMER))).service.verify(
        'receipt',
        childId,
      ),
    ).resolves.toMatchObject({ mismatches: ['owner'] });
  });

  describe('listings', () => {
    const ledgerListing = (over: object = {}) => ({
      TradeLedger: {
        getListing: () =>
          Promise.resolve({
            status: 1n,
            receiptId: '0x' + 'ab'.repeat(32),
            seller: uuidToBytes32(FARMER),
            farmerId: uuidToBytes32(FARMER),
            detailsHash: ZERO_BYTES32,
            quantity: 500n,
            available: 300n,
            askingUnitPrice: 2500n,
            unpaidDeals: 1n,
            ...over,
          }),
      },
    });
    const receiptListing = {
      id: 3,
      status: 'open',
      receiptId: '0x' + 'ab'.repeat(32),
      sellerId: FARMER,
      farmerId: FARMER,
      detailsId: null,
      quantity: 500,
      available: 300,
      askingUnitPrice: 2500n,
      unpaidDeals: 1,
    };

    it('checks a receipt listing’s seller, farmer and figures', async () => {
      await expect(
        build(
          new Map([[Listing, [receiptListing]]]),
          ledgerListing(),
        ).service.verify('listing', '3'),
      ).resolves.toEqual({ onLedger: true, mismatches: [] });
      await expect(
        build(
          new Map([[Listing, [{ ...receiptListing, available: 200 }]]]),
          ledgerListing({ seller: uuidToBytes32(SELLER) }),
        ).service.verify('listing', '3'),
      ).resolves.toMatchObject({ mismatches: ['seller', 'available'] });
      await expect(
        build(
          new Map([[Listing, [receiptListing]]]),
          ledgerListing({ status: 0n }),
        ).service.verify('listing', '3'),
      ).resolves.toMatchObject({ onLedger: false });
    });

    it('checks what an outside seller wrote against its fingerprint', async () => {
      const details = {
        id: randomUUID(),
        sellerId: SELLER,
        produceCode: 'POTATO',
        quantity: 500,
        askingUnitPrice: 2500n,
        districtCode: 'RANGPUR',
        description: 'Fresh',
        photos: [],
        detailsHash: '',
      };
      details.detailsHash = listingFingerprint(details as never);
      const own = {
        ...receiptListing,
        status: 'pending',
        receiptId: null,
        farmerId: null,
        sellerId: SELLER,
        detailsId: details.id,
      };
      const ledger = ledgerListing({
        status: 4n,
        receiptId: ZERO_BYTES32,
        seller: uuidToBytes32(SELLER),
        farmerId: ZERO_BYTES32,
        detailsHash: details.detailsHash,
      });
      await expect(
        build(
          new Map<unknown, object[]>([
            [Listing, [own]],
            [ListingDetails, [details]],
          ]),
          ledger,
        ).service.verify('listing', '3'),
      ).resolves.toEqual({ onLedger: true, mismatches: [] });
      // Details gone from the database: nothing to recompute.
      await expect(
        build(
          new Map([[Listing, [{ ...own, detailsId: null }]]]),
          ledger,
        ).service.verify('listing', '3'),
      ).resolves.toMatchObject({ mismatches: ['fingerprint'] });
    });
  });

  it('checks a deal, both sides’ deliveries and a delivery photo on disk', async () => {
    const offer = {
      id: 9,
      status: 'delivered',
      listingId: 3,
      buyerId: BUYER,
      quantity: 200,
      unitPrice: 2400n,
      paymentRefHash: '0x' + '11'.repeat(32),
      receiptPartId: '0x' + 'ef'.repeat(32),
      buyerFee: 2500n,
      sellerFee: 2500n,
    };
    const buyerSide = {
      offerId: 9,
      side: 'buyer',
      quantity: 200,
      notes: null,
      photoId: 'p',
      photoHash: photoHash('aa'),
      status: 'recorded',
      qualityHash: '',
    };
    buyerSide.qualityHash = deliveryFingerprint(buyerSide as never);
    const ledger = {
      TradeLedger: {
        getOffer: () =>
          Promise.resolve({
            ...offer,
            status: 7n,
            listingId: 3n,
            buyerId: uuidToBytes32(BUYER),
            quantity: 200n,
          }),
        getDelivery: () =>
          Promise.resolve({
            buyerQuantity: 200n,
            buyerQualityHash: buyerSide.qualityHash,
            handlerQuantity: 0n,
            handlerQualityHash: ZERO_BYTES32,
          }),
      },
    };
    const rows = (sha: string) =>
      new Map<unknown, object[]>([
        [Offer, [offer]],
        [Delivery, [buyerSide]],
        [Photo, [{ id: 'p', sha256: sha }]],
      ]);
    await expect(
      build(rows('aa'), ledger).service.verify('offer', '9'),
    ).resolves.toEqual({ onLedger: true, mismatches: [] });
    await expect(
      build(rows('gone'), ledger).service.verify('offer', '9'),
    ).resolves.toMatchObject({ mismatches: ['buyerPhoto'] });
    await expect(
      build(new Map([[Offer, [offer]]]), {
        TradeLedger: {
          ...ledger.TradeLedger,
          getOffer: () => Promise.resolve({ status: 0n }),
        },
      }).service.verify('offer', '9'),
    ).resolves.toMatchObject({ onLedger: false });
  });

  it('checks a buyer request, and that a cancelled one is cancelled there too', async () => {
    const request = {
      id: 4,
      buyerId: BUYER,
      produceCode: 'MAIZE',
      quantity: 50,
      maxUnitPrice: 3000n,
      validUntil: new Date('2026-12-31T17:59:59Z'),
      status: 'cancelled',
    };
    const ledger = (over: object = {}) => ({
      TradeLedger: {
        getRequest: () =>
          Promise.resolve({
            buyerId: uuidToBytes32(BUYER),
            produceCode: codeToBytes32('MAIZE'),
            quantity: 50n,
            maxUnitPrice: 3000n,
            validUntil: BigInt(request.validUntil.getTime() / 1000),
            cancelled: false,
            ...over,
          }),
      },
    });
    await expect(
      build(new Map([[BuyerRequest, [request]]]), ledger()).service.verify(
        'buyer-request',
        '4',
      ),
    ).resolves.toMatchObject({ mismatches: ['cancelled'] });
    await expect(
      build(
        new Map([[BuyerRequest, [request]]]),
        ledger({ buyerId: ZERO_BYTES32 }),
      ).service.verify('buyer-request', '4'),
    ).resolves.toMatchObject({ onLedger: false });
  });
});

describe('Mismatches', () => {
  it('compares text loosely, and numbers and structured values exactly', () => {
    const m = new Mismatches();
    m.check('code', ' MAIZE ', 'maize');
    m.check('slots', 3n, 3);
    m.check('empty', null, undefined);
    m.check('terms', { months: 5 }, { months: 5 });
    m.check('dates', ['2026-01-01'], ['2026-01-02']);
    m.check('skipped', 1, 2, { onlyIf: false });
    expect(m.done()).toEqual({ onLedger: true, mismatches: ['dates'] });
  });
});
