import {
  actor,
  config,
  fakeClock,
  fakeCrypto,
  fakeQueryBuilder,
  fakeRepo,
  fakeTx,
  revert,
  Role,
  uniqueViolation,
} from '../../../test/support/unit';
import { hashPaymentRef } from '../../blockchain/utils/payment-ref';
import { KeyService } from '../../blockchain/keys/key.service';
import { TradeStatus } from './orders.enums';
import { TradeExpiryJob } from './trade-expiry.job';
import { TradePaymentsService } from './trade-payments.service';

const NOW = new Date('2026-12-03T06:00:00Z');
const SECRET = 'a-test-secret-of-at-least-thirty-two-characters';

/** Trade 7, waiting for payment until two days from now. */
function setup(
  over: {
    trade?: Record<string, unknown> | null;
    execute?: unknown;
  } = {},
) {
  const qb = fakeQueryBuilder(
    over.execute === undefined ? {} : { execute: over.execute },
  );
  const trades = fakeRepo({
    findOneBy: jest.fn(() =>
      Promise.resolve(
        over.trade === null
          ? null
          : {
              id: 7,
              status: TradeStatus.AWAITING_PAYMENT,
              dueAt: new Date(NOW.getTime() + 2 * 86_400_000),
              pausedRemaining: null,
              ...over.trade,
            },
      ),
    ),
    createQueryBuilder: jest.fn(() => qb.qb),
  });
  const orders = { trade: jest.fn(() => Promise.resolve({ id: 7 })) };
  const tx = fakeTx();
  const applier = { apply: jest.fn(() => Promise.resolve()) };
  const crypto = fakeCrypto();
  const service = new TradePaymentsService(
    trades as never,
    orders as never,
    fakeClock(NOW) as never,
    crypto as never,
    tx.tx as never,
    applier as never,
    config({ PAYMENT_REF_SECRET: SECRET }),
  );
  return { service, trades, qb, orders, tx, applier, crypto };
}

