/**
 * Market surveillance against the database: the thresholds, the trade and
 * holding rules over real tables, alerts kept to one per subject, auditors
 * told, and closing. Trades are written straight into the trades table
 * (numbered far above the ledger's), so every rule can be set off at will.
 */
import { randomBytes, randomInt } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { bdDate } from '../src/common/time/bd-dates';
import { HoldingWatch } from '../src/modules/surveillance/holding-watch';
import {
  SurveillanceHoldingsJob,
  SurveillanceTradesJob,
} from '../src/modules/surveillance/surveillance.jobs';
import { TradeWatch } from '../src/modules/surveillance/trade-watch';
import { User } from '../src/modules/users/entities/user.entity';
import { Role } from '../src/modules/users/roles';
import {
  type ChainApp,
  demoToken,
  startChainApp,
  waitForDemoAccounts,
} from './support/chain-app';
import { market } from './support/market';

interface Alert {
  id: string;
  rule: string;
  status: string;
  product: { code: string } | null;
  accounts: Array<{ id: string; fullName: string }>;
  figures: Record<string, unknown>;
  hits: number;
  endedAt: string | null;
  outcome: string | null;
  note: string | null;
  closedBy: { id: string } | null;
  trades?: Array<{
    tradeId: number;
    buyer: { id: string; fullName: string };
    seller: { id: string };
    figures: Record<string, unknown>;
  }>;
}

const SETTINGS = {
  priceFarEnabled: true,
  priceFarPercent: '5',
  priceFarHours: 24,
  pairEnabled: true,
  pairTrades: 5,
  pairDays: 7,
  moveEnabled: true,
  movePercent: '5',
  moveMinutes: 60,
  holdingEnabled: true,
  holdingPercent: '50',
  holdingMinKg: 5000,
};

