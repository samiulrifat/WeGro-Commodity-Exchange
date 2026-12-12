/** The order book end to end: orders, matching, settlement, anonymity. */
import { randomBytes, randomInt } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
import { TransactionService } from '../src/blockchain/tx/transaction.service';
import { bdDate } from '../src/common/time/bd-dates';
import { OrderExpiryJob } from '../src/modules/orders/order-expiry.job';
import { OrderMatchingJob } from '../src/modules/orders/order-matching.job';
import { User } from '../src/modules/users/entities/user.entity';
import { Role } from '../src/modules/users/roles';
import {
  type ChainApp,
  demoToken,
  ledgerDisagreements,
  startChainApp,
  waitForDemoAccounts,
} from './support/chain-app';
import { travel as chainTravel } from './support/chain-time';
import { market } from './support/market';
import { type Person, registerPerson } from './support/people';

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

/** Taka as a number of poisha, for sums. */
const poisha = (taka: string) => Math.round(Number(taka) * 100);

interface Order {
  id: string;
  status: string;
  remaining: number;
  filled: number;
  locked: string;
  stopReason: string | null;
  owner?: { id: string };
}

describe('The order book (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let mitu: Person;
  let m: ReturnType<typeof market>;
  let product: string;
  let balanceAccount: string;
  let refs = 0;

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

  const balance = async (token: string) => {
    const b = (await as(token).get('/me/balance').expect(200)).body.data as {
      available: string;
      locked: string;
    };
    return { available: poisha(b.available), locked: poisha(b.locked) };
  };

  /** Money paid in, recorded by Accounts and approved by the super admin. */
  async function fund(token: string, amount: string): Promise<void> {
    const sent = await http
      .post('/api/pay-ins')
      .auth(token, { type: 'bearer' })
      .field('paymentAccountId', balanceAccount)
      .field('amount', amount)
      .field('transferredOn', bdDate(new Date()))
      .field('method', 'cash')
      .field('reference', 'Counter slip')
      .attach('files', jpeg(`slip-${randomInt(1e9)}`), 'slip.jpg')
      .expect(201);
    const id = sent.body.data.id as string;
    await as(t.accounts)
      .post(`/pay-ins/${id}/record`, {
        statementReference: `ORD-${RUN}-${++refs}`,
        amount,
      })
      .expect(200);
  }

  const bid = (
    token: string,
    quantity: number,
    price: string,
    endsOn: string,
  ) =>
    as(token).post('/orders/bids', {
      productCode: product,
      quantity,
      price,
      endsOn,
    });

  const ask = (
    token: string,
    receiptId: string,
    quantity: number,
    price: string,
    endsOn: string,
    minQuantity = 100,
  ) =>
    as(token).post('/orders/asks', {
      receiptId,
      quantity,
      minQuantity,
      price,
      endsOn,
    });

  const order = async (token: string, id: string): Promise<Order> =>
    (await as(token).get(`/orders/${id}`).expect(200)).body.data as Order;

  /** The ledger's limit on matches per transaction, set by the demo admin. */
  const maxMatches = async (n: number) => {
    await chain.app
      .get(TransactionService)
      .send(user.admin.keyIndex, 'OrderBook', (c) =>
        c.setMaxMatches.populateTransaction(n),
      );
  };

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
    balanceAccount = (
      await as(t.accounts)
        .post('/payment-accounts', {
          routingNumber: '200100405',
          accountName: 'EXCHANGE TRADERS ACCOUNT',
          accountNumber: String(randomInt(1e9, 1e10)),
          holdsBalances: true,
        })
        .expect(201)
    ).body.data.id as string;
    m = market(
      as,
      { t, sellerId: user.seller.id, operatorId: user.warehouse.id },
      day,
    );
    product = await m.product('MAIZE');
    mitu = await registerPerson(http, as, t.admin, 'buyer', 'Mitu Order Buyer');
    await fund(t.buyer, '100000');
    await fund(mitu.token, '20000');
  });

  afterAll(async () => {
    await chain?.close();
  });

  describe('before trading', () => {
    it('takes no order until an admin sets the opening price, and shows the book to anyone', async () => {
      const book = await http.get(`/api/products/${product}/book`).expect(200);
      expect(book.body.data).toMatchObject({
        product: { code: product },
        priceUnit: 'KG',
        priceUnitSymbol: 'kg',
        priceUnitSymbolBn: 'কেজি',
        referencePrice: null,
        low: null,
        high: null,
        lastPrice: null,
        traded: false,
        active: true,
        tick: '0.10',
        bids: [],
        asks: [],
        day: {
          change: null,
          changePercent: null,
          high: null,
          low: null,
          volume: 0,
          trades: 0,
        },
      });
      const empty = await http
        .get(`/api/products/${product}/history`)
        .expect(200);
      expect(empty.body.data).toMatchObject({
        product: { code: product },
        range: '3m',
        from: await day(-89),
        days: [],
      });
      await http.get(`/api/products/${product}/history?range=2y`).expect(400);
      await http.get('/api/products/NO-SUCH-PRODUCT/history').expect(404);
      const early = await bid(t.buyer, 1000, '30', await day(3)).expect(422);
      expect(early.body.code).toBe('ORDER_NO_OPENING_PRICE');

      await as(t.seller)
        .put(`/products/${product}/opening-price`, { price: '30' })
        .expect(403);
      const offTick = await as(t.admin)
        .put(`/products/${product}/opening-price`, { price: '30.05' })
        .expect(422);
      expect(offTick.body).toMatchObject({
        code: 'ORDER_PRICE_OFF_TICK',
        details: { tick: '0.10' },
      });
      const set = await as(t.admin)
        .put(`/products/${product}/opening-price`, { price: '30' })
        .expect(200);
      expect(set.body.data).toMatchObject({
        referencePrice: '30.00',
        low: '27.00',
        high: '33.00',
        lastPrice: '30.00',
        // The opening price is the previous close until the first trade.
        day: { change: '0.00', changePercent: '0.00', volume: 0 },
      });
      await http.get('/api/products/NO-SUCH-PRODUCT/book').expect(404);
      await http.get(`/api/products/${product}/book?levels=3`).expect(200);
      await http.get(`/api/products/${product}/book?levels=51`).expect(400);
      const none = await http.get('/api/markets?q=Nosuchcrop').expect(200);
      expect(none.body).toMatchObject({ data: [], meta: { total: 0 } });
    });

    it('refuses an order that breaks a rule, saying which', async () => {
      const code = async (r: request.Test, status: number) =>
        (await r.expect(status)).body as {
          code: string;
          details?: Record<string, unknown>;
        };
      const end = await day(3);
      // Only a buyer bids.
      expect((await code(bid(t.seller, 1000, '30', end), 403)).code).toBe(
        'ORDER_NOT_A_BUYER',
      );
      expect((await code(bid(t.buyer, 1000, '30.05', end), 422)).code).toBe(
        'ORDER_PRICE_OFF_TICK',
      );
      expect(await code(bid(t.buyer, 1000, '33.10', end), 422)).toMatchObject({
        code: 'ORDER_PRICE_OUTSIDE_LIMIT',
        details: { low: '27.00', high: '33.00' },
      });
      expect(
        (await code(bid(t.buyer, 1000, '30', await day(-1)), 422)).code,
      ).toBe('ORDER_END_INVALID');
      expect(
        await code(bid(t.buyer, 1000, '30', await day(30)), 422),
      ).toMatchObject({
        code: 'ORDER_END_INVALID',
        details: { earliest: await day(), latest: await day(29) },
      });
      // Whole units of 100 kg.
      await bid(t.buyer, 150, '30', end).expect(400);
      expect(await code(bid(mitu.token, 1000, '30', end), 422)).toMatchObject({
        code: 'ORDER_BALANCE_SHORT',
        details: { available: '20000.00' },
      });

      const receipt = await m.receipt({ quantity: 1000 });
      // Only its holder sells it.
      expect(
        (await code(ask(t.buyer, receipt, 100, '30', end), 404)).code,
      ).toBe('RECEIPT_NOT_FOUND');
      expect(
        await code(ask(t.seller, receipt, 500, '30', end, 600), 422),
      ).toMatchObject({
        code: 'ORDER_MINIMUM_INVALID',
        details: { quantity: 500 },
      });
      expect(
        await code(ask(t.seller, receipt, 1100, '30', end), 422),
      ).toMatchObject({ code: 'ORDER_RECEIPT_SHORT', details: { free: 1000 } });
      expect(
        (await code(ask(t.seller, receipt, 100, '30', await day(200)), 422))
          .code,
      ).toBe('ORDER_END_INVALID');
      await as(t.buyer)
        .get('/orders/bid-cost?productCode=X&quantity=100&price=30')
        .expect(404);
      // Nothing refused was kept.
      expect(
        (await as(t.buyer).get('/orders').expect(200)).body.meta.total,
      ).toBe(0);
    });
  });

  describe('trading', () => {
    let bidId: string;
    let held: number;
    let newReceipt: string;
    let sellerReceipt: string;

    it('holds a bid’s money and fee while it waits; the book shows prices and kilograms, never who', async () => {
      const cost = (
        await as(t.buyer)
          .get(
            `/orders/bid-cost?productCode=${product}&quantity=1000&price=29.50`,
          )
          .expect(200)
      ).body.data as { total: string; fee: string; locked: string };
      expect(cost.total).toBe('29500.00');
      expect(poisha(cost.locked)).toBe(poisha(cost.total) + poisha(cost.fee));
      held = poisha(cost.locked);

      const before = await balance(t.buyer);
      const placed = (
        await bid(t.buyer, 1000, '29.50', await day(7)).expect(201)
      ).body.data as Order & { endsOn: string; txHash: string };
      bidId = placed.id;
      expect(placed).toMatchObject({
        side: 'bid',
        status: 'open',
        quantity: 1000,
        remaining: 1000,
        filled: 0,
        locked: cost.locked,
        price: '29.50',
        endsOn: await day(7),
      });
      expect(placed.txHash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(placed.owner).toBeUndefined();
      expect(await balance(t.buyer)).toEqual({
        available: before.available - held,
        locked: before.locked + held,
      });

      const book = await http.get(`/api/products/${product}/book`).expect(200);
      expect(book.body.data.bids).toEqual([
        { price: '29.50', quantity: 1000, orders: 1 },
      ]);
      expect(JSON.stringify(book.body)).not.toContain(user.buyer.id);

      // The office sees whose; another trader does not see it at all.
      expect((await order(t.auditor, bidId)).owner?.id).toBe(user.buyer.id);
      const hidden = await as(mitu.token).get(`/orders/${bidId}`).expect(404);
      expect(hidden.body.code).toBe('ORDER_NOT_FOUND');
    });

    it('trades an ask that meets it at once, at the waiting bid’s price, and settles both sides', async () => {
      sellerReceipt = await m.receipt({ quantity: 5000 });
      const sellerBefore = await balance(t.seller);
      const placed = (
        await ask(t.seller, sellerReceipt, 600, '29.00', await day(7)).expect(
          201,
        )
      ).body.data as Order;
      expect(placed).toMatchObject({
        status: 'filled',
        remaining: 0,
        filled: 600,
      });

      const trades = (await as(t.buyer).get('/trades').expect(200)).body.data;
      expect(trades).toHaveLength(1);
      const mine = trades[0];
      expect(mine).toMatchObject({
        product: { code: product },
        mySide: 'bought',
        quantity: 600,
        price: '29.50',
        total: '17700.00',
        buy: { orderId: bidId },
      });
      expect(mine.sell).toBeUndefined();
      expect(poisha(mine.net)).toBe(17_700_00 + poisha(mine.buy.fee));
      newReceipt = mine.buy.receiptId;

      const sold = (await as(t.seller).get('/trades').expect(200)).body.data[0];
      expect(sold).toMatchObject({
        id: mine.id,
        mySide: 'sold',
        sell: { orderId: placed.id, receiptId: sellerReceipt },
      });
      expect(sold.buy).toBeUndefined();
      // Neither learns who was on the other side.
      expect(JSON.stringify(trades)).not.toContain(user.seller.id);
      expect(JSON.stringify(sold)).not.toContain(user.buyer.id);
      expect(
        JSON.stringify(
          (await as(t.buyer).get(`/orders/${bidId}/trades`).expect(200)).body,
        ),
      ).not.toContain(user.seller.id);
      // The office sees both.
      const office = (await as(t.auditor).get(`/trades/${mine.id}`).expect(200))
        .body.data;
      expect(office).toMatchObject({
        buy: { person: { id: user.buyer.id } },
        sell: { person: { id: user.seller.id } },
      });
      expect(office.mySide).toBeUndefined();
      await as(mitu.token).get(`/trades/${mine.id}`).expect(404);

      // The seller is credited the total less their fee.
      expect((await balance(t.seller)).available).toBe(
        sellerBefore.available + poisha(sold.net),
      );
      // What is left of the bid waits, holding the rest of its money.
      const left = await order(t.buyer, bidId);
      expect(left).toMatchObject({
        status: 'open',
        remaining: 400,
        filled: 600,
      });
      held -= poisha(mine.net);
      expect(poisha(left.locked)).toBe(held);
      // Both sides hear of it: the waiting bid's owner of the part that
      // traded, and the seller, whose order did it, that theirs is filled.
      const told = async (token: string) =>
        (
          (await as(token).get('/notifications?limit=50').expect(200)).body.data
            .items as Array<{ kind: string; subject: { id: string } | null }>
        ).filter((n) => n.kind.startsWith('order.'));
      expect(await told(t.buyer)).toContainEqual(
        expect.objectContaining({
          kind: 'order.part-filled',
          subject: { type: 'order', id: bidId },
          params: expect.objectContaining({
            quantity: '600',
            remaining: '400',
          }),
        }),
      );
      expect(
        (await told(t.seller)).filter((n) => n.subject?.id === placed.id),
      ).toEqual([
        expect.objectContaining({
          kind: 'order.filled',
          params: expect.objectContaining({ quantity: '600', remaining: '0' }),
        }),
      ]);

      // The buyer holds a receipt of their own for the 600 kg; the seller's
      // has the rest.
      const theirs = (
        await as(t.buyer).get(`/warehouse-receipts/${newReceipt}`).expect(200)
      ).body.data;
      expect(theirs).toMatchObject({ quantity: 600, status: 'issued' });
      expect(JSON.stringify(theirs)).not.toContain(user.seller.id);
      expect(
        (
          await as(t.seller)
            .get(`/warehouse-receipts/${sellerReceipt}`)
            .expect(200)
        ).body.data.quantity,
      ).toBe(4400);

      const book = (await http.get(`/api/products/${product}/book`).expect(200))
        .body.data;
      expect(book).toMatchObject({
        lastPrice: '29.50',
        traded: true,
        referencePrice: '30.00',
        bids: [{ price: '29.50', quantity: 400, orders: 1 }],
        asks: [],
        day: {
          change: '-0.50',
          changePercent: '-1.67',
          high: '29.50',
          low: '29.50',
          volume: 600,
          trades: 1,
        },
      });
      // The markets list, open to all, finds it by its code.
      const markets = await http
        .get(`/api/markets?q=${encodeURIComponent(product)}`)
        .expect(200);
      expect(
        (markets.body.data as Array<{ product: { code: string } }>).find(
          (x) => x.product.code === product,
        ),
      ).toMatchObject({
        active: true,
        lastPrice: '29.50',
        referencePrice: '30.00',
        bestBid: '29.50',
        bestAsk: null,
        traded: true,
        day: {
          change: '-0.50',
          changePercent: '-1.67',
          high: '29.50',
          low: '29.50',
          volume: 600,
          trades: 1,
        },
      });
      // Once traded, prices come from trades.
      const locked = await as(t.admin)
        .put(`/products/${product}/opening-price`, { price: '31' })
        .expect(409);
      expect(locked.body.code).toBe('OPENING_PRICE_LOCKED');
    });

    it('refuses an order that would meet the trader’s own', async () => {
      const end = await day(7);
      const crossing = await ask(t.buyer, newReceipt, 100, '29.50', end).expect(
        409,
      );
      expect(crossing.body).toMatchObject({
        code: 'ORDER_CROSSES_OWN',
        details: { orderId: bidId, price: '29.50' },
      });
      // The buyer sells their new receipt on, above their own bid.
      const resale = (
        await ask(t.buyer, newReceipt, 100, '29.60', end).expect(201)
      ).body.data as Order;
      expect(resale.status).toBe('open');
      const back = await bid(t.buyer, 100, '29.60', end).expect(409);
      expect(back.body.details.orderId).toBe(resale.id);
      await as(t.buyer).post(`/orders/${resale.id}/cancel`).expect(200);
    });

    it('lets the owner cancel what is left, releasing its money', async () => {
      await as(mitu.token).post(`/orders/${bidId}/cancel`).expect(404);
      const before = await balance(t.buyer);
      const cancelled = (
        await as(t.buyer).post(`/orders/${bidId}/cancel`).expect(200)
      ).body.data as Order;
      expect(cancelled).toMatchObject({
        status: 'cancelled',
        remaining: 400,
        locked: '0.00',
      });
      expect(await balance(t.buyer)).toEqual({
        available: before.available + held,
        locked: before.locked - held,
      });
      const again = await as(t.buyer)
        .post(`/orders/${bidId}/cancel`)
        .expect(409);
      expect(again.body).toMatchObject({
        code: 'ORDER_NOT_OPEN',
        details: { status: 'cancelled' },
      });
    });

    it('lists a trader’s own orders, open or ended, and finds them by product', async () => {
      const list = async (query: string) =>
        (await as(t.buyer).get(`/orders?${query}`).expect(200)).body as {
          data: Order[];
          meta: { total: number };
        };
      expect((await list('status=open')).meta.total).toBe(0);
      const closed = await list('status=closed&side=bid');
      expect(closed.data.map((o) => o.id)).toEqual([bidId]);
      expect((await list(`q=${product.toLowerCase()}`)).meta.total).toBe(2);
      expect((await list('q=no such crop')).meta.total).toBe(0);
      expect(
        (await as(t.buyer).get(`/trades?q=17700`).expect(200)).body.meta.total,
      ).toBe(1);
      // The office finds a trader's orders by name.
      const office = (
        await as(t.auditor)
          .get(`/orders?q=${encodeURIComponent('Mitu Order Buyer')}`)
          .expect(200)
      ).body.meta.total;
      expect(office).toBe(0);
    });

    it('shows each move of the money on the trader’s statement', async () => {
      await chain.app.get(EventIndexerService).catchUp();
      const kinds = async (token: string) =>
        (
          (await as(token).get('/me/statement?limit=100').expect(200)).body
            .data as Array<{
            kind: string;
            recordType: string;
            recordId: string;
          }>
        ).map((e) => `${e.kind} ${e.recordType}`);
      const buyer = await kinds(t.buyer);
      expect(buyer).toEqual(
        expect.arrayContaining([
          'order-held order',
          'trade-paid trade',
          'order-released order',
        ]),
      );
      expect(await kinds(t.seller)).toContain('trade-credited trade');
    });
  });

  describe('matching that pauses at the ledger’s limit', () => {
    afterAll(async () => {
      await maxMatches(20);
    });

    it('carries on at once, and the job takes over what is left', async () => {
      const receipt = await m.receipt({ quantity: 1000 });
      const end = await day(7);
      for (let i = 0; i < 8; i++) {
        await ask(t.seller, receipt, 100, '29.70', end).expect(201);
      }
      await maxMatches(1);
      // One match each time: the order and five more carry on now.
      const placed = (await bid(t.buyer, 800, '29.70', end).expect(201)).body
        .data as Order;
      expect(placed).toMatchObject({ status: 'open', remaining: 200 });
      const [row] = await db.query<Array<{ needs_matching: boolean }>>(
        'SELECT needs_matching FROM orders WHERE id = $1',
        [placed.id],
      );
      expect(row.needs_matching).toBe(true);

      // Each run carries every paused order on by one transaction.
      const job = chain.app.get(OrderMatchingJob);
      expect(await job.run()).toBe(1);
      expect(await job.run()).toBe(1);
      expect(await job.run()).toBe(0);
      expect(await order(t.buyer, placed.id)).toMatchObject({
        status: 'filled',
        remaining: 0,
      });
      const [after] = await db.query<Array<{ needs_matching: boolean }>>(
        'SELECT needs_matching FROM orders WHERE id = $1',
        [placed.id],
      );
      expect(after.needs_matching).toBe(false);
    });
  });

  describe('ending', () => {
    it('ends orders past their last day, releasing what they held', async () => {
      const before = await balance(mitu.token);
      const placed = (await bid(mitu.token, 100, '28', await day()).expect(201))
        .body.data as Order;
      expect((await balance(mitu.token)).available).toBeLessThan(
        before.available,
      );
      // Not yet.
      await chain.app.get(OrderExpiryJob).run();
      expect((await order(mitu.token, placed.id)).status).toBe('open');

      await chainTravel(chain.app, 86_400);
      await chain.app.get(OrderExpiryJob).run();
      expect(await order(mitu.token, placed.id)).toMatchObject({
        status: 'expired',
        locked: '0.00',
      });
      expect(await balance(mitu.token)).toEqual(before);
    });

    it('stops a waiting bid whose owner lost access when an ask meets it', async () => {
      await fund(mitu.token, '5000');
      const end = await day(7);
      // The opening day has passed: the limit follows the last price.
      const placed = (await bid(mitu.token, 100, '29.70', end).expect(201)).body
        .data as Order;
      await as(t.admin)
        .post(`/participants/${mitu.id}/revoke`, {
          reason: 'other',
          note: 'Test of the order book',
        })
        .expect(200);
      const receipt = await m.receipt({ quantity: 100 });
      const waiting = (
        await ask(t.seller, receipt, 100, '29.70', end).expect(201)
      ).body.data as Order;
      expect(waiting.status).toBe('open');
      expect(await order(t.auditor, placed.id)).toMatchObject({
        status: 'stopped',
        stopReason: 'owner_not_verified',
        locked: '0.00',
      });
      await as(t.seller).post(`/orders/${waiting.id}/cancel`).expect(200);
    });
  });

  describe('price data', () => {
    type Day = {
      day: string;
      open: string;
      high: string;
      low: string;
      close: string;
      volume: number;
      trades: number;
    };

    /** The days worked out here from the trades themselves. */
    async function daysFromTrades(): Promise<Day[]> {
      const rows = await db.query<
        Array<{ price: string; quantity: string; traded_at: Date }>
      >(
        'SELECT price, quantity, traded_at FROM trades WHERE product_code = $1 ORDER BY id',
        [product],
      );
      const days = new Map<string, Day>();
      for (const r of rows) {
        const key = bdDate(r.traded_at);
        const price = Number(r.price);
        const taka = (n: number) => (n / 100).toFixed(2);
        const d = days.get(key);
        if (!d) {
          days.set(key, {
            day: key,
            open: taka(price),
            high: taka(price),
            low: taka(price),
            close: taka(price),
            volume: Number(r.quantity),
            trades: 1,
          });
          continue;
        }
        d.high = taka(Math.max(price, Number(d.high) * 100));
        d.low = taka(Math.min(price, Number(d.low) * 100));
        d.close = taka(price);
        d.volume += Number(r.quantity);
        d.trades += 1;
      }
      return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
    }

    it('gives today so far and each day’s open, high, low, close and kilograms, from the trades', async () => {
      // A new day (the orders above ran out on the last one): nothing yet.
      const start = (
        await http.get(`/api/products/${product}/book`).expect(200)
      ).body.data;
      expect(start.lastPrice).toBe(start.referencePrice);
      expect(start.day).toEqual({
        change: '0.00',
        changePercent: '0.00',
        high: null,
        low: null,
        volume: 0,
        trades: 0,
      });

      // Two trades today: 100 kg at 29.80, then 100 kg at 29.90.
      await fund(t.buyer, '10000');
      const receipt = await m.receipt({ quantity: 200 });
      const end = await day(7);
      await ask(t.seller, receipt, 100, '29.80', end).expect(201);
      await bid(t.buyer, 200, '29.90', end).expect(201);
      await ask(t.seller, receipt, 100, '29.90', end).expect(201);

      const close = poisha(start.referencePrice);
      const book = (await http.get(`/api/products/${product}/book`).expect(200))
        .body.data;
      expect(book.day).toEqual({
        change: ((2990 - close) / 100).toFixed(2),
        changePercent: (((2990 - close) * 100) / close).toFixed(2),
        high: '29.90',
        low: '29.80',
        volume: 200,
        trades: 2,
      });
      const listed = (
        await http
          .get(`/api/markets?q=${encodeURIComponent(product)}`)
          .expect(200)
      ).body.data.find(
        (x: { product: { code: string } }) => x.product.code === product,
      );
      expect(listed.day).toEqual(book.day);

      // Every day with a trade, oldest first, today last.
      const expected = await daysFromTrades();
      expect(expected.length).toBeGreaterThanOrEqual(2);
      expect(expected.at(-1)).toEqual({
        day: await day(),
        open: '29.80',
        high: '29.90',
        low: '29.80',
        close: '29.90',
        volume: 200,
        trades: 2,
      });
      for (const [range, from] of [
        ['3m', await day(-89)],
        ['1m', await day(-29)],
        ['1y', await day(-364)],
        ['all', null],
      ] as const) {
        const history = (
          await http
            .get(`/api/products/${product}/history?range=${range}`)
            .expect(200)
        ).body.data;
        expect(history).toMatchObject({
          product: { code: product },
          priceUnit: 'KG',
          range,
          from,
        });
        expect(history.days).toEqual(expected);
      }
    });
  });

  describe('trading fees', () => {
    it('shows the slabs to everyone in the exchange; only the super admin changes them', async () => {
      type Slab = { upTo: string | null; fee: string };
      const before = (await as(t.buyer).get('/trading-fees').expect(200)).body
        .data.slabs as Slab[];
      expect(before.at(-1)!.upTo).toBeNull();
      await as(t.seller).get('/trading-fees').expect(200);
      await as(t.auditor).get('/trading-fees').expect(200);
      await as(t.warehouse).get('/trading-fees').expect(403);

      const slabs = [
        { upTo: '1000', fee: '5' },
        { upTo: '100000', fee: '50' },
        { fee: '200' },
      ];
      await as(t.admin).put('/trading-fees', { slabs }).expect(403);
      // Caps that do not rise, a zero cap, a capped last slab: refused
      // before the ledger is asked.
      for (const bad of [
        [{ upTo: '1000', fee: '5' }, { upTo: '1000', fee: '6' }, { fee: '7' }],
        [{ upTo: '0', fee: '5' }, { fee: '7' }],
        [
          { upTo: '1000', fee: '5' },
          { upTo: '5000', fee: '7' },
        ],
      ]) {
        const refused = await as(t.super_admin)
          .put('/trading-fees', { slabs: bad })
          .expect(422);
        expect(refused.body.code).toBe('FEE_SLABS_INVALID');
      }
      await as(t.super_admin).put('/trading-fees', { slabs: [] }).expect(400);
      await as(t.super_admin)
        .put('/trading-fees', { slabs: [{ fee: 'free' }] })
        .expect(400);

      const set = await as(t.super_admin)
        .put('/trading-fees', { slabs })
        .expect(200);
      expect(set.body.data.slabs).toEqual([
        { upTo: '1000.00', fee: '5.00' },
        { upTo: '100000.00', fee: '50.00' },
        { upTo: null, fee: '200.00' },
      ]);
      // A bid's cost follows at once: ৳3,000 is in the second slab.
      const cost = await as(t.buyer)
        .get(`/orders/bid-cost?productCode=${product}&quantity=100&price=30`)
        .expect(200);
      expect(cost.body.data).toMatchObject({ total: '3000.00', fee: '50.00' });

      // Back as they were, for what follows.
      await as(t.super_admin)
        .put('/trading-fees', { slabs: before })
        .expect(200);
      expect(
        (await as(t.buyer).get('/trading-fees').expect(200)).body.data.slabs,
      ).toEqual(before);
    });
  });

  describe('the ledger', () => {
    it('agrees with every order', async () => {
      expect(
        (await ledgerDisagreements(chain)).filter((f) => f.type === 'order'),
      ).toEqual([]);
    });

    it('rebuilds orders, trades, prices and balances the same from the ledger', async () => {
      const snapshot = async () => ({
        orders: await db.query(
          'SELECT id, status, remaining, locked, stop_reason, placed_at, closed_at FROM orders ORDER BY id',
        ),
        trades: await db.query('SELECT * FROM trades ORDER BY id'),
        markets: await db.query(
          'SELECT product_code, opening_price, last_price, previous_close, last_trade_day, traded FROM product_markets ORDER BY product_code',
        ),
        balances: await db.query(
          'SELECT participant_id, available, locked FROM cash_balances ORDER BY participant_id',
        ),
      });
      const indexer = chain.app.get(EventIndexerService);
      await indexer.catchUp();
      const before = await snapshot();
      await indexer.reindex();
      await indexer.catchUp();
      expect(await snapshot()).toEqual(before);
    });
  });
});
