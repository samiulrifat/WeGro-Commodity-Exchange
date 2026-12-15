import { QueryFailedError } from 'typeorm';
import {
  actor,
  config,
  fakeCrypto,
  fakeDataSource,
  fakeQueryBuilder,
  fakeRepo,
  fakeTx,
  revert,
  Role,
  uniqueViolation,
} from '../../../test/support/unit';
import { hashPaymentRef } from '../../blockchain/utils/payment-ref';
import { TradeStatus } from '../orders/orders.enums';
import { figuresOf, PayoutsService } from './payouts.service';

const SECRET = 'a-test-secret-of-at-least-thirty-two-characters';
const SELLER = actor(Role.SELLER);
const ACCOUNT = {
  id: 'acct-1',
  holderName: 'Rahim',
  accountNumber: '1234567890123',
  routingNumber: '200100405',
};

/** Trade 7: 1,000 kg for ৳30,000, paid at 1%, the seller still to be paid. */
function trade(over: Record<string, unknown> = {}) {
  return {
    id: 7,
    status: TradeStatus.PAID,
    sellerId: SELLER.id,
    productCode: 'PADDY',
    quantity: 1000,
    total: 3_000_000n,
    commissionBps: 100,
    paidAt: new Date('2026-12-10T06:00:00Z'),
    paidOutAt: null,
    payoutHash: null,
    payoutAmount: null,
    payoutBankAccountId: null,
    payoutRefEnc: null,
    paidOutById: null,
    ...over,
  };
}

function setup(
  over: {
    trade?: Record<string, unknown> | null;
    costs?: Array<Record<string, unknown>>;
    execute?: unknown;
    account?: unknown;
  } = {},
) {
  const qb = fakeQueryBuilder(
    over.execute === undefined ? {} : { execute: over.execute },
  );
  const row = over.trade === null ? null : trade(over.trade);
  const trades = fakeRepo({
    findOneBy: jest.fn(() => Promise.resolve(row)),
    createQueryBuilder: jest.fn(() => qb.qb),
  });
  const costRows = over.costs ?? [];
  const costs = fakeRepo({
    find: jest.fn(() => Promise.resolve(costRows)),
    query: jest.fn(() =>
      Promise.resolve([
        {
          total: costRows.length
            ? String(costRows.reduce((s, c) => s + (c.amount as bigint), 0n))
            : null,
        },
      ]),
    ),
  });
  const products = fakeRepo({
    findBy: jest.fn(() =>
      Promise.resolve([{ code: 'PADDY', name: 'Paddy', nameBn: 'ধান' }]),
    ),
  });
  const settings = fakeRepo({
    findOneByOrFail: jest.fn(() =>
      Promise.resolve({ id: 1, commissionBps: 150 }),
    ),
  });
  const bankAccounts = {
    verifiedOf: jest.fn(() =>
      Promise.resolve(over.account === undefined ? ACCOUNT : over.account),
    ),
    accountById: jest.fn(() => Promise.resolve(ACCOUNT)),
  };
  const crypto = fakeCrypto();
  const tx = fakeTx();
  const applier = { apply: jest.fn(() => Promise.resolve()) };
  const people = {
    names: jest.fn(() => Promise.resolve(new Map([[SELLER.id, 'Rahim']]))),
  };
  const writer = {
    send: jest.fn(() => Promise.resolve()),
    withRole: jest.fn(() => Promise.resolve(['someone'])),
  };
  const search = { apply: jest.fn() };
  const service = new PayoutsService(
    config({ PAYMENT_REF_SECRET: SECRET }),
    fakeDataSource() as never,
    trades as never,
    costs as never,
    products as never,
    settings as never,
    bankAccounts as never,
    crypto as never,
    tx.tx as never,
    applier as never,
    people as never,
    writer as never,
    search as never,
  );
  return {
    service,
    trades,
    costs,
    qb,
    tx,
    applier,
    writer,
    bankAccounts,
    search,
  };
}

