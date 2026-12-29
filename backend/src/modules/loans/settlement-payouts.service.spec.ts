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
import { uuidToBytes32 } from '../../blockchain/utils/ids';
import { hashPaymentRef } from '../../blockchain/utils/payment-ref';
import { SettlementStatus } from './loans.enums';
import { SettlementPayoutsService } from './settlement-payouts.service';

const SECRET = 'a-test-secret-of-at-least-thirty-two-characters';
const SELLER = actor(Role.SELLER);
const ACCOUNTS = actor(Role.ACCOUNTS);
const ID = '22222222-3333-4444-8555-666666666666';
const RECEIPT = `0x${'cd'.repeat(32)}`;
const ACCOUNT = {
  id: 'acct-1',
  holderName: 'Rahim',
  accountNumber: '1234567890123',
  routingNumber: '200100405',
};

/** 400 kg taken at ৳30 a kg for a ৳10,000 loan, 1% off: ৳1,880 over, still to pay. */
function settlement(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    receiptId: RECEIPT,
    sellerId: SELLER.id,
    status: SettlementStatus.SETTLED,
    amountOwed: 1_000_000n,
    pricePerKg: 3_000n,
    quantityTaken: 400,
    commissionBps: 100,
    commission: 12_000n,
    extra: 188_000n,
    decidedAt: new Date('2026-12-20T06:00:00Z'),
    payoutAmount: null,
    payoutBankAccountId: null,
    payoutRefEnc: null,
    payoutHash: null,
    paidOutById: null,
    paidOutAt: null,
    ...over,
  };
}

