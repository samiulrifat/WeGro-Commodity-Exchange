import { fakeRepo } from '../../../test/support/unit';
import { uuidToBytes32 } from '../../blockchain/utils/ids';
import { WEGRO_LENDER_ID } from './entities/lender.entity';
import { LendersSync } from './lenders.sync';

const BANK = '7d3f2c1a-0b4e-4f6a-9c8d-1e2f3a4b5c6d';
const STAFF = '1b2c3d4e-0b4e-4f6a-9c8d-1e2f3a4b5c6d';
const HASH = `0x${'ab'.repeat(32)}`;

function setup() {
  const on = jest.fn();
  const onReset = jest.fn();
  const sync = new LendersSync({ on, onReset } as never);
  sync.onModuleInit();
  const m = fakeRepo();
  const apply = (eventName: string, args: Record<string, unknown>) =>
    sync.apply({ eventName, args } as never, m as never);
  return { sync, on, onReset, m, apply };
}

describe('LendersSync', () => {
  it('listens to every LoanBook lender event and handles a reset', async () => {
    const w = setup();
    expect(w.on.mock.calls.map(([c, e]) => `${c}.${e}`)).toEqual([
      'LoanBook.LenderAdded',
      'LoanBook.LenderUpdated',
      'LoanBook.LenderActiveSet',
      'LoanBook.LenderStaffSet',
    ]);
    // Each handler applies its event.
    const handler = w.on.mock.calls[0][2] as (
      e: unknown,
      m: unknown,
    ) => unknown;
    await handler(
      {
        eventName: 'LenderAdded',
        args: { lenderId: uuidToBytes32(BANK), detailsHash: HASH },
      },
      w.m,
    );
    expect(w.m.query).toHaveBeenCalledTimes(1);

    const reset = w.onReset.mock.calls[0][0] as (m: unknown) => Promise<void>;
    const m = fakeRepo();
    await reset(m);
    expect(m.query.mock.calls[0][1]).toEqual([WEGRO_LENDER_ID]);
    expect(m.query.mock.calls[1][0]).toContain('"lender_id" = NULL');
  });

  it('confirms a bank, follows its fingerprint and whether it lends', async () => {
    const w = setup();
    await w.apply('LenderAdded', {
      lenderId: uuidToBytes32(BANK),
      detailsHash: HASH,
    });
    await w.apply('LenderUpdated', {
      lenderId: uuidToBytes32(BANK),
      detailsHash: HASH,
    });
    await w.apply('LenderActiveSet', {
      lenderId: uuidToBytes32(BANK),
      active: false,
    });
    expect(w.m.query.mock.calls.map((c) => c[1])).toEqual([
      [BANK, HASH],
      [BANK, HASH],
      [BANK, false],
    ]);
  });

  it('records where a staff member works, and ignores other events', async () => {
    const w = setup();
    await w.apply('LenderStaffSet', {
      staffId: uuidToBytes32(STAFF),
      lenderId: uuidToBytes32(BANK),
    });
    await w.apply('Something', {});
    expect(w.m.query.mock.calls).toEqual([
      [expect.stringContaining('"users"'), [STAFF, BANK]],
    ]);
  });
});
