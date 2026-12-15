/** Paying sellers end to end: the Expected Payable, commission, Other Costs and the payout. */
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { ContractsRegistry } from '../src/blockchain/contracts.registry';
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
import { market } from './support/market';

// Payment references are used once, across runs too: make them unique.
const RUN = randomBytes(4).toString('hex').toUpperCase();
const ref = (name: string) => `${name}-${RUN}`;

interface Payout {
  tradeId: number;
  realized: string;
  commissionBps: number;
  commission: string;
  costs: Array<{ id: string; description: string; amount: string }>;
  costsTotal: string;
  finalPayable: string;
  status: 'to_pay' | 'paid';
  bankAccount: { id: string; accountNumber: string } | null;
  paidOutAt: string | null;
  paidOutBy: { id: string; fullName: string } | null;
  reference?: string | null;
}

interface Expected {
  payable: string;
  basis: string;
  commissionBps: number;
  commission: string;
  afterCommission: string;
}

describe('Paying sellers (node + database)', () => {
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
    delete: (path: string) =>
      http.delete(`/api${path}`).auth(token, { type: 'bearer' }),
  });

  async function day(offset = 0): Promise<string> {
    const now = await chain.app.get(ChainClock).now();
    return bdDate(new Date(now.getTime() + offset * 86_400_000));
  }

  /** A tonne the demo seller asks for at ৳30 a kg and the demo buyer buys: a ৳30,000 trade. */
  async function trade(): Promise<{ id: number }> {
    const receipt = await m.receipt({ quantity: 1000 });
    await as(t.seller)
      .post('/orders/asks', {
        receiptId: receipt,
        quantity: 1000,
        minQuantity: 1000,
        price: '30',
        endsOn: await day(3),
      })
      .expect(201);
    const bid = (
      await as(t.buyer)
        .post('/orders/bids', {
          productCode: product,
          quantity: 1000,
          price: '30',
          endsOn: await day(3),
        })
        .expect(201)
    ).body.data.id as string;
    const [made] = (await as(t.buyer).get(`/orders/${bid}/trades`).expect(200))
      .body.data as Array<{ id: number }>;
    return { id: made!.id };
  }

  /** Accounts confirms the buyer paid in full. */
  const confirm = (id: number) =>
    as(t.accounts)
      .post(`/trades/${id}/confirm-payment`, { reference: ref(`IN${id}`) })
      .expect(200);

  const payout = async (token: string, id: number): Promise<Payout> =>
    (await as(token).get(`/trades/${id}/payout`).expect(200)).body
      .data as Payout;

  const expected = async (receipt: string, token = t.seller) =>
    (await as(token).get(`/warehouse-receipts/${receipt}`).expect(200)).body
      .data.expected as Expected | null;

  const kinds = async (token: string): Promise<string[]> =>
    (
      (await as(token).get('/notifications?limit=50').expect(200)).body.data
        .items as Array<{ kind: string }>
    ).map((n) => n.kind);

  const setRate = (percent: string) =>
    as(t.super_admin).put('/payouts/commission', { percent });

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
    m = market(
      as,
      { t, sellerId: user.seller.id, operatorId: user.warehouse.id },
      day,
    );
    product = await m.product('MAIZE');
    await as(t.admin)
      .put(`/products/${product}/opening-price`, { price: '30' })
      .expect(200);
    // The ledger's rate is shared by every suite on this chain: start at 1%.
    await setRate('1').expect(200);
  });

  afterAll(async () => {
    // Left at 1% for the suites after this one, whatever happened here.
    if (chain) await setRate('1');
    await chain?.close();
  });

  it('works out the Expected Payable as crop is put up for sale', async () => {
    // Before any trade: the product's reference price, ৳30 a kg.
    const first = await m.receipt({ quantity: 1000 });
    expect(await expected(first)).toMatchObject({
      payable: '30000.00',
      basis: 'reference',
      commissionBps: 100,
      commission: '300.00',
      afterCommission: '29700.00',
    });
    // Not for sale: nothing expected.
    expect(await expected(await m.receipt({ purpose: null }))).toBeNull();
    // The office sees it too.
    expect((await expected(first, t.accounts))!.basis).toBe('reference');
  });

  it('pays the seller the Final Payable: the price less 1% and the Other Costs', async () => {
    const x = await trade();
    // Nothing is due before the buyer's payment is confirmed.
    expect(
      (await as(t.accounts).get(`/trades/${x.id}/payout`).expect(409)).body
        .code,
    ).toBe('PAYOUT_NOT_DUE');
    await confirm(x.id);

    // The seller sees what is coming; the buyer never sees the seller's payout.
    expect(await payout(t.seller, x.id)).toMatchObject({
      realized: '30000.00',
      commissionBps: 100,
      commission: '300.00',
      costs: [],
      finalPayable: '29700.00',
      status: 'to_pay',
      bankAccount: null,
      paidOutBy: null,
    });
    expect((await payout(t.seller, x.id)).reference).toBeUndefined();
    await as(t.buyer).get(`/trades/${x.id}/payout`).expect(403);

    // The crop the buyer got is For Sale, expected at ৳30 a kg too.
    const bought = (await as(t.buyer).get(`/trades/${x.id}`).expect(200)).body
      .data.buy.receiptId as string;
    expect((await expected(bought, t.buyer))!.payable).toBe('30000.00');

    // No verified bank account yet: the seller waits.
    expect(
      (
        await as(t.accounts)
          .post(`/trades/${x.id}/payout`, { paymentReference: ref('OUT0') })
          .expect(422)
      ).body.code,
    ).toBe('SELLER_NO_BANK_ACCOUNT');
    await as(t.seller)
      .put('/me/bank-account', {
        holderName: 'Demo Seller',
        accountNumber: '1234567890123',
        routingNumber: '200100405',
      })
      .expect(200);
    await as(t.admin)
      .post(`/participants/${user.seller.id}/bank-account/verify`)
      .expect(200);
    expect((await payout(t.seller, x.id)).bankAccount).toMatchObject({
      accountNumber: '1234567890123',
    });

    // Other Costs: Accounts adds and takes them off; something must be left.
    await as(t.seller)
      .post(`/trades/${x.id}/costs`, { description: 'Transport', amount: '1' })
      .expect(403);
    const added = (
      await as(t.accounts)
        .post(`/trades/${x.id}/costs`, {
          description: 'Transport to the warehouse',
          amount: '500',
        })
        .expect(201)
    ).body.data as Payout;
    expect(added).toMatchObject({
      costsTotal: '500.00',
      finalPayable: '29200.00',
    });
    const tooMuch = await as(t.accounts)
      .post(`/trades/${x.id}/costs`, {
        description: 'Everything',
        amount: '29200',
      })
      .expect(422);
    expect(tooMuch.body).toMatchObject({
      code: 'PAYOUT_COSTS_TOO_HIGH',
      details: { most: '29199.99' },
    });
    expect(
      (
        await as(t.accounts)
          .post(`/trades/${x.id}/costs`, { description: 'Free', amount: '0' })
          .expect(400)
      ).body.code,
    ).toBeDefined();
    const removed = (
      await as(t.accounts)
        .delete(`/trades/${x.id}/costs/${added.costs[0]!.id}`)
        .expect(200)
    ).body.data as Payout;
    expect(removed).toMatchObject({ costs: [], finalPayable: '29700.00' });
    expect(
      (
        await as(t.accounts)
          .delete(`/trades/${x.id}/costs/${added.costs[0]!.id}`)
          .expect(404)
      ).body.code,
    ).toBe('TRADE_COST_NOT_FOUND');
    await as(t.accounts)
      .post(`/trades/${x.id}/costs`, {
        description: 'Bags replaced',
        amount: '250',
      })
      .expect(201);
    expect(await kinds(t.seller)).toContain('payout.cost-added');

    // On Accounts' dashboard and the To Pay list, found by the seller's name.
    const queues = (await as(t.accounts).get('/dashboard').expect(200)).body
      .data.queues as Array<{
      key: string;
      count: number;
      oldest: Array<{ id: string; params: Record<string, unknown> }>;
    }>;
    const queue = queues.find((q) => q.key === 'payouts.to-pay')!;
    expect(queue.count).toBeGreaterThanOrEqual(1);
    const toPay = (
      await as(t.accounts)
        .get(
          `/payouts?tab=to-pay&q=${encodeURIComponent('Demo Seller')}&limit=100`,
        )
        .expect(200)
    ).body.data as Payout[];
    expect(toPay.find((p) => p.tradeId === x.id)).toMatchObject({
      finalPayable: '29450.00',
    });
    expect(
      (
        await as(t.accounts)
          .get(`/payouts?q=${encodeURIComponent('Nobody Here')}`)
          .expect(200)
      ).body.data,
    ).toEqual([]);
    await as(t.seller).get('/payouts').expect(403);

    // A reference already used for a buyer's payment is refused by the
    // ledger, and the payout can still be made with the right one.
    expect(
      (
        await as(t.accounts)
          .post(`/trades/${x.id}/payout`, {
            paymentReference: ref(`IN${x.id}`),
          })
          .expect(409)
      ).body.code,
    ).toBe('PaymentRefAlreadyUsed');
    await as(t.seller)
      .post(`/trades/${x.id}/payout`, { paymentReference: ref('OUT1') })
      .expect(403);
    const paid = (
      await as(t.accounts)
        .post(`/trades/${x.id}/payout`, {
          paymentReference: ` ${ref('out1')} `,
        })
        .expect(200)
    ).body.data as Payout;
    expect(paid).toMatchObject({
      status: 'paid',
      finalPayable: '29450.00',
      costsTotal: '250.00',
      reference: ref('OUT1'),
      paidOutBy: { id: user.accounts.id },
      bankAccount: { accountNumber: '1234567890123' },
    });
    expect(paid.paidOutAt).not.toBeNull();
    expect(await kinds(t.seller)).toContain('payout.paid');
    expect((await payout(t.seller, x.id)).reference).toBeUndefined();

    // Once paid, nothing more: no second payout, no costs added or taken off.
    expect(
      (
        await as(t.accounts)
          .post(`/trades/${x.id}/payout`, { paymentReference: ref('OUT2') })
          .expect(409)
      ).body.code,
    ).toBe('PAYOUT_ALREADY_PAID');
    expect(
      (
        await as(t.accounts)
          .post(`/trades/${x.id}/costs`, {
            description: 'Late cost',
            amount: '1',
          })
          .expect(409)
      ).body.code,
    ).toBe('PAYOUT_ALREADY_PAID');
    const paidList = (
      await as(t.auditor).get('/payouts?tab=paid&limit=100').expect(200)
    ).body.data as Payout[];
    expect(paidList.map((p) => p.tradeId)).toContain(x.id);

    // The ledger holds only fingerprints of the payout and its reference.
    const book = chain.app.get(ContractsRegistry).get('OrderBook');
    const fingerprint = (await book.payoutHash(x.id)) as string;
    expect(fingerprint).toMatch(/^0x[0-9a-f]{64}$/);
    expect(fingerprint).not.toBe(`0x${'0'.repeat(64)}`);
    const [row] = (await db.query(
      'SELECT payout_hash FROM trades WHERE id = $1',
      [x.id],
    )) as Array<{ payout_hash: string }>;
    expect(row!.payout_hash).toBe(fingerprint);

    // The same reference for another seller's payout is refused here.
    const y = await trade();
    await confirm(y.id);
    expect(
      (
        await as(t.accounts)
          .post(`/trades/${y.id}/payout`, { paymentReference: ref('OUT1') })
          .expect(409)
      ).body.code,
    ).toBe('PAYMENT_REF_ALREADY_USED');
    await as(t.super_admin)
      .post(`/trades/${y.id}/payout`, { paymentReference: ref('OUT3') })
      .expect(200);
    expect(await ledgerDisagreements(chain)).toEqual([]);
  });

  it('lets only the super admin change the commission, each trade keeping its own', async () => {
    expect(
      (await as(t.seller).get('/payouts/commission').expect(200)).body.data,
    ).toEqual({ percent: '1.00', basisPoints: 100 });
    await as(t.accounts)
      .put('/payouts/commission', { percent: '2' })
      .expect(403);
    await setRate('10.01').expect(400);
    await setRate('1.234').expect(400);
    const set = await setRate('2.5').expect(200);
    expect(set.body.data).toEqual({ percent: '2.50', basisPoints: 250 });
    expect(await kinds(t.accounts)).toContain('commission.rate-set');
    expect(await kinds(t.super_admin)).not.toContain('commission.rate-set');

    // A trade paid now is realized at 2.5%; the earlier ones keep 1%.
    const x = await trade();
    await confirm(x.id);
    expect(await payout(t.seller, x.id)).toMatchObject({
      commissionBps: 250,
      commission: '750.00',
      finalPayable: '29250.00',
    });
    const before = (
      await as(t.accounts).get('/payouts?tab=paid&limit=100').expect(200)
    ).body.data as Payout[];
    expect(before.every((p) => p.commissionBps === 100)).toBe(true);

    // Crop put up now: the 7-day average of paid trades, at the new rate.
    const now = await m.receipt({ quantity: 500 });
    expect(await expected(now)).toMatchObject({
      payable: '15000.00',
      basis: 'average',
      commissionBps: 250,
      commission: '375.00',
      afterCommission: '14625.00',
    });
    await setRate('1').expect(200);
  });

  it('falls back to the last close once no trade was paid in the past week', async () => {
    await travel(chain.app, 8 * 86_400);
    const later = await m.receipt({ quantity: 200 });
    expect(await expected(later)).toMatchObject({
      payable: '6000.00',
      basis: 'last',
    });
  });
});