describe('Market surveillance (database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let m: ReturnType<typeof market>;
  let product: string;
  /** Our trades are numbered from here up; the cursor is put just below. */
  const BASE = 1_000_000_000 + randomInt(100_000) * 1000;
  let cursorWas = 0;
  let next = BASE;
  const start = Date.now() - 6 * 3_600_000;

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      http.put(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });

  async function day(offset = 0): Promise<string> {
    const now = await chain.app.get(ChainClock).now();
    return bdDate(new Date(now.getTime() + offset * 86_400_000));
  }

  /** A trade of `kg` at ৳ `taka`, `minutes` after the start; returns its number. */
  async function trade(
    taka: string,
    minutes: number,
    over: { buyer?: string; seller?: string; kg?: number } = {},
  ): Promise<number> {
    const id = ++next;
    const kg = over.kg ?? 1000;
    const price = Math.round(Number(taka) * 100);
    const hex = () => `0x${randomBytes(32).toString('hex')}`;
    await db.query(
      `INSERT INTO "trades" ("id", "product_code", "bid_id", "ask_id", "buyer_id", "seller_id",
         "receipt_id", "new_receipt_id", "quantity", "price", "total",
         "traded_at", "tx_hash", "status", "due_at", "paid_at")
       VALUES ($1, $2, gen_random_uuid(), gen_random_uuid(), $3, $4, $5, $6, $7, $8, $9, $10, $11,
               'paid', $10, $10)`,
      [
        id,
        product,
        over.buyer ?? user.buyer!.id,
        over.seller ?? user.seller!.id,
        hex(),
        hex(),
        kg,
        price,
        price * kg,
        new Date(start + minutes * 60_000),
        hex(),
      ],
    );
    return id;
  }

  const settings = (over: Partial<typeof SETTINGS> = {}) =>
    as(t.admin).put('/surveillance/settings', { ...SETTINGS, ...over });
  const alerts = async (query: string, token = t.auditor) =>
    (await as(token).get(`/surveillance/alerts?limit=100&${query}`).expect(200))
      .body.data as Alert[];
  const ours = async (query = '') =>
    (await alerts(`q=${product}&${query}`)).sort((a, b) =>
      a.rule.localeCompare(b.rule),
    );
  const alert = async (id: string) =>
    (await as(t.auditor).get(`/surveillance/alerts/${id}`).expect(200)).body
      .data as Alert;
  /** Who was told of an alert, by role. */
  const told = async (id: string) =>
    (
      await db.query<Array<{ role: string }>>(
        `SELECT u.role FROM notifications n JOIN users u ON u.id = n.user_id
          WHERE n.kind = 'surveillance.alert' AND n.subject_id = $1 ORDER BY u.role`,
        [id],
      )
    ).map((r) => r.role);

  beforeAll(async () => {
    chain = await startChainApp({ DEMO_MODE: 'true' });
    http = request(chain.app.getHttpServer());
    db = chain.app.get(DataSource);
    await waitForDemoAccounts(chain);
    for (const r of [
      Role.SUPER_ADMIN,
      Role.ADMIN,
      Role.AUDITOR,
      Role.ACCOUNTS,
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
    m = market(
      as,
      {
        t,
        sellerId: user.seller!.id,
        operatorId: user.warehouse!.id,
      },
      day,
    );
    product = await m.product('MAIZE');
    await as(t.admin)
      .put(`/products/${product}/opening-price`, { price: '30' })
      .expect(200);
    const [c] = await db.query<Array<{ last_trade_id: number }>>(
      `SELECT "last_trade_id" FROM "surveillance_cursor"`,
    );
    cursorWas = c!.last_trade_id;
    await db.query(`UPDATE "surveillance_cursor" SET "last_trade_id" = $1`, [
      BASE,
    ]);
    await settings().expect(200);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM "trades" WHERE "id" > $1 AND "id" <= $2`, [
      BASE,
      next,
    ]);
    await db.query(
      `DELETE FROM "surveillance_alerts" WHERE "product_code" = $1
          OR "id" IN (SELECT "alert_id" FROM "surveillance_hits" WHERE "product_code" = $1)`,
      [product],
    );
    await db.query(`UPDATE "surveillance_cursor" SET "last_trade_id" = $1`, [
      cursorWas,
    ]);
    await settings().expect(200);
    await chain.close();
  });

  describe('the thresholds', () => {
    it('start at the agreed values; admins set them, auditors read them', async () => {
      const got = (
        await as(t.auditor).get('/surveillance/settings').expect(200)
      ).body.data as Record<string, unknown>;
      expect(got).toMatchObject({
        ...SETTINGS,
        priceFarPercent: '5.00',
        movePercent: '5.00',
        holdingPercent: '50.00',
      });
      await as(t.buyer).get('/surveillance/settings').expect(403);
      await as(t.auditor).put('/surveillance/settings', SETTINGS).expect(403);
      await as(t.accounts).get('/surveillance/settings').expect(403);
    });

    it('keeps each change, and only real changes', async () => {
      const before = (
        await as(t.admin).get('/surveillance/settings/changes').expect(200)
      ).body.meta.total as number;
      const set = (
        await settings({ movePercent: '7.5', pairEnabled: false }).expect(200)
      ).body.data as Record<string, unknown>;
      expect(set).toMatchObject({
        movePercent: '7.50',
        pairEnabled: false,
        updatedBy: { id: user.admin!.id },
      });
      // The same again is no change.
      await settings({ movePercent: '7.50', pairEnabled: false }).expect(200);
      const changes = (
        await as(t.auditor).get('/surveillance/settings/changes').expect(200)
      ).body as {
        data: Array<{
          changedBy: { id: string; fullName: string };
          before: Record<string, unknown>;
          after: Record<string, unknown>;
        }>;
        meta: { total: number };
      };
      expect(changes.meta.total).toBe(before + 1);
      expect(changes.data[0]).toMatchObject({
        changedBy: { id: user.admin!.id },
        before: { movePercent: '5.00', pairEnabled: true },
        after: { movePercent: '7.50', pairEnabled: false },
      });
      expect(changes.data[0]!.changedBy.fullName).not.toBe('');
      // Found by who made it.
      const word = encodeURIComponent(
        changes.data[0]!.changedBy.fullName.split(' ')[0]!,
      );
      const byAdmin = (
        await as(t.admin)
          .get(`/surveillance/settings/changes?q=${word}`)
          .expect(200)
      ).body.data as Array<{ changedBy: { id: string } }>;
      expect(byAdmin.length).toBeGreaterThan(0);
      expect(
        (
          await as(t.admin)
            .get('/surveillance/settings/changes?q=nobody-by-this-name')
            .expect(200)
        ).body.data,
      ).toEqual([]);
      await settings().expect(200);
    });

    it('refuses thresholds out of range', async () => {
      for (const bad of [
        { priceFarPercent: '0' },
        { movePercent: '100.01' },
        { holdingPercent: '5.555' },
        { pairTrades: 1 },
        { moveMinutes: 0 },
        { holdingMinKg: -1 },
        { priceFarEnabled: 'yes' },
      ]) {
        await settings(bad as never).expect(400);
      }
      await settings({ holdingPercent: '100' }).expect(200);
      await settings({ holdingPercent: '0.01' }).expect(200);
      await settings().expect(200);
    });
  });

  describe('the trade rules', () => {
    let far: Alert;
    let move: Alert;

    it('flags a trade far from the recent price and a sudden move, once each', async () => {
      await settings({ pairTrades: 3 }).expect(200);
      const first = await trade('30', 0);
      const jump = await trade('32', 10);
      expect(await chain.app.get(SurveillanceTradesJob).run()).toBe(2);
      [far, move] = await ours();
      expect(far).toMatchObject({
        rule: 'price-far',
        status: 'open',
        product: { code: product },
        accounts: [],
        hits: 1,
        figures: {
          price: '32.00',
          reference: '30.00',
          basis: 'average',
          percent: '6.66',
          limit: '5.00',
          hours: 24,
          quantity: 1000,
        },
      });
      expect(move).toMatchObject({
        rule: 'price-move',
        hits: 1,
        figures: { direction: 'up', reference: '30.00', minutes: 60 },
      });
      expect((await alert(far.id)).trades).toEqual([
        expect.objectContaining({
          tradeId: jump,
          buyer: expect.objectContaining({ id: user.buyer!.id }) as unknown,
          seller: expect.objectContaining({ id: user.seller!.id }) as unknown,
        }),
      ]);
      // The first trade was compared with the opening price, and was on it.
      expect(first).toBe(jump - 1);
      // Auditors are told; admins and the super admin are not.
      expect(await told(far.id)).toEqual(['auditor']);
      expect(await told(move.id)).toEqual(['auditor']);
      // And see them waiting on their dashboard; admins don't.
      const queue = async (token: string) =>
        (
          (await as(token).get('/dashboard').expect(200)).body.data as {
            queues: Array<{
              key: string;
              count: number;
              oldest: Array<{ id: string; params: Record<string, unknown> }>;
            }>;
          }
        ).queues.find((q) => q.key === 'surveillance.open');
      const waiting = await queue(t.auditor);
      expect(waiting!.count).toBeGreaterThanOrEqual(2);
      expect(
        waiting!.oldest.find((i) => i.id === far.id)?.params,
      ).toMatchObject({
        rule: 'price-far',
        product: expect.any(String) as unknown,
      });
      expect(await queue(t.admin)).toBeUndefined();
    });

    it('adds to the open alert instead of raising another', async () => {
      // ৳32.10 is 3.5% from the ৳31 average, but 7% up on the hour's ৳30.
      const third = await trade('32.10', 20);
      await chain.app.get(TradeWatch).run();
      const now = await ours();
      expect(now.map((a) => [a.rule, a.hits])).toEqual([
        ['pair-trading', 1],
        ['price-far', 1],
        ['price-move', 2],
      ]);
      expect((await alert(move.id)).trades!.map((x) => x.tradeId)).toEqual([
        third,
        third - 1,
      ]);
      // Three trades between the same two: the pair, named.
      const pair = now[0]!;
      expect(pair.accounts.map((a) => a.id).sort()).toEqual(
        [user.buyer!.id, user.seller!.id].sort(),
      );
      expect(pair.figures).toMatchObject({
        trades: 3,
        limitTrades: 3,
        days: 7,
        quantity: 3000,
      });
      // Told once, when raised.
      expect(await told(move.id)).toEqual(['auditor']);
    });

    it('never checks a trade twice', async () => {
      await db.query(`UPDATE "surveillance_cursor" SET "last_trade_id" = $1`, [
        BASE,
      ]);
      await chain.app.get(TradeWatch).run();
      expect((await ours()).map((a) => a.hits)).toEqual([1, 1, 2]);
    });

    it('leaves rules that are off', async () => {
      await settings({
        priceFarEnabled: false,
        moveEnabled: false,
        pairEnabled: false,
      }).expect(200);
      await trade('40', 30);
      await chain.app.get(TradeWatch).run();
      expect((await ours()).map((a) => a.hits)).toEqual([1, 1, 2]);
      await settings({ pairTrades: 3 }).expect(200);
    });

    it('compares with the last price when the window is empty', async () => {
      // A day later: no trade in the 24 hours before, and none in the hour.
      await trade('44', 25 * 60);
      await chain.app.get(TradeWatch).run();
      const updated = (await ours()).find((a) => a.rule === 'price-far')!;
      expect(updated.figures).toMatchObject({
        price: '44.00',
        reference: '40.00',
        basis: 'last',
        percent: '10.00',
      });
    });

    it('finds alerts by product, rule, trade number and person; auditors only', async () => {
      expect((await alerts(`q=${product.toLowerCase()}`)).length).toBe(3);
      expect(
        (await alerts(`q=${product}&rule=price-move`)).map((a) => a.id),
      ).toEqual([move.id]);
      expect(
        (await alerts(`q=%23${BASE + 2}`)).map((a) => a.rule).sort(),
      ).toEqual(['price-far', 'price-move']);
      const buyerName = (await as(t.buyer).get('/auth/me').expect(200)).body
        .data.fullName as string;
      const found = await alerts(
        `q=${encodeURIComponent(buyerName.split(' ')[0]!)}&status=open`,
      );
      expect(found.map((a) => a.id)).toEqual(
        expect.arrayContaining((await ours()).map((a) => a.id)),
      );
      expect(await alerts('q=nobody-by-this-name')).toEqual([]);
      // The super admin holds the auditor's powers; nobody else does.
      await as(t.super_admin).get('/surveillance/alerts').expect(200);
      for (const r of [Role.ADMIN, Role.ACCOUNTS, Role.BUYER]) {
        await as(t[r]!).get('/surveillance/alerts').expect(403);
        await as(t[r]!).get(`/surveillance/alerts/${far.id}`).expect(403);
      }
    });

    it('closes with an outcome and a note, once', async () => {
      const closed = (
        await as(t.auditor)
          .post(`/surveillance/alerts/${far.id}/close`, {
            outcome: 'no-issue',
            note: '  Prices rose across the district that week.  ',
          })
          .expect(200)
      ).body.data as Alert;
      expect(closed).toMatchObject({
        status: 'closed',
        outcome: 'no-issue',
        note: 'Prices rose across the district that week.',
        closedBy: { id: user.auditor!.id },
      });
      const again = await as(t.auditor)
        .post(`/surveillance/alerts/${far.id}/close`, {
          outcome: 'referred',
          note: 'Again',
        })
        .expect(409);
      expect(again.body.code).toBe('ALERT_CLOSED');
      const missing = await as(t.auditor)
        .post(
          '/surveillance/alerts/00000000-0000-4000-8000-000000000000/close',
          { outcome: 'referred', note: 'x' },
        )
        .expect(404);
      expect(missing.body.code).toBe('ALERT_NOT_FOUND');
      await as(t.auditor).get('/surveillance/alerts/not-a-uuid').expect(404);
      await as(t.auditor)
        .post(`/surveillance/alerts/${move.id}/close`, {
          outcome: 'maybe',
          note: '',
        })
        .expect(400);
      await as(t.admin)
        .post(`/surveillance/alerts/${move.id}/close`, {
          outcome: 'referred',
          note: 'x',
        })
        .expect(403);
      expect(
        (await alerts(`q=${product}&status=closed`)).map((a) => a.id),
      ).toEqual([far.id]);
    });

    it('raises a new alert after one is closed, and counts a pair afresh', async () => {
      const pair = (await ours('status=open')).find(
        (a) => a.rule === 'pair-trading',
      )!;
      await as(t.super_admin)
        .post(`/surveillance/alerts/${pair.id}/close`, {
          outcome: 'referred',
          note: 'Asked Accounts to check who stands behind both.',
        })
        .expect(200);
      // A day and a half on: far from ৳44, and the pair's 6th trade, the 1st since.
      const fresh = await trade('48', 36 * 60);
      await chain.app.get(TradeWatch).run();
      const now = await ours('status=open');
      // No new pair alert: one trade since the last was reviewed.
      expect(now.map((a) => a.rule)).toEqual(['price-far', 'price-move']);
      expect(now[0]).toMatchObject({ hits: 1, figures: { price: '48.00' } });
      expect((await alert(now[0]!.id)).trades![0]!.tradeId).toBe(fresh);
      expect(now[0]!.id).not.toBe(far.id);
    });
  });

  describe('the holding rule', () => {
    it('flags one account over the threshold of a product, until it drops', async () => {
      await m.receipt({ quantity: 5000 });
      const watch = chain.app.get(HoldingWatch);
      await chain.app.get(SurveillanceHoldingsJob).run();
      const [held] = await ours('rule=holding');
      expect(held).toMatchObject({
        status: 'open',
        accounts: [expect.objectContaining({ id: user.seller!.id })],
        endedAt: null,
        figures: {
          measure: 'receipts',
          held: 5000,
          total: 5000,
          percent: '100.00',
          limit: '50.00',
        },
      });
      expect(await told(held!.id)).toEqual(['auditor']);
      // Still over: the same alert, nothing new.
      expect(await watch.run()).toBe(0);
      expect((await ours('rule=holding')).length).toBe(1);

      // The market needs more kg to matter now: it no longer holds.
      await settings({ holdingMinKg: 6000 }).expect(200);
      await watch.run();
      const ended = (await ours('rule=holding'))[0]!;
      expect(ended.endedAt).not.toBeNull();
      // Back over while still open: the same alert again.
      await settings().expect(200);
      expect(await watch.run()).toBe(0);
      expect((await ours('rule=holding'))[0]).toMatchObject({
        id: held!.id,
        endedAt: null,
      });

      // Closed while still over: quiet until it drops and comes back.
      await as(t.auditor)
        .post(`/surveillance/alerts/${held!.id}/close`, {
          outcome: 'no-issue',
          note: 'A new product; one seller so far.',
        })
        .expect(200);
      expect(await watch.run()).toBe(0);
      await settings({ holdingMinKg: 6000 }).expect(200);
      await watch.run();
      await settings().expect(200);
      expect(await watch.run()).toBeGreaterThanOrEqual(1);
      const again = await ours('rule=holding&status=open');
      expect(again).toHaveLength(1);
      expect(again[0]!.id).not.toBe(held!.id);

      // Off: nothing is checked.
      await settings({ holdingEnabled: false }).expect(200);
      expect(await watch.run()).toBe(0);
      await settings().expect(200);
    });
  });
});
