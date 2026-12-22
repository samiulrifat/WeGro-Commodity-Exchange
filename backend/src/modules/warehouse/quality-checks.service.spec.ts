import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { codeToBytes32, uuidToBytes32 } from '../../blockchain/utils/ids';
import { bdDayEnd } from '../../common/time/bd-dates';
import {
  actor,
  ChainState,
  fakeCatalog,
  fakeClock,
  fakeQueryBuilder,
  fakeRepo,
  fakeTx,
  ParticipantStatus,
  revert,
  Role,
} from '../../../test/support/unit';
import { QcStatus, type QualityCheck } from './entities/quality-check.entity';
import {
  qcFingerprint,
  qcWithdrawalFingerprint,
  QualityChecksService,
} from './quality-checks.service';

const NOW = new Date('2026-10-14T06:00:00Z');
const SITE = randomUUID();
const SELLER = randomUUID();
const QC_ID = '0x' + 'cd'.repeat(32);

const MAIZE_BOG = {
  code: 'MAIZE-BOG',
  name: 'Maize, Bogura',
  nameBn: 'ভুট্টা, বগুড়া',
  produceCode: 'MAIZE',
  siteId: SITE,
  qualityLimits: [
    { measure: 'MOISTURE', max: '14.0' },
    { measure: 'AFLATOXIN', max: '20' },
  ],
};

const VERIFIED_SELLER = {
  id: SELLER,
  role: Role.SELLER,
  status: ParticipantStatus.VERIFIED,
  chainState: ChainState.CONFIRMED,
};

