import { uuidToBytes32 } from '../../blockchain/utils/ids';
import { actor, fakeDataSource, Role } from '../../../test/support/unit';
import { StatementQueryDto } from './dto/cash.dto';
import {
  amountOf,
  personOrAmount,
  StatementService,
} from './statement.service';

const ME = '22222222-2222-4222-8222-222222222222';
const PAY = '55555555-5555-4555-8555-555555555555';
const OUT = '66666666-6666-4666-8666-666666666666';
const OUT2 = '77777777-7777-4777-8777-777777777777';
const trader = actor(Role.BUYER, { id: ME });

const row = (event_name: string, args: Record<string, unknown>, n: number) => ({
  event_name,
  block_time: new Date(`2026-12-0${n}T04:00:00Z`),
  tx_hash: `0x${String(n).repeat(64)}`,
  args,
});

/** Paid in ৳500, asked for ৳200 (refused), asked for ৳100 (paid out). */
const ROWS = [
  row('DepositApproved', { depositId: uuidToBytes32(PAY), amount: '50000' }, 1),
  row(
    'WithdrawalRequested',
    { withdrawalId: uuidToBytes32(OUT), amount: '20000' },
    2,
  ),
  row('WithdrawalRefused', { withdrawalId: uuidToBytes32(OUT) }, 3),
  row(
    'WithdrawalRequested',
    { withdrawalId: uuidToBytes32(OUT2), amount: '10000' },
    4,
  ),
  row(
    'PayoutConfirmed',
    { withdrawalId: uuidToBytes32(OUT2), amount: '10000' },
    5,
  ),
];

function build(rows: unknown[] = ROWS) {
  const dataSource = fakeDataSource(undefined, {
    query: jest.fn(() => Promise.resolve(rows)),
  });
  return { service: new StatementService(dataSource as never), dataSource };
}

const query = (over: Partial<StatementQueryDto> = {}) =>
  Object.assign(new StatementQueryDto(), over);

