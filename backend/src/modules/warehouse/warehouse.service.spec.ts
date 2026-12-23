import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { uuidToBytes32, ZERO_BYTES32 } from '../../blockchain/utils/ids';
import { bdDayEnd } from '../../common/time/bd-dates';
import {
  actor,
  ChainState,
  config,
  fakeCatalog,
  fakeClock,
  fakeQueryBuilder,
  fakeRepo,
  fakeTx,
  ParticipantStatus,
  revert,
  Role,
  uniqueViolation,
} from '../../../test/support/unit';
import type { ReceiptRecheck } from './entities/receipt-recheck.entity';
import type { WarehouseReceipt } from './entities/warehouse-receipt.entity';
import { ReceiptPurpose, ReceiptStatus } from './warehouse.enums';
import { WEGRO_LENDER_ID } from '../lenders/entities/lender.entity';
import {
  intakeFingerprint,
  placeInUnits,
  recheckFingerprint,
  WarehouseService,
  receiptNumberRange,
} from './warehouse.service';

const NOW = new Date('2026-10-14T06:00:00Z');
const SELLER_ID = randomUUID();
const SITE = randomUUID();
const INSPECTOR = randomUUID();
const RECEIPT = '0x' + 'ab'.repeat(32);
const SONALI = randomUUID();
const QC_ID = '0x' + 'cd'.repeat(32);

/** An inspector's QC for 1,500 kg of the seller's maize, issued yesterday. */
const QC = {
  id: QC_ID,
  siteId: SITE,
  sellerId: SELLER_ID,
  productCode: 'MAIZE-BOG',
  produceCode: 'MAIZE',
  quantity: 1500,
  unitKg: 100,
  readings: [
    { measure: 'MOISTURE', value: '13.5' },
    { measure: 'AFLATOXIN', value: '8' },
  ],
  bagCount: 30,
  moisturePercent: '13.5',
  notes: 'Dry, clean',
  checkedOn: '2026-10-13',
  validUntil: '2026-10-19',
  inspectorId: INSPECTOR,
  status: 'issued',
  receiptId: null,
};

/** Maize kept at the operator's site, in 1-tonne lots, with two limits. */
const MAIZE_BOG = {
  code: 'MAIZE-BOG',
  produceCode: 'MAIZE',
  siteId: SITE,
  lotSize: 1000,
  qualityLimits: [
    { measure: 'MOISTURE', max: '14.0' },
    { measure: 'AFLATOXIN', max: '20' },
  ],
};

/** A transaction's manager for a site of `lotCount` lots with `taken` units filled. */
function fakeManager(
  lotCount = 30,
  taken: Array<{ lot: number; unit: number }> = [],
) {
  const inserted: Array<[unknown, unknown]> = [];
  const m = {
    query: jest.fn((sql: string) =>
      Promise.resolve(
        sql.includes('FROM "warehouse_sites"')
          ? [{ lot_count: lotCount }]
          : sql.includes('FROM "lot_units"')
            ? taken
            : [],
      ),
    ),
    create: jest.fn((_e: unknown, v: object) => ({ ...v })),
    insert: jest.fn((e: unknown, v: unknown) => {
      inserted.push([e, v]);
      return Promise.resolve({});
    }),
  };
  return { m, inserted };
}

