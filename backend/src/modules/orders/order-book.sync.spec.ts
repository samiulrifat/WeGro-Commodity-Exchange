import { fakeRepo } from '../../../test/support/unit';
import { OrderBookSync } from './order-book.sync';

const ID = (n: number) => `0x${'0'.repeat(32)}${String(n).repeat(32)}`;
const PRODUCT = `0x${Buffer.from('MAIZE').toString('hex').padEnd(64, '0')}`;

describe('OrderBookSync', () => {
  const sync = new OrderBookSync({
    on: jest.fn(),
    onReset: jest.fn(),
  } as never);
  const event = (eventName: string, args: Record<string, unknown>) =>
    ({
      eventName,
      args,
      blockNumber: 5,
      logIndex: 1,
      txHash: `0x${'f'.repeat(64)}`,
      blockTime: new Date('2026-12-03T06:00:00Z'),
    }) as never;

  it('changes the orders for a trade only the first time it is applied, and never the price', async () => {
    let written = false;
    const m = fakeRepo({
      query: jest.fn((sql: string) => {
        if (!sql.startsWith('INSERT INTO "trades"')) return Promise.resolve([]);
        const first = !written;
        written = true;
        return Promise.resolve(first ? [{ id: 1 }] : []);
      }),
    });
    const traded = event('Traded', {
      tradeId: '1',
      productId: PRODUCT,
      bidId: ID(1),
      askId: ID(2),
      buyer: ID(3),
      seller: ID(4),
      receiptId: ID(5),
      quantity: '600',
      price: '2950',
      total: '1770000',
      dueAt: '1765173600',
    });
    await sync.apply(traded, m as never);
    await sync.apply(traded, m as never);
    const sqls = m.query.mock.calls.map(([sql]) => String(sql).trim());
    expect(sqls.filter((s) => s.startsWith('UPDATE "orders"'))).toHaveLength(1);
    // Only a paid trade's price counts.
    expect(
      sqls.filter((s) => s.startsWith('INSERT INTO "product_markets"')),
    ).toHaveLength(0);
    // Waiting for payment until its deadline.
    const insert = m.query.mock.calls.find(([sql]) =>
      String(sql).startsWith('INSERT INTO "trades"'),
    )!;
    expect((insert[1] as unknown[])[10]).toEqual(
      new Date('2025-12-08T06:00:00Z'),
    );
    // Both orders lose the kg traded.
    const orders = m.query.mock.calls.find(([sql]) =>
      String(sql).trim().startsWith('UPDATE "orders"'),
    )!;
    expect(orders[1]).toEqual([
      '11111111-1111-1111-1111-111111111111',
      600,
      '22222222-2222-2222-2222-222222222222',
    ]);
  });

  it('counts a trade’s price once it is paid, and only the first time', async () => {
    let paid = false;
    const m = fakeRepo({
      query: jest.fn((sql: string) => {
        if (!sql.startsWith('UPDATE "trades"')) return Promise.resolve([]);
        const first = !paid;
        paid = true;
        return Promise.resolve([
          first ? [{ product_code: 'MAIZE', price: '2950' }] : [],
          first ? 1 : 0,
        ]);
      }),
    });
    const ev = event('TradePaid', {
      tradeId: '1',
      newReceiptId: ID(6),
      paymentRefHash: ID(7),
      commissionBps: '100',
      confirmedBy: ID(8),
    });
    await sync.apply(ev, m as never);
    await sync.apply(ev, m as never);
    const calls = m.query.mock.calls as unknown as Array<[string, unknown[]]>;
    const markets = calls.filter(([sql]) =>
      sql.startsWith('INSERT INTO "product_markets"'),
    );
    expect(markets).toHaveLength(1);
    expect(markets[0]![1]).toEqual(['MAIZE', '2950', '2026-12-03']);
    expect(calls[0]![1]).toEqual([
      1,
      new Date('2026-12-03T06:00:00Z'),
      ID(6),
      ID(7),
      '88888888-8888-8888-8888-888888888888',
      // The commission rate the trade is realized at.
      100,
    ]);
  });

  it('marks a trade left unpaid as expired', async () => {
    const m = fakeRepo();
    await sync.apply(event('TradeExpired', { tradeId: '3' }), m as never);
    const [[sql, params]] = m.query.mock.calls as unknown as Array<
      [string, unknown[]]
    >;
    expect(sql).toContain(`"status" = 'expired'`);
    expect(params).toEqual([3, new Date('2026-12-03T06:00:00Z')]);
  });

  it('keeps the time left while the clock stands, and the new deadline when it runs on', async () => {
    const m = fakeRepo();
    await sync.apply(
      event('TradeClockPaused', { tradeId: '3', remaining: 3600n }),
      m as never,
    );
    await sync.apply(
      event('TradeClockResumed', { tradeId: '3', dueAt: 1797000000n }),
      m as never,
    );
    const [[paused, pausedWith], [resumed, resumedWith]] = m.query.mock
      .calls as unknown as Array<[string, unknown[]]>;
    expect(paused).toContain('"paused_remaining" = $2');
    expect(pausedWith).toEqual([3, 3600]);
    expect(resumed).toContain('"paused_remaining" = NULL');
    expect(resumedWith).toEqual([3, new Date(1797000000 * 1000)]);
  });

  it('names why an order stopped, and that a filled one has nothing left', async () => {
    const m = fakeRepo();
    await sync.apply(
      event('OrderStopped', { orderId: ID(1), remaining: '400', reason: '0' }),
      m as never,
    );
    await sync.apply(event('OrderFilled', { orderId: ID(1) }), m as never);
    const [[, stopped], [, filled]] = m.query.mock.calls as unknown as Array<
      [string, unknown[]]
    >;
    expect(stopped.slice(1, 4)).toEqual(['stopped', 400, 'owner_not_verified']);
    expect(filled.slice(1, 4)).toEqual(['filled', 0, null]);
  });
});
