/** Paying for trades end to end: proofs, the stopped clock, confirmation, refunds. */
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { bdDate } from '../src/common/time/bd-dates';
import { TradeExpiryJob } from '../src/modules/orders/trade-expiry.job';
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
import { type Person, registerPerson } from './support/people';

// Payment references are used once, across runs too: make them unique.
const RUN = randomBytes(4).toString('hex').toUpperCase();
const ref = (name: string) => `${name}-${RUN}`;

/** A minimal PNG (signature and a header chunk): the photo of a slip. */
const png = (label: string) =>
  Buffer.concat([
    Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
    Buffer.from(label, 'latin1'),
  ]);

interface Trade {
  id: number;
  status: string;
  dueAt: string;
  onHold: boolean;
  pausedRemainingSeconds: number | null;
  payment?: { paid: string; underReview: string; remaining: string };
  buy?: { receiptId: string | null };
}

interface Proof {
  id: string;
  tradeId: number;
  status: string;
  amount: string;
  refund: string;
  bankName: string | null;
  routingNumber: string | null;
  reference: string | null;
  verifiedReference?: string | null;
  refundReference?: string | null;
  files: Array<{ id: string; url: string }>;
}

describe('Paying for trades (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let mitu: Person;
  let m: ReturnType<typeof market>;
  let product: string;
  let buyersAccount: string;
  let officeAccount: string;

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

  /** A tonne the demo seller asks for at ৳30 a kg, and the demo buyer bids for: a ৳30,000 trade. */
  async function trade(): Promise<Trade> {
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
      .body.data as Trade[];
    return made!;
  }

  const tradeOf = async (token: string, id: number): Promise<Trade> =>
    (await as(token).get(`/trades/${id}`).expect(200)).body.data as Trade;

  /** The buyer sends proof of a transfer for the trade. */
  function send(
    id: number,
    fields: Record<string, string>,
    token = t.buyer,
    files: Buffer[] = [png('slip')],
  ) {
    const req = http
      .post(`/api/trades/${id}/proofs`)
      .auth(token, { type: 'bearer' });
    const all = {
      paymentAccountId: buyersAccount,
      transferredOn: bdDate(new Date()),
      method: 'cash',
      ...fields,
    };
    for (const [k, v] of Object.entries(all)) req.field(k, v);
    files.forEach((f, i) =>
      req.attach('files', f, {
        filename: `slip-${i}.png`,
        contentType: 'image/png',
      }),
    );
    return req;
  }

  const kinds = async (token: string): Promise<string[]> =>
    (
      (await as(token).get('/notifications?limit=50').expect(200)).body.data
        .items as Array<{ kind: string }>
    ).map((n) => n.kind);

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
    mitu = await registerPerson(http, as, t.admin, 'buyer', 'Mitu Proof Buyer');
    const account = (holdsBalances: boolean, n: string) =>
      as(t.accounts)
        .post('/payment-accounts', {
          routingNumber: '200100405',
          accountName: 'WEGRO EXCHANGE',
          accountNumber: `${n}${parseInt(RUN, 16) % 1e8}`,
          holdsBalances,
        })
        .expect(201);
    buyersAccount = (await account(true, '77')).body.data.id as string;
    officeAccount = (await account(false, '66')).body.data.id as string;
  });

  afterAll(async () => {
    await chain?.close();
  });

  it('takes a trade paid in parts with proofs, the clock standing while Accounts checks', async () => {
    const x = await trade();
    expect(x).toMatchObject({
      status: 'awaiting_payment',
      onHold: false,
      payment: { paid: '0.00', underReview: '0.00', remaining: '30000.00' },
    });
    // Proofs are the buyer's and the office's: never the seller's or another buyer's.
    await as(t.seller).get(`/trades/${x.id}/proofs`).expect(403);
    await as(mitu.token).get(`/trades/${x.id}/proofs`).expect(404);
    expect(
      (await as(t.admin).get(`/trades/${x.id}/proofs`).expect(200)).body.data,
    ).toEqual([]);
    expect((await tradeOf(t.seller, x.id)).payment).toBeUndefined();

    // What a proof must be.
    const code = async (r: request.Test, status: number) =>
      (await r.expect(status)).body.code as string;
    expect(
      await code(
        http
          .post(`/api/trades/${x.id}/proofs`)
          .auth(t.buyer, { type: 'bearer' })
          .field('paymentAccountId', buyersAccount)
          .field('amount', '1000')
          .field('transferredOn', bdDate(new Date()))
          .field('method', 'cash'),
        400,
      ),
    ).toBe('PROOF_FILE_COUNT');
    expect(
      await code(
        send(x.id, { amount: '1000', paymentAccountId: officeAccount }),
        422,
      ),
    ).toBe('NOT_A_BUYER_PAYMENT_ACCOUNT');
    const tooMuch = await send(x.id, { amount: '40000' }).expect(422);
    expect(tooMuch.body).toMatchObject({
      code: 'PROOF_AMOUNT_INVALID',
      details: { remaining: '30000.00' },
    });
    expect(
      await code(
        send(x.id, { amount: '1000', transferredOn: '2099-01-01' }),
        422,
      ),
    ).toBe('PROOF_DATE_FUTURE');
    expect(
      await code(send(x.id, { amount: '1000', method: 'bank_deposit' }), 422),
    ).toBe('PROOF_BANK_REQUIRED');
    expect(await code(send(x.id, { amount: '1000' }, mitu.token), 404)).toBe(
      'TRADE_NOT_FOUND',
    );
    await send(x.id, { amount: '1000' }, t.seller).expect(403);

    // A deposit of ৳10,000 from a named branch, two photos of the slip:
    // the clock stops.
    const first = (
      await send(
        x.id,
        {
          amount: '10000',
          method: 'bank_deposit',
          routingNumber: '200100405',
          reference: 'DEP 4471',
        },
        t.buyer,
        [png('slip'), png('slip')],
      ).expect(201)
    ).body.data as Proof;
    expect(first.files).toHaveLength(2);
    expect(first).toMatchObject({
      status: 'pending',
      amount: '10000.00',
      bankName: 'SONALI BANK LTD.',
      routingNumber: '200100405',
      reference: 'DEP 4471',
      refund: 'none',
    });
    expect(first.verifiedReference).toBeUndefined();
    const held = await tradeOf(t.buyer, x.id);
    expect(held).toMatchObject({
      onHold: true,
      payment: { paid: '0.00', underReview: '10000.00', remaining: '20000.00' },
    });
    // With a proof sent, Accounts decides it rather than confirming directly.
    expect(
      await code(
        as(t.accounts).post(`/trades/${x.id}/confirm-payment`, {
          reference: 'STMT DIRECT',
        }),
        409,
      ),
    ).toBe('TRADE_PROOFS_TO_REVIEW');
    expect(held.pausedRemainingSeconds).toBeGreaterThan(4 * 86_400);
    expect(await kinds(t.accounts)).toContain('trade-proof.submitted');
    const queues = (await as(t.accounts).get('/dashboard').expect(200)).body
      .data.queues as Array<{ key: string; count: number }>;
    expect(
      queues.find((q) => q.key === 'trade-proofs.pending')!.count,
    ).toBeGreaterThanOrEqual(1);
    // While a proof waits, the trade is not on the buyer's to-pay list.
    const mine = (await as(t.buyer).get('/dashboard/mine').expect(200)).body
      .data.queues as Array<{ key: string; oldest: Array<{ id: string }> }>;
    expect(
      mine
        .find((q) => q.key === 'my-trades.to-pay')
        ?.oldest.some((i) => i.id === String(x.id)) ?? false,
    ).toBe(false);

    // The file: the buyer who sent it and the office, as sent.
    const file = first.files[0]!;
    const got = await as(t.buyer)
      .get(file.url.replace(/^\/api/, ''))
      .expect(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect(Buffer.from(got.body as Buffer)).toEqual(png('slip'));
    await as(t.auditor)
      .get(file.url.replace(/^\/api/, ''))
      .expect(200);
    await as(mitu.token)
      .get(file.url.replace(/^\/api/, ''))
      .expect(404);

    // Six days on, the clock still stands: the trade does not lapse.
    await travel(chain.app, 6 * 86_400);
    await chain.app.get(TradeExpiryJob).run();
    expect((await tradeOf(t.buyer, x.id)).status).toBe('awaiting_payment');

    // A second proof, in cash: no second stop.
    const second = (await send(x.id, { amount: '20000' }).expect(201)).body
      .data as Proof;
    const pending = (
      await as(t.accounts)
        .get('/trade-proofs?status=pending&limit=100')
        .expect(200)
    ).body.data as Proof[];
    const order = pending
      .map((p) => p.id)
      .filter((id) => [first.id, second.id].includes(id));
    expect(order).toEqual([first.id, second.id]);
    await as(t.seller).get('/trade-proofs').expect(403);

    // Accounts turns the deposit down; the cash still waits, so the clock stands.
    await as(t.buyer)
      .post(`/trade-proofs/${first.id}/reject`, {
        reason: 'Not on the statement',
      })
      .expect(403);
    await as(t.accounts)
      .post(`/trade-proofs/${first.id}/reject`, {
        reason: 'Not on the statement',
      })
      .expect(200);
    expect(
      (
        await as(t.accounts)
          .post(`/trade-proofs/${first.id}/accept`, {
            paymentReference: ref('X'),
          })
          .expect(409)
      ).body.code,
    ).toBe('PROOF_ALREADY_DECIDED');
    expect((await tradeOf(t.buyer, x.id)).onHold).toBe(true);

    // The cash is accepted: ৳20,000 paid, nothing under review, the clock runs on.
    const accepted = (
      await as(t.accounts)
        .post(`/trade-proofs/${second.id}/accept`, {
          paymentReference: ref('CASH'),
        })
        .expect(200)
    ).body.data as Proof;
    expect(accepted).toMatchObject({
      status: 'accepted',
      verifiedReference: ref('CASH'),
    });
    const running = await tradeOf(t.buyer, x.id);
    expect(running).toMatchObject({
      status: 'awaiting_payment',
      onHold: false,
      pausedRemainingSeconds: null,
      payment: { paid: '20000.00', underReview: '0.00', remaining: '10000.00' },
    });
    // The deadline moved on by the six days it stood still.
    expect(Date.parse(running.dueAt)).toBeGreaterThan(
      (await chain.app.get(ChainClock).now()).getTime() + 4 * 86_400_000,
    );

    // The rest: once accepted the trade is confirmed and the crop moves.
    const last = (await send(x.id, { amount: '10000' }).expect(201)).body
      .data as Proof;
    expect(
      (
        await as(t.accounts)
          .post(`/trade-proofs/${last.id}/accept`, {
            paymentReference: ref('CASH'),
          })
          .expect(409)
      ).body.code,
    ).toBe('PAYMENT_REF_ALREADY_USED');
    await as(t.accounts)
      .post(`/trade-proofs/${last.id}/accept`, {
        paymentReference: ref('LAST'),
      })
      .expect(200);
    const paid = await tradeOf(t.buyer, x.id);
    expect(paid).toMatchObject({
      status: 'paid',
      onHold: false,
      payment: { paid: '30000.00', underReview: '0.00', remaining: '0.00' },
    });
    expect(paid.buy!.receiptId).toMatch(/^0x[0-9a-f]{64}$/);
    const told = await kinds(t.buyer);
    for (const k of [
      'trade-proof.accepted',
      'trade-proof.rejected',
      'trade.paid',
    ])
      expect(told).toContain(k);
    expect(
      (
        await as(t.accounts).get(`/trades/${x.id}/proofs`).expect(200)
      ).body.data.map((p: Proof) => p.status),
    ).toEqual(['accepted', 'accepted', 'rejected']);
    // A paid trade takes no more proofs; its money is never refunded.
    expect((await send(x.id, { amount: '1' }).expect(409)).body.code).toBe(
      'TRADE_NOT_AWAITING_PAYMENT',
    );
    expect(
      (
        await as(t.accounts)
          .post(`/trade-proofs/${last.id}/refund`, {
            paymentReference: ref('NO'),
          })
          .expect(409)
      ).body.code,
    ).toBe('PROOF_NOT_REFUNDABLE');

    expect(
      (await ledgerDisagreements(chain)).filter((d) => d.type === 'trade'),
    ).toEqual([]);
  });

  it('refunds money accepted for a trade that lapsed unpaid', async () => {
    const x = await trade();
    const proof = (await send(x.id, { amount: '5000' }).expect(201)).body
      .data as Proof;
    await as(t.accounts)
      .post(`/trade-proofs/${proof.id}/accept`, {
        paymentReference: ref('PART'),
      })
      .expect(200);
    // Five days on, the rest unpaid: the trade lapses and the half is owed back.
    await travel(chain.app, 5 * 86_400 + 60);
    expect((await send(x.id, { amount: '1000' }).expect(409)).body.code).toBe(
      'PAYMENT_OVERDUE',
    );
    await chain.app.get(TradeExpiryJob).run();
    expect((await tradeOf(t.buyer, x.id)).status).toBe('expired');
    const due = (
      await as(t.accounts).get('/trade-proofs?refund=due&limit=100').expect(200)
    ).body.data as Proof[];
    expect(due.find((p) => p.id === proof.id)).toMatchObject({ refund: 'due' });
    const queues = (await as(t.accounts).get('/dashboard').expect(200)).body
      .data.queues as Array<{ key: string; count: number }>;
    expect(
      queues.find((q) => q.key === 'trade-proofs.refund-due')!.count,
    ).toBeGreaterThanOrEqual(1);

    await as(t.buyer)
      .post(`/trade-proofs/${proof.id}/refund`, {
        paymentReference: ref('BACK'),
      })
      .expect(403);
    const back = (
      await as(t.accounts)
        .post(`/trade-proofs/${proof.id}/refund`, {
          paymentReference: ref('BACK'),
        })
        .expect(200)
    ).body.data as Proof;
    expect(back).toMatchObject({
      refund: 'refunded',
      refundReference: ref('BACK'),
    });
    expect(
      (
        await as(t.accounts)
          .post(`/trade-proofs/${proof.id}/refund`, {
            paymentReference: ref('AGAIN'),
          })
          .expect(409)
      ).body.code,
    ).toBe('PROOF_ALREADY_REFUNDED');
    const refunded = (
      await as(t.accounts)
        .get('/trade-proofs?refund=refunded&limit=100')
        .expect(200)
    ).body.data as Proof[];
    expect(refunded.some((p) => p.id === proof.id)).toBe(true);
    // The buyer sees it refunded, without the office's references.
    const seen = (
      (await as(t.buyer).get(`/trades/${x.id}/proofs`).expect(200)).body
        .data as Proof[]
    )[0]!;
    expect(seen.refund).toBe('refunded');
    expect(seen.refundReference).toBeUndefined();
    expect(await kinds(t.buyer)).toContain('trade-proof.refunded');
  });

  it('finds buyers’ proofs by buyer, and refuses what is not there', async () => {
    const found = (
      await as(t.accounts)
        .get(`/trade-proofs?q=${encodeURIComponent('Demo Buyer')}&limit=100`)
        .expect(200)
    ).body.data as Proof[];
    expect(found.length).toBeGreaterThanOrEqual(4);
    expect(
      (
        await as(t.accounts)
          .get(`/trade-proofs?q=${encodeURIComponent('Nobody Here')}`)
          .expect(200)
      ).body.data,
    ).toEqual([]);
    const missing = '00000000-0000-4000-8000-000000000001';
    for (const step of ['accept', 'refund'] as const) {
      expect(
        (
          await as(t.accounts)
            .post(`/trade-proofs/${missing}/${step}`, {
              paymentReference: ref('Z'),
            })
            .expect(404)
        ).body.code,
      ).toBe('PROOF_NOT_FOUND');
    }
    expect(
      (
        await as(t.accounts)
          .post(`/trade-proofs/${missing}/reject`, { reason: 'No such proof' })
          .expect(404)
      ).body.code,
    ).toBe('PROOF_NOT_FOUND');
    await as(t.accounts).get('/trade-proofs/files/not-a-uuid').expect(404);
    expect(
      (await as(t.accounts).get(`/trade-proofs/files/${missing}`).expect(404))
        .body.code,
    ).toBe('PROOF_FILE_MISSING');
    await as(t.buyer).get('/trades/0/proofs').expect(404);
  });
});
