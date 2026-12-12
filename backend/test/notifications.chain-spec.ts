/** In-app notifications end to end, against the local chain and a throwaway schema. */
import { randomInt } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
import { bdDate } from '../src/common/time/bd-dates';
import { ReminderJob } from '../src/modules/notifications/reminder.job';
import { OrderExpiryJob } from '../src/modules/orders/order-expiry.job';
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

interface Note {
  id: number;
  category: string;
  kind: string;
  title: string;
  params: Record<string, unknown> | null;
  subject: { type: string; id: string } | null;
  readAt: string | null;
}

describe('Notifications (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let m: ReturnType<typeof market>;
  let receipt: string;
  let registered: string;

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      http.put(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });
  /** Notices are written right after the action commits; give them a moment. */
  const inbox = async (token: string, query = 'limit=100') => {
    await new Promise((r) => setTimeout(r, 50));
    return (await as(token).get(`/notifications?${query}`).expect(200)).body
      .data as { items: Note[]; nextBefore: number | null };
  };
  const ofKind = async (token: string, kind: string) =>
    (await inbox(token)).items.filter((n) => n.kind === kind);

  async function travel(seconds: number) {
    return chainTravel(chain.app, seconds);
  }

  const day = async (offset = 0) =>
    bdDate(
      new Date(
        (await chain.app.get(ChainClock).now()).getTime() + offset * 86_400_000,
      ),
    );

  /** Money the demo buyer paid in, recorded and approved by Accounts. */
  async function fundBuyer(amount: string) {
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
    const slip = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x07]),
      Buffer.from(`slip-${randomInt(1e9)}`, 'latin1'),
      Buffer.from([0xff, 0xd9]),
    ]);
    const id = (
      await http
        .post('/api/pay-ins')
        .auth(t.buyer, { type: 'bearer' })
        .field('paymentAccountId', account)
        .field('amount', amount)
        .field('transferredOn', bdDate(new Date()))
        .field('method', 'cash')
        .field('reference', 'Counter slip')
        .attach('files', slip, 'slip.jpg')
        .expect(201)
    ).body.data.id as string;
    await as(t.accounts)
      .post(`/pay-ins/${id}/record`, {
        statementReference: `NOTE-${randomInt(1e9)}`,
        amount,
      })
      .expect(200);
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
      Role.SELLER,
      Role.AUDITOR,
      Role.BUYER,
      Role.WAREHOUSE,
      Role.INSPECTOR,
    ]) {
      t[r] = await demoToken(http, r);
      user[r] = await db
        .getRepository(User)
        .findOneByOrFail({ role: r, isDemo: true });
    }
    m = market(
      as,
      {
        t,
        sellerId: user.seller.id,
        operatorId: user.warehouse.id,
      },
      day,
    );
  });

  afterAll(async () => {
    await chain?.close();
  });

  it('tells the admins about a registration waiting for them, not whoever registered it', async () => {
    const reg = await as(t.super_admin)
      .post('/participants', {
        role: 'seller',
        fullName: 'Notified Seller',
        phone: `0199${String(randomInt(1e6, 1e7))}`,
        nid: `${randomInt(2, 9)}${randomInt(1e8, 1e9)}`,
        dateOfBirth: '1987-07-07',
        district: 'BOGURA',
        address: 'Made-up address, Bogura',
      })
      .expect(201);
    registered = reg.body.data.participant.id;
    const [note] = await ofKind(t.admin, 'participant.registered');
    expect(note).toMatchObject({
      category: 'action',
      title: 'New seller registration awaiting verification',
      params: { role: 'seller' },
      subject: { type: 'participant', id: registered },
      readAt: null,
    });
    // The super admin did it, so is not told; they also registered the demo
    // staff themselves, whose registrations would be theirs alone.
    expect(await ofKind(t.super_admin, 'participant.registered')).toEqual([]);
  });

  it('tells the seller of a receipt, not the operator who issued it', async () => {
    receipt = await m.receipt({ quantity: 1000 });
    for (const token of [t.seller]) {
      expect(await ofKind(token, 'receipt.issued')).toMatchObject([
        {
          category: 'outcome',
          title: 'Warehouse receipt issued',
          subject: { type: 'receipt', id: receipt },
        },
      ]);
    }
    expect(await ofKind(t.warehouse, 'receipt.issued')).toEqual([]);
  });

  it('tells both owners of the trade: the waiting bid’s, with the receipt it brings, and the seller whose ask met it', async () => {
    await fundBuyer('20000');
    const product = await m.product('MAIZE');
    await as(t.admin)
      .put(`/products/${product}/opening-price`, { price: '30' })
      .expect(200);
    const bid = (
      await as(t.buyer)
        .post('/orders/bids', {
          productCode: product,
          quantity: 300,
          price: '30',
          endsOn: await day(7),
        })
        .expect(201)
    ).body.data.id as string;
    const ask = (
      await as(t.seller)
        .post('/orders/asks', {
          receiptId: receipt,
          quantity: 1000,
          minQuantity: 100,
          price: '30',
          endsOn: await day(),
        })
        .expect(201)
    ).body.data.id as string;
    expect(await ofKind(t.buyer, 'order.filled')).toMatchObject([
      { category: 'outcome', subject: { type: 'order', id: bid } },
    ]);
    expect(await ofKind(t.buyer, 'receipt.received')).toMatchObject([
      { category: 'outcome', params: { quantity: '300' } },
    ]);
    // The seller's ask met the bid: the market filled part of it, so they
    // are told too, with what still waits.
    expect(await ofKind(t.seller, 'order.part-filled')).toMatchObject([
      {
        category: 'outcome',
        params: { quantity: '300', remaining: '700' },
        subject: { type: 'order', id: ask },
      },
    ]);

    // What is left of the ask runs out at the end of the day.
    await travel(24 * 3600);
    await expect(chain.app.get(OrderExpiryJob).run()).resolves.toBe(1);
    expect(await ofKind(t.seller, 'order.expired')).toMatchObject([
      { category: 'outcome', subject: { type: 'order', id: ask } },
    ]);
  });

  it('reminds whoever holds a receipt, and its warehouse, once before storage ends', async () => {
    const reminders = chain.app.get(ReminderJob);
    await expect(reminders.run()).resolves.toBe(0); // not within 7 days yet
    await travel(174 * 24 * 3600);
    // The seller's receipt and the buyer's part: each to its holder and the
    // site's operator.
    await expect(reminders.run()).resolves.toBe(4);
    await expect(reminders.run()).resolves.toBe(0); // never twice
    for (const token of [t.seller, t.buyer]) {
      expect(await ofKind(token, 'receipt.expiring')).toMatchObject([
        { category: 'reminder' },
      ]);
    }
    expect(await ofKind(t.warehouse, 'receipt.expiring')).toHaveLength(2);
  });

  it('notifies about bank details off the ledger too', async () => {
    await as(t.seller)
      .put('/me/bank-account', {
        holderName: 'Demo Seller',
        accountNumber: String(randomInt(1e9, 1e10)),
        routingNumber: '200100405',
      })
      .expect(200);
    expect(await ofKind(t.admin, 'bank-account.submitted')).toHaveLength(1);
    await as(t.admin)
      .post(`/participants/${user.seller.id}/bank-account/verify`)
      .expect(200);
    expect(await ofKind(t.seller, 'bank-account.verified')).toHaveLength(1);
  });

  it('pages, counts and marks read, each person only their own', async () => {
    const all = await inbox(t.buyer);
    expect(all.items.length).toBeGreaterThanOrEqual(4);
    const unread = await as(t.buyer)
      .get('/notifications/unread-count')
      .expect(200);
    expect(unread.body.data.unread).toBe(all.items.length);

    const first = await inbox(t.buyer, 'limit=2');
    expect(first.items).toHaveLength(2);
    expect(first.items[0].id).toBeGreaterThan(first.items[1].id);
    const next = await as(t.buyer)
      .get(`/notifications?limit=2&before=${first.nextBefore}`)
      .expect(200);
    expect(next.body.data.items[0].id).toBeLessThan(first.items[1].id);

    const read = await as(t.buyer)
      .post(`/notifications/${all.items[0].id}/read`)
      .expect(200);
    expect(read.body.data.readAt).not.toBeNull();
    await as(t.admin)
      .post(`/notifications/${all.items[1].id}/read`)
      .expect(404);
    expect((await inbox(t.buyer, 'limit=100&unread=true')).items).toHaveLength(
      all.items.length - 1,
    );
    const marked = await as(t.buyer)
      .post('/notifications/read-all')
      .expect(200);
    expect(marked.body.data.marked).toBe(all.items.length - 1);
    const none = await as(t.buyer)
      .get('/notifications/unread-count')
      .expect(200);
    expect(none.body.data.unread).toBe(0);
  });

  it('never sends anything again when the ledger is replayed', async () => {
    const count = async () =>
      Number((await db.query('SELECT COUNT(*) AS n FROM notifications'))[0].n);
    const before = await count();
    const indexer = chain.app.get(EventIndexerService);
    await indexer.catchUp();
    await indexer.reindex();
    await indexer.catchUp();
    expect(await count()).toBe(before);
  });
});
