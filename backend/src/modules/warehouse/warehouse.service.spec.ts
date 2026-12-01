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
  recheckFingerprint,
  WarehouseService,
  receiptNumberRange,
} from './warehouse.service';

const NOW = new Date('2026-10-14T06:00:00Z');
const SELLER_ID = randomUUID();
const SITE = randomUUID();
const INSPECTOR = randomUUID();
const RECEIPT = '0x' + 'ab'.repeat(32);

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
    });
    const rechecks: ReceiptRecheck[] = [];
    const rechecksRepo = fakeRepo({
      create: jest.fn((r: ReceiptRecheck) => ({ ...r, id: 'rc1' })),
      insert: jest.fn(
        (r: ReceiptRecheck) => (rechecks.push(r), Promise.resolve({})),
      ),
      delete: jest.fn(() => (rechecks.pop(), Promise.resolve({}))),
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
                closed: opts.siteClosed ?? false,
              }
            : null,
        ),
      ),
      find: jest.fn(() => Promise.resolve([])),
    });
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
    return { service, stored, rechecks, chain, sites, built };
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

  describe('issuing receipts', () => {
    const dto = {
      sellerId: SELLER_ID,
      produceCode: 'MAIZE',
      quantity: 500,
      intakeDate: '2026-10-14',
      expiresOn: '2027-01-31',
      bagCount: 10,
      moisturePercent: '13.50',
    };

    it('issues to the seller at the operator’s own site, fingerprinting the intake', async () => {
      const { service, stored, chain } = build();
      await service.issue(operator, dto as never);
      const r = stored[0];
      expect(r).toMatchObject({
        siteId: SITE,
        ownerId: SELLER_ID,
        produceCode: 'MAIZE',
        moisturePercent: '13.5',
        originalQuantity: 500,
      });
      expect(r.id).toMatch(/^0x[0-9a-f]{64}$/);
      expect(r.detailsHash).toBe(intakeFingerprint(r));
      expect(chain.sent[0]).toMatchObject({
        method: 'issueReceipt',
        args: [
          r.id,
          uuidToBytes32(SELLER_ID),
          codeToBytes32('MAIZE'),
          500,
          bdDayEnd('2027-01-31'),
          r.detailsHash,
        ],
      });
    });

    it('lists every problem with the dates and moisture together', async () => {
      const err = await build()
        .service.issue(operator, {
          ...dto,
          intakeDate: '2026-10-15',
          expiresOn: '2026-10-13',
          moisturePercent: '101',
        } as never)
        .catch((e: UnprocessableEntityException) => e.getResponse());
      const problems = (err as { details: { problems: object[] } }).details
        .problems;
      expect(problems).toEqual([
        expect.objectContaining({ code: 'INTAKE_IN_FUTURE' }),
        expect.objectContaining({ code: 'EXPIRY_IN_PAST' }),
        expect.objectContaining({ code: 'EXPIRES_BEFORE_INTAKE' }),
        expect.objectContaining({
          code: 'MEASUREMENT_ABOVE_MAX',
          details: {
            key: 'moisturePercent',
            label: 'Moisture',
            labelBn: 'আর্দ্রতা',
            max: 100,
          },
        }),
      ]);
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
      ['fresh produce', {}, { produceCode: 'ONION' }, 'NOT_STORABLE'],
      ['produce not in the catalog', {}, { produceCode: 'RICE' }, undefined],
    ])('refuses %s', async (_l, opts, over, code) => {
      const err = await build(opts as never)
        .service.issue(operator, { ...dto, ...over } as never)
        .catch((e: UnprocessableEntityException) => e);
      expect(err).toBeInstanceOf(UnprocessableEntityException);
      if (code)
        expect(
          (err as UnprocessableEntityException).getResponse(),
        ).toMatchObject({ code });
    });

    it('removes a receipt the ledger refuses', async () => {
      const { service, stored, chain } = build();
      chain.fail(revert('NotASeller'));
      await expect(service.issue(operator, dto as never)).rejects.toThrow();
      expect(stored).toEqual([]);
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
        method: 'extendExpiry',
        args: [RECEIPT, bdDayEnd('2027-03-31'), rechecks[0].recheckHash],
      });
    });

    it('collects only an issued receipt', async () => {
      await expect(
        build({ receipt: { status: ReceiptStatus.LISTED } }).service.collect(
          operator,
          RECEIPT,
        ),
      ).rejects.toThrow(
        'Only an issued receipt can be collected; this one is listed',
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