describe('PayoutsService', () => {
  const accounts = actor(Role.ACCOUNTS);
  const superAdmin = actor(Role.SUPER_ADMIN);

  it('works the Final Payable out: 1% of the price off, then the Other Costs', () => {
    expect(figuresOf(trade() as never, 50_000n)).toEqual({
      realized: 3_000_000n,
      commission: 30_000n,
      costs: 50_000n,
      final: 2_920_000n,
    });
    // Half a poisha rounds up; a trade from before commission keeps nothing.
    expect(
      figuresOf(trade({ total: 50n, commissionBps: 100 }) as never, 0n)
        .commission,
    ).toBe(1n);
    expect(
      figuresOf(trade({ commissionBps: null }) as never, 0n).commission,
    ).toBe(0n);
  });

  it('shows the commission as a percent, and sets it on the ledger for the others to hear', async () => {
    const { service, tx, writer } = setup();
    await expect(service.commission()).resolves.toEqual({
      percent: '1.50',
      basisPoints: 150,
    });
    await service.setCommission(superAdmin, '1.5');
    expect(tx.sent).toEqual([
      expect.objectContaining({ method: 'setCommissionRate', args: [150] }),
    ]);
    expect(writer.withRole).toHaveBeenCalledWith(
      expect.anything(),
      [Role.ACCOUNTS, Role.ADMIN],
      [superAdmin.id],
    );
    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      ['someone'],
      expect.objectContaining({ params: { percent: '1.50' } }),
    );
  });

  it('keeps going when a notification cannot be written', async () => {
    const { service, writer } = setup();
    writer.send.mockRejectedValueOnce(new Error('down'));
    await expect(service.setCommission(superAdmin, '2')).resolves.toBeTruthy();
    writer.send.mockRejectedValueOnce('down');
    await expect(service.setCommission(superAdmin, '2')).resolves.toBeTruthy();
  });

  it('lists to pay longest waiting first, and paid latest first', async () => {
    const toPay = setup();
    await toPay.service.list(accounts, { tab: 'to-pay', q: 'rahim' } as never);
    expect(toPay.qb.wheres()).toContain('t.paid_out_at IS NULL');
    expect(toPay.qb.calls).toContainEqual(['orderBy', 't.paid_at', 'ASC']);
    // (The builder is a proxy: only the column and the search are compared.)
    expect(toPay.search.apply.mock.calls[0].slice(1)).toEqual([
      't.seller_id',
      'rahim',
    ]);
    const paid = setup();
    await paid.service.list(accounts, { tab: 'paid' } as never);
    expect(paid.qb.wheres()).toContain('t.paid_out_at IS NOT NULL');
    expect(paid.qb.calls).toContainEqual(['orderBy', 't.paid_out_at', 'DESC']);
  });

  it('shows a payout to its seller and the office, not to anyone else', async () => {
    const { service } = setup({
      costs: [
        {
          id: 'c1',
          tradeId: 7,
          description: 'Transport',
          amount: 50_000n,
          addedById: accounts.id,
          createdAt: new Date(),
        },
      ],
    });
    const mine = await service.forTrade(SELLER, 7);
    expect(mine).toMatchObject({
      realized: '30000.00',
      commission: '300.00',
      costsTotal: '500.00',
      finalPayable: '29200.00',
      status: 'to_pay',
      bankAccount: ACCOUNT,
      paidOutBy: null,
      costs: [{ description: 'Transport', addedBy: { fullName: '' } }],
    });
    // The reference is for the office only.
    expect(mine).not.toHaveProperty('reference');
    expect(await service.forTrade(accounts, 7)).toHaveProperty(
      'reference',
      null,
    );
    await expect(service.forTrade(actor(Role.SELLER), 7)).rejects.toMatchObject(
      { response: { code: 'TRADE_NOT_FOUND' } },
    );
    await expect(
      setup({ trade: null }).service.forTrade(accounts, 7),
    ).rejects.toMatchObject({ response: { code: 'TRADE_NOT_FOUND' } });
    await expect(
      setup({
        trade: { status: TradeStatus.AWAITING_PAYMENT },
      }).service.forTrade(accounts, 7),
    ).rejects.toMatchObject({ response: { code: 'PAYOUT_NOT_DUE' } });
  });

  it('shows a paid payout as paid: the amount, the account paid into and who paid', async () => {
    const paid = setup({
      trade: {
        paidOutAt: new Date(),
        payoutHash: '0xabc',
        payoutAmount: 2_970_000n,
        payoutBankAccountId: 'acct-1',
        payoutRefEnc: 'enc[trades.payout_ref:7]BRAC 1',
        paidOutById: accounts.id,
      },
    });
    await expect(paid.service.forTrade(accounts, 7)).resolves.toMatchObject({
      status: 'paid',
      finalPayable: '29700.00',
      bankAccount: ACCOUNT,
      paidOutBy: { id: accounts.id, fullName: '' },
      reference: 'BRAC 1',
    });
    expect(paid.bankAccounts.accountById).toHaveBeenCalledWith(
      accounts,
      'acct-1',
    );
    // Paid out on the ledger with nothing kept here (a rebuilt index).
    const bare = setup({ trade: { paidOutAt: new Date() } });
    await expect(bare.service.forTrade(accounts, 7)).resolves.toMatchObject({
      bankAccount: null,
      paidOutBy: null,
      finalPayable: '29700.00',
    });
  });

  it('adds and removes Other Costs only while something is left to pay', async () => {
    const { service, costs, writer } = setup();
    await service.addCost(accounts, 7, {
      description: 'Transport',
      amount: '500',
    });
    expect(costs.insert).toHaveBeenCalledWith({
      tradeId: 7,
      description: 'Transport',
      amount: 50_000n,
      addedById: accounts.id,
    });
    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      [SELLER.id],
      expect.objectContaining({ kind: 'payout.cost-added' }),
    );
    await expect(
      service.addCost(accounts, 7, {
        description: 'Too much',
        amount: '29700',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'PAYOUT_COSTS_TOO_HIGH',
        details: { most: '29699.99' },
      },
    });
    await service.removeCost(accounts, 7, 'c1');
    expect(costs.delete).toHaveBeenCalledWith({ id: 'c1', tradeId: 7 });
    costs.delete.mockResolvedValueOnce({ affected: 0 });
    await expect(service.removeCost(accounts, 7, 'c2')).rejects.toMatchObject({
      response: { code: 'TRADE_COST_NOT_FOUND' },
    });
    await expect(
      setup({ trade: { paidOutAt: new Date() } }).service.removeCost(
        accounts,
        7,
        'c1',
      ),
    ).rejects.toMatchObject({ response: { code: 'PAYOUT_ALREADY_PAID' } });
    await expect(
      setup({ trade: { payoutHash: '0xabc' } }).service.addCost(accounts, 7, {
        description: 'Late',
        amount: '1',
      }),
    ).rejects.toMatchObject({ response: { code: 'PAYOUT_ALREADY_PAID' } });
  });

  it('pays the Final Payable into the verified account, the ledger getting only fingerprints', async () => {
    const { service, qb, tx, applier, writer } = setup();
    await service.pay(accounts, 7, ' brac 1187 ');
    const refHash = hashPaymentRef('BRAC 1187', SECRET);
    expect(qb.calls).toContainEqual([
      'set',
      {
        payoutAmount: 2_970_000n,
        payoutBankAccountId: 'acct-1',
        payoutRefEnc: 'enc[trades.payout_ref:7]BRAC 1187',
        payoutRefHash: refHash,
        paidOutById: accounts.id,
      },
    ]);
    expect(tx.sent).toEqual([
      expect.objectContaining({
        method: 'recordPayout',
        args: [7, refHash, expect.stringMatching(/^0x[0-9a-f]{64}$/)],
      }),
    ]);
    // Neither the amount nor the reference can be read off the ledger.
    expect(JSON.stringify(tx.sent)).not.toContain('2970000');
    expect(applier.apply).toHaveBeenCalledTimes(1);
    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      [SELLER.id],
      expect.objectContaining({
        kind: 'payout.paid',
        params: { tradeId: '7', amount: '29700.00' },
      }),
    );
  });

  it('refuses a seller with no verified account, a bad reference, or one used before', async () => {
    await expect(
      setup({ account: null }).service.pay(accounts, 7, 'REF'),
    ).rejects.toMatchObject({ response: { code: 'SELLER_NO_BANK_ACCOUNT' } });
    await expect(setup().service.pay(accounts, 7, '  ')).rejects.toMatchObject({
      response: { code: 'PAYMENT_REF_INVALID' },
    });
    await expect(
      setup({ execute: uniqueViolation() }).service.pay(accounts, 7, 'REF'),
    ).rejects.toMatchObject({ response: { code: 'PAYMENT_REF_ALREADY_USED' } });
    // Another unique-free database failure is not turned into one.
    const other = new QueryFailedError('UPDATE', [], {
      code: '40001',
    } as never);
    await expect(
      setup({ execute: other }).service.pay(accounts, 7, 'REF'),
    ).rejects.toBe(other);
    // Someone else's payout of this trade is in flight.
    await expect(
      setup({ execute: { affected: 0 } }).service.pay(accounts, 7, 'REF'),
    ).rejects.toMatchObject({ response: { code: 'PAYOUT_RECORDING' } });
  });

  it('frees the claim when the ledger refuses, and keeps it when the answer is unknown', async () => {
    const refused = setup();
    refused.tx.fail(revert('SellerAlreadyPaid', { tradeId: 7n }));
    await expect(refused.service.pay(accounts, 7, 'REF')).rejects.toBeTruthy();
    expect(refused.trades.update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 7,
        payoutRefHash: hashPaymentRef('REF', SECRET),
      }),
      expect.objectContaining({ payoutAmount: null, payoutRefHash: null }),
    );
    const lost = setup();
    lost.tx.fail(new Error('timeout'));
    await expect(lost.service.pay(accounts, 7, 'REF')).rejects.toThrow(
      'timeout',
    );
    // Retried with the same reference, it may go through.
    expect(lost.trades.update).not.toHaveBeenCalled();
  });
});
