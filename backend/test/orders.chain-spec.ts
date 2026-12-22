/** The order book end to end: orders, matching, settlement, anonymity. */
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
import { TransactionService } from '../src/blockchain/tx/transaction.service';
import { bdDate } from '../src/common/time/bd-dates';
import { OrderExpiryJob } from '../src/modules/orders/order-expiry.job';
import { OrderMatchingJob } from '../src/modules/orders/order-matching.job';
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
import { travel as chainTravel } from './support/chain-time';
import { market } from './support/market';
import { type Person, registerPerson } from './support/people';

/** Taka as a number of poisha, for sums. */
const poisha = (taka: string) => Math.round(Number(taka) * 100);

interface Order {
  id: string;
  status: string;
  remaining: number;
  filled: number;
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

  let refs = 0;
  /** Accounts confirms the buyer paid WeGro for each of an order's trades still waiting. */
  const pay = async (orderId: string) => {
    const trades = (
      await as(t.accounts).get(`/orders/${orderId}/trades`).expect(200)
    ).body.data as Array<{ id: number; status: string }>;
    for (const x of trades.filter((x) => x.status === 'awaiting_payment')) {
      await as(t.accounts)
        .post(`/trades/${x.id}/confirm-payment`, {
          reference: `ORDERS-${Date.now()}-${++refs}`,
        })
        .expect(200);
    }
  };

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
    m = market(
      as,
      { t, sellerId: user.seller.id, operatorId: user.warehouse.id },
      day,
    );
    product = await m.product('MAIZE');
    mitu = await registerPerson(http, as, t.admin, 'buyer', 'Mitu Order Buyer');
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
      // At least the smallest unit, 10 kg.
      await bid(t.buyer, 5, '30', end).expect(400);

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
      // Nothing refused was kept.
      expect(
        (await as(t.buyer).get('/orders').expect(200)).body.meta.total,
      ).toBe(0);
    });
  });

  describe('trading', () => {
    let bidId: string;
    let newReceipt: string;
    let sellerReceipt: string;

    it('takes a bid with no money held; the book shows prices and kilograms, never who', async () => {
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
        price: '29.50',
        endsOn: await day(7),
      });
      expect(placed.txHash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(placed.owner).toBeUndefined();
      expect(placed).not.toHaveProperty('locked');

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

    it('trades an ask that meets it at once, at the waiting bid’s price; the crop waits for the buyer’s payment', async () => {
      sellerReceipt = await m.receipt({ quantity: 5000 });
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
        status: 'awaiting_payment',
        paidAt: null,
        expiredAt: null,
        // No receipt of their own until the payment is confirmed.
        buy: { orderId: bidId, receiptId: null },
      });
      // Five days to pay.
      expect(
        new Date(mine.dueAt).getTime() - new Date(mine.tradedAt).getTime(),
      ).toBe(5 * 86_400_000);
      expect(mine.sell).toBeUndefined();
      // No fee on either side, and no net: the price is all there is.
      expect(mine).not.toHaveProperty('net');
      expect(mine.buy).not.toHaveProperty('fee');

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

      // What is left of the bid waits.
      const left = await order(t.buyer, bidId);
      expect(left).toMatchObject({
        status: 'open',
        remaining: 400,
        filled: 600,
      });
      // Both sides hear of it: the waiting bid's owner of the part that
      // traded, and the seller, whose order did it, that theirs is filled.
      const told = async (token: string, prefix = 'order.') =>
        (
          (await as(token).get('/notifications?limit=50').expect(200)).body.data
            .items as Array<{ kind: string; subject: { id: string } | null }>
        ).filter((n) => n.kind.startsWith(prefix));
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

      // The buyer is told to pay, by when.
      expect(await told(t.buyer, 'trade.')).toEqual([
        expect.objectContaining({
          kind: 'trade.to-pay',
          category: 'action',
          subject: { type: 'trade', id: String(mine.id) },
          params: expect.objectContaining({
            quantity: '600',
            amount: '17700.00',
            dueAt: new Date(mine.dueAt).toISOString(),
          }),
        }),
      ]);

      // Until paid, the 600 kg stay on the seller's receipt, held; the
      // price doesn't count yet.
      const held = (
        await as(t.seller)
          .get(`/warehouse-receipts/${sellerReceipt}`)
          .expect(200)
      ).body.data;
      expect(held).toMatchObject({
        quantity: 5000,
        heldForOrders: 0,
        awaitingPayment: 600,
      });
      const before = (
        await http.get(`/api/products/${product}/book`).expect(200)
      ).body.data;
      expect(before).toMatchObject({
        lastPrice: '30.00',
        traded: false,
        day: { volume: 0, trades: 0 },
      });
      // The seller can't sell, or collect, what is held for the buyer.
      const tooMuch = await ask(
        t.seller,
        sellerReceipt,
        4500,
        '31.00',
        await day(7),
      ).expect(422);
      expect(tooMuch.body).toMatchObject({
        code: 'ORDER_RECEIPT_SHORT',
        details: { free: 4400 },
      });

      // Only Accounts confirms the payment, with the bank's reference.
      const confirm = (token: string, body: object) =>
        as(token).post(`/trades/${mine.id}/confirm-payment`, body);
      await confirm(t.buyer, { reference: 'BRAC-1' }).expect(403);
      await confirm(t.admin, { reference: 'BRAC-1' }).expect(403);
      await confirm(t.accounts, { reference: '   ' }).expect(400);
      await as(t.accounts)
        .post('/trades/999999/confirm-payment', { reference: 'BRAC-1' })
        .expect(404);
      const reference = `BRAC-${Date.now()}`;
      const paid = (
        await confirm(t.accounts, {
          reference: ` ${reference.toLowerCase()} `,
        }).expect(200)
      ).body.data;
      expect(paid).toMatchObject({
        id: mine.id,
        status: 'paid',
        buy: { person: { id: user.buyer.id } },
      });
      expect(paid.paidAt).not.toBeNull();
      newReceipt = paid.buy.receiptId;
      expect(newReceipt).toMatch(/^0x[0-9a-f]{64}$/);
      // Once only, and the reference is kept encrypted, its fingerprint on the ledger.
      expect(
        (await confirm(t.accounts, { reference: 'BRAC-2' }).expect(409)).body,
      ).toMatchObject({
        code: 'TRADE_NOT_AWAITING_PAYMENT',
        details: { status: 'paid' },
      });
      const [row] = await db.query<
        Array<{
          payment_ref_enc: string;
          payment_ref_hash: string;
          paid_confirmed_by_id: string;
        }>
      >(
        'SELECT payment_ref_enc, payment_ref_hash, paid_confirmed_by_id FROM trades WHERE id = $1',
        [mine.id],
      );
      expect(row.payment_ref_enc).not.toContain(reference);
      expect(row.payment_ref_hash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(row.paid_confirmed_by_id).toBe(user.accounts.id);
      // Both sides hear it; Accounts, who did it, not.
      for (const token of [t.buyer, t.seller]) {
        expect(await told(token, 'trade.paid')).toEqual([
          expect.objectContaining({
            subject: { type: 'trade', id: String(mine.id) },
            params: expect.objectContaining({
              quantity: '600',
              amount: '17700.00',
            }),
          }),
        ]);
      }
      expect(await told(t.accounts, 'trade.')).toEqual([]);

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

    it('lets the owner cancel what is left', async () => {
      await as(mitu.token).post(`/orders/${bidId}/cancel`).expect(404);
      const cancelled = (
        await as(t.buyer).post(`/orders/${bidId}/cancel`).expect(200)
      ).body.data as Order;
      expect(cancelled).toMatchObject({
        status: 'cancelled',
        remaining: 400,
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
    it('ends orders past their last day', async () => {
      const placed = (await bid(mitu.token, 100, '28', await day()).expect(201))
        .body.data as Order;
      // Not yet.
      await chain.app.get(OrderExpiryJob).run();
      expect((await order(mitu.token, placed.id)).status).toBe('open');

      await chainTravel(chain.app, 86_400);
      await chain.app.get(OrderExpiryJob).run();
      expect(await order(mitu.token, placed.id)).toMatchObject({
        status: 'expired',
      });
    });

    it('gives the crop back to the seller when the buyer doesn’t pay in time', async () => {
      const end = await day(7);
      const receipt = await m.receipt({ quantity: 300 });
      const sold = (await ask(t.seller, receipt, 300, '29.70', end).expect(201))
        .body.data as Order;
      await bid(t.buyer, 300, '29.70', end).expect(201);
      const [trade] = (
        await as(t.seller).get(`/orders/${sold.id}/trades`).expect(200)
      ).body.data as Array<{ id: number; status: string }>;
      expect(trade!.status).toBe('awaiting_payment');
      // Waiting: on Accounts' list, nearest deadline first, and the buyer's.
      const waiting = (
        await as(t.accounts)
          .get('/trades?status=awaiting_payment&limit=100')
          .expect(200)
      ).body.data as Array<{ id: number; dueAt: string }>;
      expect(waiting.map((x) => x.id)).toContain(trade!.id);
      const dues = waiting.map((x) => new Date(x.dueAt).getTime());
      expect(dues).toEqual([...dues].sort((a, b) => a - b));

      // Not yet due.
      await chain.app.get(TradeExpiryJob).run();
      expect(
        (await as(t.seller).get(`/trades/${trade!.id}`).expect(200)).body.data
          .status,
      ).toBe('awaiting_payment');

      // Five days on, unpaid: it ends, and the 300 kg are the seller's again.
      await chainTravel(chain.app, 5 * 86_400);
      const lateRef = { reference: `LATE-${Date.now()}` };
      expect(
        (
          await as(t.accounts)
            .post(`/trades/${trade!.id}/confirm-payment`, lateRef)
            .expect(409)
        ).body.code,
      ).toBe('PAYMENT_OVERDUE');
      expect(await chain.app.get(TradeExpiryJob).run()).toBeGreaterThanOrEqual(
        1,
      );
      const ended = (await as(t.seller).get(`/trades/${trade!.id}`).expect(200))
        .body.data;
      expect(ended.status).toBe('expired');
      expect(ended.expiredAt).not.toBeNull();
      expect(
        (await as(t.seller).get(`/warehouse-receipts/${receipt}`).expect(200))
          .body.data,
      ).toMatchObject({ quantity: 300, awaitingPayment: 0 });
      const told = (
        (await as(t.seller).get('/notifications?limit=50').expect(200)).body
          .data.items as Array<{ kind: string; subject: { id: string } | null }>
      ).filter((n) => n.kind === 'trade.expired');
      expect(told.map((n) => n.subject?.id)).toContain(String(trade!.id));
      // Free to sell again.
      const again = (
        await ask(t.seller, receipt, 300, '31.00', await day(7)).expect(201)
      ).body.data as Order;
      await as(t.seller).post(`/orders/${again.id}/cancel`).expect(200);
    });

    it('stops a waiting bid whose owner lost access when an ask meets it', async () => {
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
        Array<{ price: string; quantity: string; paid_at: Date }>
      >(
        `SELECT price, quantity, paid_at FROM trades
          WHERE product_code = $1 AND status = 'paid' ORDER BY paid_at, id`,
        [product],
      );
      const days = new Map<string, Day>();
      for (const r of rows) {
        const key = bdDate(r.paid_at);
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
      const receipt = await m.receipt({ quantity: 200 });
      const end = await day(7);
      await ask(t.seller, receipt, 100, '29.80', end).expect(201);
      const twoDays = (await bid(t.buyer, 200, '29.90', end).expect(201)).body
        .data as Order;
      await ask(t.seller, receipt, 100, '29.90', end).expect(201);
      // Waiting for payment, they don't count; once paid, they do.
      expect(
        (await http.get(`/api/products/${product}/book`).expect(200)).body.data
          .day.trades,
      ).toBe(0);
      await pay(twoDays.id);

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

  describe('units of the seller’s receipt', () => {
    it('sells whole units of the receipt, and fills a bid with the most that fit, never more', async () => {
      const paddy = await m.product('PADDY');
      await as(t.admin)
        .put(`/products/${paddy}/opening-price`, { price: '30' })
        .expect(200);
      const end = await day(7);
      // 700 kg in units of 70 kg.
      const receiptId = await m.receipt({
        produceCode: 'PADDY',
        quantity: 700,
        unitKg: 70,
      });
      for (const [quantity, minQuantity] of [
        [650, 70],
        [700, 100],
      ]) {
        const refused = await ask(
          t.seller,
          receiptId,
          quantity,
          '30',
          end,
          minQuantity,
        ).expect(422);
        expect(refused.body).toMatchObject({
          code: 'QUANTITY_NOT_WHOLE_UNITS',
          details: { unit: 70 },
        });
      }
      const sell = (
        await ask(t.seller, receiptId, 700, '30', end, 70).expect(201)
      ).body.data as Order;
      // 500 kg wanted: 7 units, 490 kg; the 10 kg left waits.
      const buy = (
        await as(t.buyer)
          .post('/orders/bids', {
            productCode: paddy,
            quantity: 500,
            price: '30',
            endsOn: end,
          })
          .expect(201)
      ).body.data as Order;
      expect(buy).toMatchObject({
        status: 'open',
        filled: 490,
        remaining: 10,
      });
      expect(await order(t.seller, sell.id)).toMatchObject({
        filled: 490,
        remaining: 210,
      });
      await pay(buy.id);
      const bought = (
        (await as(t.buyer).get('/warehouse-receipts').expect(200)).body
          .data as Array<{
          quantity: number;
          unitKg: number;
          product: { code: string } | null;
        }>
      ).filter((r) => r.product?.code === paddy);
      expect(bought).toEqual([
        expect.objectContaining({ quantity: 490, unitKg: 70 }),
      ]);
    });
  });

  describe('the ledger', () => {
    it('agrees with every order and trade', async () => {
      expect(
        (await ledgerDisagreements(chain)).filter(
          (f) => f.type === 'order' || f.type === 'trade',
        ),
      ).toEqual([]);
    });

    it('rebuilds orders, trades and prices the same from the ledger', async () => {
      const snapshot = async () => ({
        orders: await db.query(
          'SELECT id, status, remaining, stop_reason, placed_at, closed_at FROM orders ORDER BY id',
        ),
        trades: await db.query('SELECT * FROM trades ORDER BY id'),
        markets: await db.query(
          'SELECT product_code, opening_price, last_price, previous_close, last_trade_day, traded FROM product_markets ORDER BY product_code',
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
