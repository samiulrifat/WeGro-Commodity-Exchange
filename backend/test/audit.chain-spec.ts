/** History, verification and the audit log end to end, against the local chain and a throwaway schema. */
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
import { bdDate } from '../src/common/time/bd-dates';
import { SweepService } from '../src/modules/audit/verify/sweep.service';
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

interface Entry {
  event: string;
  title: string;
  actor: { kind: string; id?: string; role?: string };
  details: Record<string, unknown>;
  parties: Record<string, string>;
}

describe('Audit (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let siteId: string;
  let receipt: string;
  let listing: number;
  let paid: number;
  let expired: number;
  let newcomer: { id: string; token: string };

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      http.put(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });
  const indexer = () => chain.app.get(EventIndexerService);
  const history = async (type: string, id: string | number, query = '') =>
    (
      await as(t.auditor)
        .get(`/audit/history/${type}/${id}?limit=100${query}`)
        .expect(200)
    ).body as { data: Entry[]; meta: { total: number } };

  async function travel(seconds: number) {
    return chainTravel(chain.app, seconds);
  }

  /** Audit rows are written once the response has gone; wait for them. */
  async function auditRows(where: string, params: unknown[], atLeast = 1) {
    for (let i = 0; i < 50; i++) {
      const rows: unknown[] = await db.query(
        `SELECT * FROM audit_log WHERE ${where} ORDER BY id`,
        params,
      );
      if (rows.length >= atLeast) return rows;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`No audit rows for ${where}`);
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
      Role.BUYER,
      Role.SELLER,
      Role.WAREHOUSE,
      Role.INSPECTOR,
      Role.AUDITOR,
    ]) {
      t[r] = await demoToken(http, r);
      user[r] = await db
        .getRepository(User)
        .findOneByOrFail({ role: r, isDemo: true });
    }

    // A buyer whose key is replaced after buying.
    const phone = `0197${String(randomInt(1e6, 1e7))}`;
    const reg = await as(t.admin)
      .post('/participants', {
        role: 'buyer',
        fullName: 'Newcomer Buyer',
        phone,
        nid: `${randomInt(2, 9)}${randomInt(1e8, 1e9)}`,
        dateOfBirth: '1990-01-01',
        district: 'DHAKA',
        address: 'Made-up address, Dhaka',
      })
      .expect(201);
    const newcomerId = reg.body.data.participant.id;
    await as(t.admin).post(`/participants/${newcomerId}/verify`).expect(200);
    const temp = reg.body.data.temporaryPassword;
    const login = await http
      .post('/api/auth/login')
      .send({ phone, password: temp })
      .expect(200);
    newcomer = {
      id: newcomerId,
      token: (
        await as(login.body.data.accessToken)
          .post('/auth/change-password', {
            currentPassword: temp,
            newPassword: `${phone}-pw-ok`,
          })
          .expect(200)
      ).body.data.accessToken,
    };

    // A seller's maize in store, listed; one deal paid, one left to lapse.
    const m = market(
      as,
      { t, sellerId: user.seller.id, operatorId: user.warehouse.id },
      async (offset = 0) =>
        bdDate(
          new Date(
            (await chain.app.get(ChainClock).now()).getTime() +
              offset * 86_400_000,
          ),
        ),
    );
    siteId = await m.siteId();
    receipt = await m.receipt({ quantity: 1000 });
    listing = await m.listing(receipt, '20');
    paid = await m.deal(listing, 30, '20', newcomer.token);
    await m.pay(paid);
    expired = await m.deal(listing, 10, '20');
    await travel(7 * 24 * 3600 + 1);
    await chain.app.get(DealExpiryJob).run();
    await as(t.admin)
      .post(`/participants/${newcomer.id}/replace-key`)
      .expect(200);
    await indexer().catchUp();
  });

  afterAll(async () => {
    await chain?.close();
  });

  describe('indexed events', () => {
    it('keep who sent each transaction, and fill it in for older rows', async () => {
      const sender = async () =>
        db.query(
          `SELECT tx_from FROM chain_event
            WHERE event_name = 'ReceiptIssued' AND args->>'receiptId' = $1`,
          [receipt],
        );
      // The inspector's confirmation issued it.
      const [{ tx_from }] = await sender();
      expect(tx_from).toBe(user.inspector.account);
      await db.query(
        `UPDATE chain_event SET tx_from = NULL WHERE event_name = 'ReceiptIssued' AND args->>'receiptId' = $1`,
        [receipt],
      );
      await indexer().catchUp();
      expect((await sender())[0].tx_from).toBe(user.inspector.account);
    });
  });

  describe('history', () => {
    it("tells a deal's story, with who did what", async () => {
      const { data } = await history('offer', paid);
      expect(data.map((e) => e.event)).toEqual([
        'OfferMade',
        'OfferApproved',
        'BuyerPaymentConfirmed',
      ]);
      const [made, approved, confirmed] = data;
      expect(made).toMatchObject({
        title: 'Offer made',
        details: {
          offerId: String(paid),
          listingId: String(listing),
          quantity: '30',
        },
      });
      expect(made.parties[newcomer.id]).toBe('Newcomer Buyer');
      expect(approved.actor).toMatchObject({
        kind: 'participant',
        id: user.seller.id,
        role: 'seller',
      });
      expect(confirmed.actor).toMatchObject({ id: user.accounts.id });
      // Lapsed by the clock, nobody's doing.
      const lapsed = (await history('offer', expired)).data.at(-1)!;
      expect(lapsed).toMatchObject({
        event: 'DealExpired',
        actor: { kind: 'system' },
      });
    });

    it('follows a receipt across the warehouse and the marketplace', async () => {
      const { data } = await history('receipt', receipt);
      const events = data.map((e) => e.event);
      // Recorded by the operator, confirmed (and so issued) by the inspector.
      expect(events.slice(0, 3)).toEqual([
        'IntakeRecorded',
        'IntakeConfirmed',
        'ReceiptIssued',
      ]);
      expect(events).toEqual(
        expect.arrayContaining([
          'ReceiptListed',
          'ListingCreated',
          'ReceiptSplit',
        ]),
      );
      expect(data[0]).toMatchObject({
        actor: { kind: 'participant', id: user.warehouse.id },
      });
      expect(data[0].parties[user.seller.id]).toBe('Demo Seller');
    });

    it('pages either way and covers each kind of record', async () => {
      const page = await as(t.auditor)
        .get(`/audit/history/offer/${paid}?limit=2&order=desc`)
        .expect(200);
      expect(page.body.meta).toMatchObject({ total: 3, totalPages: 2 });
      expect(page.body.data[0].event).toBe('BuyerPaymentConfirmed');

      const l = await history('listing', listing);
      expect(l.data[0].event).toBe('ListingCreated');
      const p = await history('participant', newcomer.id);
      expect(p.data.map((e) => e.event)).toEqual([
        'ParticipantRegistered',
        'ParticipantStatusChanged',
        'ParticipantAccountChanged',
      ]);
      expect(p.data[1].details).toMatchObject({ newStatus: 'verified' });
      // Signed with a key since replaced: still the same person.
      const [made] = (await history('offer', paid)).data;
      expect(made.actor).toMatchObject({
        kind: 'participant',
        id: newcomer.id,
        role: 'buyer',
      });
    });

    it('lists ledger activity newest first, by kind of record or one record', async () => {
      type Event = {
        event: string;
        records: Array<{ type: string; id: string }>;
      };
      const all = await as(t.accounts).get('/audit/events?limit=5').expect(200);
      expect(all.body.data).toHaveLength(5);
      const blocks = all.body.data.map(
        (e: { blockNumber: number }) => e.blockNumber,
      );
      expect([...blocks].sort((a, b) => b - a)).toEqual(blocks);

      // One record by its id, of whatever kind: the same events as its history.
      const one = await as(t.auditor)
        .get(`/audit/events?q=${receipt}&limit=50`)
        .expect(200);
      expect(one.body.meta.total).toBe(
        (await history('receipt', receipt)).meta.total,
      );
      expect(
        one.body.data.every((e: Event) =>
          e.records.some((r) => r.type === 'receipt' && r.id === receipt),
        ),
      ).toBe(true);
      // Each event names its records, to open their histories.
      const created = one.body.data.find(
        (e: Event) => e.event === 'ListingCreated',
      );
      expect(created.records).toEqual(
        expect.arrayContaining([
          { type: 'receipt', id: receipt },
          { type: 'listing', id: String(listing) },
        ]),
      );

      // By kind: only offer events; a number finds that offer.
      const kind = await as(t.auditor)
        .get('/audit/events?type=offer&limit=50')
        .expect(200);
      expect(
        kind.body.data.every((e: Event) =>
          e.records.some((r) => r.type === 'offer'),
        ),
      ).toBe(true);
      const byNumber = await as(t.auditor)
        .get(`/audit/events?type=offer&q=${paid}`)
        .expect(200);
      expect(byNumber.body.data.map((e: Event) => e.event)).toEqual([
        'BuyerPaymentConfirmed',
        'OfferApproved',
        'OfferMade',
      ]);
      // Text no record id can be: nothing.
      const none = await as(t.auditor).get('/audit/events?q=maize').expect(200);
      expect(none.body.meta.total).toBe(0);
      await as(t.seller).get('/audit/events').expect(403);
    });

    it('is for staff, and only for record types it knows', async () => {
      await as(t.auditor).get(`/audit/history/spaceship/${paid}`).expect(404);
      await as(t.auditor)
        .get('/audit/history/participant/not-a-uuid')
        .expect(404);
      await as(t.auditor).get('/audit/history/offer/12x').expect(404);
      await as(t.auditor).get('/audit/history/receipt/0x12').expect(404);
      // Receipt ids are matched in lower case, however they are typed.
      await as(t.auditor)
        .get(`/audit/history/receipt/0x${'AB'.repeat(32)}`)
        .expect(200);
      await as(t.seller).get(`/audit/history/offer/${paid}`).expect(403);
      const none = await history('offer', 999999999);
      expect(none.data).toEqual([]);
    });
  });

  describe('verify', () => {
    it('confirms records the ledger agrees with', async () => {
      for (const [type, id] of [
        ['receipt', receipt],
        ['listing', String(listing)],
        ['offer', String(paid)],
        ['offer', String(expired)],
        ['participant', newcomer.id],
        ['warehouse-site', siteId],
      ] as const) {
        const res = await as(t.auditor)
          .get(`/audit/verify/${type}/${id}`)
          .expect(200);
        expect(res.body.data).toMatchObject({
          type,
          onLedger: true,
          matches: true,
          mismatches: [],
        });
      }
      await as(t.seller).get(`/audit/verify/offer/${paid}`).expect(403);
      await as(t.auditor).get('/audit/verify/offer/nope').expect(404);
    });

    it('says exactly what was changed behind the ledger', async () => {
      await db.query('UPDATE offers SET quantity = 31 WHERE id = $1', [paid]);
      const res = await as(t.auditor)
        .get(`/audit/verify/offer/${paid}`)
        .expect(200);
      expect(res.body.data).toMatchObject({
        matches: false,
        mismatches: ['quantity'],
      });
    });

    it('sweeps every record in the background and lists what differs', async () => {
      const started = await as(t.auditor).post('/audit/sweeps').expect(202);
      const id = started.body.data.id;
      expect(started.body.data).toMatchObject({
        status: 'running',
        startedBy: { id: user.auditor.id },
      });
      const busy = await as(t.super_admin).post('/audit/sweeps').expect(409);
      expect(busy.body.code).toBe('SWEEP_RUNNING');
      await chain.app.get(SweepService).idle();

      const run = await as(t.auditor).get(`/audit/sweeps/${id}`).expect(200);
      const runs = await as(t.auditor).get('/audit/sweeps').expect(200);
      expect(runs.body.data[0]).toMatchObject({ id, status: 'done' });
      expect(run.body.data.status).toBe('done');
      expect(run.body.data.checked).toBeGreaterThan(3);
      const findings = await as(t.auditor)
        .get(`/audit/sweeps/${id}/findings?limit=100`)
        .expect(200);
      // Exactly the change made behind the ledger, nothing else.
      expect(findings.body.data).toEqual([
        { type: 'offer', recordId: String(paid), mismatches: ['quantity'] },
      ]);
      await db.query('UPDATE offers SET quantity = 30 WHERE id = $1', [paid]);
      const missing = await as(t.auditor)
        .get(`/audit/sweeps/${randomUUID()}`)
        .expect(404);
      expect(missing.body.code).toBe('SWEEP_NOT_FOUND');
    });
  });

  describe('audit log', () => {
    it('records every write, refused ones too, without bodies', async () => {
      await as(t.seller)
        .post('/warehouse-sites', { name: 'Not allowed' })
        .expect(403);
      const [denied] = (await auditRows(
        `actor_id = $1 AND route = '/api/warehouse-sites' AND method = 'POST'`,
        [user.seller.id],
      )) as Array<Record<string, unknown>>;
      expect(denied).toMatchObject({
        role: 'seller',
        status_code: 403,
        outcome: 'failed',
      });
      expect(JSON.stringify(denied)).not.toContain('Not allowed');

      const route = '/api/offers/:id/approve';
      await auditRows(`route = $1 AND outcome = 'ok'`, [route], 2);
      const res = await as(t.auditor)
        .get(`/audit/log?actorId=${user.seller.id}&route=${route}`)
        .expect(200);
      expect(res.body.data).toContainEqual(
        expect.objectContaining({
          actor: expect.objectContaining({
            id: user.seller.id,
            role: 'seller',
          }),
          method: 'POST',
          params: { id: String(paid) },
          statusCode: 200,
          outcome: 'ok',
        }),
      );
      // Within days: today finds it, a range that ended before does not.
      const today = new Date(Date.now() + 6 * 3600_000)
        .toISOString()
        .slice(0, 10);
      const inRange = await as(t.auditor)
        .get(
          `/audit/log?actorId=${user.seller.id}&route=${route}&from=${today}&to=${today}`,
        )
        .expect(200);
      expect(inRange.body.data.length).toBeGreaterThan(0);
      const before = await as(t.auditor)
        .get(
          `/audit/log?actorId=${user.seller.id}&route=${route}&to=2020-01-01`,
        )
        .expect(200);
      expect(before.body.data).toEqual([]);
      // A route's start finds every route under it.
      const under = await as(t.auditor)
        .get(`/audit/log?actorId=${user.seller.id}&route=/api/offers&limit=100`)
        .expect(200);
      const routes = under.body.data.map((r: { route: string }) => r.route);
      expect(routes).toContain(route);
      expect(routes.every((r: string) => r.startsWith('/api/offers'))).toBe(
        true,
      );
      const failed = await as(t.super_admin)
        .get('/audit/log?outcome=failed&statusCode=403')
        .expect(200);
      expect(failed.body.data.length).toBeGreaterThan(0);
      await as(t.admin).get('/audit/log').expect(403);
    });

    it('cannot be changed or deleted, even directly in the database', async () => {
      await expect(
        db.query(
          `UPDATE audit_log SET outcome = 'ok' WHERE outcome = 'failed'`,
        ),
      ).rejects.toThrow(/append-only/);
      await expect(db.query('DELETE FROM audit_log')).rejects.toThrow(
        /append-only/,
      );
    });
  });
});
