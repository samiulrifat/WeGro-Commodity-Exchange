/**
 * A lender's own crop end to end: WeGro's taken in a loan settlement, a
 * bank's claimed on a default. Each is in the lender's own section, sold on
 * the exchange and collected at the gate by who acts for the lender.
 */
import { randomBytes } from 'node:crypto';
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
import { travel } from './support/chain-time';
import { market } from './support/market';

const RUN = randomBytes(4).toString('hex').toUpperCase();
const ref = (name: string) => `${name}-${RUN}`;

interface ReceiptBody {
  id: string;
  quantity: number;
  purpose: string;
  owner: { kind: string; id: string; name: string };
  actsForHolder: boolean;
}

describe('A lender’s own crop (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let m: ReturnType<typeof market>;
  let product: string;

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

  const kinds = async (token: string): Promise<string[]> =>
    (
      (await as(token).get('/notifications?limit=50').expect(200)).body.data
        .items as Array<{ kind: string }>
    ).map((n) => n.kind);

  /** The receipts in the lender's own section, as `token` sees them. */
  const section = async (token: string) =>
    (
      (
        await as(token)
          .get('/warehouse-receipts?lenderHeld=true&limit=100')
          .expect(200)
      ).body.data as ReceiptBody[]
    ).map((r) => r.id);

  const receipt = async (id: string, token: string) =>
    (await as(token).get(`/warehouse-receipts/${id}`).expect(200)).body
      .data as ReceiptBody;

  /** `seller` asks for `kg` of `receiptId` at ৳30; the demo buyer buys it all. */
  async function sell(seller: string, receiptId: string, kg: number) {
    const ask = (
      await as(seller)
        .post('/orders/asks', {
          receiptId,
          quantity: kg,
          minQuantity: 100,
          price: '30',
          endsOn: await day(3),
        })
        .expect(201)
    ).body.data as { id: string };
    const bid = (
      await as(t.buyer)
        .post('/orders/bids', {
          productCode: product,
          quantity: kg,
          price: '30',
          endsOn: await day(3),
        })
        .expect(201)
    ).body.data.id as string;
    const [made] = (await as(t.buyer).get(`/orders/${bid}/trades`).expect(200))
      .body.data as Array<{ id: number }>;
    await as(t.accounts)
      .post(`/trades/${made!.id}/confirm-payment`, {
        reference: ref(`IN${made!.id}`),
      })
      .expect(200);
    return { ask: ask.id, trade: made!.id };
  }

  /** Who acts for the lender collects `kg`, by someone named, at the gate. */
  async function collect(token: string, receiptId: string, kg: number) {
    const asked = (
      await as(token)
        .post('/releases', {
          receiptId,
          quantity: kg,
          collector: { name: 'Jamal Uddin', phone: '01711000000' },
        })
        .expect(201)
    ).body.data as { id: string; code: string };
    const done = (
      await as(t.warehouse)
        .post(`/releases/${asked.id}/hand-over`, {
          quantity: kg,
          code: asked.code,
          notes: 'Truck, 4 bags',
        })
        .expect(200)
    ).body.data as { status: string };
    return { id: asked.id, status: done.status };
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
      Role.LENDER,
    ]) {
      t[r] = await demoToken(http, r);
      user[r] = await db
        .getRepository(User)
        .findOneByOrFail({ role: r, isDemo: true });
    }
    m = market(
      as,
      { t, sellerId: user.seller.id, operatorId: user.warehouse.id },
      day,
    );
    product = await m.product('MAIZE');
    await as(t.admin)
      .put(`/products/${product}/opening-price`, { price: '30' })
      .expect(200);
  }, 120_000);

  afterAll(async () => {
    await chain?.close();
  });

  it('lets the office sell and collect WeGro’s crop: no commission, no payout', async () => {
    // A WeGro loan settled with 400 kg of the seller's crop: offered and
    // confirmed for Output (by the super admin), accepted by the seller.
    const settled = await m.receipt({
      quantity: 1000,
      purpose: 'loan_settlement',
    });
    const offered = (
      await as(t.super_admin)
        .post('/loan-settlements/offer', {
          receiptId: settled,
          loanReference: ref('WG-LN'),
          amountOwed: '11880',
          pricePerKg: '30',
        })
        .expect(201)
    ).body.data.id as string;
    await as(t.seller).post(`/loan-settlements/${offered}/accept`).expect(200);
    const taken = (
      await as(t.super_admin)
        .post(`/loan-settlements/${offered}/confirm`)
        .expect(200)
    ).body.data.takenReceiptId as string;

    // In WeGro's section for the office, For Sale; nobody else's.
    for (const token of [t.admin, t.super_admin, t.auditor]) {
      expect(await section(token)).toContain(taken);
    }
    for (const token of [t.accounts, t.seller, t.lender]) {
      expect(await section(token)).not.toContain(taken);
    }
    expect(await receipt(taken, t.admin)).toMatchObject({
      quantity: 400,
      purpose: 'for_sale',
      owner: { kind: 'lender', id: WEGRO_LENDER_ID, name: 'WeGro' },
      actsForHolder: true,
    });
    // An auditor looks, but does not act.
    expect((await receipt(taken, t.auditor)).actsForHolder).toBe(false);
    await as(t.auditor)
      .post('/orders/asks', {
        receiptId: taken,
        quantity: 200,
        minQuantity: 100,
        price: '30',
        endsOn: await day(3),
      })
      .expect(403);
    // The seller it came from no longer sells it.
    await as(t.seller)
      .post('/orders/asks', {
        receiptId: taken,
        quantity: 200,
        minQuantity: 100,
        price: '30',
        endsOn: await day(3),
      })
      .expect(404);

    // An admin sells 200 kg: the order is WeGro's.
    const sold = await sell(t.admin, taken, 200);
    const [order] = (await db.query(
      'SELECT participant_id FROM orders WHERE id = $1',
      [sold.ask],
    )) as Array<{ participant_id: string }>;
    expect(order!.participant_id).toBe(WEGRO_LENDER_ID);
    const [trade] = (await db.query(
      'SELECT seller_id, status, commission_bps FROM trades WHERE id = $1',
      [sold.trade],
    )) as Array<{ seller_id: string; status: string; commission_bps: number }>;
    expect(trade).toMatchObject({
      seller_id: WEGRO_LENDER_ID,
      status: 'paid',
      commission_bps: 0,
    });
    // The buyer sees only the exchange as the seller.
    const bought = (await as(t.buyer).get(`/trades/${sold.trade}`).expect(200))
      .body.data as Record<string, unknown>;
    expect(JSON.stringify(bought)).not.toContain(WEGRO_LENDER_ID);
    // The money is WeGro's already: no payout to make, none listed.
    await as(t.accounts).get(`/trades/${sold.trade}/payout`).expect(404);
    const toPay = (await as(t.accounts).get('/payouts?limit=100').expect(200))
      .body.data as Array<{ tradeId?: number; id?: number }>;
    expect(toPay.map((p) => p.tradeId ?? p.id)).not.toContain(sold.trade);
    // Who acts for WeGro is told of the sale.
    expect((await kinds(t.admin)).length).toBeGreaterThan(0);

    // The rest is collected by someone the admin names.
    await as(t.admin)
      .post('/releases', { receiptId: taken, quantity: 200 })
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('COLLECTOR_REQUIRED'));
    const got = await collect(t.admin, taken, 200);
    expect(got.status).toBe('closed');
    const [release] = (await db.query(
      'SELECT holder_id, requested_by_id FROM releases WHERE id = $1',
      [got.id],
    )) as Array<{ holder_id: string; requested_by_id: string }>;
    expect(release).toMatchObject({
      holder_id: WEGRO_LENDER_ID,
      requested_by_id: user.admin.id,
    });
    expect(await kinds(t.admin)).toContain('release.closed');
    // The collection is the office's to follow.
    await as(t.admin).get(`/releases/${got.id}`).expect(200);
    await as(t.seller).get(`/releases/${got.id}`).expect(404);
  });

  it('lets a bank’s staff sell and collect what it claimed: paid like a seller', async () => {
    const bank = user.lender.lenderId!;
    const claimed = await m.receipt({ quantity: 1000, purpose: 'new_loan' });
    const applied = (
      await as(t.seller)
        .post('/loans', {
          receiptId: claimed,
          lenderId: bank,
          amount: '20000',
          termMonths: 6,
        })
        .expect(201)
    ).body.data as { id: string };
    await as(t.lender)
      .post(`/loans/${applied.id}/approve`, {
        amount: '20000',
        ratePercent: '10',
        dueDate: await day(30),
        paymentReference: ref('LOAN-BANK'),
      })
      .expect(200);
    await travel(chain.app, 32 * 86_400);
    await as(t.lender).post(`/loans/${applied.id}/default`).expect(200);

    // In the bank's own section for its staff, For Sale; not the office's.
    expect(await section(t.lender)).toContain(claimed);
    expect(await section(t.admin)).not.toContain(claimed);
    expect(await receipt(claimed, t.lender)).toMatchObject({
      purpose: 'for_sale',
      owner: { kind: 'lender', id: bank },
      actsForHolder: true,
    });
    // The office sees it, but only the bank's staff act for it.
    expect((await receipt(claimed, t.admin)).actsForHolder).toBe(false);
    await as(t.admin)
      .post('/releases', {
        receiptId: claimed,
        quantity: 100,
        collector: { name: 'Jamal Uddin', phone: '01711000000' },
      })
      .expect(404);

    // The bank's staff sell 600 kg: 1% commission, the rest due to the bank.
    const sold = await sell(t.lender, claimed, 600);
    const payout = (
      await as(t.accounts).get(`/trades/${sold.trade}/payout`).expect(200)
    ).body.data as { realized: string; commission: string; status: string };
    expect(payout).toMatchObject({
      realized: '18000.00',
      commission: '180.00',
      status: 'to_pay',
    });
    // The bank's staff see what is coming to their bank.
    await as(t.lender).get(`/trades/${sold.trade}/payout`).expect(200);
    await as(t.seller).get(`/trades/${sold.trade}/payout`).expect(404);

    // They collect the rest, by someone named; confirmed with their own key.
    const got = await collect(t.lender, claimed, 400);
    expect(got.status).toBe('closed');
    expect(
      (
        (await db.query('SELECT status FROM warehouse_receipts WHERE id = $1', [
          claimed,
        ])) as Array<{ status: string }>
      )[0]!.status,
    ).toBe('collected');
    expect(await kinds(t.lender)).toContain('release.closed');
  });
});
