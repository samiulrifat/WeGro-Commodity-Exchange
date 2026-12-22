/** Warehouse sites and receipts end to end, against the local chain and a throwaway schema. */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { ContractsRegistry } from '../src/blockchain/contracts.registry';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
import { ReceiptApplier } from '../src/blockchain/indexer/receipt-applier';
import { KeyService } from '../src/blockchain/keys/key.service';
import { TransactionService } from '../src/blockchain/tx/transaction.service';
import { uuidToBytes32 } from '../src/blockchain/utils/ids';
import { bdDate } from '../src/common/time/bd-dates';
import { User } from '../src/modules/users/entities/user.entity';
import { Role } from '../src/modules/users/roles';
import {
  type ChainApp,
  demoToken,
  ledgerDisagreements,
  startChainApp,
  waitForDemoAccounts,
} from './support/chain-app';
import { travel } from './support/chain-time';

const RUN = randomBytes(4).toString('hex').toUpperCase();

describe('Warehouse (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let siteId: string;
  let receiptA: string;
  let receiptB: string;
  /** The first QC, issued and then taken in. */
  let qcA: string;

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    put: (path: string, body: object = {}) =>
      http.put(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    delete: (path: string) =>
      http.delete(`/api${path}`).auth(token, { type: 'bearer' }),
    patch: (path: string, body: object) =>
      http.patch(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });

  /**
   * The holder collects `kg` of a receipt: they ask, and the site's operator
   * hands it over with the code they were given.
   */
  const collect = async (token: string, receiptId: string, kg: number) => {
    const asked = (
      await as(token).post('/releases', { receiptId, quantity: kg }).expect(201)
    ).body.data as { id: string; code: string };
    return as(t.warehouse)
      .post(`/releases/${asked.id}/hand-over`, {
        quantity: kg,
        code: asked.code,
        notes: 'Collected at the gate',
      })
      .expect(200);
  };

  async function day(offset = 0): Promise<string> {
    const now = await chain.app.get(ChainClock).now();
    return bdDate(new Date(now.getTime() + offset * 86_400_000));
  }

  /** Maize at the test site: moisture at most 14%, aflatoxin 20 ppb, 1-tonne lots. */
  const PRODUCT = `MAIZE-${RUN}`;

  /** What the inspector records of the seller's crop at the test site. */
  const check = async (over: object = {}) => ({
    siteId,
    sellerId: user.seller.id,
    productCode: PRODUCT,
    readings: [
      { measure: 'MOISTURE', value: '13.50' },
      { measure: 'AFLATOXIN', value: 8 },
    ],
    quantity: 5000,
    unitKg: 100,
    bagCount: 100,
    moisturePercent: '13.50',
    checkedOn: await day(),
    ...over,
  });

  /** The inspector's QC for the crop: its id. */
  const qc = async (over: object = {}): Promise<string> =>
    (
      await as(t.inspector)
        .post('/quality-checks', await check(over))
        .expect(201)
    ).body.data.id as string;

  /** What the operator records taking the QC's crop in. */
  const intake = async (qualityCheckId: string, over: object = {}) => ({
    qualityCheckId,
    intakeDate: await day(),
    expiresOn: await day(180),
    ...over,
  });

  /** Every unit of a lot. */
  const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  /**
   * Checked by the inspector, taken in by the operator and put up for sale
   * by the seller: an issued receipt's id.
   */
  const issued = async (
    over: { quantity?: number; expiresOn?: string } = {},
  ): Promise<string> => {
    const { expiresOn, ...checked } = over;
    const id = (
      await as(t.warehouse)
        .post(
          '/warehouse-receipts',
          await intake(await qc(checked), expiresOn ? { expiresOn } : {}),
        )
        .expect(201)
    ).body.data.id as string;
    await choose(t.seller, id, 'for_sale').expect(200);
    return id;
  };

  /** The holder says what the crop is for. */
  const choose = (token: string, id: string, purpose: string) =>
    as(token).post(`/warehouse-receipts/${id}/purpose`, { purpose });

  const notesOf = async (token: string, kind: string) =>
    (
      (await as(token).get('/notifications?limit=100').expect(200)).body.data
        .items as Array<{ kind: string; subject: { id: string } | null }>
    ).filter((n) => n.kind === kind);

  beforeAll(async () => {
    chain = await startChainApp({ DEMO_MODE: 'true' });
    http = request(chain.app.getHttpServer());
    db = chain.app.get(DataSource);
    await waitForDemoAccounts(chain);
    for (const r of [
      Role.ADMIN,
      Role.ACCOUNTS,
      Role.WAREHOUSE,
      Role.SELLER,
      Role.BUYER,
      Role.INSPECTOR,
      Role.SUPER_ADMIN,
    ]) {
      t[r] = await demoToken(http, r);
      user[r] = await db
        .getRepository(User)
        .findOneByOrFail({ role: r, isDemo: true });
    }
  });

  afterAll(async () => {
    await chain?.close();
  });

  describe('sites and operators', () => {
    it('registers a site on the ledger and assigns the operator', async () => {
      const res = await as(t.admin)
        .post('/warehouse-sites', {
          name: `Bogura Central ${RUN}`,
          districtCode: 'BOGURA',
          address: 'Shibganj road, Bogura Sadar',
          storageType: 'warehouse',
          lotCount: 30,
        })
        .expect(201);
      siteId = res.body.data.id;
      expect(res.body.data).toMatchObject({
        status: 'registered',
        districtName: 'Bogura',
        operators: [],
        lotCount: 30,
        capacityKg: 30_000,
        unitsUsed: 0,
      });

      const assigned = await as(t.admin)
        .put(`/warehouse-operators/${user.warehouse.id}`, { siteId })
        .expect(200);
      expect(assigned.body.data.operators).toEqual([
        { id: user.warehouse.id, name: 'Demo Warehouse Operator' },
      ]);
      const mine = await as(t.warehouse).get('/warehouse-sites').expect(200);
      expect(mine.body.data.map((s: { id: string }) => s.id)).toEqual([siteId]);
      const one = await as(t.warehouse)
        .get(`/warehouse-sites/${siteId}`)
        .expect(200);
      expect(one.body.data).toMatchObject({ id: siteId, status: 'registered' });
    });

    it('refuses duplicate names and non-operators', async () => {
      await as(t.admin)
        .post('/warehouse-sites', {
          name: `bogura central ${RUN.toLowerCase()}`,
          districtCode: 'BOGURA',
          address: 'Elsewhere, Bogura',
          storageType: 'cold_storage',
          lotCount: 30,
        })
        .expect(409);
      await as(t.admin)
        .put(`/warehouse-operators/${user.seller.id}`, { siteId })
        .expect(422);
      await as(t.warehouse)
        .put(`/warehouse-operators/${user.warehouse.id}`, { siteId })
        .expect(403);
    });
  });

  describe('quality inspectors', () => {
    const notes = async (kind: string) =>
      (
        (await as(t.inspector).get('/notifications?limit=100').expect(200)).body
          .data.items as Array<{ kind: string }>
      ).filter((n) => n.kind === kind);
    const path = () => `/warehouse-sites/${siteId}/inspectors`;

    it('puts an inspector on a site, who then sees it', async () => {
      // Before: none of the sites.
      await as(t.inspector).get(`/warehouse-sites/${siteId}`).expect(404);
      expect(
        (await as(t.inspector).get('/warehouse-sites').expect(200)).body.data,
      ).toEqual([]);

      // Only admins assign, and only a verified inspector.
      await as(t.inspector).put(`${path()}/${user.inspector.id}`).expect(403);
      await as(t.warehouse).put(`${path()}/${user.inspector.id}`).expect(403);
      const wrong = await as(t.admin)
        .put(`${path()}/${user.warehouse.id}`)
        .expect(422);
      expect(wrong.body.code).toBe('INSPECTOR_INVALID');

      const on = await as(t.admin)
        .put(`${path()}/${user.inspector.id}`)
        .expect(200);
      expect(on.body.data.inspectors).toEqual([
        { id: user.inspector.id, name: 'Demo Quality Inspector' },
      ]);
      // Again: nothing changes, nothing sent.
      await as(t.admin).put(`${path()}/${user.inspector.id}`).expect(200);
      expect(await notes('site.inspection-assigned')).toHaveLength(1);

      const sites = (await as(t.inspector).get('/warehouse-sites').expect(200))
        .body.data as Array<{ id: string }>;
      expect(sites.map((x) => x.id)).toEqual([siteId]);
      // They check crop, the operator takes it in: no intake of their own.
      await as(t.inspector).post('/warehouse-receipts', {}).expect(403);

      // What they cover shows before their access is taken away.
      const work = await as(t.super_admin)
        .get(`/participants/${user.inspector.id}/open-work`)
        .expect(200);
      expect(work.body.data.items).toEqual([
        { kind: 'sites_inspected', count: 1 },
      ]);
    });

    it('takes an inspector off a site, after which it is closed to them', async () => {
      const off = await as(t.admin)
        .delete(`${path()}/${user.inspector.id}`)
        .expect(200);
      expect(off.body.data.inspectors).toEqual([]);
      await as(t.admin).delete(`${path()}/${user.inspector.id}`).expect(200);
      expect(await notes('site.inspection-ended')).toHaveLength(1);
      await as(t.inspector).get(`/warehouse-sites/${siteId}`).expect(404);
      // Back on: they check the crop below.
      await as(t.admin).put(`${path()}/${user.inspector.id}`).expect(200);
    });
  });

  describe('issuing', () => {
    it('defines a standard product at the site', async () => {
      await as(t.admin)
        .post('/products', {
          code: PRODUCT,
          name: `Maize ${RUN}`,
          nameBn: `ভুট্টা ${RUN}`,
          produceCode: 'MAIZE',
          qualityLimits: [
            { measure: 'MOISTURE', max: '14.0' },
            { measure: 'AFLATOXIN', max: '20' },
          ],
          lotSize: 1000,
          priceUnitCode: 'KG',
          priceUnitSize: 1,
          tick: '0.10',
          priceLimitPercent: '10',
          siteId,
        })
        .expect(201);
    });

    it('finds the depositing seller by their exact phone number, for site staff only', async () => {
      const phoneOf = async (id: string) =>
        (await as(t.admin).get(`/participants/${id}`).expect(200)).body.data
          .phone as string;
      const sellerPhone = await phoneOf(user.seller.id);
      const found = await as(t.warehouse)
        .get(
          `/warehouse-receipts/depositor?phone=${encodeURIComponent(sellerPhone)}`,
        )
        .expect(200);
      expect(found.body.data).toEqual({
        id: user.seller.id,
        fullName: 'Demo Seller',
      });
      // As people type it, in the local form.
      const local = `0${sellerPhone.slice(-10)}`;
      await as(t.warehouse)
        .get(`/warehouse-receipts/depositor?phone=${local}`)
        .expect(200);
      // A buyer's number, or nobody's: no seller.
      for (const phone of [await phoneOf(user.buyer.id), '01999999999']) {
        const none = await as(t.warehouse)
          .get(
            `/warehouse-receipts/depositor?phone=${encodeURIComponent(phone)}`,
          )
          .expect(404);
        expect(none.body.code).toBe('SELLER_NOT_FOUND');
      }
      await as(t.warehouse).get('/warehouse-receipts/depositor').expect(400);
      // The inspector checking their crop finds them too.
      await as(t.inspector)
        .get(`/warehouse-receipts/depositor?phone=${local}`)
        .expect(200);
      await as(t.buyer)
        .get(`/warehouse-receipts/depositor?phone=${local}`)
        .expect(403);
    });

    it('has the inspector check the crop and issue a QC, which the seller and the site see', async () => {
      const res = await as(t.inspector)
        .post('/quality-checks', await check())
        .expect(201);
      const id = res.body.data.id as string;
      expect(id).toMatch(/^0x[0-9a-f]{64}$/);
      expect(res.body.data).toMatchObject({
        status: 'issued',
        quantity: 5000,
        seller: { id: user.seller.id, name: 'Demo Seller' },
        inspector: { id: user.inspector.id, name: 'Demo Quality Inspector' },
        site: { id: siteId },
        product: { code: PRODUCT },
        produce: { code: 'MAIZE', unit: 'kg' },
        readings: [
          { measure: 'MOISTURE', value: '13.5' },
          { measure: 'AFLATOXIN', value: '8' },
        ],
        moisturePercent: '13.5',
        checkedOn: await day(),
        validUntil: await day(6),
        expired: false,
        receiptId: null,
      });
      // The seller has it to show; the site's operators are told it comes.
      await as(t.seller).get(`/quality-checks/${id}`).expect(200);
      await as(t.buyer).get(`/quality-checks/${id}`).expect(403);
      // A malformed number is never looked up.
      await as(t.seller).get('/quality-checks/0x12').expect(404);
      expect(
        (await notesOf(t.seller, 'qc.issued')).map((n) => n.subject?.id),
      ).toContain(id);
      expect(
        (await notesOf(t.warehouse, 'qc.awaiting-intake')).map(
          (n) => n.subject?.id,
        ),
      ).toContain(id);
      // The operator finds it among the seller's open ones.
      const open = await as(t.warehouse)
        .get(`/quality-checks?sellerId=${user.seller.id}&status=issued`)
        .expect(200);
      expect(open.body.data.map((q: { id: string }) => q.id)).toContain(id);
      // Found by its number too.
      const byNumber = await as(t.admin)
        .get(`/quality-checks?q=QC-${id.slice(2, 10)}`)
        .expect(200);
      expect(byNumber.body.data.map((q: { id: string }) => q.id)).toEqual([id]);
      // Only an inspector issues one.
      await as(t.warehouse)
        .post('/quality-checks', await check())
        .expect(403);
      qcA = id;
    });

    it('has the operator take the crop in against the QC: the receipt is issued at once', async () => {
      const res = await as(t.warehouse)
        .post('/warehouse-receipts', await intake(qcA))
        .expect(201);
      receiptA = res.body.data.id;
      expect(receiptA).toMatch(/^0x[0-9a-f]{64}$/);
      expect(res.body.data).toMatchObject({
        status: 'issued',
        quantity: 5000,
        owner: { kind: 'seller', id: user.seller.id, name: 'Demo Seller' },
        site: { id: siteId },
        produce: { code: 'MAIZE', unit: 'kg' },
        product: { code: PRODUCT, name: `Maize ${RUN}` },
        intake: {
          readings: [
            { measure: 'MOISTURE', value: '13.5' },
            { measure: 'AFLATOXIN', value: '8' },
          ],
          // Five whole 1-tonne lots of ten 100 kg units.
          placements: [1, 2, 3, 4, 5].map((lot) => ({ lot, units: ALL })),
          qualityCheck: {
            id: qcA,
            checkedOn: await day(),
            inspector: {
              id: user.inspector.id,
              name: 'Demo Quality Inspector',
            },
          },
          bagCount: 100,
          moisturePercent: '13.5',
        },
        expired: false,
        verifyUrl: `http://localhost:5173/verify/receipt/${receiptA}`,
      });
      expect(
        (await http.get(`/api/verify/receipts/${receiptA}`).expect(200)).body
          .data.genuine,
      ).toBe(true);
      // The QC is used up, pointing at its receipt.
      const used = await as(t.inspector)
        .get(`/quality-checks/${qcA}`)
        .expect(200);
      expect(used.body.data).toMatchObject({
        status: 'used',
        receiptId: receiptA,
      });
      const again = await as(t.warehouse)
        .post('/warehouse-receipts', await intake(qcA))
        .expect(409);
      expect(again.body.code).toBe('QC_NOT_OPEN');
      expect(
        (await notesOf(t.seller, 'receipt.issued')).map((n) => n.subject?.id),
      ).toContain(receiptA);
      expect(
        (await notesOf(t.inspector, 'qc.used')).map((n) => n.subject?.id),
      ).toContain(receiptA);
      // The next intake starts a sixth lot.
      receiptB = await issued({ quantity: 800 });
      const b = await as(t.warehouse)
        .get(`/warehouse-receipts/${receiptB}`)
        .expect(200);
      expect(b.body.data.intake.placements).toEqual([
        { lot: 6, units: [1, 2, 3, 4, 5, 6, 7, 8] },
      ]);
      const site = await as(t.warehouse)
        .get(`/warehouse-sites/${siteId}`)
        .expect(200);
      expect(site.body.data.unitsUsed).toBe(58);
    });

    it('lets an inspector withdraw an unused QC, which can then not be taken in', async () => {
      const id = await qc({ quantity: 500 });
      await as(t.inspector)
        .post(`/quality-checks/${id}/withdraw`, { reason: 'no' })
        .expect(400);
      await as(t.warehouse)
        .post(`/quality-checks/${id}/withdraw`, { reason: 'Wrong scale used' })
        .expect(403);
      const withdrawn = await as(t.inspector)
        .post(`/quality-checks/${id}/withdraw`, {
          reason: 'Weighed on the wrong scale',
        })
        .expect(200);
      expect(withdrawn.body.data).toMatchObject({
        status: 'withdrawn',
        withdrawalReason: 'Weighed on the wrong scale',
      });
      for (const token of [t.warehouse, t.seller]) {
        expect(
          (await notesOf(token, 'qc.withdrawn')).map((n) => n.subject?.id),
        ).toContain(id);
      }
      const late = await as(t.warehouse)
        .post('/warehouse-receipts', await intake(id))
        .expect(409);
      expect(late.body.code).toBe('QC_NOT_OPEN');
      const twice = await as(t.inspector)
        .post(`/quality-checks/${id}/withdraw`, { reason: 'Again, wrongly' })
        .expect(409);
      expect(twice.body.code).toBe('QC_NOT_OPEN');
      // It held no lot places: the next intake takes lot 6's last units.
      const d = (
        await as(t.warehouse)
          .post(
            '/warehouse-receipts',
            await intake(await qc({ quantity: 200 })),
          )
          .expect(201)
      ).body.data;
      expect(d.intake.placements).toEqual([{ lot: 6, units: [9, 10] }]);
    });

    it('takes crop in whole units of the size the inspector set: one unit, one owner', async () => {
      // 1,500 kg at 70 kg a unit is not whole units; at 75 it is 20.
      const odd = await as(t.inspector)
        .post('/quality-checks', await check({ quantity: 1500, unitKg: 70 }))
        .expect(422);
      expect(odd.body.details.problems).toEqual([
        expect.objectContaining({
          code: 'QUANTITY_NOT_WHOLE_UNITS',
          details: { unit: 70 },
        }),
      ]);
      for (const unitKg of [9, 201]) {
        await as(t.inspector)
          .post('/quality-checks', await check({ quantity: 1800, unitKg }))
          .expect(400);
      }
      const id = await qc({ quantity: 1500, unitKg: 75 });
      const shown = (
        await as(t.inspector).get(`/quality-checks/${id}`).expect(200)
      ).body.data;
      expect(shown).toMatchObject({ quantity: 1500, unitKg: 75, units: 20 });
      const r = (
        await as(t.warehouse)
          .post('/warehouse-receipts', await intake(id))
          .expect(201)
      ).body.data;
      expect(r.unitKg).toBe(75);
      const units = (r.intake.placements as Array<{ units: number[] }>).flatMap(
        (p) => p.units,
      );
      expect(units).toHaveLength(20);
      // Each of its units in the lot register holds 75 kg of it.
      const lots = (
        await as(t.warehouse)
          .get(`/warehouse-sites/${siteId}/lots?limit=100`)
          .expect(200)
      ).body.data as Array<{
        units: Array<{ receiptId: string; kg: number }>;
      }>;
      const held = lots
        .flatMap((l) => l.units)
        .filter((u) => u.receiptId === r.id);
      expect(held).toHaveLength(20);
      expect(new Set(held.map((u) => u.kg))).toEqual(new Set([75]));
      expect(
        (await http.get(`/api/verify/receipts/${r.id}`).expect(200)).body.data
          .genuine,
      ).toBe(true);
    });

    it('refuses bad details and readings, anyone but a seller, and anyone but the site’s staff', async () => {
      const bad = await as(t.inspector)
        .post(
          '/quality-checks',
          await check({
            quantity: 250,
            moisturePercent: '13.55',
            checkedOn: await day(2),
            readings: [{ measure: 'MOISTURE', value: '15.0' }],
          }),
        )
        .expect(422);
      expect(
        bad.body.details.problems.map((p: { code: string }) => p.code),
      ).toEqual([
        'CHECK_IN_FUTURE',
        'QUANTITY_NOT_WHOLE_UNITS',
        'READING_OVER_LIMIT',
        'READING_MISSING',
        'MEASUREMENT_NOT_A_NUMBER',
      ]);
      const old = await as(t.inspector)
        .post('/quality-checks', await check({ checkedOn: await day(-7) }))
        .expect(422);
      expect(old.body.details.problems[0].code).toBe('CHECK_TOO_OLD');

      const unknown = await as(t.inspector)
        .post('/quality-checks', await check({ productCode: 'NOPE' }))
        .expect(404);
      expect(unknown.body.code).toBe('PRODUCT_NOT_FOUND');
      for (const sellerId of [user.buyer.id, randomUUID()]) {
        const notSeller = await as(t.inspector)
          .post('/quality-checks', await check({ sellerId }))
          .expect(422);
        expect(notSeller.body.code).toBe('SELLER_NOT_FOUND');
      }
      await as(t.admin)
        .post('/quality-checks', await check())
        .expect(403);
      // Taking in: dates in order, a QC of this site.
      const id = await qc({ quantity: 100 });
      const dates = await as(t.warehouse)
        .post(
          '/warehouse-receipts',
          await intake(id, {
            intakeDate: await day(2),
            expiresOn: await day(-1),
          }),
        )
        .expect(422);
      expect(
        dates.body.details.problems.map((p: { code: string }) => p.code),
      ).toEqual([
        'INTAKE_IN_FUTURE',
        'EXPIRY_IN_PAST',
        'EXPIRES_BEFORE_INTAKE',
      ]);
      const none = await as(t.warehouse)
        .post('/warehouse-receipts', await intake(`0x${'0'.repeat(64)}`))
        .expect(404);
      expect(none.body.code).toBe('QC_NOT_FOUND');
      await as(t.admin)
        .post('/warehouse-receipts', await intake(id))
        .expect(403);
      await as(t.inspector)
        .post(`/quality-checks/${id}/withdraw`, { reason: 'Test left over' })
        .expect(200);
    });
  });

  describe('choosing what the crop is for', () => {
    it('keeps a new receipt from sale or collection until its seller chooses', async () => {
      const shown = await as(t.seller)
        .get(`/warehouse-receipts/${receiptA}`)
        .expect(200);
      expect(shown.body.data.purpose).toBe('not_chosen');
      const ask = await as(t.seller)
        .post('/orders/asks', {
          receiptId: receiptA,
          quantity: 1000,
          minQuantity: 100,
          price: '30',
          endsOn: await day(1),
        })
        .expect(409);
      expect(ask.body).toMatchObject({
        code: 'RECEIPT_NOT_FOR_SALE',
        details: { purpose: 'not_chosen' },
      });
      const collect = await as(t.seller)
        .post('/releases', { receiptId: receiptA, quantity: 1000 })
        .expect(409);
      expect(collect.body.code).toBe('RECEIPT_NOT_FOR_SALE');
      // Only its holder chooses; staff cannot, and nobody goes back to none.
      await choose(t.buyer, receiptA, 'for_sale').expect(404);
      await choose(t.warehouse, receiptA, 'for_sale').expect(403);
      await choose(t.seller, receiptA, 'not_chosen').expect(400);
    });

    it('pledges the crop for a new loan, puts it back up for sale, and keeps it on the ledger', async () => {
      const loan = await choose(t.seller, receiptA, 'new_loan').expect(200);
      expect(loan.body.data.purpose).toBe('new_loan');
      const pledged = await as(t.seller)
        .post('/orders/asks', {
          receiptId: receiptA,
          quantity: 1000,
          minQuantity: 100,
          price: '30',
          endsOn: await day(1),
        })
        .expect(409);
      expect(pledged.body.details).toEqual({ purpose: 'new_loan' });
      const back = await choose(t.seller, receiptA, 'for_sale').expect(200);
      expect(back.body.data.purpose).toBe('for_sale');
      const twice = await choose(t.seller, receiptA, 'for_sale').expect(409);
      expect(twice.body).toMatchObject({
        code: 'PURPOSE_NOT_ALLOWED',
        details: { from: 'for_sale', to: 'for_sale' },
      });
      const lists = async (purpose: string) =>
        (
          (
            await as(t.seller)
              .get(`/warehouse-receipts?purpose=${purpose}&limit=100`)
              .expect(200)
          ).body.data as Array<{ id: string }>
        ).map((r) => r.id);
      expect(await lists('for_sale')).toContain(receiptA);
      expect(await lists('new_loan')).not.toContain(receiptA);
      // The ledger holds the same choice, and its history shows each one.
      expect(
        (await as(t.admin).get(`/audit/verify/receipt/${receiptA}`).expect(200))
          .body.data,
      ).toMatchObject({ onLedger: true, matches: true, mismatches: [] });
      await chain.app.get(EventIndexerService).catchUp();
      const history = (
        await as(t.admin)
          .get(`/audit/history/receipt/${receiptA}?limit=100`)
          .expect(200)
      ).body.data as Array<{
        event: string;
        details: Record<string, unknown>;
      }>;
      expect(
        history
          .filter((h) => h.event === 'PurposeChosen')
          .map((h) => h.details.purpose),
      ).toEqual(expect.arrayContaining(['new_loan', 'for_sale']));
    });

    it('changes nothing while crop is set aside for a collection', async () => {
      const held = await issued({ quantity: 300 });
      await as(t.seller)
        .post('/releases', { receiptId: held, quantity: 300 })
        .expect(201);
      const res = await choose(t.seller, held, 'loan_settlement').expect(409);
      expect(res.body).toMatchObject({
        code: 'PURPOSE_PARTS_HELD',
        details: { heldForOrders: 0, releasing: 300 },
      });
    });
  });

  describe('verification and access', () => {
    it('lets anyone check a receipt, without seeing its owner', async () => {
      const res = await http
        .get(`/api/verify/receipts/${receiptA}`)
        .expect(200);
      expect(res.body.data).toMatchObject({
        genuine: true,
        product: { code: PRODUCT, name: `Maize ${RUN}` },
        quantity: 5000,
        status: 'issued',
        site: { name: `Bogura Central ${RUN}`, district: 'Bogura' },
        partOfLargerReceipt: false,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/Demo Seller|owner/);
      const qr = await http
        .get(`/api/verify/receipts/${receiptA}/qr.svg`)
        .expect(200);
      expect(qr.headers['content-type']).toMatch(/svg/);

      await db.query(
        `UPDATE warehouse_receipts SET bag_count = 99 WHERE id = $1`,
        [receiptA],
      );
      expect(
        (await http.get(`/api/verify/receipts/${receiptA}`).expect(200)).body
          .data.genuine,
      ).toBe(false);
      await db.query(
        `UPDATE warehouse_receipts SET bag_count = 100 WHERE id = $1`,
        [receiptA],
      );
      expect(
        (
          await http
            .get(`/api/verify/receipts/0x${'00'.repeat(32)}`)
            .expect(200)
        ).body.data.genuine,
      ).toBe(false);
      expect(
        (await http.get('/api/verify/receipts/nonsense').expect(200)).body.data
          .genuine,
      ).toBe(false);
    });

    it('shows receipts to the seller, the site and staff only', async () => {
      for (const token of [t.seller, t.warehouse, t.admin, t.accounts]) {
        await as(token).get(`/warehouse-receipts/${receiptA}`).expect(200);
      }
      await as(t.buyer).get(`/warehouse-receipts/${receiptA}`).expect(404);
      const atSite = await as(t.warehouse)
        .get(`/warehouse-receipts?siteId=${siteId}`)
        .expect(200);
      expect(atSite.body.data.map((r: { id: string }) => r.id)).toEqual(
        expect.arrayContaining([receiptA, receiptB]),
      );
      expect(atSite.body.meta.total).toBeGreaterThanOrEqual(2);
    });
  });

  describe('finding receipts', () => {
    it('finds receipts by the owner, the printed number and the expiry', async () => {
      const ids = async (query: string) =>
        (
          await as(t.admin)
            .get(`/warehouse-receipts?limit=100&${query}`)
            .expect(200)
        ).body.data.map((r: { id: string }) => r.id);
      const q = (text: string) => ids(`q=${encodeURIComponent(text)}`);
      expect(await q('Demo Seller')).toEqual(
        expect.arrayContaining([receiptA, receiptB]),
      );
      expect(await q('emo Seller')).not.toContain(receiptA);
      const printed = `WR-${receiptA.slice(2, 10).toUpperCase()}`;
      expect(await q(printed)).toEqual([receiptA]);
      expect(await q(receiptA)).toEqual([receiptA]);
      expect(await ids(`expiresBy=${await day(181)}`)).toContain(receiptA);
      expect(await ids(`expiresBy=${await day(10)}`)).not.toContain(receiptA);
      // Someone who does not hold it finds nothing by its number.
      const theirs = (
        await as(t.buyer).get(`/warehouse-receipts?q=${printed}`).expect(200)
      ).body.data;
      expect(theirs).toEqual([]);
    });
  });

  describe('re-checks and collection', () => {
    it('extends the term once an inspector confirms a later-dated re-check at the issuing site', async () => {
      const current = (
        await as(t.warehouse).get(`/warehouse-receipts/${receiptB}`).expect(200)
      ).body.data.expiresOn;
      const recheck = (over: object = {}) => ({
        checkedOn: undefined,
        newExpiresOn: undefined,
        readings: [
          { measure: 'MOISTURE', value: '12' },
          { measure: 'AFLATOXIN', value: '6' },
        ],
        notes: 'Dry and clean',
        ...over,
      });
      await as(t.warehouse)
        .post(
          `/warehouse-receipts/${receiptB}/extend`,
          recheck({ checkedOn: await day(), newExpiresOn: current }),
        )
        .expect(422);
      // The crop must still meet its product's limits.
      const wet = await as(t.warehouse)
        .post(
          `/warehouse-receipts/${receiptB}/extend`,
          recheck({
            checkedOn: await day(),
            newExpiresOn: await day(365),
            readings: [
              { measure: 'MOISTURE', value: '15' },
              { measure: 'AFLATOXIN', value: '6' },
            ],
          }),
        )
        .expect(422);
      expect(wet.body.details.problems[0].code).toBe('READING_OVER_LIMIT');

      // Recorded: waiting, the term as it was.
      const first = await as(t.warehouse)
        .post(
          `/warehouse-receipts/${receiptB}/extend`,
          recheck({ checkedOn: await day(), newExpiresOn: await day(300) }),
        )
        .expect(200);
      expect(first.body.data).toMatchObject({
        expiresOn: current,
        recheckPending: true,
      });
      expect(first.body.data.rechecks).toEqual([
        expect.objectContaining({
          readings: [
            { measure: 'MOISTURE', value: '12.0' },
            { measure: 'AFLATOXIN', value: '6' },
          ],
          status: 'pending',
        }),
      ]);
      const again = await as(t.warehouse)
        .post(
          `/warehouse-receipts/${receiptB}/extend`,
          recheck({ checkedOn: await day(), newExpiresOn: await day(310) }),
        )
        .expect(409);
      expect(again.body.code).toBe('RECHECK_PENDING');
      expect(
        (await notesOf(t.inspector, 'recheck.awaiting-inspection')).map(
          (n) => n.subject?.id,
        ),
      ).toContain(receiptB);
      const queue = await as(t.inspector)
        .get('/warehouse-receipts?recheckPending=true&limit=100')
        .expect(200);
      expect(queue.body.data.map((r: { id: string }) => r.id)).toEqual([
        receiptB,
      ]);

      // Rejected: the term stays, and the operator and holder are told.
      await as(t.warehouse)
        .post(`/warehouse-receipts/${receiptB}/recheck/confirm`)
        .expect(403);
      const no = await as(t.inspector)
        .post(`/warehouse-receipts/${receiptB}/recheck/reject`, {
          reason: 'Weevils in two bags',
        })
        .expect(200);
      expect(no.body.data).toMatchObject({
        expiresOn: current,
        recheckPending: false,
      });
      expect(no.body.data.rechecks[0]).toMatchObject({
        status: 'rejected',
        rejectionReason: 'Weevils in two bags',
        decidedBy: { id: user.inspector.id },
      });
      for (const token of [t.warehouse, t.seller]) {
        expect(
          (await notesOf(token, 'recheck.rejected')).map((n) => n.subject?.id),
        ).toContain(receiptB);
      }
      const none = await as(t.inspector)
        .post(`/warehouse-receipts/${receiptB}/recheck/confirm`)
        .expect(409);
      expect(none.body.code).toBe('NO_RECHECK_PENDING');

      // Recorded again and confirmed: extended.
      await as(t.warehouse)
        .post(
          `/warehouse-receipts/${receiptB}/extend`,
          recheck({ checkedOn: await day(), newExpiresOn: await day(365) }),
        )
        .expect(200);
      const res = await as(t.inspector)
        .post(`/warehouse-receipts/${receiptB}/recheck/confirm`)
        .expect(200);
      expect(res.body.data.expiresOn).toBe(await day(365));
      expect(res.body.data.rechecks[1]).toMatchObject({
        status: 'recorded',
        notes: 'Dry and clean',
        decidedBy: { id: user.inspector.id, name: 'Demo Quality Inspector' },
      });
      expect(
        (await notesOf(t.warehouse, 'recheck.confirmed')).map(
          (n) => n.subject?.id,
        ),
      ).toContain(receiptB);
      expect(
        (await notesOf(t.seller, 'receipt.extended')).map((n) => n.subject?.id),
      ).toContain(receiptB);
    });

    it('lets the holder collect unsold goods, once and finally', async () => {
      const held = (
        await as(t.seller).get(`/warehouse-receipts/${receiptB}`).expect(200)
      ).body.data as { quantity: number };
      await collect(t.seller, receiptB, held.quantity);
      const res = await as(t.seller)
        .get(`/warehouse-receipts/${receiptB}`)
        .expect(200);
      expect(res.body.data).toMatchObject({ status: 'collected', quantity: 0 });
      await as(t.seller)
        .post('/releases', { receiptId: receiptB, quantity: 100 })
        .expect(409);
    });
  });

  describe('refusals', () => {
    it('names each problem of a re-check, and refuses a receipt no longer held', async () => {
      const bad = await as(t.warehouse)
        .post(`/warehouse-receipts/${receiptA}/extend`, {
          checkedOn: await day(2),
          newExpiresOn: await day(-2),
        })
        .expect(422);
      expect(
        bad.body.details.problems.map((p: { code: string }) => p.code),
      ).toEqual(expect.arrayContaining(['CHECK_IN_FUTURE', 'EXPIRY_IN_PAST']));
      const collected = await as(t.warehouse)
        .post(`/warehouse-receipts/${receiptB}/extend`, {
          checkedOn: await day(),
          newExpiresOn: await day(400),
        })
        .expect(409);
      expect(collected.body.code).toBe('RECEIPT_WRONG_STATUS');
    });

    it('answers 404 for sites and receipts that do not exist', async () => {
      const code = async (req: request.Test) =>
        (await req.expect(404)).body.code as string;
      expect(
        await code(as(t.admin).get(`/warehouse-sites/${randomUUID()}`)),
      ).toBe('SITE_NOT_FOUND');
      expect(
        await code(as(t.admin).get(`/warehouse-receipts/0x${'0'.repeat(64)}`)),
      ).toBe('RECEIPT_NOT_FOUND');
      expect(
        await code(as(t.admin).get('/warehouse-receipts/not-a-receipt-id')),
      ).toBe('RECEIPT_NOT_FOUND');
      expect(
        await code(
          as(t.admin).patch(`/warehouse-sites/${randomUUID()}`, {
            name: 'Nowhere',
          }),
        ),
      ).toBe('SITE_NOT_FOUND');
      expect(
        await code(
          as(t.warehouse).post(
            `/warehouse-receipts/0x${'0'.repeat(64)}/extend`,
            { checkedOn: await day(), newExpiresOn: await day(30) },
          ),
        ),
      ).toBe('RECEIPT_NOT_FOUND');
    });
  });

  describe('sale', () => {
    /** A key standing in for the order book: moves part of a receipt to a new holder. */
    let move: (id: string, kg: number, to: string) => Promise<unknown>;
    beforeAll(async () => {
      const tx = chain.app.get(TransactionService);
      const book = randomInt(1_000_000, 2 ** 31 - 1);
      await tx.send(KeyService.OPERATOR_INDEX, 'WarehouseReceipt', (c) =>
        c.setLinkedContract.populateTransaction(
          chain.app.get(KeyService).addressOf(book),
          true,
        ),
      );
      const applier = chain.app.get(ReceiptApplier);
      move = async (id, kg, to) =>
        applier.apply(
          await tx.send(book, 'WarehouseReceipt', (c) =>
            c.transferPart.populateTransaction(id, kg, uuidToBytes32(to)),
          ),
        );
    });

    it('mirrors a sale: the buyer gets a split-off receipt and the rest stays issued', async () => {
      await move(receiptA, 2000, user.buyer.id);
      const parent = (
        await as(t.admin).get(`/warehouse-receipts/${receiptA}`).expect(200)
      ).body.data;
      expect(parent).toMatchObject({
        status: 'issued',
        quantity: 3000,
        originalQuantity: 5000,
      });
      expect(parent.children).toHaveLength(1);
      const childId = parent.children[0] as string;
      const child = (
        await as(t.buyer).get(`/warehouse-receipts/${childId}`).expect(200)
      ).body.data;
      expect(child).toMatchObject({
        status: 'issued',
        quantity: 2000,
        parentId: receiptA,
        owner: { kind: 'buyer', id: user.buyer.id, name: 'Demo Buyer' },
      });
      // The seller sees their own receipt, not the buyer's part.
      await as(t.seller).get(`/warehouse-receipts/${childId}`).expect(404);
      const check = (
        await http.get(`/api/verify/receipts/${childId}`).expect(200)
      ).body.data;
      expect(check).toMatchObject({
        genuine: true,
        partOfLargerReceipt: true,
        quantity: 2000,
        status: 'issued',
      });
    });

    it('stays sold out when the ledger is replayed over it', async () => {
      // The rest goes too: the receipt is emptied.
      await move(receiptA, 3000, user.buyer.id);
      const parent = async () =>
        (await as(t.admin).get(`/warehouse-receipts/${receiptA}`).expect(200))
          .body.data as { status: string; quantity: number };
      expect(await parent()).toMatchObject({ status: 'sold_out', quantity: 0 });

      // The indexer then meets the same events: it must not undo the sale.
      await chain.app.get(EventIndexerService).catchUp();
      expect(await parent()).toMatchObject({ status: 'sold_out', quantity: 0 });
    });

    it('refuses to offer a receipt for sale once it has expired by the chain clock', async () => {
      const c = await issued({ quantity: 1000, expiresOn: await day() });
      await travel(chain.app, 2 * 86_400);
      const res = await as(t.seller)
        .post('/orders/asks', {
          receiptId: c,
          quantity: 1000,
          minQuantity: 100,
          price: '30',
          endsOn: await day(1),
        })
        .expect(409);
      expect(res.body.code).toBe('RECEIPT_EXPIRED');
      expect(
        (await as(t.warehouse).get(`/warehouse-receipts/${c}`).expect(200)).body
          .data.expired,
      ).toBe(true);
    });
  });

  describe('holders', () => {
    it('gives part of a receipt to a new holder as a receipt of their own, moving its units', async () => {
      // A key standing in for the order book, linked by the super admin.
      const tx = chain.app.get(TransactionService);
      const book = randomInt(1_000_000, 2 ** 31 - 1);
      await tx.send(KeyService.OPERATOR_INDEX, 'WarehouseReceipt', (c) =>
        c.setLinkedContract.populateTransaction(
          chain.app.get(KeyService).addressOf(book),
          true,
        ),
      );
      // Applied as the backend applies its own sends: syncs and notices.
      const applier = chain.app.get(ReceiptApplier);
      const move = async (id: string, kg: number, to: string) =>
        applier.apply(
          await tx.send(book, 'WarehouseReceipt', (c) =>
            c.transferPart.populateTransaction(id, kg, uuidToBytes32(to)),
          ),
        );
      const indexer = chain.app.get(EventIndexerService);
      const read = async (token: string, id: string) =>
        (await as(token).get(`/warehouse-receipts/${id}`).expect(200)).body
          .data;

      const parent = await issued({ quantity: 1300 });
      const placed = (await read(t.admin, parent)).heldIn as Array<{
        lot: number;
        units: number[];
      }>;
      await move(parent, 300, user.buyer.id);
      await indexer.catchUp();
      const after = await read(t.seller, parent);
      expect(after).toMatchObject({ quantity: 1000, status: 'issued' });
      const childId = after.children[0] as string;
      const child = await read(t.buyer, childId);
      expect(child).toMatchObject({
        status: 'issued',
        quantity: 300,
        owner: { id: user.buyer.id },
        parentId: parent,
        product: { code: PRODUCT },
      });
      // Its crop is the parent's last three units; the parent keeps the rest.
      const flat = (p: Array<{ lot: number; units: number[] }>) =>
        p.flatMap((x) => x.units.map((u) => `${x.lot}.${u}`));
      expect(flat(child.heldIn)).toEqual(flat(placed).slice(-3));
      expect(flat(after.heldIn)).toEqual(flat(placed).slice(0, -3));
      expect(
        (await notesOf(t.buyer, 'receipt.received')).map((n) => n.subject?.id),
      ).toContain(childId);

      // Its holder's to pass on in turn, and the site's to release.
      await move(childId, 100, user.seller.id);
      await indexer.catchUp();
      const passed = await read(t.buyer, childId);
      expect(passed.quantity).toBe(200);
      const grandchild = await read(t.seller, passed.children[0]);
      expect(grandchild.owner.id).toBe(user.seller.id);
      expect(grandchild.heldIn).toHaveLength(1);
      await collect(t.buyer, childId, 200);
      await indexer.catchUp();
      expect((await read(t.buyer, childId)).heldIn).toEqual([]);

      // All of one moved and collected before the copy of the ledger catches
      // up: catching up must not give the emptied receipt its units back.
      const whole = await issued({ quantity: 200 });
      await move(whole, 200, user.buyer.id);
      const gone = (await read(t.seller, whole)).children[0] as string;
      await collect(t.buyer, gone, 200);
      await indexer.catchUp();
      expect((await read(t.admin, whole)).heldIn).toEqual([]);
      expect((await read(t.admin, gone)).heldIn).toEqual([]);
    });
  });

  describe('the lot register', () => {
    type Lot = {
      lot: number;
      units: Array<{
        unit: number;
        receiptId: string;
        product: { code: string };
        owner: { id: string; name: string };
        pending: boolean;
      }>;
    };
    const lots = async (query = '', token = t.warehouse) => {
      const res = await as(token)
        .get(`/warehouse-sites/${siteId}/lots?limit=100&${query}`)
        .expect(200);
      return {
        lots: res.body.data as Lot[],
        total: res.body.meta.total as number,
      };
    };

    // A deposit of its own, and the lots it took.
    let fresh: string;
    let held: number[];
    beforeAll(async () => {
      fresh = await issued({ quantity: 1500 });
      held = (
        (await as(t.warehouse).get(`/warehouse-receipts/${fresh}`).expect(200))
          .body.data.heldIn as Array<{ lot: number }>
      ).map((p) => p.lot);
    });

    it('lists every lot of the site with whose crop each unit holds', async () => {
      const all = await lots();
      expect(all.total).toBe(30);
      expect(all.lots.map((l) => l.lot)).toEqual(
        Array.from({ length: 30 }, (_, i) => i + 1),
      );
      const units = all.lots
        .flatMap((l) => l.units)
        .filter((u) => u.receiptId === fresh);
      expect(units).toHaveLength(15);
      expect(units[0]).toMatchObject({
        product: { code: PRODUCT },
        owner: { id: user.seller.id, name: 'Demo Seller' },
        pending: false,
      });
      // Pages of lots; free lots listed too, empty.
      const page = await as(t.warehouse)
        .get(`/warehouse-sites/${siteId}/lots?limit=4&page=2`)
        .expect(200);
      expect(page.body.data.map((l: Lot) => l.lot)).toEqual([5, 6, 7, 8]);
      expect(all.lots.at(-1)).toEqual({ lot: 30, units: [] });
    });

    it('finds lots by holder, receipt number or product, and filters by product', async () => {
      const lotsOf = async (query: string) =>
        (await lots(query)).lots.map((l) => l.lot);
      const printed = `WR-${fresh.slice(2, 10).toUpperCase()}`;
      expect(await lotsOf(`q=${printed}`)).toEqual(held);
      const has = expect.arrayContaining(held);
      expect(await lotsOf('q=Demo%20Seller')).toEqual(has);
      expect(await lotsOf(`q=${encodeURIComponent(`Maize ${RUN}`)}`)).toEqual(
        has,
      );
      expect(await lotsOf(`q=${PRODUCT}`)).toEqual(has);
      expect(await lotsOf('q=nobody%20here')).toEqual([]);
      expect(await lotsOf(`productCode=${PRODUCT}`)).toEqual(has);
      expect(await lotsOf('productCode=NOPE')).toEqual([]);
    });

    it('shows a site’s register to its staff and the office only', async () => {
      await lots('', t.inspector);
      await lots('', t.admin);
      await as(t.buyer).get(`/warehouse-sites/${siteId}/lots`).expect(403);
      await as(t.seller).get(`/warehouse-sites/${siteId}/lots`).expect(403);
      await as(t.warehouse)
        .get(`/warehouse-sites/${randomUUID()}/lots`)
        .expect(404);
    });
  });

  describe('changing and closing sites', () => {
    it('updates a site and its fingerprint on the ledger', async () => {
      const res = await as(t.admin)
        .patch(`/warehouse-sites/${siteId}`, {
          address: 'New gate, Shibganj road, Bogura Sadar',
          lotCount: 40,
        })
        .expect(200);
      expect(res.body.data).toMatchObject({
        address: 'New gate, Shibganj road, Bogura Sadar',
        lotCount: 40,
        capacityKg: 40_000,
        name: `Bogura Central ${RUN}`,
      });
      const [row] = await db.query(
        'SELECT details_hash FROM warehouse_sites WHERE id = $1',
        [siteId],
      );
      const onLedger = await chain.app
        .get(ContractsRegistry)
        .get('WarehouseReceipt')
        .siteDetails(uuidToBytes32(siteId));
      expect(onLedger).toBe(row.details_hash);
      await as(t.warehouse)
        .patch(`/warehouse-sites/${siteId}`, { lotCount: 50 })
        .expect(403);
      // Never fewer lots than the highest one holding crop.
      const [{ highest }] = await db.query(
        'SELECT MAX(lot) AS highest FROM lot_units WHERE site_id = $1',
        [siteId],
      );
      const small = await as(t.admin)
        .patch(`/warehouse-sites/${siteId}`, { lotCount: highest - 1 })
        .expect(409);
      expect(small.body).toMatchObject({
        code: 'LOTS_IN_USE',
        details: { highest },
      });

      const other = await as(t.admin)
        .post('/warehouse-sites', {
          name: `Rangpur Cold ${RUN}`,
          districtCode: 'RANGPUR',
          address: 'Mahiganj, Rangpur',
          storageType: 'cold_storage',
          lotCount: 30,
        })
        .expect(201);
      await as(t.admin)
        .patch(`/warehouse-sites/${other.body.data.id}`, {
          name: `Bogura Central ${RUN}`,
        })
        .expect(409);
    });

    it('closes a site to new goods and operators, keeping what it holds', async () => {
      const waiting = await qc({ quantity: 100 });
      const closed = await as(t.admin)
        .post(`/warehouse-sites/${siteId}/close`)
        .expect(200);
      expect(closed.body.data.closed).toBe(true);
      // A QC checked before it closed is not taken in; no new one is issued.
      const refused = await as(t.warehouse)
        .post('/warehouse-receipts', await intake(waiting))
        .expect(409);
      expect(refused.body.code).toBe('SITE_CLOSED');
      const noCheck = await as(t.inspector)
        .post('/quality-checks', await check())
        .expect(409);
      expect(noCheck.body.code).toBe('SITE_CLOSED');
      const held = await as(t.warehouse)
        .get(`/warehouse-receipts/${receiptA}`)
        .expect(200);
      expect(held.body.data.site.id).toBe(siteId);

      const closedOnes = await as(t.admin)
        .get('/warehouse-sites?state=closed')
        .expect(200);
      expect(closedOnes.body.data.map((x: { id: string }) => x.id)).toContain(
        siteId,
      );
      const reopened = await as(t.admin)
        .post(`/warehouse-sites/${siteId}/reopen`)
        .expect(200);
      expect(reopened.body.data).toMatchObject({
        closed: false,
        closedAt: null,
      });

      // A second site stays closed, for the rebuild below.
      const rangpur = (
        await as(t.admin).get('/warehouse-sites?q=rangpur cold').expect(200)
      ).body.data;
      expect(rangpur).toHaveLength(1);
      await as(t.admin)
        .post(`/warehouse-sites/${rangpur[0].id}/close`)
        .expect(200);
      const err = await as(t.admin)
        .put(`/warehouse-operators/${user.warehouse.id}`, {
          siteId: rangpur[0].id,
        })
        .expect(409);
      expect(err.body.code).toBe('SITE_CLOSED');
    });

    it('finds sites by words of the name, the address or the district', async () => {
      const names = async (q: string) =>
        (
          await as(t.admin)
            .get(`/warehouse-sites?q=${encodeURIComponent(q)}`)
            .expect(200)
        ).body.data.map((x: { name: string }) => x.name);
      expect(await names('bogura central')).toContain(`Bogura Central ${RUN}`);
      expect(await names('Mahiganj')).toContain(`Rangpur Cold ${RUN}`);
      expect(await names('Rangpur')).toContain(`Rangpur Cold ${RUN}`);
      expect(await names('ogura')).not.toContain(`Bogura Central ${RUN}`);
    });
  });

  describe('integrity', () => {
    it('agrees with the ledger on every record', async () => {
      expect(await ledgerDisagreements(chain)).toEqual([]);
    });

    it('rebuilds identical sites, operators, inspectors and receipts from the ledger', async () => {
      const snapshot = async () => ({
        receipts: await db.query(
          'SELECT id, status, owner_id, quantity, expires_on, parent_id FROM warehouse_receipts ORDER BY id',
        ),
        sites: await db.query(
          'SELECT id, status, closed, closed_at FROM warehouse_sites ORDER BY id',
        ),
        operators: await db.query(
          'SELECT operator_id, site_id FROM warehouse_operators ORDER BY operator_id',
        ),
        inspectors: await db.query(
          'SELECT inspector_id, site_id, assigned FROM warehouse_inspectors ORDER BY inspector_id, site_id',
        ),
        rechecks: await db.query(
          'SELECT id, status FROM receipt_rechecks ORDER BY id',
        ),
        units: await db.query(
          'SELECT site_id, lot, unit, receipt_id FROM lot_units ORDER BY site_id, lot, unit',
        ),
        checks: await db.query(
          'SELECT id, status, receipt_id, used_at IS NULL AS unused FROM quality_checks ORDER BY id',
        ),
        fromChecks: await db.query(
          'SELECT id, quality_check_id FROM warehouse_receipts ORDER BY id',
        ),
      });
      const indexer = chain.app.get(EventIndexerService);
      await indexer.catchUp();
      const before = await snapshot();
      await indexer.reindex();
      await indexer.catchUp();
      expect(await snapshot()).toEqual(before);
    });

    it('refuses impossible quantities at the database level', async () => {
      await expect(
        db.query(
          'UPDATE warehouse_receipts SET quantity = original_quantity + 1 WHERE id = $1',
          [receiptA],
        ),
      ).rejects.toThrow(/ck_warehouse_receipts_quantity/);
    });
  });
});
