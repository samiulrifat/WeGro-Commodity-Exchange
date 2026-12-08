/** The dashboards end to end (the office’s and everyone else’s own), against the local chain and a throwaway schema. */
import { randomBytes, randomInt } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { bdDate } from '../src/common/time/bd-dates';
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

const RUN = randomBytes(4).toString('hex').toUpperCase();

/** A minimal JPEG (structure only). */
function jpeg(label: string): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x07]),
    Buffer.from('JFIF\0', 'latin1'),
    Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02]),
    Buffer.from(label, 'latin1'),
    Buffer.from([0xff, 0xd9]),
  ]);
}

interface Queue {
  key: string;
  count: number;
  oldest: Array<{
    id: string;
    title: string;
    params: Record<string, unknown>;
    person: { id: string; name: string } | null;
  }>;
}

const ALL_QUEUES = [
  'participants.pending',
  'bank-accounts.pending',
  'sites.no-inspector',
  'releases.disputed',
  'surveillance.open',
  'pay-ins.to-record',
  'withdrawals.to-pay',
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
  let sent: string;
  let waiting: string;
  let fees: number;
  let refs = 0;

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
  const ref = (what: string) => `DSH-${what}-${RUN}-${++refs}`;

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

    // The buyer pays in twice: one approved, one just sent.
    const account = (
      await as(t.accounts)
        .post('/payment-accounts', {
          routingNumber: '200100405',
          accountName: 'EXCHANGE TRADERS ACCOUNT',
          accountNumber: String(randomInt(1e9, 1e10)),
          holdsBalances: true,
        })
        .expect(201)
    ).body.data.id as string;
    const payIn = async (amount: string) =>
      (
        await http
          .post('/api/pay-ins')
          .auth(t.buyer, { type: 'bearer' })
          .field('paymentAccountId', account)
          .field('amount', amount)
          .field('transferredOn', bdDate(new Date()))
          .field('method', 'cash')
          .field('reference', 'Counter slip')
          .attach('files', jpeg(`dash-${RUN}-${amount}`), 'slip.jpg')
          .expect(201)
      ).body.data.id as string;
    const credited = await payIn('20000');
    await as(t.accounts)
      .post(`/pay-ins/${credited}/record`, {
        statementReference: ref('STMT'),
        amount: '20000',
      })
      .expect(200);
    sent = await payIn('500');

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
    const [trade] = (await as(t.admin).get('/trades').expect(200)).body
      .data as Array<{ id: number }>;
    const both = (await as(t.admin).get(`/trades/${trade.id}`).expect(200)).body
      .data as { buy: { fee: string }; sell: { fee: string } };
    fees = Number(both.buy.fee) + Number(both.sell.fee);

    // The buyer takes money out: once paid, once waiting.
    const out = (
      await as(t.buyer).post('/withdrawals', { amount: '1000' }).expect(201)
    ).body.data.id as string;
    await as(t.accounts)
      .post(`/withdrawals/${out}/pay`, { paymentReference: ref('OUT') })
      .expect(200);
    waiting = (
      await as(t.buyer).post('/withdrawals', { amount: '250' }).expect(201)
    ).body.data.id as string;
  });

  afterAll(async () => {
    await chain?.close();
  });

  it('lists every queue the admin acts on, oldest first, with names', async () => {
    const d = await dashboard(t.admin);
    // Every queue but the auditors' surveillance alerts.
    expect(d.queues.map((q: Queue) => q.key)).toEqual(
      ALL_QUEUES.filter((k) => k !== 'surveillance.open'),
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
    // Money in taka, with whose it is.
    expect(queue(d, 'pay-ins.to-record')).toMatchObject({
      count: 1,
      oldest: [
        {
          id: sent,
          title: 'Pay-in',
          person: { id: user.buyer.id, name: 'Demo Buyer' },
          params: { amount: '500.00' },
        },
      ],
    });
    expect(queue(d, 'withdrawals.to-pay')).toMatchObject({
      count: 1,
      oldest: [{ id: waiting, params: { amount: '250.00' } }],
    });
  });

  it('tailors the queues to each role', async () => {
    const keys = async (token: string) =>
      (await dashboard(token)).queues.map((q: Queue) => q.key);
    expect(await keys(t.accounts)).toEqual([
      'pay-ins.to-record',
      'withdrawals.to-pay',
    ]);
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
      feesEarned: fees.toFixed(2),
      paidOut: '1000.00',
      // The seller's receipt, and the buyer's 100 kg of it.
      receiptsStored: 2,
    });
    expect(fees).toBeGreaterThan(0);
    expect(d.figures.participants.seller).toBeGreaterThan(0);
    expect(d.trends.months).toHaveLength(12);
    expect(d.trends.months[11]).toBe((await day()).slice(0, 7));
    expect(d.trends.traded[11]).toBe('3000.00');
    expect(d.trends.paidOut[11]).toBe('1000.00');
    expect(d.trends.receiptsIssued[11]).toBe(1);
    expect(Date.parse(d.figuresAsOf)).toBeLessThanOrEqual(Date.parse(d.asOf));
  });

  it('works the figures out again once the ledger clock moves on a minute', async () => {
    await as(t.accounts)
      .post(`/withdrawals/${waiting}/pay`, { paymentReference: ref('OUT') })
      .expect(200);
    let d = await dashboard(t.accounts);
    // The queue is live; the figures are a minute old at most.
    expect(queue(d, 'withdrawals.to-pay').count).toBe(0);
    expect(d.figures.paidOut).toBe('1000.00');
    await travel(61);
    d = await dashboard(t.accounts);
    expect(d.figures.paidOut).toBe('1250.00');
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

    it('shows a seller their money, orders, trades and receipts, never the buyer', async () => {
      const d = await mine(t.seller);
      const balance = (await as(t.seller).get('/me/balance').expect(200)).body
        .data;
      expect(d.trading.balance).toEqual(balance);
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
        'my-collections.at-gate',
        'my-receipts.ending',
      ]);
      expect(d.deadlines).toEqual(['my-receipts.ending']);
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
      ending = (
        await as(t.warehouse)
          .post('/warehouse-receipts', {
            sellerId: user.seller.id,
            productCode: await m.product('MAIZE'),
            readings: [{ measure: 'MOISTURE', value: '13.5' }],
            quantity: 300,
            bagCount: 6,
            intakeDate: await day(),
            expiresOn: await day(10),
          })
          .expect(201)
      ).body.data.id as string;
      await as(t.inspector)
        .post(`/warehouse-receipts/${ending}/confirm`)
        .expect(200);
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
      // An intake and a re-check, both left for the inspector.
      const intake = (
        await as(t.warehouse)
          .post('/warehouse-receipts', {
            sellerId: user.seller.id,
            productCode: await m.product('MAIZE'),
            readings: [{ measure: 'MOISTURE', value: '13' }],
            quantity: 200,
            bagCount: 4,
            intakeDate: await day(),
            expiresOn: await day(180),
          })
          .expect(201)
      ).body.data.id as string;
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
        'site-collections.to-hand-over',
        'site-receipts.to-recheck',
        'site-intakes.with-inspector',
        'site-rechecks.with-inspector',
      ]);
      expect(d.deadlines).toEqual(['site-receipts.to-recheck']);
      expect(queue(d, 'site-collections.to-hand-over')).toMatchObject({
        count: 1,
        oldest: [{ id: collection, params: { quantity: 100 } }],
      });
      expect(queue(d, 'site-receipts.to-recheck')).toMatchObject({
        count: 1,
        oldest: [{ id: ending }],
      });
      expect(queue(d, 'site-intakes.with-inspector')).toMatchObject({
        count: 1,
        oldest: [{ id: intake, params: { quantity: 200 } }],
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

    it('shows an inspector only the sites they cover and what waits to be confirmed', async () => {
      const d = await mine(t.inspector);
      expect(d.trading).toBeNull();
      expect(d.sites.map((s: { site: { id: string } }) => s.site.id)).toEqual([
        await m.siteId(),
      ]);
      expect(d.queues.map((q: Queue) => q.key)).toEqual([
        'site-intakes.to-confirm',
        'site-rechecks.to-confirm',
      ]);
      expect(d.deadlines).toEqual([]);
      expect(queue(d, 'site-intakes.to-confirm').count).toBe(1);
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
});
