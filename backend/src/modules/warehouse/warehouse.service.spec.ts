import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  codeToBytes32,
  uuidToBytes32,
  ZERO_BYTES32,
} from '../../blockchain/utils/ids';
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
import { ReceiptStatus } from './warehouse.enums';
import {
  intakeFingerprint,
  placeInUnits,
  recheckFingerprint,
  rejectionFingerprint,
  WarehouseService,
  receiptNumberRange,
} from './warehouse.service';

const NOW = new Date('2026-10-14T06:00:00Z');
const SELLER_ID = randomUUID();
const SITE = randomUUID();
const INSPECTOR = randomUUID();
const RECEIPT = '0x' + 'ab'.repeat(32);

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
        storageBay: 'B2',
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
      // The lot units now holding each receipt's crop.
      query: jest.fn(() => Promise.resolve(opts.units ?? [])),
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
    const chain = fakeTx();
    const service = new WarehouseService(
      config({ PUBLIC_APP_URL: 'https://app.example' }),
      sites as never,
      operators as never,
      inspectors as never,
      receipts as never,
      rechecksRepo as never,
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

    it('is only for an operator assigned to a site', async () => {
      await expect(
        build({ site: null }).service.depositor(operator, '01711000001'),
      ).rejects.toMatchObject({ response: { code: 'NOT_SITE_OPERATOR' } });
    });
  });

  describe('recording intakes', () => {
    const dto = {
      sellerId: SELLER_ID,
      productCode: 'MAIZE-BOG',
      readings: [
        { measure: 'AFLATOXIN', value: 8 },
        { measure: 'MOISTURE', value: '13.50' },
      ],
      quantity: 1500,
      intakeDate: '2026-10-14',
      expiresOn: '2027-01-31',
      bagCount: 30,
    };

    it('records a product of the operator’s own site, with its readings and lots, for an inspector', async () => {
      const { service, stored, chain, tx } = build();
      await service.issue(operator, dto as never);
      const r = stored[0];
      expect(r).toMatchObject({
        siteId: SITE,
        ownerId: SELLER_ID,
        produceCode: 'MAIZE',
        productCode: 'MAIZE-BOG',
        status: ReceiptStatus.SUBMITTED,
        originalQuantity: 1500,
        // In the product's order, canonical.
        readings: [
          { measure: 'MOISTURE', value: '13.5' },
          { measure: 'AFLATOXIN', value: '8' },
        ],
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
        args: [
          r.id,
          uuidToBytes32(SELLER_ID),
          codeToBytes32('MAIZE-BOG'),
          1500,
          bdDayEnd('2027-01-31'),
          r.detailsHash,
        ],
      });
    });

    it('lists every problem with the dates, the crop and the readings together', async () => {
      const err = await build()
        .service.issue(operator, {
          ...dto,
          produceCode: 'PADDY',
          quantity: 1550,
          intakeDate: '2026-10-15',
          expiresOn: '2026-10-13',
          moisturePercent: '101',
          readings: [
            { measure: 'MOISTURE', value: '16.2' },
            { measure: 'MOISTURE', value: '13' },
            { measure: 'BROKEN_GRAINS', value: '2' },
          ],
        } as never)
        .catch((e: UnprocessableEntityException) => e.getResponse());
      const problems = (err as { details: { problems: object[] } }).details
        .problems;
      expect(problems).toEqual([
        expect.objectContaining({
          code: 'PRODUCT_CROP_MISMATCH',
          details: { product: 'MAIZE-BOG', produce: 'PADDY' },
        }),
        expect.objectContaining({ code: 'INTAKE_IN_FUTURE' }),
        expect.objectContaining({ code: 'EXPIRY_IN_PAST' }),
        expect.objectContaining({ code: 'EXPIRES_BEFORE_INTAKE' }),
        expect.objectContaining({
          code: 'QUANTITY_NOT_WHOLE_UNITS',
          details: { unit: 100 },
        }),
        expect.objectContaining({
          code: 'READING_OVER_LIMIT',
          details: { measure: 'MOISTURE', value: '16.2', max: '14.0' },
        }),
        expect.objectContaining({
          code: 'READING_REPEATED',
          details: { measure: 'MOISTURE' },
        }),
        expect.objectContaining({
          code: 'READING_NOT_LIMITED',
          details: { product: 'MAIZE-BOG', measure: 'BROKEN_GRAINS' },
        }),
        expect.objectContaining({
          code: 'READING_MISSING',
          details: { measure: 'AFLATOXIN' },
        }),
        expect.objectContaining({
          code: 'MEASUREMENT_ABOVE_MAX',
          details: expect.objectContaining({ key: 'moisturePercent' }),
        }),
      ]);
    });

    it('asks for a reading that is a number, and not for one it cannot read', async () => {
      const err = await build()
        .service.issue(operator, {
          ...dto,
          readings: [
            { measure: 'MOISTURE', value: 'wet' },
            { measure: 'AFLATOXIN', value: '8' },
          ],
        } as never)
        .catch((e: UnprocessableEntityException) => e.getResponse());
      expect(
        (err as { details: { problems: Array<{ code: string }> } }).details
          .problems,
      ).toEqual([
        expect.objectContaining({
          details: expect.objectContaining({ key: 'readings.MOISTURE' }),
        }),
      ]);
      // The crop given is the product's: fine.
      const { service, stored } = build();
      await service.issue(operator, { ...dto, produceCode: 'MAIZE' } as never);
      expect(stored).toHaveLength(1);
    });

    it.each([
      ['an operator without a site', { site: null }, {}, 'NOT_SITE_OPERATOR'],
      ['an unknown seller', { sellerUser: null }, {}, 'SELLER_NOT_FOUND'],
      [
        'someone who is not a seller',
        {
          sellerUser: {
            role: Role.BUYER,
            status: ParticipantStatus.VERIFIED,
            chainState: ChainState.CONFIRMED,
          },
        },
        {},
        'SELLER_NOT_FOUND',
      ],
      [
        'a seller not yet verified',
        {
          sellerUser: {
            role: Role.SELLER,
            status: ParticipantStatus.PENDING,
            chainState: ChainState.CONFIRMED,
          },
        },
        {},
        'SELLER_NOT_FOUND',
      ],
      [
        'a seller the ledger has not confirmed',
        {
          sellerUser: {
            role: Role.SELLER,
            status: ParticipantStatus.VERIFIED,
            chainState: ChainState.SUBMITTED,
          },
        },
        {},
        'SELLER_NOT_FOUND',
      ],
      [
        'a product kept at another site',
        { products: { 'MAIZE-BOG': { ...MAIZE_BOG, siteId: randomUUID() } } },
        {},
        'PRODUCT_NOT_AT_SITE',
      ],
    ])('refuses %s', async (_l, opts, over, code) => {
      const err = await build(opts as never)
        .service.issue(operator, { ...dto, ...over } as never)
        .catch((e: UnprocessableEntityException) => e);
      expect(err).toBeInstanceOf(UnprocessableEntityException);
      expect((err as UnprocessableEntityException).getResponse()).toMatchObject(
        { code },
      );
    });

    it('answers 404 for a product that does not exist', async () => {
      await expect(
        build().service.issue(operator, {
          ...dto,
          productCode: 'NOPE',
        } as never),
      ).rejects.toThrow(NotFoundException);
    });

    it('removes an intake the ledger refuses, and with it its lot places', async () => {
      const { service, stored, chain } = build();
      chain.fail(revert('NotASeller'));
      await expect(service.issue(operator, dto as never)).rejects.toThrow();
      expect(stored).toEqual([]);
    });

    it('keeps the intake when the node itself fails', async () => {
      const { service, stored, chain } = build();
      chain.fail(new Error('node down'));
      await expect(service.issue(operator, dto as never)).rejects.toThrow(
        'node down',
      );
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
        response: { code: 'WAREHOUSE_FULL', details: { freeKg: 900 } },
      });
      await expect(placeInUnits(m as never, SITE, 9)).resolves.toEqual([
        { lot: 1, units: [1, 2, 3, 5, 6, 7, 8, 9, 10] },
      ]);
    });
  });

  describe('inspecting intakes', () => {
    const inspector = actor(Role.INSPECTOR, { id: INSPECTOR });
    const pending = { receipt: { status: ReceiptStatus.PENDING } };

    it('lets an inspector of the site confirm a pending intake', async () => {
      const { service, chain } = build({ ...pending, inspecting: true });
      await service.confirm(inspector, RECEIPT);
      expect(chain.sent[0]).toMatchObject({
        method: 'confirmIntake',
        args: [RECEIPT],
      });
    });

    it('lets them reject it, keeping the reason and sending its fingerprint', async () => {
      const { service, chain, receipts } = build({
        ...pending,
        inspecting: true,
      });
      await service.reject(inspector, RECEIPT, 'Moisture 16.2% on re-sampling');
      expect(chain.sent[0]).toMatchObject({
        method: 'rejectIntake',
        args: [
          RECEIPT,
          rejectionFingerprint(RECEIPT, 'Moisture 16.2% on re-sampling'),
        ],
      });
      expect(receipts.update).toHaveBeenCalledWith(
        { id: RECEIPT },
        { rejectionReason: 'Moisture 16.2% on re-sampling' },
      );
    });

    it('refuses an inspector of another site, and an intake already decided', async () => {
      await expect(
        build(pending).service.confirm(inspector, RECEIPT),
      ).rejects.toMatchObject({ response: { code: 'NOT_SITE_INSPECTOR' } });
      await expect(
        build({ receipt: {}, inspecting: true }).service.reject(
          inspector,
          RECEIPT,
          'late',
        ),
      ).rejects.toMatchObject({
        response: { code: 'INTAKE_NOT_PENDING', details: { status: 'issued' } },
      });
      await expect(
        build({ inspecting: true }).service.confirm(inspector, RECEIPT),
      ).rejects.toThrow(NotFoundException);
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

    it('collects only an issued receipt', async () => {
      await expect(
        build({ receipt: { status: ReceiptStatus.COLLECTED } }).service.collect(
          operator,
          RECEIPT,
        ),
      ).rejects.toThrow(
        'Only an issued receipt can be collected; this one is collected',
      );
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
        await service.list(actor(role), { skip: 0, limit: 20 } as never);
        expect(built[0].wheres()).toContain('r.owner_id = :me');
      }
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
