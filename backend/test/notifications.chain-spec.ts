/** In-app notifications end to end, against the local chain and a throwaway schema. */
import { randomInt } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
import { bdDate } from '../src/common/time/bd-dates';
import { ReminderJob } from '../src/modules/notifications/reminder.job';
import { DealExpiryJob } from '../src/modules/trade/deal-expiry.job';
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
  let listing: number;
  let lapsing: number;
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

  beforeAll(async () => {
    chain = await startChainApp({ DEMO_MODE: 'true' });
    http = request(chain.app.getHttpServer());
    db = chain.app.get(DataSource);
    await waitForDemoAccounts(chain);
    for (const r of [
      Role.SUPER_ADMIN,
      Role.ADMIN,
      Role.ACCOUNTS,
      Role.INVESTOR,
      Role.FARMER,
      Role.FIELD_OFFICER,
      Role.AUDITOR,
      Role.BUYER,
      Role.WAREHOUSE,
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
        farmerId: user.farmer.id,
        operatorId: user.warehouse.id,
      },
      async (offset = 0) =>
        bdDate(
          new Date(
            (await chain.app.get(ChainClock).now()).getTime() +
              offset * 86_400_000,
          ),
        ),
    );
  });

  afterAll(async () => {
    await chain?.close();
  });

  it('tells the admins about a registration waiting for them, not whoever registered it', async () => {
    const reg = await as(t.field_officer)
      .post('/participants', {
        role: 'farmer',
        fullName: 'Notified Farmer',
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
      title: 'New farmer registration awaiting verification',
      params: { role: 'farmer' },
      subject: { type: 'participant', id: registered },
      readAt: null,
    });
    // The officer did it, so is not told. Staff registrations go to the
    // super admin, who registered the demo staff themselves: nothing either.
    expect(await ofKind(t.field_officer, 'participant.registered')).toEqual([]);
    expect(await ofKind(t.super_admin, 'participant.registered')).toEqual([]);
  });

  it('tells the farmer and their officer of a receipt, not the operator who issued it', async () => {
    const receipt = await m.receipt({ quantity: 1000 });
    for (const token of [t.farmer, t.field_officer]) {
      expect(await ofKind(token, 'receipt.issued')).toMatchObject([
        {
          category: 'outcome',
          title: 'Warehouse receipt issued',
          subject: { type: 'receipt', id: receipt },
        },
      ]);
    }
    expect(await ofKind(t.warehouse, 'receipt.issued')).toEqual([]);
    listing = await m.listing(receipt, '20');
  });

  it('puts an offer on a farmer’s receipt in the admins’ inbox, then reminds the buyer once', async () => {
    lapsing = await m.offer(listing, 10, '20');
    const [made] = await ofKind(t.admin, 'offer.made');
    expect(made).toMatchObject({
      category: 'action',
      title: `Offer #${lapsing} awaiting approval`,
      params: { offerId: String(lapsing), quantity: '10' },
      subject: { type: 'offer', id: String(lapsing) },
    });
    // The super admin only when the work is theirs alone.
    expect(await ofKind(t.super_admin, 'offer.made')).toEqual([]);

    await as(t.admin).post(`/offers/${lapsing}/approve`).expect(200);
    expect(await ofKind(t.buyer, 'offer.approved')).toHaveLength(1);
    expect(await ofKind(t.accounts, 'deal.awaiting-payment')).toMatchObject([
      { category: 'action', subject: { type: 'offer', id: String(lapsing) } },
    ]);
    // Everyone connected hears it: the farmer and their officer; the admin did it.
    for (const token of [t.farmer, t.field_officer]) {
      expect(await ofKind(token, 'deal.agreed')).toHaveLength(1);
    }
    expect(await ofKind(t.admin, 'deal.agreed')).toEqual([]);

    const reminders = chain.app.get(ReminderJob);
    await expect(reminders.run()).resolves.toBe(0); // not within 24 h yet
    await travel(148 * 3600); // 20 h left of the 7-day deadline
    await expect(reminders.run()).resolves.toBe(1);
    await expect(reminders.run()).resolves.toBe(0); // never twice
    const [reminder] = await ofKind(t.buyer, 'deal.payment-due');
    expect(reminder).toMatchObject({
      category: 'reminder',
      title: `Payment for deal #${lapsing} is due soon`,
      params: {
        offerId: String(lapsing),
        amount: '200.00',
        paymentDueAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) as string,
      },
      subject: { type: 'offer', id: String(lapsing) },
    });
  });

  it('tells the buyer and the farmer’s side when the deal lapses', async () => {
    await travel(21 * 3600);
    await expect(chain.app.get(DealExpiryJob).run()).resolves.toBe(1);
    for (const token of [t.buyer, t.farmer, t.field_officer]) {
      expect(await ofKind(token, 'deal.expired')).toMatchObject([
        {
          category: 'outcome',
          title: 'Your deal lapsed: payment was not confirmed in time',
        },
      ]);
    }
  });

  it('tells the buyer when an offer is turned down', async () => {
    const turned = await m.offer(listing, 5, '15');
    await as(t.admin).post(`/offers/${turned}/reject`).expect(200);
    expect(await ofKind(t.buyer, 'offer.rejected')).toMatchObject([
      { category: 'outcome', subject: { type: 'offer', id: String(turned) } },
    ]);
  });

  it('notifies about bank details off the ledger too', async () => {
    await as(t.investor)
      .put('/me/bank-account', {
        holderName: 'Demo Investor',
        accountNumber: String(randomInt(1e9, 1e10)),
        routingNumber: '200100405',
      })
      .expect(200);
    expect(await ofKind(t.admin, 'bank-account.submitted')).toHaveLength(1);
    await as(t.admin)
      .post(`/participants/${user.investor.id}/bank-account/verify`)
      .expect(200);
    expect(await ofKind(t.investor, 'bank-account.verified')).toHaveLength(1);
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