describe('TradePaymentsService', () => {
  const accounts = actor(Role.ACCOUNTS);

  it('confirms directly only a trade with no proofs to decide', async () => {
    const { service, trades, applier } = setup();
    trades.query.mockResolvedValueOnce([{ '?column?': 1 }]);
    await expect(
      service.confirmDirect(accounts, 7, 'REF'),
    ).rejects.toMatchObject({ response: { code: 'TRADE_PROOFS_TO_REVIEW' } });
    expect(applier.apply).not.toHaveBeenCalled();
    trades.query.mockResolvedValueOnce([]);
    await service.confirmDirect(accounts, 7, 'REF');
    expect(trades.query).toHaveBeenLastCalledWith(
      expect.stringContaining('trade_proofs'),
      [7],
    );
    expect(applier.apply).toHaveBeenCalled();
  });

  it('saves the reference encrypted, sends its keyed hash to the ledger, and shows the trade', async () => {
    const { service, qb, tx, applier, orders } = setup();
    await expect(
      service.confirm(accounts, 7, '  brac 778812 '),
    ).resolves.toEqual({ id: 7 });
    const hash = hashPaymentRef('BRAC 778812', SECRET);
    expect(qb.calls).toContainEqual([
      'set',
      {
        paymentRefEnc: 'enc[trades:7:payment_ref]BRAC 778812',
        paymentRefHash: hash,
        paidConfirmedById: accounts.id,
      },
    ]);
    expect(tx.sent).toEqual([
      {
        signer: accounts.keyIndex,
        contract: 'OrderBook',
        method: 'confirmPayment',
        args: [7, hash],
      },
    ]);
    expect(applier.apply).toHaveBeenCalledTimes(1);
    expect(orders.trade).toHaveBeenCalledWith(accounts, 7);
  });

  it('refuses a trade that does not exist, or no longer waits for payment', async () => {
    await expect(
      setup({ trade: null }).service.confirm(accounts, 7, 'REF'),
    ).rejects.toMatchObject({ response: { code: 'TRADE_NOT_FOUND' } });
    await expect(
      setup({ trade: { status: TradeStatus.PAID } }).service.confirm(
        accounts,
        7,
        'REF',
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'TRADE_NOT_AWAITING_PAYMENT',
        details: { status: 'paid' },
      },
    });
  });

  it('refuses once the deadline has passed', async () => {
    const { service, tx } = setup({ trade: { dueAt: NOW } });
    await expect(service.confirm(accounts, 7, 'REF')).rejects.toMatchObject({
      response: { code: 'PAYMENT_OVERDUE' },
    });
    expect(tx.sent).toHaveLength(0);
  });

  it('confirms past the deadline while the clock stands for a proof under review', async () => {
    const { service, tx } = setup({
      trade: { dueAt: NOW, pausedRemaining: 3600 },
    });
    await service.confirm(accounts, 7, 'REF');
    expect(tx.sent).toHaveLength(1);
  });

  it('stops and restarts the clock on the ledger, signed by who asks', async () => {
    const { service, tx } = setup();
    await service.pause({ ...accounts, keyIndex: 9 }, 7);
    await service.resume(accounts, 7);
    expect(tx.sent.map((c) => [c.signer, c.method, c.args])).toEqual([
      [9, 'pausePaymentClock', [7]],
      [accounts.keyIndex, 'resumePaymentClock', [7]],
    ]);
  });

  it('refuses a second confirmation in flight, and a reference used before', async () => {
    await expect(
      setup({ execute: { affected: 0 } }).service.confirm(accounts, 7, 'REF'),
    ).rejects.toMatchObject({ response: { code: 'TRADE_CONFIRMING' } });
    await expect(
      setup({ execute: uniqueViolation() }).service.confirm(accounts, 7, 'REF'),
    ).rejects.toMatchObject({ response: { code: 'PAYMENT_REF_ALREADY_USED' } });
    const other = new Error('connection lost');
    await expect(
      setup({ execute: other }).service.confirm(accounts, 7, 'REF'),
    ).rejects.toBe(other);
  });

  it('clears the saved reference when the ledger refuses, but not when the node fails', async () => {
    const refused = setup();
    refused.tx.fail(revert('PaymentOverdue'));
    await expect(refused.service.confirm(accounts, 7, 'REF')).rejects.toThrow();
    expect(refused.trades.update).toHaveBeenCalledWith(
      {
        id: 7,
        paymentRefHash: hashPaymentRef('REF', SECRET),
        status: TradeStatus.AWAITING_PAYMENT,
      },
      { paymentRefEnc: null, paymentRefHash: null, paidConfirmedById: null },
    );

    const lost = setup();
    lost.tx.fail(new Error('node went away'));
    await expect(lost.service.confirm(accounts, 7, 'REF')).rejects.toThrow(
      'node went away',
    );
    expect(lost.trades.update).not.toHaveBeenCalled();
  });

  it('ends an unpaid trade as the platform', async () => {
    const { service, tx } = setup();
    await service.expire(9);
    expect(tx.sent).toEqual([
      {
        signer: KeyService.OPERATOR_INDEX,
        contract: 'OrderBook',
        method: 'expireTrade',
        args: [9],
      },
    ]);
  });
});

describe('TradeExpiryJob', () => {
  it('ends the trades past their deadline, nearest first', async () => {
    const trades = fakeRepo({
      find: jest
        .fn()
        .mockResolvedValueOnce([{ id: 4 }, { id: 5 }])
        .mockResolvedValue([]),
    });
    const payments = {
      expire: jest.fn(() => Promise.resolve({ events: [] })),
    };
    const applier = { apply: jest.fn(() => Promise.resolve()) };
    const job = new TradeExpiryJob(
      fakeClock(NOW) as never,
      applier as never,
      trades as never,
      payments as never,
    );
    await expect(job.run()).resolves.toBe(2);
    expect(payments.expire.mock.calls).toEqual([[4], [5]]);
    expect(trades.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: TradeStatus.AWAITING_PAYMENT,
        }),
        order: { dueAt: 'ASC' },
      }),
    );
  });
});
