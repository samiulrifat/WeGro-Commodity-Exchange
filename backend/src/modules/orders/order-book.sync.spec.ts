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

  it('changes the orders and prices for a trade only the first time it is applied', async () => {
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
      newReceiptId: ID(6),
      quantity: '600',
      price: '2950',
      total: '1770000',
      buyerFee: '25000',
      sellerFee: '25000',
    });
    await sync.apply(traded, m as never);
    await sync.apply(traded, m as never);
    const sqls = m.query.mock.calls.map(([sql]) => String(sql).trim());
    expect(sqls.filter((s) => s.startsWith('UPDATE "orders"'))).toHaveLength(1);
    expect(
      sqls.filter((s) => s.startsWith('INSERT INTO "product_markets"')),
    ).toHaveLength(1);
    // The bid pays its total and fee out of what it holds.
    const orders = m.query.mock.calls.find(([sql]) =>
      String(sql).trim().startsWith('UPDATE "orders"'),
    )!;
    expect(orders[1]).toEqual([
      '11111111-1111-1111-1111-111111111111',
      600,
      '1795000',
      '22222222-2222-2222-2222-222222222222',
    ]);
  });

  it('names why an order stopped, and leaves the money of a filled one at nothing', async () => {
    const m = fakeRepo();
    await sync.apply(
      event('OrderStopped', { orderId: ID(1), remaining: '400', reason: '1' }),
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
