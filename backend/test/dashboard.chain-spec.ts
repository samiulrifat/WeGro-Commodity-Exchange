/** The staff dashboard end to end, against the local chain and a throwaway schema. */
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
  urgent?: Record<string, number>;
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
  'listings.pending',
  'deal-proofs.pending',
  'deals.awaiting-payment',
  'deliveries.discrepancy',
  'payouts.due',
  'pay-ins.to-record',
  'pay-ins.to-approve',
  'withdrawals.to-pay',
  'withdrawals.to-confirm',
];

describe('Dashboard (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let newcomer: string;
  let pendingListing: number;
  let deal: number;
  let delivered: number;
  let short: number;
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

    // Bank details waiting for an admin.
    await as(t.seller)
      .put('/me/bank-account', {
        holderName: 'Demo Seller',
        accountNumber: String(randomInt(1e9, 1e10)),
        routingNumber: '200100405',
      })
      .expect(200);

    // An outside seller's listing waiting for approval.
    const photo = await http
      .post('/api/photos')
      .auth(t.seller, { type: 'bearer' })
      .attach('file', jpeg(`dash-${RUN}`), 'goods.jpg')
      .expect(201);
    pendingListing = (
      await as(t.seller)
        .post('/listings/external', {
          produceCode: 'TOMATO',
          quantity: 500,
          askingUnitPrice: '25',
          districtCode: 'MUNSHIGANJ',
          description: 'Sorted and crated',
          photoIds: [photo.body.data.id],
        })
        .expect(201)
    ).body.data.id;

    // The seller's maize in store: an unpaid deal.
    const m = market(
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
    const listing = await m.listing(await m.receipt({ quantity: 3000 }), '42');
    deal = await m.deal(listing, 200, '41');

    // Another receipt: one deal delivered in full, one delivered short.
    const sold = await m.listing(await m.receipt({ quantity: 1000 }), '30');
    delivered = await m.deal(sold, 100, '30');
    await m.pay(delivered);
    for (const token of [t.buyer, t.warehouse]) {
      await as(token)
        .post(`/offers/${delivered}/delivery`, { quantity: 100 })
        .expect(200);
    }
    short = await m.deal(sold, 50, '30');
    await m.pay(short);
    await as(t.buyer)
      .post(`/offers/${short}/delivery`, { quantity: 45 })
      .expect(200);
  });

  afterAll(async () => {
    await chain?.close();
  });

  it('lists every queue the admin acts on, oldest first, with names', async () => {
    const d = await dashboard(t.admin);
    expect(d.queues.map((q: Queue) => q.key)).toEqual(ALL_QUEUES);
    const people = queue(d, 'participants.pending');
    expect(people.count).toBe(1);
    expect(people.oldest[0]).toMatchObject({
      id: newcomer,
      person: { id: newcomer, name: 'Waiting Buyer' },
      params: { role: 'buyer' },
    });
    expect(queue(d, 'bank-accounts.pending').oldest[0]).toMatchObject({
      person: { id: user.seller.id, name: 'Demo Seller' },
      params: { change: false },
    });
    // The site no inspector covers (the deals' site has one).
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
    expect(queue(d, 'listings.pending')).toMatchObject({
      count: 1,
      oldest: [
        {
          id: String(pendingListing),
          person: { id: user.seller.id },
          params: { produce: 'TOMATO', quantity: '500', unitPrice: '25.00' },
        },
      ],
    });
    expect(queue(d, 'deals.awaiting-payment')).toMatchObject({
      count: 1,
      urgent: { overdue: 0 },
      oldest: [{ id: String(deal), params: { id: deal } }],
    });
    expect(queue(d, 'deliveries.discrepancy')).toMatchObject({
      count: 1,
      oldest: [
        {
          id: String(short),
          params: { quantity: '50', buyer: '45', handler: null },
        },
      ],
    });
    // The seller is paid the deal less the Tk 20 seller fee.
    expect(queue(d, 'payouts.due')).toMatchObject({
      count: 1,
      oldest: [
        {
          id: String(delivered),
          person: { id: user.seller.id, name: 'Demo Seller' },
          params: { amount: '2980.00' },
        },
      ],
    });
    expect(queue(d, 'deal-proofs.pending')).toMatchObject({
      count: 0,
      oldest: [],
    });
  });

  it('tailors the queues to each role', async () => {
    const keys = async (token: string) =>
      (await dashboard(token)).queues.map((q: Queue) => q.key);
    expect(await keys(t.accounts)).toEqual([
      'deal-proofs.pending',
      'deals.awaiting-payment',
      'payouts.due',
      'pay-ins.to-record',
      'pay-ins.to-approve',
      'withdrawals.to-pay',
      'withdrawals.to-confirm',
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
      salesDelivered: '3000.00',
      // Buyer fees once paid: Tk 20 on each paid deal.
      feesEarned: '40.00',
      sellerPayouts: '0.00',
      receiptsStored: 3,
    });
    expect(d.figures.participants.seller).toBeGreaterThan(0);
    expect(d.trends.months).toHaveLength(12);
    expect(d.trends.months[11]).toBe((await day()).slice(0, 7));
    expect(d.trends.salesDelivered[11]).toBe('3000.00');
    expect(d.trends.receiptsIssued[11]).toBe(2);
    expect(Date.parse(d.figuresAsOf)).toBeLessThanOrEqual(Date.parse(d.asOf));
  });

  it('flags what becomes urgent by the ledger clock, and counts the payout', async () => {
    await as(t.accounts)
      .post(`/offers/${delivered}/seller-payout`, {
        paymentReference: `DSH-PAYOUT-${RUN}`,
      })
      .expect(200);
    // A deal holds for 7 days (168 h): 20 h left.
    await travel(148 * 3600);
    let d = await dashboard(t.accounts);
    expect(queue(d, 'deals.awaiting-payment').urgent).toEqual({ overdue: 0 });
    expect(queue(d, 'payouts.due').count).toBe(0);
    await travel(3 * 86_400);
    d = await dashboard(t.accounts);
    expect(queue(d, 'deals.awaiting-payment').urgent).toEqual({ overdue: 1 });
    // The figures were worked out again: the ledger clock moved on.
    expect(d.figures).toMatchObject({
      sellerPayouts: '2980.00',
      feesEarned: '60.00',
    });
  });
});