describe('WarehouseService', () => {
  const operator = actor(Role.WAREHOUSE);
  const admin = actor(Role.ADMIN);

  const build = (
    opts: {
      receipt?: Partial<WarehouseReceipt>;
      parent?: Partial<WarehouseReceipt>;
      site?: string | null;
      ledger?: { status: bigint; detailsHash?: string; quantity?: bigint };
      operatorUser?: object | null;
      sellerUser?: object | null;
      ownerSearch?: { sql: string; params: object } | null;
      /** The site is closed. */
      siteClosed?: boolean;
      /** The inspector already covers the site. */
      inspecting?: boolean;
      /** Sites the inspector covers (and the sites' inspectors). */
      inspectorSites?: string[];
      /** Products by code (MAIZE-BOG by default). */
      products?: Record<string, object>;
      /** The highest lot of the site holding crop. */
      highestLot?: number;
      /** A re-check of the receipt already waits. */
      recheckWaiting?: boolean;
      /** The re-check waiting on the ledger for an inspector. */
      pendingRecheck?: object;
      /** Rows of the lot register, by receipt. */
      units?: Array<{ receipt_id: string; lot: number; unit: number }>;
      /** The QC the operator takes in (QC by default); null: none. */
      qc?: Partial<typeof QC> | null;
      /** Kilograms of the receipt held for orders and for a collection. */
      held?: { orders: string | null; releases: string | null };
      /** Lenders holding crop, and the bank a lender's staff works at. */
      lenders?: Array<{ id: string; name: string; nameBn: string }>;
      bankOf?: string;
    } = {},
  ) => {
    const stored: WarehouseReceipt[] = [];
    if (opts.receipt) {
      stored.push({
        id: RECEIPT,
        siteId: SITE,
        ownerId: SELLER_ID,
        produceCode: 'MAIZE',
        quantity: 500,
        status: ReceiptStatus.ISSUED,
        intakeDate: '2026-10-01',
        expiresOn: '2026-12-31',
        bagCount: 10,
        moisturePercent: '13.5',
        notes: null,
        parentId: null,
        ...opts.receipt,
      } as WarehouseReceipt);
    }
    if (opts.parent)
      stored.push({ ...stored[0], ...opts.parent } as WarehouseReceipt);
    const built: ReturnType<typeof fakeQueryBuilder>[] = [];
    const receipts = fakeRepo({
      create: jest.fn((r: WarehouseReceipt) => ({ ...r })),
      insert: jest.fn(
        (r: WarehouseReceipt) => (stored.push(r), Promise.resolve({})),
      ),
      findOneBy: jest.fn(({ id }: { id: string }) =>
        Promise.resolve(stored.find((r) => r.id === id) ?? null),
      ),
      delete: jest.fn(({ id }: { id: string }) => {
        stored.splice(
          stored.findIndex((r) => r.id === id),
          1,
        );
        return Promise.resolve({ affected: 1 });
      }),
      createQueryBuilder: jest.fn(() => {
        built.push(fakeQueryBuilder({ getOne: stored[0] ?? null }));
        return built[built.length - 1].qb;
      }),
      find: jest.fn(() => Promise.resolve([])),
      update: jest.fn(() => Promise.resolve({})),
    });
    const tx = fakeManager();
    const siteManager = {
      query: jest.fn((sql: string) =>
        Promise.resolve(
          sql.includes('MAX("lot")')
            ? [{ highest: opts.highestLot ?? null }]
            : [],
        ),
      ),
    };
    // The lot placement and the row go in one transaction.
    receipts.manager = {
      // The lenders holding any of it, and a lender's staff member's bank.
      find: jest.fn(() => Promise.resolve(opts.lenders ?? [])),
      findOneBy: jest.fn(() =>
        Promise.resolve(opts.bankOf ? { lenderId: opts.bankOf } : null),
      ),
      // The lot units now holding each receipt's crop.
      query: jest.fn((sql: string) =>
        Promise.resolve(
          sql.includes('AS "releases"')
            ? [opts.held ?? { orders: null, releases: null }]
            : (opts.units ?? []),
        ),
      ),
      transaction: (fn: (m: unknown) => Promise<unknown>) =>
        fn({
          ...tx.m,
          insert: jest.fn((e: unknown, v: unknown) =>
            Array.isArray(v)
              ? tx.m.insert(e, v)
              : (stored.push(v as WarehouseReceipt), Promise.resolve({})),
          ),
        }),
    } as never;
    const products = opts.products ?? { 'MAIZE-BOG': MAIZE_BOG };
    const productsRepo = fakeRepo({
      findOneBy: jest.fn(({ code }: { code: string }) =>
        Promise.resolve(products[code] ?? null),
      ),
      find: jest.fn(() =>
        Promise.resolve(
          Object.values(products).map((p) => ({
            ...p,
            name: 'Maize, Bogura',
            nameBn: 'ভুট্টা, বগুড়া',
          })),
        ),
      ),
    });
    const rechecks: ReceiptRecheck[] = [];
    const rechecksRepo = fakeRepo({
      create: jest.fn((r: ReceiptRecheck) => ({ ...r, id: 'rc1' })),
      insert: jest.fn(
        (r: ReceiptRecheck) => (rechecks.push(r), Promise.resolve({})),
      ),
      delete: jest.fn(() => (rechecks.pop(), Promise.resolve({}))),
      existsBy: jest.fn(() => Promise.resolve(opts.recheckWaiting ?? false)),
      findOneBy: jest.fn(() => Promise.resolve(opts.pendingRecheck ?? null)),
      update: jest.fn(() => Promise.resolve({})),
    });
    const sites = fakeRepo({
      create: jest.fn((s: object) => ({ ...s })),
      findOneBy: jest.fn(({ id }: { id: string }) =>
        Promise.resolve(
          id === SITE
            ? {
                id: SITE,
                name: 'Hub',
                districtCode: 'BOGURA',
                status: 'registered',
                lotCount: 30,
                capacityKg: 30_000,
                closed: opts.siteClosed ?? false,
              }
            : null,
        ),
      ),
      find: jest.fn(() => Promise.resolve([])),
    });
    sites.manager = siteManager as never;
    const operators = fakeRepo({
      findOne: jest.fn(() =>
        Promise.resolve(
          opts.site === null
            ? null
            : { operatorId: operator.id, siteId: opts.site ?? SITE },
        ),
      ),
      find: jest.fn(() => Promise.resolve([])),
    });
    const inspectors = fakeRepo({
      existsBy: jest.fn(() => Promise.resolve(opts.inspecting ?? false)),
      find: jest.fn(() =>
        Promise.resolve(
          (opts.inspectorSites ?? []).map((siteId) => ({
            inspectorId: INSPECTOR,
            siteId,
            assigned: true,
          })),
        ),
      ),
    });
    const qc = opts.qc === null ? null : { ...QC, ...opts.qc };
    const qualityChecks = fakeRepo({
      findOneBy: jest.fn(() => Promise.resolve(qc)),
      find: jest.fn(() => Promise.resolve(qc ? [qc] : [])),
    });
    const chain = fakeTx();
    const service = new WarehouseService(
      config({ PUBLIC_APP_URL: 'https://app.example' }),
      sites as never,
      operators as never,
      inspectors as never,
      receipts as never,
      rechecksRepo as never,
      qualityChecks as never,
      fakeRepo({
        findOneBy: jest.fn(
          ({ id, phoneIndex }: { id?: string; phoneIndex?: string }) =>
            Promise.resolve(
              id === SELLER_ID || phoneIndex === 'phone:+8801711000001'
                ? opts.sellerUser === undefined
                  ? {
                      id: SELLER_ID,
                      role: Role.SELLER,
                      status: ParticipantStatus.VERIFIED,
                      chainState: ChainState.CONFIRMED,
                    }
                  : opts.sellerUser
                : opts.operatorUser === undefined
                  ? {
                      id: operator.id,
                      role: Role.WAREHOUSE,
                      status: ParticipantStatus.VERIFIED,
                      chainState: ChainState.CONFIRMED,
                    }
                  : opts.operatorUser,
            ),
        ),
      }) as never,
      productsRepo as never,
      fakeCatalog({
        produceTypes: [
          { code: 'MAIZE', unitCode: 'KG', category: 'grain' },
          { code: 'ONION', unitCode: 'KG', category: 'perishable' },
        ],
      }) as never,
      {
        names: (ids: string[]) =>
          Promise.resolve(new Map(ids.map((i) => [i, 'Rahim Mia']))),
      } as never,
      chain.tx as never,
      { apply: jest.fn(() => Promise.resolve()) } as never,
      {
        get: () => ({
          getReceipt: jest.fn(() =>
            Promise.resolve({
              status: 0n,
              detailsHash: ZERO_BYTES32,
              quantity: 0n,
              ...opts.ledger,
            }),
          ),
        }),
      } as never,
      fakeClock(NOW) as never,
      { condition: () => opts.ownerSearch ?? null } as never,
      { phoneIndex: (phone: string) => `phone:${phone}` } as never,
    );
    return {
      service,
      stored,
      rechecks,
      rechecksRepo,
      chain,
      sites,
      built,
      receipts,
      tx,
    };
  };

  describe('sites', () => {
    it('refuses a duplicate name before the ledger, and removes a site the ledger refuses', async () => {
      const dup = build();
      dup.sites.insert.mockRejectedValueOnce(uniqueViolation());
      await expect(
        dup.service.createSite(admin, {
          name: 'Hub',
          districtCode: 'BOGURA',
          address: 'x',
          storageType: 'dry',
          lotCount: 10,
        } as never),
      ).rejects.toThrow(ConflictException);
      expect(dup.chain.sent).toEqual([]);
      const refused = build();
      refused.chain.fail(revert('SiteExists'));
      await expect(
        refused.service.createSite(admin, {
          name: 'Hub2',
          districtCode: 'BOGURA',
          address: 'x',
          storageType: 'dry',
          lotCount: 10,
        } as never),
      ).rejects.toThrow();
      expect(refused.sites.delete).toHaveBeenCalledTimes(1);
    });

    const inspectorUser = {
      id: INSPECTOR,
      role: Role.INSPECTOR,
      status: ParticipantStatus.VERIFIED,
      chainState: ChainState.CONFIRMED,
    };

    it('puts only a verified inspector on an open site', async () => {
      const notOne = await build({ operatorUser: { role: Role.WAREHOUSE } })
        .service.setInspector(admin, SITE, INSPECTOR, true)
        .catch((e: UnprocessableEntityException) => e);
      expect(notOne).toBeInstanceOf(UnprocessableEntityException);
      expect(
        (notOne as UnprocessableEntityException).getResponse(),
      ).toMatchObject({ code: 'INSPECTOR_INVALID' });
      await expect(
        build({ operatorUser: null }).service.setInspector(
          admin,
          SITE,
          INSPECTOR,
          true,
        ),
      ).rejects.toThrow(UnprocessableEntityException);
      await expect(
        build({
          operatorUser: { ...inspectorUser, chainState: ChainState.SUBMITTED },
        }).service.setInspector(admin, SITE, INSPECTOR, true),
      ).rejects.toThrow(UnprocessableEntityException);
      await expect(
        build({
          operatorUser: {
            ...inspectorUser,
            status: ParticipantStatus.PENDING,
          },
        }).service.setInspector(admin, SITE, INSPECTOR, true),
      ).rejects.toThrow(UnprocessableEntityException);
      await expect(
        build({ operatorUser: inspectorUser }).service.setInspector(
          admin,
          randomUUID(),
          INSPECTOR,
          true,
        ),
      ).rejects.toThrow(NotFoundException);
      await expect(
        build({
          operatorUser: inspectorUser,
          siteClosed: true,
        }).service.setInspector(admin, SITE, INSPECTOR, true),
      ).rejects.toThrow(ConflictException);

      const { service, chain } = build({
        operatorUser: inspectorUser,
        inspectorSites: [SITE],
      });
      const site = await service.setInspector(admin, SITE, INSPECTOR, true);
      expect(chain.sent[0].args).toEqual([
        uuidToBytes32(INSPECTOR),
        uuidToBytes32(SITE),
        true,
      ]);
      expect(site.inspectors).toEqual([{ id: INSPECTOR, name: 'Rahim Mia' }]);
    });

    it('takes an inspector off a site, closed or not, and changes nothing twice', async () => {
      const off = build({ inspecting: true, siteClosed: true });
      await off.service.setInspector(admin, SITE, INSPECTOR, false);
      expect(off.chain.sent[0].args).toEqual([
        uuidToBytes32(INSPECTOR),
        uuidToBytes32(SITE),
        false,
      ]);
      for (const [inspecting, assigned] of [
        [true, true],
        [false, false],
      ]) {
        const same = build({ inspecting, operatorUser: inspectorUser });
        await same.service.setInspector(admin, SITE, INSPECTOR, assigned);
        expect(same.chain.sent).toEqual([]);
      }
    });

    it('shows an inspector only the sites they cover, and the receipts there', async () => {
      const inspector = actor(Role.INSPECTOR, { id: INSPECTOR });
      const theirs = build({ inspectorSites: [SITE] });
      await expect(theirs.service.site(inspector, SITE)).resolves.toMatchObject(
        { id: SITE },
      );
      await theirs.service.list(inspector, { skip: 0, limit: 20 } as never);
      expect(theirs.built[0].wheres()).toContain('r.site_id IN (:...sites)');
      await expect(build().service.site(inspector, SITE)).rejects.toThrow(
        NotFoundException,
      );
      // An operator, the one site they run.
      await expect(build().service.site(operator, SITE)).resolves.toMatchObject(
        { id: SITE },
      );
    });

    it('assigns only a verified operator, to a registered site or none', async () => {
      await expect(
        build({ operatorUser: { role: Role.SELLER } }).service.assignOperator(
          admin,
          operator.id,
          SITE,
        ),
      ).rejects.toThrow(UnprocessableEntityException);
      await expect(
        build().service.assignOperator(admin, operator.id, randomUUID()),
      ).rejects.toThrow(NotFoundException);
      const { service, chain } = build();
      await service.assignOperator(admin, operator.id, null);
      expect(chain.sent[0].args).toEqual([
        uuidToBytes32(operator.id),
        ZERO_BYTES32,
      ]);
    });
  });

  describe('finding the depositing seller', () => {
    it('finds a verified seller by the exact phone number, giving only the name', async () => {
      const { service } = build();
      await expect(
        service.depositor(operator, '01711-000001'),
      ).resolves.toEqual({
        id: SELLER_ID,
        fullName: 'Rahim Mia',
      });
    });

    it('finds nobody for another number, a non-seller or one not yet verified', async () => {
      const notFound = { response: { code: 'SELLER_NOT_FOUND' } };
      await expect(
        build().service.depositor(operator, '01811000002'),
      ).rejects.toMatchObject(notFound);
      await expect(
        build().service.depositor(operator, 'not a phone'),
      ).rejects.toMatchObject(notFound);
      for (const sellerUser of [
        {
          id: SELLER_ID,
          role: Role.BUYER,
          status: ParticipantStatus.VERIFIED,
          chainState: ChainState.CONFIRMED,
        },
        {
          id: SELLER_ID,
          role: Role.SELLER,
          status: ParticipantStatus.PENDING,
          chainState: ChainState.CONFIRMED,
        },
        {
          id: SELLER_ID,
          role: Role.SELLER,
          status: ParticipantStatus.VERIFIED,
          chainState: ChainState.SUBMITTED,
        },
      ]) {
        await expect(
          build({ sellerUser }).service.depositor(operator, '01711000001'),
        ).rejects.toMatchObject(notFound);
      }
    });

    it('is only for an operator or an inspector assigned to a site', async () => {
      await expect(
        build({ site: null }).service.depositor(operator, '01711000001'),
      ).rejects.toMatchObject({ response: { code: 'NOT_SITE_OPERATOR' } });
      const inspector = actor(Role.INSPECTOR, { id: INSPECTOR });
      await expect(
        build().service.depositor(inspector, '01711000001'),
      ).rejects.toMatchObject({ response: { code: 'NOT_SITE_INSPECTOR' } });
      await expect(
        build({ inspectorSites: [SITE] }).service.depositor(
          inspector,
          '01711000001',
        ),
      ).resolves.toMatchObject({ id: SELLER_ID });
    });
  });

  describe('taking crop in against a QC', () => {
    const dto = {
      qualityCheckId: QC_ID,
      intakeDate: '2026-10-14',
      expiresOn: '2027-01-31',
    };

    it('issues the QC’s product, weight and readings to its seller, in the site’s lots', async () => {
      const { service, stored, chain, tx } = build();
      await service.issue(operator, {
        ...dto,
        qualityCheckId: QC_ID.toUpperCase().replace('0X', '0x'),
      });
      const r = stored[0];
      expect(r).toMatchObject({
        siteId: SITE,
        ownerId: SELLER_ID,
        produceCode: 'MAIZE',
        productCode: 'MAIZE-BOG',
        status: ReceiptStatus.SUBMITTED,
        quantity: 1500,
        originalQuantity: 1500,
        unitKg: 100,
        qualityCheckId: QC_ID,
        readings: QC.readings,
        bagCount: 30,
        moisturePercent: '13.5',
        notes: null,
        // An empty site: lot 1 whole, half of lot 2.
        placements: [
          { lot: 1, units: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
          { lot: 2, units: [1, 2, 3, 4, 5] },
        ],
      });
      expect(r.id).toMatch(/^0x[0-9a-f]{64}$/);
      expect(r.detailsHash).toBe(intakeFingerprint(r));
      const units = tx.inserted[0][1] as Array<{ lot: number; unit: number }>;
      expect(units).toHaveLength(15);
      expect(units[14]).toEqual({
        siteId: SITE,
        lot: 2,
        unit: 5,
        receiptId: r.id,
        productCode: 'MAIZE-BOG',
      });
      expect(chain.sent[0]).toMatchObject({
        method: 'recordIntake',
        args: [r.id, QC_ID, bdDayEnd('2027-01-31'), r.detailsHash],
      });
    });

    it('takes the QC’s units of the inspector’s size: 1,500 kg at 75 kg a unit is 20 units', async () => {
      const { service, stored, tx } = build({ qc: { unitKg: 75 } });
      await service.issue(operator, dto);
      expect(stored[0]).toMatchObject({ quantity: 1500, unitKg: 75 });
      expect(stored[0].placements).toEqual([
        { lot: 1, units: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
        { lot: 2, units: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
      ]);
      expect(tx.inserted[0][1]).toHaveLength(20);
    });

    it('lists every problem with the dates together', async () => {
      const problemsOf = async (over: object) => {
        const err = await build()
          .service.issue(operator, { ...dto, ...over })
          .catch((e: UnprocessableEntityException) => e.getResponse());
        return (err as { details: { problems: object[] } }).details.problems;
      };
      await expect(
        problemsOf({ intakeDate: '2026-10-15', expiresOn: '2026-10-13' }),
      ).resolves.toEqual([
        expect.objectContaining({ code: 'INTAKE_IN_FUTURE' }),
        expect.objectContaining({ code: 'EXPIRY_IN_PAST' }),
        expect.objectContaining({ code: 'EXPIRES_BEFORE_INTAKE' }),
      ]);
      await expect(problemsOf({ intakeDate: '2026-10-12' })).resolves.toEqual([
        expect.objectContaining({
          code: 'INTAKE_BEFORE_CHECK',
          details: { checkedOn: '2026-10-13' },
        }),
      ]);
    });

    it.each([
      ['no QC with that id', { qc: null }, NotFoundException, 'QC_NOT_FOUND'],
      [
        'a QC not yet on the ledger',
        { qc: { status: 'submitted' } },
        NotFoundException,
        'QC_NOT_FOUND',
      ],
      [
        'a QC of another site',
        { qc: { siteId: randomUUID() } },
        NotFoundException,
        'QC_NOT_FOUND',
      ],
      [
        'a QC already used',
        { qc: { status: 'used' } },
        ConflictException,
        'QC_NOT_OPEN',
      ],
      [
        'a QC withdrawn',
        { qc: { status: 'withdrawn' } },
        ConflictException,
        'QC_NOT_OPEN',
      ],
      [
        'a QC past its last day',
        { qc: { validUntil: '2026-10-13' } },
        ConflictException,
        'QC_EXPIRED',
      ],
      [
        'an operator without a site',
        { site: null },
        UnprocessableEntityException,
        'NOT_SITE_OPERATOR',
      ],
      ['a closed site', { siteClosed: true }, ConflictException, 'SITE_CLOSED'],
      [
        'a seller who lost access since the check',
        {
          sellerUser: {
            id: SELLER_ID,
            role: Role.SELLER,
            status: ParticipantStatus.PENDING,
            chainState: ChainState.CONFIRMED,
          },
        },
        UnprocessableEntityException,
        'SELLER_NOT_FOUND',
      ],
    ])('refuses %s', async (_l, opts, type, code) => {
      const err = await build(opts as never)
        .service.issue(operator, dto)
        .catch((e: Error) => e);
      expect(err).toBeInstanceOf(type);
      expect((err as UnprocessableEntityException).getResponse()).toMatchObject(
        { code },
      );
    });

    it('removes an intake the ledger refuses, and with it its lot places', async () => {
      const { service, stored, chain } = build();
      chain.fail(revert('QualityCheckExpired'));
      await expect(service.issue(operator, dto)).rejects.toThrow();
      expect(stored).toEqual([]);
    });

    it('keeps the intake when the node itself fails', async () => {
      const { service, stored, chain } = build();
      chain.fail(new Error('node down'));
      await expect(service.issue(operator, dto)).rejects.toThrow('node down');
      expect(stored).toHaveLength(1);
    });
  });

  describe('sizes in lots', () => {
    it('works out the capacity from the lots, and keeps every lot holding crop', async () => {
      const made = build();
      // (The fake knows only SITE, so reading the new one back fails.)
      await made.service
        .createSite(admin, {
          name: 'Hub',
          districtCode: 'BOGURA',
          address: 'Shibganj road',
          storageType: 'warehouse',
          lotCount: 12,
        } as never)
        .catch(() => undefined);
      expect(made.sites.insert).toHaveBeenCalledWith(
        expect.objectContaining({ lotCount: 12, capacityKg: 12_000 }),
      );
      // Fewer lots, but lot 20 holds crop.
      await expect(
        build({ highestLot: 20 }).service.updateSite(admin, SITE, {
          lotCount: 19,
        }),
      ).rejects.toMatchObject({
        response: { code: 'LOTS_IN_USE', details: { highest: 20 } },
      });
      // Down to the highest one in use, or with none in use, is fine.
      const fewer = build({ highestLot: 20 });
      await fewer.service.updateSite(admin, SITE, { lotCount: 20 });
      expect(fewer.sites.update).toHaveBeenCalledWith(
        { id: SITE },
        expect.objectContaining({ lotCount: 20, capacityKg: 20_000 }),
      );
      const empty = build();
      await empty.service.updateSite(admin, SITE, { lotCount: 5 });
      expect(empty.sites.update).toHaveBeenCalledWith(
        { id: SITE },
        expect.objectContaining({ lotCount: 5 }),
      );
    });
  });

  describe('the lot register', () => {
    it('shows the units holding a receipt now, lot by lot', async () => {
      const at = (lot: number, unit: number) => ({
        receipt_id: RECEIPT,
        lot,
        unit,
      });
      const { service } = build({
        receipt: {},
        units: [at(6, 9), at(6, 10), at(7, 1), at(7, 2)],
      });
      await expect(service.findOne(admin, RECEIPT)).resolves.toMatchObject({
        heldIn: [
          { lot: 6, units: [9, 10] },
          { lot: 7, units: [1, 2] },
        ],
      });
    });

    it('fills free units of partly used lots first, then empty lots, each by number', async () => {
      const { m } = fakeManager(5, [
        // Lot 1 full; lot 3 has units 1-7; lot 4 has unit 2.
        ...Array.from({ length: 10 }, (_, i) => ({ lot: 1, unit: i + 1 })),
        ...Array.from({ length: 7 }, (_, i) => ({ lot: 3, unit: i + 1 })),
        { lot: 4, unit: 2 },
      ]);
      await expect(placeInUnits(m as never, SITE, 15)).resolves.toEqual([
        { lot: 3, units: [8, 9, 10] },
        { lot: 4, units: [1, 3, 4, 5, 6, 7, 8, 9, 10] },
        { lot: 2, units: [1, 2, 3] },
      ]);
      // One placement at a time per site.
      expect(m.query.mock.calls[0][0]).toContain('FOR UPDATE');
    });

    it('refuses what does not fit, saying how much does', async () => {
      const { m } = fakeManager(1, [{ lot: 1, unit: 4 }]);
      await expect(placeInUnits(m as never, SITE, 10)).rejects.toMatchObject({
        response: {
          code: 'WAREHOUSE_FULL',
          details: { freeUnits: 9, units: 10 },
        },
      });
      await expect(placeInUnits(m as never, SITE, 9)).resolves.toEqual([
        { lot: 1, units: [1, 2, 3, 5, 6, 7, 8, 9, 10] },
      ]);
    });
  });

  describe('re-checks and collection', () => {
    it('extends the term only at the issuing site, later than now and than before', async () => {
      await expect(
        build({ receipt: {}, site: randomUUID() }).service.extend(
          operator,
          RECEIPT,
          {
            checkedOn: '2026-10-14',
            newExpiresOn: '2027-03-31',
          } as never,
        ),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        build({ receipt: {} }).service.extend(operator, RECEIPT, {
          checkedOn: '2026-10-14',
          newExpiresOn: '2026-12-31',
        } as never),
      ).rejects.toThrow(UnprocessableEntityException);
      const { service, rechecks, chain } = build({ receipt: {} });
      await service.extend(operator, RECEIPT, {
        checkedOn: '2026-10-14',
        newExpiresOn: '2027-03-31',
      } as never);
      expect(rechecks[0].recheckHash).toBe(recheckFingerprint(rechecks[0]));
      expect(chain.sent[0]).toMatchObject({
        method: 'recordRecheck',
        args: [RECEIPT, bdDayEnd('2027-03-31'), rechecks[0].recheckHash],
      });
    });

    it('asks for a reading of each limit, within it, and one re-check at a time', async () => {
      const of = { receipt: { productCode: 'MAIZE-BOG' } };
      const dto = {
        checkedOn: '2026-10-14',
        newExpiresOn: '2027-03-31',
        readings: [
          { measure: 'MOISTURE', value: '15.2' },
          { measure: 'AFLATOXIN', value: '8' },
        ],
      };
      await expect(
        build(of).service.extend(operator, RECEIPT, dto as never),
      ).rejects.toMatchObject({
        response: {
          details: {
            problems: [expect.objectContaining({ code: 'READING_OVER_LIMIT' })],
          },
        },
      });
      await expect(
        build({ ...of, recheckWaiting: true }).service.extend(
          operator,
          RECEIPT,
          {
            ...dto,
            readings: [dto.readings[1], { ...dto.readings[0], value: '13' }],
          } as never,
        ),
      ).rejects.toMatchObject({ response: { code: 'RECHECK_PENDING' } });
      const ok = build(of);
      await ok.service.extend(operator, RECEIPT, {
        ...dto,
        readings: [{ ...dto.readings[0], value: '13' }, dto.readings[1]],
      } as never);
      // In canonical form.
      expect(ok.rechecks[0].readings).toEqual([
        { measure: 'MOISTURE', value: '13.0' },
        { measure: 'AFLATOXIN', value: '8' },
      ]);
    });

    it('lets an inspector of the site confirm or reject the waiting re-check', async () => {
      const inspector = actor(Role.INSPECTOR, { id: INSPECTOR });
      const waiting = {
        receipt: {},
        inspecting: true,
        pendingRecheck: { id: 'rc9', recheckHash: '0x' + '9'.repeat(64) },
      };
      const confirm = build(waiting);
      await confirm.service.confirmRecheck(inspector, RECEIPT);
      expect(confirm.chain.sent[0]).toMatchObject({
        method: 'confirmRecheck',
        args: [RECEIPT],
      });
      const reject = build(waiting);
      await reject.service.rejectRecheck(inspector, RECEIPT, 'Weevils found');
      expect(reject.chain.sent[0].method).toBe('rejectRecheck');
      expect(reject.rechecksRepo.update).toHaveBeenCalledWith(
        { id: 'rc9' },
        { rejectionReason: 'Weevils found' },
      );
      // Only an inspector of the site, and only with one waiting.
      await expect(
        build({ ...waiting, inspecting: false }).service.confirmRecheck(
          inspector,
          RECEIPT,
        ),
      ).rejects.toMatchObject({ response: { code: 'NOT_SITE_INSPECTOR' } });
      await expect(
        build({ receipt: {}, inspecting: true }).service.rejectRecheck(
          inspector,
          RECEIPT,
          'x',
        ),
      ).rejects.toMatchObject({ response: { code: 'NO_RECHECK_PENDING' } });
    });
  });

  describe('the public QR check', () => {
    it('is genuine when the intake still produces the ledger’s fingerprint, never naming the owner', async () => {
      const w = build({ receipt: {} });
      const hash = intakeFingerprint(w.stored[0]);
      const res = await build({
        receipt: {},
        ledger: { status: 1n, detailsHash: hash, quantity: 500n },
      }).service.verify(RECEIPT);
      expect(res).toMatchObject({
        genuine: true,
        quantity: 500,
        site: { name: 'Hub', district: 'Bogura' },
      });
      expect(JSON.stringify(res)).not.toContain(SELLER_ID);
    });

    it('checks a sold part against its parent’s intake', async () => {
      const parentId = '0x' + 'cd'.repeat(32);
      const parent = build({ receipt: { id: parentId } }).stored[0];
      const { service } = build({
        receipt: { parentId, quantity: 100 },
        parent: { id: parentId, parentId: null },
        ledger: {
          status: 1n,
          detailsHash: intakeFingerprint(parent),
          quantity: 100n,
        },
      });
      await expect(service.verify(RECEIPT)).resolves.toMatchObject({
        genuine: true,
        partOfLargerReceipt: true,
      });
    });

    it('is not genuine for a bad id, an unknown receipt or an edited intake', async () => {
      await expect(build().service.verify('nope')).resolves.toMatchObject({
        genuine: false,
      });
      await expect(
        build({ receipt: {} }).service.verify(RECEIPT),
      ).resolves.toMatchObject({ genuine: false });
      await expect(
        build({
          receipt: {},
          ledger: { status: 1n, detailsHash: '0x' + '1'.repeat(64) },
        }).service.verify(RECEIPT),
      ).resolves.toMatchObject({ genuine: false, site: null });
    });
  });
  describe('choosing what the crop is for', () => {
    const seller = (over = {}) =>
      actor(Role.SELLER, { id: SELLER_ID, ...over });

    it('records the holder’s choice on the ledger and shows it', async () => {
      const { service, chain } = build({
        receipt: { purpose: ReceiptPurpose.NOT_CHOSEN },
      });
      await service.choosePurpose(seller(), RECEIPT, ReceiptPurpose.NEW_LOAN);
      expect(chain.sent[0]).toMatchObject({
        method: 'choosePurpose',
        args: [RECEIPT, 2],
      });
      const shown = build({ receipt: { purpose: ReceiptPurpose.FOR_SALE } });
      await expect(
        shown.service.findOne(seller(), RECEIPT),
      ).resolves.toMatchObject({ purpose: ReceiptPurpose.FOR_SALE });
    });

    it('is only for the holder of an issued receipt', async () => {
      await expect(
        build({ receipt: {} }).service.choosePurpose(
          actor(Role.SELLER),
          RECEIPT,
          ReceiptPurpose.FOR_SALE,
        ),
      ).rejects.toMatchObject({ response: { code: 'RECEIPT_NOT_FOUND' } });
      await expect(
        build().service.choosePurpose(
          seller(),
          RECEIPT,
          ReceiptPurpose.FOR_SALE,
        ),
      ).rejects.toThrow(NotFoundException);
      await expect(
        build({
          receipt: {
            status: ReceiptStatus.COLLECTED,
            purpose: ReceiptPurpose.NOT_CHOSEN,
          },
        }).service.choosePurpose(seller(), RECEIPT, ReceiptPurpose.FOR_SALE),
      ).rejects.toMatchObject({
        response: {
          code: 'RECEIPT_NOT_ISSUED',
          details: { status: 'collected' },
        },
      });
    });

    it('moves only as the ledger allows, and pledges only a seller’s crop', async () => {
      const from = (purpose: ReceiptPurpose) =>
        build({ receipt: { purpose } }).service;
      await expect(
        from(ReceiptPurpose.LOAN_SETTLEMENT).choosePurpose(
          seller(),
          RECEIPT,
          ReceiptPurpose.FOR_SALE,
        ),
      ).rejects.toMatchObject({
        response: {
          code: 'PURPOSE_NOT_ALLOWED',
          details: { from: 'loan_settlement', to: 'for_sale' },
        },
      });
      await expect(
        from(ReceiptPurpose.FOR_SALE).choosePurpose(
          seller({ role: Role.BUYER }),
          RECEIPT,
          ReceiptPurpose.LOAN_SETTLEMENT,
        ),
      ).rejects.toThrow(ForbiddenException);
      // Someone who signed up as both may pledge.
      await expect(
        from(ReceiptPurpose.FOR_SALE).choosePurpose(
          seller({ role: Role.BUYER, extraRoles: [Role.SELLER] }),
          RECEIPT,
          ReceiptPurpose.LOAN_SETTLEMENT,
        ),
      ).resolves.toBeDefined();
      await expect(
        from(ReceiptPurpose.NEW_LOAN).choosePurpose(
          seller({ role: Role.BUYER }),
          RECEIPT,
          ReceiptPurpose.FOR_SALE,
        ),
      ).resolves.toBeDefined();
    });

    it('changes nothing while crop is held for orders or a collection', async () => {
      const held = (orders: string | null, releases: string | null) =>
        build({
          receipt: { purpose: ReceiptPurpose.FOR_SALE },
          held: { orders, releases },
        }).service.choosePurpose(seller(), RECEIPT, ReceiptPurpose.NEW_LOAN);
      await expect(held('300', null)).rejects.toMatchObject({
        response: {
          code: 'PURPOSE_PARTS_HELD',
          details: { heldForOrders: 300, releasing: 0 },
        },
      });
      await expect(held(null, '200')).rejects.toThrow(ConflictException);
    });
  });

  describe('edges', () => {
    it('drops the re-check when the ledger refuses it', async () => {
      const { service, chain, rechecks } = build({ receipt: {} });
      chain.fail(revert('ReceiptWrongStatus'));
      await expect(
        service.extend(operator, RECEIPT, {
          checkedOn: '2026-10-13',
          newExpiresOn: '2027-03-31',
        } as never),
      ).rejects.toThrow();
      expect(rechecks).toEqual([]);
    });

    it('puts a site back as it was when the ledger refuses the change', async () => {
      const { service, chain, sites } = build();
      chain.fail(revert('SiteClosed'));
      await expect(
        service.updateSite(actor(Role.ADMIN), SITE, {
          name: 'New Hub',
        } as never),
      ).rejects.toThrow();
      expect(sites.update).toHaveBeenLastCalledWith(
        { id: SITE },
        expect.objectContaining({ name: 'Hub' }),
      );
    });

    it('shows sellers and buyers their own receipts', async () => {
      for (const role of [Role.SELLER, Role.BUYER]) {
        const { service, built } = build();
        const me = actor(role);
        await service.list(me, { skip: 0, limit: 20 } as never);
        expect(built[0].wheres()).toContain('r.owner_id IN (:...owners)');
        expect(built[0].calls).toContainEqual([
          'andWhere',
          'r.owner_id IN (:...owners)',
          { owners: [me.id] },
        ]);
      }
    });

    it('shows a bank’s staff what their bank holds as well', async () => {
      const { service, built } = build({ bankOf: SONALI });
      const rupa = actor(Role.LENDER);
      await service.list(rupa, { skip: 0, limit: 20 } as never);
      expect(built[0].calls).toContainEqual([
        'andWhere',
        'r.owner_id IN (:...owners)',
        { owners: [rupa.id, SONALI] },
      ]);
    });

    it('lists only what the lender holds in its own section', async () => {
      const held = (who: ReturnType<typeof actor>, bankOf?: string) => {
        const { service, built } = build({ bankOf });
        return service
          .list(who, { skip: 0, limit: 20, lenderHeld: 'true' } as never)
          .then(() => built[0].calls);
      };
      // WeGro's for an admin and an auditor; a bank's for its staff.
      for (const role of [Role.ADMIN, Role.AUDITOR, Role.SUPER_ADMIN]) {
        expect(await held(actor(role))).toContainEqual([
          'andWhere',
          'r.owner_id = :lender',
          { lender: WEGRO_LENDER_ID },
        ]);
      }
      expect(await held(actor(Role.LENDER), SONALI)).toContainEqual([
        'andWhere',
        'r.owner_id = :lender',
        { lender: SONALI },
      ]);
      // Accounts acts for no lender's crop: nothing.
      expect(await held(actor(Role.ACCOUNTS))).toContainEqual([
        'andWhere',
        'r.owner_id = :lender',
        { lender: '00000000-0000-0000-0000-000000000000' },
      ]);
    });

    it('names a lender holding crop, and says who may act on it', async () => {
      const wegro = { id: WEGRO_LENDER_ID, name: 'WeGro', nameBn: 'উইগ্রো' };
      const shown = (who: ReturnType<typeof actor>) =>
        build({
          receipt: { ownerId: WEGRO_LENDER_ID },
          lenders: [wegro],
        }).service.findOne(who, RECEIPT);
      await expect(shown(admin)).resolves.toMatchObject({
        owner: {
          kind: 'lender',
          id: WEGRO_LENDER_ID,
          name: 'WeGro',
          nameBn: 'উইগ্রো',
        },
        actsForHolder: true,
      });
      // Accounts sees it, but does not act for WeGro's crop.
      await expect(shown(actor(Role.ACCOUNTS))).resolves.toMatchObject({
        actsForHolder: false,
      });
    });

    it('finds receipts by their number or by the owner as a person', async () => {
      const { service, built } = build({
        ownerSearch: { sql: 'r.owner_id IN (:...people)', params: {} },
      });
      await service.list(admin, {
        skip: 0,
        limit: 20,
        q: 'Rahim',
      } as never);
      await service.list(admin, {
        skip: 0,
        limit: 20,
        q: 'WR-3F9A2C1B',
      } as never);
      expect(built).toHaveLength(2);
    });
  });
});

describe('receipt numbers', () => {
  it('turns what is printed or typed into a range of receipt ids', () => {
    const id = `0x3f9a2c1b${'0'.repeat(56)}`;
    expect(receiptNumberRange('WR-3F9A2C1B')).toEqual({
      idFrom: '0x3f9a2c1b',
      idTo: '0x3f9a2c1bg',
    });
    expect(receiptNumberRange(' 0x3f9a2c ')).toEqual({
      idFrom: '0x3f9a2c',
      idTo: '0x3f9a2cg',
    });
    const exact = receiptNumberRange(id)!;
    expect(exact.idFrom <= id && id < exact.idTo).toBe(true);
    expect(receiptNumberRange('3f9a')).toBeNull(); // too short to mean one
    expect(receiptNumberRange('Maize')).toBeNull();
  });
});
