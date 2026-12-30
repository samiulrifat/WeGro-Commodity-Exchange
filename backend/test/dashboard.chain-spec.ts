/** The dashboards end to end (the office’s and everyone else’s own), against the local chain and a throwaway schema. */
import { randomInt } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { bdDate } from '../src/common/time/bd-dates';
import { WEGRO_LENDER_ID } from '../src/modules/lenders/entities/lender.entity';
import { User } from '../src/modules/users/entities/user.entity';
import { Role } from '../src/modules/users/roles';
import {
  type ChainApp,
  demoToken,
  startChainApp,
  waitForDemoAccounts,
} from './support/chain-app';
import { travel as chainTravel } from './support/chain-time';
import { market } from './support/market';

interface Queue {
  key: string;
  count: number;
  oldest: Array<{
    id: string;
    title: string;
    params: Record<string, unknown>;
    person: { id: string; name: string } | null;
    since: string;
  }>;
}

const ALL_QUEUES = [
  'participants.pending',
  'trade-proofs.pending',
  'trade-proofs.refund-due',
  'payouts.to-pay',
  'loans.to-record',
  'loans.to-recommend',
  'loans.to-disburse',
  'settlements.to-offer',
  'settlements.to-answer',
  'settlements.to-confirm',
  'settlement-payouts.to-pay',
  'bank-accounts.pending',
  'sites.no-inspector',
  'releases.disputed',
  'surveillance.open',
];

