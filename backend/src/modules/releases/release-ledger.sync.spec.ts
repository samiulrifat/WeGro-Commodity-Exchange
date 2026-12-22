import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { ReleaseLedgerSync } from './release-ledger.sync';

function event(eventName: string, args: Record<string, unknown>): ChainEvent {
  return {
    eventName,
    args,
    blockNumber: 9,
    logIndex: 2,
    blockTime: null,
    txHash: `0x${'1'.repeat(64)}`,
  } as never;
}

describe('ReleaseLedgerSync', () => {
  it('registers its events, and puts releases back to be replayed on a reset', async () => {
    const on = jest.fn();
    let reset: ((m: unknown) => Promise<void>) | undefined;
    const sync = new ReleaseLedgerSync({
      on,
      onReset: (f: typeof reset) => (reset = f),
    } as never);
    sync.onModuleInit();
    expect(on.mock.calls.map((c) => c[1])).toEqual([
      'ReleaseRequested',
      'HandoverRecorded',
      'ReleaseDisputed',
      'ReleaseClosed',
      'ReleaseCancelled',
    ]);
    const m = { query: jest.fn(() => Promise.resolve()) };
    await reset!(m);
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining(`SET "status" = 'submitted'`),
    );
  });

  it('shrinks a receipt once per closing, freeing its units only then', async () => {
    const sync = new ReleaseLedgerSync({} as never);
    const closed = event('ReleaseClosed', {
      releaseId: `0x${'0'.repeat(32)}${'a'.repeat(32)}`,
      receiptId: `0x${'ab'.repeat(32)}`,
      quantity: '1500',
    });
    const m = {
      query: jest
        .fn()
        .mockResolvedValueOnce(undefined) // the release
        .mockResolvedValueOnce([[], 0]), // the receipt: already past this event
    };
    await sync.apply(closed, m as never);
    expect(m.query).toHaveBeenCalledTimes(2);

    m.query
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce([[{ id: 'x' }], 1])
      .mockResolvedValueOnce(undefined);
    await sync.apply(closed, m as never);
    expect(m.query).toHaveBeenCalledTimes(5);
    expect(m.query).toHaveBeenLastCalledWith(
      expect.stringContaining('DELETE FROM "lot_units"'),
      [`0x${'ab'.repeat(32)}`, 1500],
    );
  });
});
