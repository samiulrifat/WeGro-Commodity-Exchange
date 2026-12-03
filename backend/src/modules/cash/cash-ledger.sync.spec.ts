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
});
