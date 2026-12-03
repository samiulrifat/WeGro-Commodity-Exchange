import { fakeRepo } from '../../../test/support/unit';
import { CashLedgerSync } from './cash-ledger.sync';

/** Events naming ids this platform never made change nothing. */
describe('CashLedgerSync', () => {
  it('leaves alone a pay-in or withdrawal it does not know', async () => {
    const m = fakeRepo({ createQueryBuilder: jest.fn() });
    const sync = new CashLedgerSync({
      on: jest.fn(),
      onReset: jest.fn(),
    } as never);
    for (const [eventName, args] of [
      ['DepositApproved', { depositId: `0x${'1'.repeat(64)}` }],
      ['PayoutConfirmed', { withdrawalId: `0x${'2'.repeat(64)}` }],
    ] as const) {
      await sync.apply(
        { eventName, args, blockNumber: 1, logIndex: 0 } as never,
        m as never,
      );
    }
    expect(m.query).not.toHaveBeenCalled();
    expect(m.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('moves a balance for an order or trade once, however often it is applied', async () => {
    const seen = new Set<string>();
    const m = fakeRepo({
      query: jest.fn((sql: string, params: unknown[]) => {
        if (!sql.includes('cash_moves')) return Promise.resolve([]);
        const key = params.join(':');
        if (seen.has(key)) return Promise.resolve([]);
        seen.add(key);
        return Promise.resolve([{ block_number: params[0] }]);
      }),
    });
    const sync = new CashLedgerSync({
      on: jest.fn(),
      onReset: jest.fn(),
    } as never);
    const event = {
      eventName: 'TradePaid',
      args: {
        participantId: `0x${'0'.repeat(32)}${'a'.repeat(32)}`,
        fromLocked: '300',
        fromAvailable: '5',
      },
      blockNumber: 9,
      logIndex: 2,
    };
    await sync.apply(event as never, m as never);
    await sync.apply(event as never, m as never);
    const moves = m.query.mock.calls.filter(([sql]) =>
      String(sql).includes('cash_balances'),
    );
    expect(moves).toHaveLength(1);
    expect(moves[0]![1]).toEqual([expect.any(String), '-5', '-300']);
    // Nobody it can name: nothing at all.
    await sync.apply(
      { ...event, args: { participantId: 'nobody' }, logIndex: 3 } as never,
      m as never,
    );
    expect(m.query).toHaveBeenCalledTimes(3);
  });
});