describe('QualityChecksService', () => {
  const inspector = actor(Role.INSPECTOR);
  const operator = actor(Role.WAREHOUSE);

  const build = (
    opts: {
      /** The inspector covers the site. */
      inspecting?: boolean;
      siteClosed?: boolean;
      sellerUser?: object | null;
      products?: Record<string, object>;
      /** The QC already stored (for withdrawing and reading). */
      qc?: Partial<QualityCheck> | null;
      /** What a list or a lookup finds. */
      found?: Partial<QualityCheck>[];
      /** The sites the inspector covers. */
      inspectorSites?: string[];
      /** The operator's site, or null for none. */
      operatorSite?: string | null;
      sellerSearch?: { sql: string; params: object } | null;
    } = {},
  ) => {
    const stored: QualityCheck[] = [];
    const built: ReturnType<typeof fakeQueryBuilder>[] = [];
    const found = (opts.found ?? []).map(
      (f) => ({ ...row(), ...f }) as QualityCheck,
    );
    const qcs = fakeRepo({
      create: jest.fn((r: QualityCheck) => ({ ...r })),
      insert: jest.fn((r: QualityCheck) => {
        stored.push(r);
        return Promise.resolve({});
      }),
      findOneBy: jest.fn(() =>
        Promise.resolve(
          opts.qc === null
            ? null
            : opts.qc
              ? ({ ...row(), ...opts.qc } as QualityCheck)
              : null,
        ),
      ),
      createQueryBuilder: jest.fn(() => {
        const b = fakeQueryBuilder({
          getOne:
            found[0] ??
            (opts.qc ? { ...row(), ...opts.qc } : (stored[0] ?? null)),
          getManyAndCount: [found, found.length],
        });
        built.push(b);
        return b.qb;
      }),
    });
    const sites = fakeRepo({
      findOneBy: jest.fn(() =>
        Promise.resolve({ id: SITE, closed: opts.siteClosed ?? false }),
      ),
      find: jest.fn(() => Promise.resolve([{ id: SITE, name: 'Bogura Hub' }])),
    });
    const inspectors = fakeRepo({
      existsBy: jest.fn(() => Promise.resolve(opts.inspecting ?? true)),
      find: jest.fn(() =>
        Promise.resolve(
          (opts.inspectorSites ?? [SITE]).map((siteId) => ({ siteId })),
        ),
      ),
    });
    const operators = fakeRepo({
      findOne: jest.fn(() =>
        Promise.resolve(
          opts.operatorSite === undefined
            ? { operatorId: operator.id, siteId: SITE }
            : opts.operatorSite === null
              ? null
              : { operatorId: operator.id, siteId: opts.operatorSite },
        ),
      ),
    });
    const users = fakeRepo({
      findOneBy: jest.fn(() =>
        Promise.resolve(
          opts.sellerUser === undefined ? VERIFIED_SELLER : opts.sellerUser,
        ),
      ),
    });
    const catalogProducts = opts.products ?? { 'MAIZE-BOG': MAIZE_BOG };
    const products = fakeRepo({
      findOneBy: jest.fn(({ code }: { code: string }) =>
        Promise.resolve(catalogProducts[code] ?? null),
      ),
      find: jest.fn(() => Promise.resolve(Object.values(catalogProducts))),
    });
    const chain = fakeTx();
    const service = new QualityChecksService(
      qcs as never,
      sites as never,
      inspectors as never,
      operators as never,
      users as never,
      products as never,
      fakeCatalog({
        produceTypes: [{ code: 'MAIZE', unitCode: 'KG', category: 'grain' }],
      }) as never,
      {
        names: (ids: string[]) =>
          Promise.resolve(new Map(ids.map((i) => [i, `Name of ${i}`]))),
      } as never,
      chain.tx as never,
      { apply: jest.fn(() => Promise.resolve()) } as never,
      fakeClock(NOW) as never,
      { condition: () => opts.sellerSearch ?? null } as never,
    );
    return { service, stored, chain, qcs, built };
  };

  /** A QC as stored once issued. */
  const row = (): QualityCheck =>
    ({
      id: QC_ID,
      siteId: SITE,
      sellerId: SELLER,
      productCode: 'MAIZE-BOG',
      produceCode: 'MAIZE',
      quantity: 1500,
      unitKg: 100,
      readings: [
        { measure: 'MOISTURE', value: '13.5' },
        { measure: 'AFLATOXIN', value: '8' },
      ],
      bagCount: 30,
      moisturePercent: null,
      notes: null,
      checkedOn: '2026-10-14',
      validUntil: '2026-10-20',
      detailsHash: '0x' + '11'.repeat(32),
      inspectorId: inspector.id,
      status: QcStatus.ISSUED,
      receiptId: null,
      issuedAt: NOW,
      usedAt: null,
      withdrawnAt: null,
      withdrawalReason: null,
    }) as QualityCheck;

  describe('issuing', () => {
    const dto = {
      siteId: SITE,
      sellerId: SELLER,
      productCode: 'MAIZE-BOG',
      readings: [
        { measure: 'AFLATOXIN', value: 8 },
        { measure: 'MOISTURE', value: '13.50' },
      ],
      quantity: 1500,
      unitKg: 75,
      checkedOn: '2026-10-14',
      bagCount: 30,
      notes: 'Dry, clean',
    };

    it('checks the crop against a product of the site and puts the QC on the ledger, valid a week', async () => {
      const { service, stored, chain } = build();
      const qc = await service.issue(inspector, dto as never);
      const r = stored[0];
      expect(r).toMatchObject({
        siteId: SITE,
        sellerId: SELLER,
        productCode: 'MAIZE-BOG',
        produceCode: 'MAIZE',
        quantity: 1500,
        unitKg: 75,
        // In the product's order, canonical.
        readings: [
          { measure: 'MOISTURE', value: '13.5' },
          { measure: 'AFLATOXIN', value: '8' },
        ],
        bagCount: 30,
        notes: 'Dry, clean',
        checkedOn: '2026-10-14',
        // The day of the check and the six after it.
        validUntil: '2026-10-20',
        inspectorId: inspector.id,
        status: QcStatus.SUBMITTED,
      });
      expect(r.id).toMatch(/^0x[0-9a-f]{64}$/);
      expect(r.detailsHash).toBe(qcFingerprint(r));
      expect(chain.sent[0]).toMatchObject({
        method: 'issueQualityCheck',
        args: [
          r.id,
          uuidToBytes32(SITE),
          uuidToBytes32(SELLER),
          codeToBytes32('MAIZE-BOG'),
          1500,
          75,
          bdDayEnd('2026-10-20') - 1,
          r.detailsHash,
        ],
      });
      expect(qc).toMatchObject({
        product: { code: 'MAIZE-BOG', name: 'Maize, Bogura' },
        produce: { code: 'MAIZE' },
        site: { id: SITE, name: 'Bogura Hub' },
        seller: { id: SELLER },
      });
    });

    it('lists every problem with the day, the crop, the weight and the readings together', async () => {
      const problemsOf = async (over: object) => {
        const err = await build()
          .service.issue(inspector, { ...dto, ...over } as never)
          .catch((e: UnprocessableEntityException) => e.getResponse());
        return (err as { details: { problems: object[] } }).details.problems;
      };
      await expect(
        problemsOf({
          produceCode: 'PADDY',
          checkedOn: '2026-10-15',
          quantity: 1550,
          moisturePercent: '101',
          readings: [
            { measure: 'MOISTURE', value: '16.2' },
            { measure: 'MOISTURE', value: '13' },
            { measure: 'BROKEN_GRAINS', value: '2' },
          ],
        }),
      ).resolves.toEqual([
        expect.objectContaining({
          code: 'PRODUCT_CROP_MISMATCH',
          details: { product: 'MAIZE-BOG', produce: 'PADDY' },
        }),
        expect.objectContaining({ code: 'CHECK_IN_FUTURE' }),
        expect.objectContaining({
          code: 'QUANTITY_NOT_WHOLE_UNITS',
          details: { unit: 75 },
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
      // A check so old its QC would already be over; one a week ago is fine.
      await expect(problemsOf({ checkedOn: '2026-10-07' })).resolves.toEqual([
        expect.objectContaining({
          code: 'CHECK_TOO_OLD',
          details: { days: 7 },
        }),
      ]);
      const { service, stored } = build();
      await service.issue(inspector, {
        ...dto,
        checkedOn: '2026-10-08',
        produceCode: 'MAIZE',
      } as never);
      expect(stored[0].validUntil).toBe('2026-10-14');
    });

    it('asks for a reading that is a number', async () => {
      const err = await build()
        .service.issue(inspector, {
          ...dto,
          readings: [
            { measure: 'MOISTURE', value: 'wet' },
            { measure: 'AFLATOXIN', value: '8' },
          ],
        } as never)
        .catch((e: UnprocessableEntityException) => e.getResponse());
      expect(
        (err as { details: { problems: object[] } }).details.problems,
      ).toEqual([
        expect.objectContaining({
          details: expect.objectContaining({ key: 'readings.MOISTURE' }),
        }),
      ]);
    });

    it.each([
      [
        'an inspector of another site',
        { inspecting: false },
        ForbiddenException,
        'NOT_SITE_INSPECTOR',
      ],
      ['a closed site', { siteClosed: true }, ConflictException, 'SITE_CLOSED'],
      [
        'an unknown seller',
        { sellerUser: null },
        UnprocessableEntityException,
        'SELLER_NOT_FOUND',
      ],
      [
        'someone who is not a seller',
        { sellerUser: { ...VERIFIED_SELLER, role: Role.BUYER } },
        UnprocessableEntityException,
        'SELLER_NOT_FOUND',
      ],
      [
        'a seller not yet verified',
        {
          sellerUser: {
            ...VERIFIED_SELLER,
            status: ParticipantStatus.PENDING,
          },
        },
        UnprocessableEntityException,
        'SELLER_NOT_FOUND',
      ],
      [
        'a product that does not exist',
        { products: {} },
        NotFoundException,
        'PRODUCT_NOT_FOUND',
      ],
      [
        'a product kept at another site',
        { products: { 'MAIZE-BOG': { ...MAIZE_BOG, siteId: randomUUID() } } },
        UnprocessableEntityException,
        'PRODUCT_NOT_AT_SITE',
      ],
    ])('refuses %s', async (_l, opts, type, code) => {
      const err = await build(opts as never)
        .service.issue(inspector, dto as never)
        .catch((e: Error) => e);
      expect(err).toBeInstanceOf(type);
      expect((err as ConflictException).getResponse()).toMatchObject({ code });
    });

    it('removes a QC the ledger refuses, and keeps it when the node fails', async () => {
      const refused = build();
      refused.chain.fail(revert('NotASeller'));
      await expect(
        refused.service.issue(inspector, dto as never),
      ).rejects.toThrow();
      expect(refused.qcs.delete).toHaveBeenCalledWith({
        id: refused.stored[0].id,
      });

      const down = build();
      down.chain.fail(new Error('node down'));
      await expect(down.service.issue(inspector, dto as never)).rejects.toThrow(
        'node down',
      );
      expect(down.qcs.delete).not.toHaveBeenCalled();
    });
  });

  describe('withdrawing', () => {
    it('takes back an unused QC, keeping the reason and sending its fingerprint', async () => {
      const { service, chain, qcs } = build({ qc: {} });
      await service.withdraw(inspector, QC_ID, 'Weighed on the wrong scale');
      expect(chain.sent[0]).toMatchObject({
        method: 'withdrawQualityCheck',
        args: [
          QC_ID,
          qcWithdrawalFingerprint(QC_ID, 'Weighed on the wrong scale'),
        ],
      });
      expect(qcs.update).toHaveBeenCalledWith(
        { id: QC_ID },
        { withdrawalReason: 'Weighed on the wrong scale' },
      );
    });

    it('refuses a QC used or withdrawn, one not found, and an inspector of another site', async () => {
      await expect(
        build({ qc: { status: QcStatus.USED } }).service.withdraw(
          inspector,
          QC_ID,
          'late',
        ),
      ).rejects.toMatchObject({
        response: { code: 'QC_NOT_OPEN', details: { status: 'used' } },
      });
      for (const qc of [null, { status: QcStatus.SUBMITTED }]) {
        await expect(
          build({ qc }).service.withdraw(inspector, QC_ID, 'x'),
        ).rejects.toThrow(NotFoundException);
      }
      await expect(
        build({ qc: {} }).service.withdraw(inspector, 'not-an-id', 'x'),
      ).rejects.toMatchObject({ response: { code: 'QC_NOT_FOUND' } });
      await expect(
        build({ qc: {}, inspecting: false }).service.withdraw(
          inspector,
          QC_ID,
          'x',
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('reading', () => {
    const page = { skip: 0, limit: 20, page: 1 };

    it('shows each person only their QCs: staff all, site staff their sites, a seller their own', async () => {
      const scoped = async (who: ReturnType<typeof actor>, opts = {}) => {
        const b = build(opts);
        await b.service.list(who, page as never);
        return JSON.stringify(b.built[0].calls);
      };
      expect(await scoped(actor(Role.AUDITOR))).not.toContain('c.site_id IN');
      expect(await scoped(inspector, { inspectorSites: [SITE] })).toContain(
        SITE,
      );
      expect(await scoped(operator)).toContain(SITE);
      // An operator with no site, and an inspector with none, see nothing.
      for (const [who, opts] of [
        [operator, { operatorSite: null }],
        [inspector, { inspectorSites: [] }],
      ] as const) {
        expect(await scoped(who, opts)).toContain(
          '00000000-0000-0000-0000-000000000000',
        );
      }
      const seller = actor(Role.SELLER, { id: SELLER });
      expect(await scoped(seller)).toContain('c.seller_id = :me');
    });

    it('filters by status, site and seller, and finds by QC number or seller', async () => {
      const b = build({
        sellerSearch: { sql: 'c.seller_id IN (:...people)', params: {} },
        found: [{}, { status: QcStatus.ISSUED, validUntil: '2026-10-13' }],
      });
      const res = await b.service.list(actor(Role.ADMIN), {
        ...page,
        status: QcStatus.ISSUED,
        siteId: SITE,
        sellerId: SELLER,
        q: 'QC-CDCDCD',
      } as never);
      expect(res.items).toHaveLength(2);
      // Issued but past its last day.
      expect(res.items.map((d) => d.expired)).toEqual([false, true]);
      const calls = JSON.stringify(b.built[0].calls);
      expect(calls).toContain('c.status = :st');
      expect(calls).toContain('c.site_id = :sid');
      expect(calls).toContain('c.seller_id = :seller');
      // Words that are no number search only the seller.
      await b.service.list(actor(Role.ADMIN), { ...page, q: 'Rahim' } as never);
      await b.service.list(actor(Role.ADMIN), { ...page, q: '  ' } as never);
      expect(b.built).toHaveLength(3);
    });

    it('answers 404 for a QC the reader may not see or that is not there', async () => {
      const b = build();
      await expect(b.service.findOne(operator, QC_ID)).rejects.toMatchObject({
        response: { code: 'QC_NOT_FOUND' },
      });
      await expect(
        build({ found: [{}] }).service.findOne(operator, QC_ID),
      ).resolves.toMatchObject({ id: QC_ID, status: QcStatus.ISSUED });
    });

    it('lists nothing as nothing', async () => {
      const res = await build().service.list(operator, page as never);
      expect(res.items).toEqual([]);
    });
  });
});