function setup(
  over: {
    row?: Record<string, unknown> | null;
    costs?: Array<Record<string, unknown>>;
    execute?: unknown;
    account?: unknown;
    receipt?: Record<string, unknown>;
    listed?: unknown[];
  } = {},
) {
  const qb = fakeQueryBuilder({
    ...(over.execute === undefined ? {} : { execute: over.execute }),
    getManyAndCount: [over.listed ?? [], over.listed?.length ?? 0],
  });
  const row = over.row === null ? null : settlement(over.row);
  const settlements = fakeRepo({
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
  const receipts = fakeRepo({
    findBy: jest.fn(() =>
      Promise.resolve([
        {
          id: RECEIPT,
          productCode: 'MAIZE-BOG',
          produceCode: 'MAIZE',
          quantity: 600,
          unitKg: 100,
          siteId: 'site',
          ...over.receipt,
        },
      ]),
    ),
  });
  const sites = fakeRepo({
    findBy: jest.fn(() => Promise.resolve([{ id: 'site', name: 'Bogura' }])),
  });
  const products = fakeRepo({
    findBy: jest.fn(() =>
      Promise.resolve([{ code: 'MAIZE-BOG', name: 'Maize', nameBn: 'ভুট্টা' }]),
    ),
  });
  const bankAccounts = {
    verifiedOf: jest.fn(() =>
      Promise.resolve(over.account === undefined ? ACCOUNT : over.account),
    ),
    accountById: jest.fn(() => Promise.resolve(ACCOUNT)),
  };
  const tx = fakeTx();
  const applier = { apply: jest.fn(() => Promise.resolve()) };
  const writer = { send: jest.fn(() => Promise.resolve()) };
  const search = { apply: jest.fn() };
  const service = new SettlementPayoutsService(
    config({ PAYMENT_REF_SECRET: SECRET }),
    fakeDataSource() as never,
    settlements as never,
    costs as never,
    receipts as never,
    sites as never,
    products as never,
    bankAccounts as never,
    fakeCrypto() as never,
    tx.tx as never,
    applier as never,
    {
      names: jest.fn(() => Promise.resolve(new Map([[SELLER.id, 'Rahim']]))),
    } as never,
    writer as never,
    search as never,
  );
  return { service, settlements, costs, qb, tx, writer, bankAccounts, search };
}

describe('SettlementPayoutsService', () => {
  it('shows what is over: worth, commission, the loan paid, Other Costs and the Final Payable', async () => {
    const w = setup({
      costs: [
        {
          id: 'c1',
          settlementId: ID,
          description: 'Bags',
          amount: 30_000n,
          addedById: ACCOUNTS.id,
          createdAt: new Date(),
        },
      ],
    });
    const shown = await w.service.one(ACCOUNTS, ID);
    expect(shown).toMatchObject({
      settlementId: ID,
      receipt: { id: RECEIPT, product: { name: 'Maize' }, site: 'Bogura' },
      seller: { id: SELLER.id, fullName: 'Rahim' },
      quantityTaken: 400,
      pricePerKg: '30.00',
      worth: '12000.00',
      commissionBps: 100,
      commission: '120.00',
      amountOwed: '10000.00',
      extra: '1880.00',
      costsTotal: '300.00',
      finalPayable: '1580.00',
      status: 'to_pay',
      bankAccount: ACCOUNT,
      reference: null,
    });
    expect(shown.costs[0]).toMatchObject({
      description: 'Bags',
      amount: '300.00',
      addedBy: { id: ACCOUNTS.id, fullName: '' },
    });
    // The seller sees their own, without the transfer's reference.
    const own = await w.service.one(SELLER, ID);
    expect(own).not.toHaveProperty('reference');
    await expect(w.service.one(actor(Role.SELLER), ID)).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_NO_PAYOUT' },
    });
    // Not settled, nothing over, or none at all: nothing to pay.
    for (const row of [
      { status: SettlementStatus.AGREED },
      { extra: 0n },
      { extra: null },
    ]) {
      await expect(
        setup({ row }).service.one(ACCOUNTS, ID),
      ).rejects.toMatchObject({ response: { code: 'SETTLEMENT_NO_PAYOUT' } });
    }
    await expect(
      setup({ row: null }).service.one(ACCOUNTS, ID),
    ).rejects.toThrow();
  });

  it('lists what is to pay, longest waiting first, and what was paid, latest first', async () => {
    const w = setup({ listed: [settlement()] });
    const toPay = await w.service.list(ACCOUNTS, {
      tab: 'to-pay',
      q: 'rahim',
      skip: 0,
      limit: 20,
    } as never);
    expect(toPay.items).toHaveLength(1);
    expect(w.search.apply.mock.calls[0]!.slice(1)).toEqual([
      's.seller_id',
      'rahim',
    ]);
    expect(w.qb.calls).toContainEqual(['orderBy', 's.decided_at', 'ASC']);
    const paid = setup();
    await paid.service.list(ACCOUNTS, {
      tab: 'paid',
      skip: 0,
      limit: 20,
    } as never);
    expect(paid.qb.calls).toContainEqual(['orderBy', 's.paid_out_at', 'DESC']);
  });

  it('adds and takes off Other Costs while the seller is still to be paid, leaving something to pay', async () => {
    const w = setup();
    await w.service.addCost(ACCOUNTS, ID, {
      description: 'Transport',
      amount: '350',
    });
    expect(w.costs.insert).toHaveBeenCalledWith({
      settlementId: ID,
      description: 'Transport',
      amount: 35_000n,
      addedById: ACCOUNTS.id,
    });
    expect(w.writer.send.mock.calls[0] as unknown[]).toEqual([
      expect.anything(),
      [SELLER.id],
      expect.objectContaining({
        kind: 'loan.settlement-cost-added',
        subject: { type: 'receipt', id: RECEIPT },
      }),
    ]);
    await expect(
      w.service.addCost(ACCOUNTS, ID, {
        description: 'Too much',
        amount: '1880',
      }),
    ).rejects.toMatchObject({
      response: { code: 'PAYOUT_COSTS_TOO_HIGH', details: { most: '1879.99' } },
    });
    await w.service.removeCost(ACCOUNTS, ID, 'c1');
    expect(w.costs.delete).toHaveBeenCalledWith({ id: 'c1', settlementId: ID });
    w.costs.delete.mockResolvedValueOnce({ affected: 0 });
    await expect(
      w.service.removeCost(ACCOUNTS, ID, 'c2'),
    ).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_COST_NOT_FOUND' },
    });
    // A failed notice is only logged.
    w.writer.send.mockRejectedValueOnce(new Error('db'));
    await expect(
      w.service.addCost(ACCOUNTS, ID, { description: 'Bags', amount: '10' }),
    ).resolves.toBeDefined();
    // Paid already: nothing more comes off.
    const paid = setup({ row: { paidOutAt: new Date() } });
    await expect(
      paid.service.removeCost(ACCOUNTS, ID, 'c1'),
    ).rejects.toMatchObject({ response: { code: 'PAYOUT_ALREADY_PAID' } });
    const recorded = setup({ row: { payoutHash: '0x01' } });
    await expect(
      recorded.service.addCost(ACCOUNTS, ID, {
        description: 'Bags',
        amount: '1',
      }),
    ).rejects.toMatchObject({ response: { code: 'PAYOUT_ALREADY_PAID' } });
  });

  it('pays into the seller’s verified account and records it once on the ledger', async () => {
    const w = setup({ costs: [{ amount: 30_000n }] });
    await w.service.pay(ACCOUNTS, ID, ' beftn 77 ');
    const set = w.qb.calls.find((c) => c[0] === 'set')![1] as Record<
      string,
      unknown
    >;
    expect(set).toMatchObject({
      payoutAmount: 158_000n,
      payoutBankAccountId: 'acct-1',
      payoutRefHash: hashPaymentRef('BEFTN 77', SECRET),
      paidOutById: ACCOUNTS.id,
    });
    expect(w.tx.methods()).toEqual(['recordSettlementPayout']);
    expect(w.tx.sent[0]!.args.slice(0, 2)).toEqual([
      uuidToBytes32(ID),
      hashPaymentRef('BEFTN 77', SECRET),
    ]);
    expect(w.tx.sent[0]!.args[2]).toMatch(/^0x[0-9a-f]{64}$/);
    expect((w.writer.send.mock.calls[0] as unknown[])[2]).toMatchObject({
      kind: 'loan.settlement-paid-out',
      params: { amount: '1580.00' },
    });
    // Once paid: what went, to the account it went to, with its reference.
    const paid = setup({
      row: {
        paidOutAt: new Date(),
        payoutAmount: 158_000n,
        payoutBankAccountId: 'acct-1',
        payoutRefEnc: `enc[loan_settlements.payout_ref:${ID}]BEFTN 77`,
        paidOutById: ACCOUNTS.id,
      },
    });
    expect(await paid.service.one(ACCOUNTS, ID)).toMatchObject({
      status: 'paid',
      finalPayable: '1580.00',
      reference: 'BEFTN 77',
      paidOutBy: { id: ACCOUNTS.id },
    });
    expect(paid.bankAccounts.accountById).toHaveBeenCalledWith(
      ACCOUNTS,
      'acct-1',
    );
    // Paid with no account kept, or without a payer named.
    const odd = setup({
      row: { paidOutAt: new Date(), payoutAmount: null },
    });
    expect(await odd.service.one(ACCOUNTS, ID)).toMatchObject({
      bankAccount: null,
      paidOutBy: null,
      finalPayable: '1880.00',
    });
  });

  it('refuses a payout with no account, a bad or used reference, or one already being recorded', async () => {
    await expect(
      setup({ account: null }).service.pay(ACCOUNTS, ID, 'BEFTN 1'),
    ).rejects.toMatchObject({ response: { code: 'SELLER_NO_BANK_ACCOUNT' } });
    await expect(
      setup().service.pay(ACCOUNTS, ID, '   '),
    ).rejects.toMatchObject({ response: { code: 'PAYMENT_REF_INVALID' } });
    await expect(
      setup({ execute: { affected: 0 } }).service.pay(ACCOUNTS, ID, 'BEFTN 1'),
    ).rejects.toMatchObject({ response: { code: 'PAYOUT_RECORDING' } });
    await expect(
      setup({ execute: uniqueViolation() }).service.pay(
        ACCOUNTS,
        ID,
        'BEFTN 1',
      ),
    ).rejects.toMatchObject({ response: { code: 'PAYMENT_REF_ALREADY_USED' } });
    await expect(
      setup({ execute: new Error('disk full') }).service.pay(
        ACCOUNTS,
        ID,
        'BEFTN 1',
      ),
    ).rejects.toThrow('disk full');
  });

  it('lets the claim go when the ledger refuses the payout, and keeps it when it may have it', async () => {
    const w = setup();
    w.tx.fail(revert('NoPayoutDue'));
    await expect(w.service.pay(ACCOUNTS, ID, 'BEFTN 1')).rejects.toThrow();
    expect(w.settlements.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: ID }),
      expect.objectContaining({ payoutRefHash: null, paidOutById: null }),
    );
    const slow = setup();
    slow.tx.fail(new Error('node down'));
    await expect(slow.service.pay(ACCOUNTS, ID, 'BEFTN 1')).rejects.toThrow(
      'node down',
    );
    expect(slow.settlements.update).not.toHaveBeenCalled();
  });

  it('names a receipt with no standard product by its crop', async () => {
    const w = setup({ receipt: { productCode: null } });
    expect((await w.service.one(ACCOUNTS, ID)).receipt.product).toEqual({
      code: 'MAIZE',
      name: 'MAIZE',
      nameBn: undefined,
    });
    expect(
      await setup().service.list(ACCOUNTS, {
        tab: 'to-pay',
        skip: 0,
        limit: 20,
      } as never),
    ).toMatchObject({ items: [] });
  });
});