describe('StatementService', () => {
  it('shows money held for a bid, paid for a trade, released and credited', async () => {
    const BID = '88888888-8888-4888-8888-888888888888';
    const ref = uuidToBytes32(BID);
    const trade = `0x${'0'.repeat(62)}11`; // trade 17
    const { service } = build([
      row(
        'DepositApproved',
        { depositId: uuidToBytes32(PAY), amount: '50000' },
        1,
      ),
      row('FundsLocked', { ref, amount: '30250' }, 2),
      // ৳302.50 held, and ৳1 more of the fee from available money.
      row(
        'TradePaid',
        { ref: trade, fromLocked: '30250', fromAvailable: 100 },
        3,
      ),
      row('TradeCredited', { ref: trade, amount: '9900' }, 4),
      row('FundsUnlocked', { ref, amount: '0' }, 5),
    ]);
    const page = await service.statement(trader, query());
    expect(
      page.items.map((e) => [
        e.kind,
        e.recordType,
        e.recordId,
        e.amount,
        e.available,
        e.locked,
        e.availableAfter,
        e.lockedAfter,
      ]),
    ).toEqual([
      [
        'order-released',
        'order',
        BID,
        '0.00',
        '0.00',
        '0.00',
        '295.50',
        '0.00',
      ],
      [
        'trade-credited',
        'trade',
        '17',
        '99.00',
        '99.00',
        '0.00',
        '295.50',
        '0.00',
      ],
      [
        'trade-paid',
        'trade',
        '17',
        '303.50',
        '-1.00',
        '-302.50',
        '196.50',
        '0.00',
      ],
      [
        'order-held',
        'order',
        BID,
        '302.50',
        '-302.50',
        '302.50',
        '197.50',
        '302.50',
      ],
      ['pay-in', 'pay-in', PAY, '500.00', '500.00', '0.00', '500.00', '0.00'],
    ]);
  });

  it('replays the trader’s ledger events into a running balance, newest first', async () => {
    const { service, dataSource } = build();
    const page = await service.statement(trader, query());
    expect(dataSource.query).toHaveBeenCalledWith(expect.any(String), [
      JSON.stringify({ participantId: uuidToBytes32(ME) }),
      expect.arrayContaining(['DepositApproved', 'PayoutConfirmed']),
    ]);
    expect(page.meta.total).toBe(5);
    expect(
      page.items.map((e) => [
        e.kind,
        e.amount,
        e.available,
        e.locked,
        e.availableAfter,
        e.lockedAfter,
      ]),
    ).toEqual([
      ['payout-confirmed', '100.00', '0.00', '-100.00', '400.00', '0.00'],
      [
        'withdrawal-requested',
        '100.00',
        '-100.00',
        '100.00',
        '400.00',
        '100.00',
      ],
      // A refusal names no amount: it gives back what was asked for.
      ['withdrawal-refused', '200.00', '200.00', '-200.00', '500.00', '0.00'],
      [
        'withdrawal-requested',
        '200.00',
        '-200.00',
        '200.00',
        '300.00',
        '200.00',
      ],
      ['pay-in', '500.00', '500.00', '0.00', '500.00', '0.00'],
    ]);
    expect(page.items[4]).toMatchObject({
      recordType: 'pay-in',
      recordId: PAY,
      txHash: `0x${'1'.repeat(64)}`,
    });
    expect(page.items[0]).toMatchObject({
      recordType: 'withdrawal',
      recordId: OUT2,
    });
  });

  it('pages, and finds an amount however it is written', async () => {
    const { service } = build();
    const second = await service.statement(
      trader,
      query({ page: 2, limit: 2 }),
    );
    expect(second.items.map((e) => e.kind)).toEqual([
      'withdrawal-refused',
      'withdrawal-requested',
    ]);
    expect(second.meta).toMatchObject({ total: 5, totalPages: 3 });
    const found = await service.statement(trader, query({ q: ' ৳ 1,00 ' }));
    expect(found.items.map((e) => e.kind)).toEqual([
      'payout-confirmed',
      'withdrawal-requested',
    ]);
    const none = await service.statement(trader, query({ q: 'maize' }));
    expect(none.items).toEqual([]);
    expect(none.meta.total).toBe(0);
  });

  it('gives back nothing for a refusal it never saw asked for', async () => {
    const { service } = build([
      row('WithdrawalRefused', { withdrawalId: 'not-an-id' }, 1),
    ]);
    const [entry] = (await service.statement(trader, query())).items;
    expect(entry).toMatchObject({
      amount: '0.00',
      availableAfter: '0.00',
      recordId: 'not-an-id',
    });
  });

  it('reads a searched amount, or nothing when it is no amount', () => {
    expect(amountOf(undefined)).toBeUndefined();
    expect(amountOf('  ')).toBeUndefined();
    expect(amountOf('5,000.5')).toBe(500_050n);
    expect(amountOf('05')).toBeNull();
    expect(amountOf('1.234')).toBeNull();
  });

  it('searches a list for the trader named or an amount it holds', () => {
    const who = { sql: 'w.participant_id IN (x)', params: { p: 1 } };
    // A mobile number starts with 0: never an amount.
    expect(personOrAmount(who, '01712345678', ['w.amount'])).toEqual({
      sql: '(w.participant_id IN (x))',
      params: { p: 1 },
    });
    expect(personOrAmount(who, '1500', ['w.amount'])).toEqual({
      sql: '(w.participant_id IN (x) OR w.amount = :searchAmount)',
      params: { p: 1, searchAmount: '150000' },
    });
    expect(personOrAmount(null, '5,000', ['a', 'b'])).toEqual({
      sql: '(a = :searchAmount OR b = :searchAmount)',
      params: { searchAmount: '500000' },
    });
    expect(personOrAmount(who, 'Rahim', ['a'])).toEqual({
      sql: '(w.participant_id IN (x))',
      params: { p: 1 },
    });
    expect(personOrAmount(null, 'Rahim', ['a'])).toBeNull();
  });
});
