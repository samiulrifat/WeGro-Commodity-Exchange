/** Warehouse sites and receipts end to end, against the local chain and a throwaway schema. */
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { ContractsRegistry } from '../src/blockchain/contracts.registry';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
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

  async function day(offset = 0): Promise<string> {
    const now = await chain.app.get(ChainClock).now();
    return bdDate(new Date(now.getTime() + offset * 86_400_000));
  }

  const intake = async (over: object = {}) => ({
    sellerId: user.seller.id,
    produceCode: 'MAIZE',
    quantity: 5000,
    bagCount: 100,
    moisturePercent: '13.50',
    storageBay: 'Bay C-4',
    intakeDate: await day(),
    expiresOn: await day(180),
    ...over,
  });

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
          capacityKg: 500000,
        })
        .expect(201);
      siteId = res.body.data.id;
      expect(res.body.data).toMatchObject({
        status: 'registered',
        districtName: 'Bogura',
        operators: [],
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

  describe('issuing', () => {
    it('finds the depositing seller by their exact phone number, for an operator only', async () => {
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
      await as(t.buyer)
        .get(`/warehouse-receipts/depositor?phone=${local}`)
        .expect(403);
    });

    it('issues a receipt to the seller with the intake record in canonical form', async () => {
      const res = await as(t.warehouse)
        .post('/warehouse-receipts', await intake())
        .expect(201);
      receiptA = res.body.data.id;
      expect(receiptA).toMatch(/^0x[0-9a-f]{64}$/);
      expect(res.body.data).toMatchObject({
        status: 'issued',
        quantity: 5000,
        owner: { kind: 'seller', id: user.seller.id, name: 'Demo Seller' },
        site: { id: siteId },
        produce: { code: 'MAIZE', unit: 'kg' },
        intake: {
          bagCount: 100,
          moisturePercent: '13.5',
          storageBay: 'Bay C-4',
        },
        expired: false,
        verifyUrl: `http://localhost:5173/verify/receipt/${receiptA}`,
      });
      receiptB = (
        await as(t.warehouse)
          .post('/warehouse-receipts', await intake({ quantity: 800 }))
          .expect(201)
      ).body.data.id;
    });

    it('refuses bad details, fresh produce, anyone but a seller, and anyone but a site operator', async () => {
      const bad = await as(t.warehouse)
        .post(
          '/warehouse-receipts',
          await intake({
            moisturePercent: '13.55',
            intakeDate: await day(2),
            expiresOn: await day(-1),
          }),
        )
        .expect(422);
      expect(bad.body.details.problems).toHaveLength(4);

      const fresh = await as(t.warehouse)
        .post('/warehouse-receipts', await intake({ produceCode: 'TOMATO' }))
        .expect(422);
      expect(fresh.body.code).toBe('NOT_STORABLE');
      for (const sellerId of [user.buyer.id, randomUUID()]) {
        const notSeller = await as(t.warehouse)
          .post('/warehouse-receipts', await intake({ sellerId }))
          .expect(422);
        expect(notSeller.body.code).toBe('SELLER_NOT_FOUND');
      }
      await as(t.admin)
        .post('/warehouse-receipts', await intake())
        .expect(403);
    });
  });

  describe('verification and access', () => {
    it('lets anyone check a receipt, without seeing its owner', async () => {
      const res = await http
        .get(`/api/verify/receipts/${receiptA}`)
        .expect(200);
      expect(res.body.data).toMatchObject({
        genuine: true,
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

  describe('quality inspectors', () => {
    const notes = async (kind: string) =>
      (
        (await as(t.inspector).get('/notifications?limit=100').expect(200)).body
          .data.items as Array<{ kind: string }>
      ).filter((n) => n.kind === kind);
    const path = () => `/warehouse-sites/${siteId}/inspectors`;

    it('puts an inspector on a site, who then sees it and its receipts only', async () => {
      // Before: none of the sites, none of the receipts.
      await as(t.inspector).get(`/warehouse-sites/${siteId}`).expect(404);
      expect(
        (await as(t.inspector).get('/warehouse-sites').expect(200)).body.data,
      ).toEqual([]);
      await as(t.inspector).get(`/warehouse-receipts/${receiptA}`).expect(404);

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
      await as(t.inspector).get(`/warehouse-receipts/${receiptA}`).expect(200);
      const seen = (
        await as(t.inspector).get('/warehouse-receipts?limit=100').expect(200)
      ).body.data as Array<{ id: string }>;
      expect(seen.map((r) => r.id)).toEqual(
        expect.arrayContaining([receiptA, receiptB]),
      );
      // They confirm, not record: no intake of their own.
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
      await as(t.inspector).get(`/warehouse-receipts/${receiptA}`).expect(404);
      // Back on, for the rebuild check below.
      await as(t.admin).put(`${path()}/${user.inspector.id}`).expect(200);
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
    it('extends the term only after a later-dated re-check at the issuing site', async () => {
      const current = (
        await as(t.warehouse).get(`/warehouse-receipts/${receiptB}`).expect(200)
      ).body.data.expiresOn;
      await as(t.warehouse)
        .post(`/warehouse-receipts/${receiptB}/extend`, {
          checkedOn: await day(),
          newExpiresOn: current,
        })
        .expect(422);
      const res = await as(t.warehouse)
        .post(`/warehouse-receipts/${receiptB}/extend`, {
          checkedOn: await day(),
          newExpiresOn: await day(365),
          moisturePercent: 12,
          notes: 'Dry and clean',
        })
        .expect(200);
      expect(res.body.data.expiresOn).toBe(await day(365));
      expect(res.body.data.rechecks).toEqual([
        expect.objectContaining({
          moisturePercent: '12.0',
          notes: 'Dry and clean',
          status: 'recorded',
        }),
      ]);
    });

    it('marks unsold goods collected, once and finally', async () => {
      await as(t.seller)
        .post(`/warehouse-receipts/${receiptB}/collect`)
        .expect(403);
      const res = await as(t.warehouse)
        .post(`/warehouse-receipts/${receiptB}/collect`)
        .expect(200);
      expect(res.body.data.status).toBe('collected');
      await as(t.warehouse)
        .post(`/warehouse-receipts/${receiptB}/collect`)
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
    let listingId: number;
    const sell = async (quantity: number, ref: string) => {
      const offer = (
        await as(t.buyer)
          .post(`/listings/${listingId}/offers`, { quantity, unitPrice: '31' })
          .expect(201)
      ).body.data.id;
      await as(t.seller).post(`/offers/${offer}/approve`).expect(200);
      return (
        await as(t.accounts)
          .post(`/offers/${offer}/payment`, {
            paymentReference: `${ref}-${RUN}`,
          })
          .expect(200)
      ).body.data.receiptPartId as string;
    };

    it('mirrors a sale: the buyer gets a split-off receipt and the rest stays listed', async () => {
      listingId = (
        await as(t.seller)
          .post('/listings/receipt', {
            receiptId: receiptA,
            askingUnitPrice: '30',
          })
          .expect(201)
      ).body.data.id;
      const childId = await sell(2000, 'SALE');

      const parent = (
        await as(t.admin).get(`/warehouse-receipts/${receiptA}`).expect(200)
      ).body.data;
      expect(parent).toMatchObject({
        status: 'listed',
        quantity: 3000,
        originalQuantity: 5000,
        children: [childId],
      });
      const child = (
        await as(t.buyer).get(`/warehouse-receipts/${childId}`).expect(200)
      ).body.data;
      expect(child).toMatchObject({
        status: 'sold',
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
        status: 'sold',
      });
    });

    it('stays sold out when the ledger is replayed over it', async () => {
      // The rest sells too: a split empties the receipt after it was listed.
      await sell(3000, 'SALE-REST');
      const parent = async () =>
        (await as(t.admin).get(`/warehouse-receipts/${receiptA}`).expect(200))
          .body.data as { status: string; quantity: number };
      expect(await parent()).toMatchObject({ status: 'sold_out', quantity: 0 });

      // The indexer then meets the older listing event: it must not undo the sale.
      await chain.app.get(EventIndexerService).catchUp();
      expect(await parent()).toMatchObject({ status: 'sold_out', quantity: 0 });
    });

    it('refuses to list a receipt once it has expired by the chain clock', async () => {
      const c = (
        await as(t.warehouse)
          .post(
            '/warehouse-receipts',
            await intake({ quantity: 10, expiresOn: await day() }),
          )
          .expect(201)
      ).body.data.id;
      await travel(chain.app, 2 * 86_400);
      const res = await as(t.seller)
        .post('/listings/receipt', { receiptId: c, askingUnitPrice: '30' })
        .expect(409);
      expect(res.body.message).toMatch(/expired/);
      expect(
        (await as(t.warehouse).get(`/warehouse-receipts/${c}`).expect(200)).body
          .data.expired,
      ).toBe(true);
    });
  });

  describe('changing and closing sites', () => {
    it('updates a site and its fingerprint on the ledger', async () => {
      const res = await as(t.admin)
        .patch(`/warehouse-sites/${siteId}`, {
          address: 'New gate, Shibganj road, Bogura Sadar',
          capacityKg: 650000,
        })
        .expect(200);
      expect(res.body.data).toMatchObject({
        address: 'New gate, Shibganj road, Bogura Sadar',
        capacityKg: 650000,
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
        .patch(`/warehouse-sites/${siteId}`, { capacityKg: 1 })
        .expect(403);

      const other = await as(t.admin)
        .post('/warehouse-sites', {
          name: `Rangpur Cold ${RUN}`,
          districtCode: 'RANGPUR',
          address: 'Mahiganj, Rangpur',
          storageType: 'cold_storage',
        })
        .expect(201);
      await as(t.admin)
        .patch(`/warehouse-sites/${other.body.data.id}`, {
          name: `Bogura Central ${RUN}`,
        })
        .expect(409);
    });

    it('closes a site to new goods and operators, keeping what it holds', async () => {
      const closed = await as(t.admin)
        .post(`/warehouse-sites/${siteId}/close`)
        .expect(200);
      expect(closed.body.data.closed).toBe(true);
      const refused = await as(t.warehouse)
        .post('/warehouse-receipts', await intake())
        .expect(409);
      expect(refused.body.code).toBe('SITE_CLOSED');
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
