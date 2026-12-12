/** History, verification and the audit log end to end, against the local chain and a throwaway schema. */
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
import { bdDate } from '../src/common/time/bd-dates';
import { SweepService } from '../src/modules/audit/verify/sweep.service';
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
  let payIn: string;
  let ask: string;
  let bid: string;
  let expired: string;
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

  const day = async (offset = 0) =>
    bdDate(
      new Date(
        (await chain.app.get(ChainClock).now()).getTime() + offset * 86_400_000,
      ),
    );

  /** A minimal JPEG (structure only): a paying-in slip. */
  const slip = (label: string) =>
    Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x07]),
      Buffer.from('JFIF\0', 'latin1'),
      Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02]),
      Buffer.from(label, 'latin1'),
      Buffer.from([0xff, 0xd9]),
    ]);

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

    // The newcomer pays in: recorded by Accounts, which credits it.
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
    payIn = (
      await http
        .post('/api/pay-ins')
        .auth(newcomer.token, { type: 'bearer' })
        .field('paymentAccountId', account)
        .field('amount', '20000')
        .field('transferredOn', bdDate(new Date()))
        .field('method', 'cash')
        .field('reference', 'Counter slip')
        .attach('files', slip(`slip-${randomInt(1e9)}`), 'slip.jpg')
        .expect(201)
    ).body.data.id as string;
    await as(t.accounts)
      .post(`/pay-ins/${payIn}/record`, {
        statementReference: `AUD-${randomInt(1e9)}`,
        amount: '20000',
      })
      .expect(200);

    // A seller's maize in store, asked for; the newcomer's bid takes part
    // of it, and a second bid is left to run out.
    const m = market(
      as,
      { t, sellerId: user.seller.id, operatorId: user.warehouse.id },
      day,
    );
    siteId = await m.siteId();
    const product = await m.product('MAIZE');
    await as(t.admin)
      .put(`/products/${product}/opening-price`, { price: '30' })
      .expect(200);
    receipt = await m.receipt({ quantity: 1000 });
    ask = (
      await as(t.seller)
        .post('/orders/asks', {
          receiptId: receipt,
          quantity: 1000,
          minQuantity: 100,
          price: '30',
          endsOn: await day(7),
        })
        .expect(201)
    ).body.data.id as string;
    const placeBid = async (quantity: number, price: string, endsOn: string) =>
      (
        await as(newcomer.token)
          .post('/orders/bids', {
            productCode: product,
            quantity,
            price,
            endsOn,
          })
          .expect(201)
      ).body.data.id as string;
    bid = await placeBid(300, '30', await day(7));
    expired = await placeBid(100, '29', await day());
    // The seller takes back what is left.
    await as(t.seller).post(`/orders/${ask}/cancel`).expect(200);
    await travel(24 * 3600);
    await chain.app.get(OrderExpiryJob).run();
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
      // The operator taking the QC in issued it.
      const [{ tx_from }] = await sender();
      expect(tx_from).toBe(user.warehouse.account);
      await db.query(
        `UPDATE chain_event SET tx_from = NULL WHERE event_name = 'ReceiptIssued' AND args->>'receiptId' = $1`,
        [receipt],
      );
      await indexer().catchUp();
      expect((await sender())[0].tx_from).toBe(user.warehouse.account);
    });
  });

  describe('history', () => {
    it("tells an order's story, with who did what", async () => {
      const { data } = await history('order', bid);
      expect(data.map((e) => e.event)).toEqual([
        'OrderPlaced',
        'Traded',
        'OrderFilled',
      ]);
      const [placed, traded] = data;
      expect(placed).toMatchObject({
        title: expect.any(String),
        details: { orderId: bid, owner: newcomer.id, quantity: '300' },
      });
      expect(placed.parties[newcomer.id]).toBe('Newcomer Buyer');
      // Signed with a key since replaced: still the same person.
      expect(placed.actor).toMatchObject({
        kind: 'participant',
        id: newcomer.id,
        role: 'buyer',
      });
      expect(traded.details).toMatchObject({ bidId: bid, askId: ask });
      // The ask's story: placed and cancelled by the seller, the trade between.
      const asked = (await history('order', ask)).data;
      expect(asked.map((e) => e.event)).toEqual([
        'OrderPlaced',
        'Traded',
        'OrderCancelled',
      ]);
      expect(asked[0].actor).toMatchObject({
        kind: 'participant',
        id: user.seller.id,
        role: 'seller',
      });
      // Ended by the clock, nobody's doing.
      const lapsed = (await history('order', expired)).data.at(-1)!;
      expect(lapsed).toMatchObject({
        event: 'OrderExpired',
        actor: { kind: 'system' },
      });
    });

    it('follows a receipt across the warehouse and the order book', async () => {
      const { data } = await history('receipt', receipt);
      const events = data.map((e) => e.event);
      // Issued when the operator took in the inspector's QC.
      expect(events.slice(0, 2)).toEqual(['QualityCheckUsed', 'ReceiptIssued']);
      expect(events).toEqual(
        expect.arrayContaining(['UnitsLocked', 'PartTransferred']),
      );
      expect(data[0]).toMatchObject({
        actor: { kind: 'participant', id: user.warehouse.id },
      });
      expect(data[1].parties[user.seller.id]).toBe('Demo Seller');
    });

    it('pages either way and covers each kind of record', async () => {
      const page = await as(t.auditor)
        .get(`/audit/history/order/${bid}?limit=2&order=desc`)
        .expect(200);
      expect(page.body.meta).toMatchObject({ total: 3, totalPages: 2 });
      expect(page.body.data[0].event).toBe('OrderFilled');

      // The QC behind the receipt: issued by the inspector, used by the operator.
      const qcId = (
        await as(t.auditor).get(`/warehouse-receipts/${receipt}`).expect(200)
      ).body.data.intake.qualityCheck.id as string;
      const checked = (await history('quality-check', qcId)).data;
      expect(checked.map((e) => e.event)).toEqual([
        'QualityCheckIssued',
        'QualityCheckUsed',
      ]);
      expect(checked[0].actor).toMatchObject({ id: user.inspector.id });
      expect(checked[1].actor).toMatchObject({ id: user.warehouse.id });

      const paidIn = await history('pay-in', payIn);
      expect(paidIn.data.map((e) => e.event)).toEqual([
        'DepositRecorded',
        'DepositApproved',
      ]);
      const p = await history('participant', newcomer.id);
      expect(p.data.slice(0, 2).map((e) => e.event)).toEqual([
        'ParticipantRegistered',
        'ParticipantStatusChanged',
      ]);
      expect(p.data[1].details).toMatchObject({ newStatus: 'verified' });
      // Their money's moves are theirs too.
      expect(p.data.map((e) => e.event)).toEqual(
        expect.arrayContaining([
          'ParticipantAccountChanged',
          'DepositApproved',
        ]),
      );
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
      const moved = one.body.data.find(
        (e: Event) => e.event === 'PartTransferred',
      );
      expect(moved.records).toEqual([
        { type: 'receipt', id: receipt },
        { type: 'receipt', id: moved.details.childId },
      ]);

      // By kind: only order events; an id finds that order's.
      const kind = await as(t.auditor)
        .get('/audit/events?type=order&limit=50')
        .expect(200);
      expect(
        kind.body.data.every((e: Event) =>
          e.records.some((r) => r.type === 'order'),
        ),
      ).toBe(true);
      const byId = await as(t.auditor)
        .get(`/audit/events?type=order&q=${bid}`)
        .expect(200);
      expect(byId.body.data.map((e: Event) => e.event)).toEqual([
        'OrderFilled',
        'Traded',
        'OrderPlaced',
      ]);
      // A trade names both its orders.
      expect(byId.body.data[1].records).toEqual(
        expect.arrayContaining([
          { type: 'order', id: bid },
          { type: 'order', id: ask },
        ]),
      );
      // Text no record id can be: nothing.
      const none = await as(t.auditor).get('/audit/events?q=maize').expect(200);
      expect(none.body.meta.total).toBe(0);
      await as(t.seller).get('/audit/events').expect(403);
    });

    it('is for staff, and only for record types it knows', async () => {
      await as(t.auditor).get(`/audit/history/spaceship/${bid}`).expect(404);
      await as(t.auditor)
        .get('/audit/history/participant/not-a-uuid')
        .expect(404);
      await as(t.auditor).get('/audit/history/order/12x').expect(404);
      await as(t.auditor).get('/audit/history/receipt/0x12').expect(404);
      // Receipt ids are matched in lower case, however they are typed.
      await as(t.auditor)
        .get(`/audit/history/receipt/0x${'AB'.repeat(32)}`)
        .expect(200);
      await as(t.seller).get(`/audit/history/order/${bid}`).expect(403);
      const none = await history('order', randomUUID());
      expect(none.data).toEqual([]);
    });
  });

  describe('verify', () => {
    it('confirms records the ledger agrees with', async () => {
      for (const [type, id] of [
        ['receipt', receipt],
        ['order', bid],
        ['order', ask],
        ['order', expired],
        ['pay-in', payIn],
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
      await as(t.seller).get(`/audit/verify/order/${bid}`).expect(403);
      await as(t.auditor).get('/audit/verify/order/nope').expect(404);
    });

    it('says exactly what was changed behind the ledger', async () => {
      await db.query('UPDATE orders SET quantity = 400 WHERE id = $1', [bid]);
      const res = await as(t.auditor)
        .get(`/audit/verify/order/${bid}`)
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
        { type: 'order', recordId: bid, mismatches: ['quantity'] },
      ]);
      await db.query('UPDATE orders SET quantity = 300 WHERE id = $1', [bid]);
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

      const route = '/api/orders/:id/cancel';
      await auditRows(`route = $1 AND outcome = 'ok'`, [route]);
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
          params: { id: ask },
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
        .get(`/audit/log?actorId=${user.seller.id}&route=/api/orders&limit=100`)
        .expect(200);
      const routes = under.body.data.map((r: { route: string }) => r.route);
      expect(routes).toContain(route);
      expect(routes).toContain('/api/orders/asks');
      expect(routes.every((r: string) => r.startsWith('/api/orders'))).toBe(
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
