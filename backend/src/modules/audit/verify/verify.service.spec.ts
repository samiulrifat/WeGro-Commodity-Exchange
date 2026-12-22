import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import {
  codeToBytes32,
  uuidToBytes32,
  ZERO_BYTES32,
} from '../../../blockchain/utils/ids';
import { matchesWhere } from '../../../../test/support/unit';
import { Product } from '../../products/entities/product.entity';
import { QualityCheck } from '../../warehouse/entities/quality-check.entity';
import { WarehouseReceipt } from '../../warehouse/entities/warehouse-receipt.entity';
import { qcFingerprint } from '../../warehouse/quality-checks.service';
import { WarehouseSite } from '../../warehouse/entities/warehouse-site.entity';
import {
  intakeFingerprint,
  siteFingerprint,
} from '../../warehouse/warehouse.service';
import { Release } from '../../releases/entities/release.entity';
import {
  collectorFingerprint,
  handoverFingerprint,
} from '../../releases/releases.service';
import { Mismatches, VerifyService } from './verify.service';

const BUYER = randomUUID();
const FARMER = randomUUID();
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
      integrity: jest.fn(() =>
        Promise.resolve({ mismatches: ['notOnLedger'] }),
      ),
    } as never,
    // Stands in for encryption: the "ciphertext" is the text, tagged with its context.
    {
      decrypt: (value: string, context: string) =>
        value.replace(`[${context}]`, ''),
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
    const { service } = build(new Map(), {});
    await expect(service.verify('warehouse-site', 'nope')).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.verify('product', 'not a code')).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.verify('receipt', '0x12')).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.verify('order', randomUUID())).rejects.toThrow(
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

  it('checks a QC against the ledger’s: its fingerprint, whose, what and where it stands', async () => {
    const id = '0x' + 'ab'.repeat(32);
    const INSPECTOR = randomUUID();
    const row = {
      id,
      siteId: SITE,
      sellerId: FARMER,
      productCode: 'MAIZE-BOG',
      produceCode: 'MAIZE',
      quantity: 500,
      unitKg: 50,
      readings: [{ measure: 'MOISTURE', value: '13.2' }],
      bagCount: null,
      moisturePercent: null,
      notes: null,
      checkedOn: '2026-10-01',
      validUntil: '2026-10-07',
      inspectorId: INSPECTOR,
      status: 'used',
      receiptId: '0x' + 'cd'.repeat(32),
      detailsHash: '',
    };
    row.detailsHash = qcFingerprint(row as never);
    const check = (r: object, ledger: object) =>
      build(new Map([[QualityCheck, [r]]]), {
        WarehouseReceipt: { getQualityCheck: () => Promise.resolve(ledger) },
      }).service.verify('quality-check', id);
    const ledger = {
      status: 2n,
      detailsHash: row.detailsHash,
      quantity: 500n,
      unitSize: 50n,
      owner: uuidToBytes32(FARMER),
      siteId: uuidToBytes32(SITE),
      productId: codeToBytes32('MAIZE-BOG'),
      inspectorId: uuidToBytes32(INSPECTOR),
      receiptId: row.receiptId,
    };
    await expect(check(row, ledger)).resolves.toEqual({
      onLedger: true,
      mismatches: [],
    });
    // Still issued here, used there; and its weight edited here.
    await expect(
      check(
        { ...row, status: 'issued', receiptId: null, quantity: 600 },
        ledger,
      ),
    ).resolves.toMatchObject({
      mismatches: ['fingerprint', 'status', 'quantity', 'receiptId'],
    });
    // Its unit size edited here.
    await expect(check({ ...row, unitKg: 100 }, ledger)).resolves.toMatchObject(
      { mismatches: ['fingerprint', 'unitKg'] },
    );
    await expect(check(row, { status: 0n })).resolves.toMatchObject({
      onLedger: false,
    });
  });

  it('finds no receipt for an intake the ledger never issued', async () => {
    const id = '0x' + 'ab'.repeat(32);
    await expect(
      build(new Map([[WarehouseReceipt, [{ id }]]]), {
        WarehouseReceipt: { getReceipt: () => Promise.resolve({ status: 0n }) },
      }).service.verify('receipt', id),
    ).resolves.toMatchObject({ onLedger: false });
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
      unitKg: 100,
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
      status: 'issued',
      purpose: 'for_sale',
      detailsHash: parent.detailsHash,
    };
    const ledger = (owner: string) => ({
      WarehouseReceipt: {
        getReceipt: () =>
          Promise.resolve({
            status: 1n,
            detailsHash: parent.detailsHash,
            quantity: 100n,
            owner,
            siteId: uuidToBytes32(SITE),
            parentId,
            productId: codeToBytes32('MAIZE-BOG'),
          }),
        purposeOf: () => Promise.resolve(1n),
        unitSizeOf: () => Promise.resolve(100n),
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

  it('checks a release: who collects and the hand-over by their fingerprints, and the figures', async () => {
    const id = randomUUID();
    const operator = randomUUID();
    const receiptId = '0x' + 'ab'.repeat(32);
    const named = {
      id,
      receiptId,
      holderId: BUYER,
      quantity: 2000,
      handedOver: 1500,
      collectorNameEnc: `Abdul Karim[releases.collectorName:${id}]`,
      collectorPhoneEnc: `+8801712345678[releases.collectorPhone:${id}]`,
      collectorHash: collectorFingerprint(id, {
        name: 'Abdul Karim',
        phone: '+8801712345678',
      }),
      handoverNotes: 'Truck, 15 bags',
      handoverHash: handoverFingerprint(id, 'Truck, 15 bags'),
      operatorId: operator,
      status: 'closed',
    };
    const ledger = (over: Record<string, unknown> = {}) => ({
      WarehouseReceipt: {
        getRelease: () =>
          Promise.resolve({
            receiptId,
            holder: uuidToBytes32(BUYER),
            quantity: 2000n,
            collectorHash: named.collectorHash,
            handedOver: 1500n,
            handoverHash: named.handoverHash,
            operatorId: uuidToBytes32(operator),
            status: 4n,
            ...over,
          }),
      },
    });
    const rows = (row: object) => new Map([[Release, [row]]]);
    await expect(
      build(rows(named), ledger()).service.verify('release', id),
    ).resolves.toEqual({ onLedger: true, mismatches: [] });
    // Someone else's name put in, and the hand-over notes edited.
    await expect(
      build(
        rows({
          ...named,
          collectorNameEnc: `Someone Else[releases.collectorName:${id}]`,
          handoverNotes: 'Truck, 20 bags',
        }),
        ledger(),
      ).service.verify('release', id),
    ).resolves.toMatchObject({ mismatches: ['collector', 'handover'] });

    // The holder collecting, nothing handed over yet.
    const own = {
      ...named,
      collectorNameEnc: null,
      collectorPhoneEnc: null,
      collectorHash: collectorFingerprint(id, null),
      handedOver: null,
      handoverNotes: null,
      handoverHash: null,
      operatorId: null,
      status: 'requested',
    };
    await expect(
      build(
        rows(own),
        ledger({
          collectorHash: own.collectorHash,
          handedOver: 0n,
          handoverHash: ZERO_BYTES32,
          operatorId: ZERO_BYTES32,
          status: 1n,
        }),
      ).service.verify('release', id),
    ).resolves.toEqual({ onLedger: true, mismatches: [] });
    await expect(
      build(rows(own), ledger({ status: 0n })).service.verify('release', id),
    ).resolves.toEqual({ onLedger: false, mismatches: ['notOnLedger'] });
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
    expect(m.done()).toEqual({ onLedger: true, mismatches: ['dates'] });
  });
});