describe('Dashboard (node + database)', () => {
  let chain: ChainApp;
  let m: ReturnType<typeof market>;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let newcomer: string;
  let siteId: string;
  let storeName: string;

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      http.put(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });
  const dashboard = async (token: string) =>
    (await as(token).get('/dashboard').expect(200)).body.data;
  const queue = (d: { queues: Queue[] }, key: string) =>
    d.queues.find((q) => q.key === key)!;

  async function day(offset = 0): Promise<string> {
    const now = await chain.app.get(ChainClock).now();
    return bdDate(new Date(now.getTime() + offset * 86_400_000));
  }

  async function travel(seconds: number) {
    return chainTravel(chain.app, seconds);
  }

  beforeAll(async () => {
    chain = await startChainApp({ DEMO_MODE: 'true' });
    http = request(chain.app.getHttpServer());
    db = chain.app.get(DataSource);
    await waitForDemoAccounts(chain);
    for (const r of [
      Role.SUPER_ADMIN,
      Role.ADMIN,
      Role.ACCOUNTS,
      Role.AUDITOR,
      Role.BUYER,
      Role.SELLER,
      Role.WAREHOUSE,
      Role.INSPECTOR,
      Role.OPERATIONS,
      Role.CRM,
      Role.OUTPUT,
    ]) {
      t[r] = await demoToken(http, r);
      user[r] = await db
        .getRepository(User)
        .findOneByOrFail({ role: r, isDemo: true });
    }

    // A registration left unverified.
    const reg = await as(t.admin)
      .post('/participants', {
        role: 'buyer',
        fullName: 'Waiting Buyer',
        phone: `0198${String(randomInt(1e6, 1e7))}`,
        nid: `${randomInt(2, 9)}${randomInt(1e8, 1e9)}`,
        dateOfBirth: '1988-08-08',
        district: 'DHAKA',
        address: 'Made-up address, Dhaka',
      })
      .expect(201);
    newcomer = reg.body.data.participant.id;

    // Bank details waiting for an admin; the buyer's verified.
    await as(t.seller)
      .put('/me/bank-account', {
        holderName: 'Demo Seller',
        accountNumber: String(randomInt(1e9, 1e10)),
        routingNumber: '200100405',
      })
      .expect(200);
    await as(t.buyer)
      .put('/me/bank-account', {
        holderName: 'Demo Buyer',
        accountNumber: String(randomInt(1e9, 1e10)),
        routingNumber: '200100405',
      })
      .expect(200);
    await as(t.admin)
      .post(`/participants/${user.buyer.id}/bank-account/verify`)
      .expect(200);

    // The seller's maize in store; the buyer's bid takes 100 kg of it.
    m = market(
      as,
      { t, sellerId: user.seller.id, operatorId: user.warehouse.id },
      day,
    );
    await m.siteId();
    // A second site, which no inspector covers yet.
    storeName = `Uncovered Store ${m.run}`;
    siteId = (
      await as(t.admin)
        .post('/warehouse-sites', {
          name: storeName,
          districtCode: 'BOGURA',
          address: 'Station road',
          storageType: 'warehouse',
          lotCount: 30,
        })
        .expect(201)
    ).body.data.id;
    await m.ask(7);
    const placed = await as(t.buyer)
      .post('/orders/bids', {
        productCode: await m.product('MAIZE'),
        quantity: 100,
        price: '30',
        endsOn: await day(7),
      })
      .expect(201);
    expect(placed.body.data.status).toBe('filled');

    // The trade waits for the buyer's payment, on their own dashboard.
    const toPay = queue(
      (await as(t.buyer).get('/dashboard/mine').expect(200)).body.data,
      'my-trades.to-pay',
    );
    expect(toPay).toMatchObject({
      count: 1,
      oldest: [{ params: { quantity: 100, amount: '3000.00' } }],
    });
    const tradeId = toPay.oldest[0]!.id;
    // They pay WeGro and send proof: it waits on Accounts' dashboard.
    const account = (
      await as(t.accounts)
        .post('/payment-accounts', {
          routingNumber: '200100405',
          accountName: 'WEGRO EXCHANGE',
          accountNumber: `55${Date.now() % 1e8}`,
          holdsBalances: true,
        })
        .expect(201)
    ).body.data.id as string;
    const proof = (
      await http
        .post(`/api/trades/${tradeId}/proofs`)
        .auth(t.buyer, { type: 'bearer' })
        .field('paymentAccountId', account)
        .field('amount', '3000')
        .field('transferredOn', bdDate(new Date()))
        .field('method', 'cash')
        .attach('files', Buffer.from('89504e470d0a1a0a', 'hex'), {
          filename: 'slip.png',
          contentType: 'image/png',
        })
        .expect(201)
    ).body.data.id as string;
    expect(
      queue(await dashboard(t.accounts), 'trade-proofs.pending'),
    ).toMatchObject({
      count: 1,
      oldest: [
        {
          id: proof,
          person: { id: user.buyer.id, name: 'Demo Buyer' },
          params: {
            tradeId: Number(tradeId),
            quantity: 100,
            amount: '3000.00',
          },
        },
      ],
    });
    await as(t.accounts)
      .post(`/trade-proofs/${proof}/accept`, {
        paymentReference: `DASH-${Date.now()}`,
      })
      .expect(200);
    // The figures worked out above are a minute old at most.
    await travel(61);
  });

  afterAll(async () => {
    await chain?.close();
  });

  it('lists every queue the admin acts on, oldest first, with names', async () => {
    const d = await dashboard(t.admin);
    // Every queue but the auditors' surveillance alerts and Accounts' own.
    expect(d.queues.map((q: Queue) => q.key)).toEqual(
      ALL_QUEUES.filter(
        (k) =>
          k !== 'surveillance.open' &&
          !k.startsWith('trade-proofs.') &&
          !k.startsWith('payouts.') &&
          !k.startsWith('settlement-payouts.') &&
          !k.startsWith('loans.') &&
          !k.startsWith('settlements.'),
      ),
    );
    const people = queue(d, 'participants.pending');
    expect(people.count).toBe(1);
    expect(people.oldest[0]).toMatchObject({
      id: newcomer,
      person: { id: newcomer, name: 'Waiting Buyer' },
      params: { role: 'buyer' },
    });
    expect(queue(d, 'bank-accounts.pending')).toMatchObject({
      count: 1,
      oldest: [
        {
          person: { id: user.seller.id, name: 'Demo Seller' },
          params: { change: false },
        },
      ],
    });
    // The site no inspector covers (the trading site has one).
    expect(queue(d, 'sites.no-inspector')).toMatchObject({
      count: 1,
      oldest: [
        {
          id: siteId,
          person: null,
          params: { site: storeName, district: 'BOGURA' },
        },
      ],
    });
  });

  it('tailors the queues to each role', async () => {
    const keys = async (token: string) =>
      (await dashboard(token)).queues.map((q: Queue) => q.key);
    // Accounts checks buyers' payments and refunds, pays sellers out and
    // disburses WeGro's agreed loans; no payment waits now.
    expect(await keys(t.accounts)).toEqual([
      'trade-proofs.pending',
      'trade-proofs.refund-due',
      'payouts.to-pay',
      'loans.to-disburse',
      'settlement-payouts.to-pay',
    ]);
    // Operations records WeGro's new applications; CRM sets their terms;
    // Output agrees and confirms Loan Settlements.
    expect(await keys(t.operations)).toEqual(['loans.to-record']);
    expect(await keys(t.crm)).toEqual(['loans.to-recommend']);
    expect(await keys(t.output)).toEqual([
      'settlements.to-offer',
      'settlements.to-answer',
      'settlements.to-confirm',
    ]);
    expect(
      queue(await dashboard(t.accounts), 'trade-proofs.pending').count,
    ).toBe(0);
    expect(await keys(t.auditor)).toEqual(ALL_QUEUES);
    expect(await keys(t.super_admin)).toEqual(ALL_QUEUES);
    for (const token of [t.buyer, t.seller, t.warehouse]) {
      await as(token).get('/dashboard').expect(403);
    }
  });

  it('gives all-time figures and twelve months of trends', async () => {
    const d = await dashboard(t.super_admin);
    expect(d.figures).toMatchObject({
      traded: '3000.00',
      // The seller's receipt, and the buyer's 100 kg of it.
      receiptsStored: 2,
    });
    expect(d.figures.participants.seller).toBeGreaterThan(0);
    expect(d.trends.months).toHaveLength(12);
    expect(d.trends.months[11]).toBe((await day()).slice(0, 7));
    expect(d.trends.traded[11]).toBe('3000.00');
    expect(d.trends.receiptsIssued[11]).toBe(1);
    expect(Date.parse(d.figuresAsOf)).toBeLessThanOrEqual(Date.parse(d.asOf));
  });

  it('works the figures out again once the ledger clock moves on a minute', async () => {
    await m.receipt({ quantity: 100 });
    let d = await dashboard(t.accounts);
    // The figures are a minute old at most.
    expect(d.figures.receiptsStored).toBe(2);
    await travel(61);
    d = await dashboard(t.accounts);
    expect(d.figures.receiptsStored).toBe(3);
  });

  it('puts a disputed collection in the admins’ queue, with whose and where', async () => {
    const held = await m.receipt({ quantity: 1000 });
    const asked = (
      await as(t.seller)
        .post('/releases', { receiptId: held, quantity: 500 })
        .expect(201)
    ).body.data.id as string;
    await as(t.warehouse)
      .post(`/releases/${asked}/dispute`, { reason: 'Truck never came' })
      .expect(200);
    expect(queue(await dashboard(t.admin), 'releases.disputed')).toMatchObject({
      count: 1,
      oldest: [
        {
          id: asked,
          detail: 'Truck never came',
          person: { id: user.seller.id, name: 'Demo Seller' },
          params: { quantity: 500, site: expect.any(String) },
        },
      ],
    });
  });

  describe('everyone else’s own dashboard', () => {
    const mine = async (token: string) =>
      (await as(token).get('/dashboard/mine').expect(200)).body.data;
    let ending: string;
    let collection: string;

    it('shows a seller their orders, trades and receipts, never the buyer', async () => {
      const d = await mine(t.seller);
      expect(d.trading).not.toHaveProperty('balance');
      // The ask, 100 kg of it sold.
      expect(d.trading.openOrders.total).toBe(1);
      expect(d.trading.openOrders.latest[0]).toMatchObject({
        side: 'ask',
        status: 'open',
        remaining: 900,
      });
      expect(d.trading.recentTrades.total).toBe(1);
      const [sold] = d.trading.recentTrades.latest;
      expect(sold).toMatchObject({ mySide: 'sold', quantity: 100 });
      expect(sold.buy).toBeUndefined();
      expect(JSON.stringify(d)).not.toContain(user.buyer.id);
      // Every receipt they hold, the one ending first first.
      const [held] = await db.query(
        `SELECT COUNT(*)::int AS n, SUM(quantity)::int AS kg FROM warehouse_receipts
          WHERE owner_id = $1 AND status = 'issued'`,
        [user.seller.id],
      );
      expect(d.trading.receipts).toMatchObject({
        total: held.n,
        kg: held.kg,
      });
      const ends = d.trading.receipts.endingFirst.map(
        (r: { expiresOn: string }) => r.expiresOn,
      );
      expect(ends).toEqual([...ends].sort((a, b) => a.localeCompare(b)));
      expect(d.sites).toBeNull();
      expect(d.queues.map((q: Queue) => q.key)).toEqual([
        'my-trades.to-pay',
        'my-collections.at-gate',
        'my-receipts.to-choose',
        'my-receipts.ending',
        'my-loans.due',
        'my-qcs.to-bring',
      ]);
      expect(d.deadlines).toEqual([
        'my-trades.to-pay',
        'my-receipts.ending',
        'my-loans.due',
        'my-qcs.to-bring',
      ]);
      // Nothing of theirs to pay for.
      expect(queue(d, 'my-trades.to-pay').count).toBe(0);
      // Every receipt of theirs here was put up for sale.
      expect(queue(d, 'my-receipts.to-choose').count).toBe(0);
      // Nothing checked and waiting to be taken in yet.
      expect(queue(d, 'my-qcs.to-bring').count).toBe(0);
    });

    it('shows a buyer what they bought, never the seller', async () => {
      const d = await mine(t.buyer);
      expect(d.trading.recentTrades.latest[0]).toMatchObject({
        mySide: 'bought',
        quantity: 100,
      });
      expect(d.trading.recentTrades.latest[0].sell).toBeUndefined();
      expect(d.trading.receipts).toMatchObject({ total: 1, kg: 100 });
      expect(d.trading.openOrders).toEqual({ total: 0, latest: [] });
      expect(JSON.stringify(d)).not.toContain(user.seller.id);
      expect(JSON.stringify(d)).not.toContain('Demo Seller');
    });

    it('tells a holder of a collection at the gate and a term ending soon', async () => {
      // Crop kept for ten days only.
      ending = await m.receipt({ quantity: 300, days: 10 });
      collection = (
        await as(t.seller)
          .post('/releases', { receiptId: ending, quantity: 100 })
          .expect(201)
      ).body.data.id as string;
      const d = await mine(t.seller);
      expect(queue(d, 'my-collections.at-gate')).toMatchObject({
        count: 1,
        oldest: [
          {
            id: collection,
            person: null,
            params: { quantity: 100, site: `Test Store ${m.run}` },
          },
        ],
      });
      const soon = queue(d, 'my-receipts.ending');
      expect(soon).toMatchObject({
        count: 1,
        oldest: [
          {
            id: ending,
            params: { quantity: 300, expiresOn: await day(10) },
          },
        ],
      });
      // Its deadline: when the term ends.
      expect(bdDate(new Date(soon.oldest[0].since))).toBe(await day(10));
      // Not the buyer's.
      const theirs = await mine(t.buyer);
      expect(queue(theirs, 'my-collections.at-gate').count).toBe(0);
      expect(queue(theirs, 'my-receipts.ending').count).toBe(0);
    });

    it('shows an operator their site and what waits there', async () => {
      // A QC whose crop waits to be taken in, and a re-check left for the inspector.
      const waiting = await m.qc({ quantity: 200 });
      const rechecked = await m.receipt({ quantity: 400 });
      await as(t.warehouse)
        .post(`/warehouse-receipts/${rechecked}/extend`, {
          checkedOn: await day(),
          newExpiresOn: await day(300),
          readings: [{ measure: 'MOISTURE', value: '12' }],
          notes: 'Dry and clean',
        })
        .expect(200);

      const d = await mine(t.warehouse);
      expect(d.trading).toBeNull();
      const site = await m.siteId();
      expect(d.sites).toHaveLength(1);
      const [stock] = await db.query(
        `SELECT COUNT(*)::int AS n, SUM(quantity)::int AS kg FROM warehouse_receipts
          WHERE site_id = $1 AND status = 'issued'`,
        [site],
      );
      expect(d.sites[0]).toMatchObject({
        site: { id: site, name: `Test Store ${m.run}`, lotCount: 1000 },
        receipts: stock.n,
        kg: stock.kg,
      });
      expect(d.sites[0].site.unitsUsed).toBeGreaterThan(0);
      expect(d.queues.map((q: Queue) => q.key)).toEqual([
        'site-qcs.to-take-in',
        'site-collections.to-hand-over',
        'site-receipts.to-recheck',
        'site-rechecks.with-inspector',
      ]);
      expect(d.deadlines).toEqual([
        'site-qcs.to-take-in',
        'site-receipts.to-recheck',
      ]);
      expect(queue(d, 'site-collections.to-hand-over')).toMatchObject({
        count: 1,
        oldest: [{ id: collection, params: { quantity: 100 } }],
      });
      expect(queue(d, 'site-receipts.to-recheck')).toMatchObject({
        count: 1,
        oldest: [{ id: ending }],
      });
      const toTakeIn = queue(d, 'site-qcs.to-take-in');
      expect(toTakeIn).toMatchObject({
        count: 1,
        oldest: [{ id: waiting, params: { quantity: 200 } }],
      });
      // Its deadline: the QC's last day.
      expect(bdDate(new Date(toTakeIn.oldest[0].since))).toBe(await day(6));
      // The seller is told to bring it.
      expect(queue(await mine(t.seller), 'my-qcs.to-bring')).toMatchObject({
        count: 1,
        oldest: [{ id: waiting, params: { quantity: 200 } }],
      });
      expect(queue(d, 'site-rechecks.with-inspector')).toMatchObject({
        count: 1,
        oldest: [{ id: rechecked, params: { quantity: 400 } }],
      });
      // A receipt with its re-check waiting is not due for another.
      await as(t.warehouse)
        .post(`/warehouse-receipts/${ending}/extend`, {
          checkedOn: await day(),
          newExpiresOn: await day(200),
          readings: [{ measure: 'MOISTURE', value: '12' }],
          notes: 'Still dry',
        })
        .expect(200);
      const after = await mine(t.warehouse);
      expect(queue(after, 'site-receipts.to-recheck').count).toBe(0);
      expect(queue(after, 'site-rechecks.with-inspector').count).toBe(2);
    });

    it('shows an inspector only the sites they cover and the re-checks waiting for them', async () => {
      const d = await mine(t.inspector);
      expect(d.trading).toBeNull();
      expect(d.sites.map((s: { site: { id: string } }) => s.site.id)).toEqual([
        await m.siteId(),
      ]);
      expect(d.queues.map((q: Queue) => q.key)).toEqual([
        'site-rechecks.to-confirm',
      ]);
      expect(d.deadlines).toEqual([]);
      expect(queue(d, 'site-rechecks.to-confirm').count).toBe(2);
      // The uncovered store's work is not theirs.
      expect(JSON.stringify(d)).not.toContain(storeName);
    });

    it('is not the office’s, and the office’s is not theirs', async () => {
      for (const token of [t.super_admin, t.admin, t.accounts, t.auditor]) {
        await as(token).get('/dashboard/mine').expect(403);
      }
      for (const token of [t.buyer, t.seller, t.warehouse, t.inspector]) {
        await as(token).get('/dashboard').expect(403);
      }
    });
  });

  it('passes a WeGro application from Operations to CRM to Accounts, each step in its own queue', async () => {
    const receipt = await m.receipt({ quantity: 1000, purpose: 'new_loan' });
    const loan = (
      await as(t.seller)
        .post('/loans', {
          receiptId: receipt,
          lenderId: WEGRO_LENDER_ID,
          amount: '25000',
          termMonths: 6,
        })
        .expect(201)
    ).body.data as { id: string };
    const step = async (token: string, key: string) =>
      queue(await dashboard(token), key);
    expect(await step(t.operations, 'loans.to-record')).toMatchObject({
      count: 1,
      oldest: [
        {
          id: loan.id,
          person: { id: user.seller.id },
          params: { amount: '25000.00', termMonths: 6, quantity: 1000 },
        },
      ],
    });
    await as(t.operations).post(`/loans/${loan.id}/record`).expect(200);
    expect((await step(t.operations, 'loans.to-record')).count).toBe(0);
    expect(await step(t.crm, 'loans.to-recommend')).toMatchObject({
      count: 1,
      oldest: [{ id: loan.id, params: { amount: '25000.00' } }],
    });
    await as(t.crm)
      .post(`/loans/${loan.id}/recommend`, {
        amount: '20000',
        ratePercent: '10',
        dueDate: await day(90),
      })
      .expect(200);
    // Less than asked: the seller's to accept first.
    expect((await step(t.crm, 'loans.to-recommend')).count).toBe(0);
    expect((await step(t.accounts, 'loans.to-disburse')).count).toBe(0);
    await as(t.seller).post(`/loans/${loan.id}/accept`).expect(200);
    expect(await step(t.accounts, 'loans.to-disburse')).toMatchObject({
      count: 1,
      oldest: [{ id: loan.id, params: { amount: '20000.00' } }],
    });
    await as(t.seller).post(`/loans/${loan.id}/withdraw`).expect(200);
    expect((await step(t.accounts, 'loans.to-disburse')).count).toBe(0);
  });
});
