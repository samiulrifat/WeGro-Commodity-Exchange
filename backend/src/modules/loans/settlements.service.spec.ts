import {
  actor,
  config,
  fakeCrypto,
  fakeQueryBuilder,
  fakeRepo,
  fakeTx,
  revert,
  Role,
  uniqueViolation,
} from '../../../test/support/unit';
import { uuidToBytes32, ZERO_BYTES32 } from '../../blockchain/utils/ids';
import { WEGRO_LENDER_ID } from '../lenders/entities/lender.entity';
import { ReceiptPurpose, ReceiptStatus } from '../warehouse/warehouse.enums';
import type { Loan } from './entities/loan.entity';
import type { LoanSettlement } from './entities/loan-settlement.entity';
import { LoanStatus, SettlementStatus } from './loans.enums';
import { SettlementsService, settlementPortion } from './settlements.service';
import { SettlementsSync } from './settlements.sync';

const RECEIPT = `0x${'cd'.repeat(32)}`;
const SELLER = actor(Role.SELLER);
const ACCOUNTS = actor(Role.ACCOUNTS);
const AUDITOR = actor(Role.AUDITOR);

const receiptRow = (over: object = {}) => ({
  id: RECEIPT,
  ownerId: SELLER.id,
  status: ReceiptStatus.ISSUED,
  purpose: ReceiptPurpose.LOAN_SETTLEMENT,
  produceCode: 'MAIZE',
  productCode: 'MAIZE-BOG',
  siteId: 'site',
  quantity: 1000,
  unitKg: 100,
  issuedAt: null,
  createdAt: new Date('2026-10-01T00:00:00Z'),
  ...over,
});

const settled = (over: Partial<LoanSettlement> = {}): LoanSettlement =>
  ({
    id: '22222222-3333-4444-8555-666666666666',
    receiptId: RECEIPT,
    sellerId: SELLER.id,
    status: SettlementStatus.SETTLED,
    loanRefEnc: null,
    loanRefHash: null,
    amountOwed: 1_000_000n,
    pricePerKg: 3_000n,
    quantityTaken: 400,
    stillOwed: 0n,
    takenReceiptId: `0x${'ef'.repeat(32)}`,
    returnReason: null,
    termsHash: `0x${'1'.repeat(64)}`,
    decidedById: ACCOUNTS.id,
    decidedAt: null,
    createdAt: new Date('2026-10-02T00:00:00Z'),
    ...over,
  }) as LoanSettlement;

const LOAN = '33333333-4444-4555-8666-777777777777';
/** The seller's running WeGro loan: 20,000 taka at 12%, lent a month ago. */
const loanRow = (over: Partial<Loan> = {}): Loan =>
  ({
    id: LOAN,
    receiptId: RECEIPT,
    borrowerId: SELLER.id,
    lenderId: WEGRO_LENDER_ID,
    status: LoanStatus.ACTIVE,
    amount: 2_000_000n,
    amountAsked: 2_000_000n,
    rateBps: 1200,
    decidedAt: new Date('2026-11-17T06:00:00Z'),
    dueOn: '2027-05-17',
    ...over,
  }) as Loan;

/** A receipt (or none), its settlements and the market, in memory; nothing reaches a ledger. */
function setup(
  opts: {
    receipt?: object | null;
    rows?: LoanSettlement[];
    market?: object | null;
    product?: object | null;
    byLender?: boolean;
    loans?: Loan[];
    wegro?: object;
  } = {},
) {
  const loanRows = opts.loans ?? [loanRow()];
  const loans = fakeRepo({
    findOneBy: jest.fn(({ id }: { id: string }) =>
      Promise.resolve(loanRows.find((l) => l.id === id) ?? null),
    ),
    find: jest.fn(() => Promise.resolve(loanRows)),
    update: jest.fn(() => Promise.resolve({})),
  });
  const clock = {
    now: jest.fn(() => Promise.resolve(new Date('2026-12-17T06:00:00Z'))),
  };
  const rows = opts.rows ?? [];
  const receipt = opts.receipt === undefined ? receiptRow() : opts.receipt;
  const settlements = fakeRepo({
    insert: jest.fn((row: LoanSettlement) => {
      // As the database fills in what was not given.
      rows.push({
        ...settled({
          status: SettlementStatus.SUBMITTED,
          loanRefEnc: null,
          amountOwed: null,
          pricePerKg: null,
          quantityTaken: null,
          stillOwed: null,
          takenReceiptId: null,
        }),
        ...row,
        createdAt: new Date(),
      });
      return Promise.resolve({});
    }),
    findOneBy: jest.fn(({ id }: { id: string }) =>
      Promise.resolve(rows.find((r) => r.id === id) ?? null),
    ),
    findOneByOrFail: jest.fn(({ id }: { id: string }) =>
      Promise.resolve(rows.find((r) => r.id === id)),
    ),
    find: jest.fn(() => Promise.resolve(rows)),
    createQueryBuilder: jest.fn(
      () => fakeQueryBuilder({ getManyAndCount: [rows, rows.length] }).qb,
    ),
  });
  const receipts = fakeRepo({
    findOneBy: jest.fn(() => Promise.resolve(receipt)),
    findBy: jest.fn(() => Promise.resolve(receipt ? [receipt] : [])),
    createQueryBuilder: jest.fn(
      () =>
        fakeQueryBuilder({
          getManyAndCount: [receipt ? [receipt] : [], receipt ? 1 : 0],
        }).qb,
    ),
  });
  const product =
    opts.product === undefined
      ? { code: 'MAIZE-BOG', name: 'Maize', nameBn: 'ভুট্টা', priceUnitSize: 1 }
      : opts.product;
  const products = fakeRepo({
    findOneBy: jest.fn(() => Promise.resolve(product)),
    findBy: jest.fn(() => Promise.resolve(product ? [product] : [])),
  });
  const markets = fakeRepo({
    findOneBy: jest.fn(() =>
      Promise.resolve(
        opts.market === undefined
          ? { traded: true, lastPrice: 3_125n, openingPrice: 3_000n }
          : opts.market,
      ),
    ),
  });
  const lenders = fakeRepo({
    existsBy: jest.fn(() => Promise.resolve(opts.byLender ?? false)),
    findOneBy: jest.fn(() => Promise.resolve(opts.wegro ?? null)),
  });
  const chain = fakeTx();
  const writer = {
    send: jest.fn((...args: unknown[]) => Promise.resolve(args.length)),
  };
  const service = new SettlementsService(
    config({ PAYMENT_REF_SECRET: 'x'.repeat(32) }),
    { manager: {} } as never,
    settlements as never,
    receipts as never,
    fakeRepo() as never,
    products as never,
    markets as never,
    lenders as never,
    loans as never,
    clock as never,
    fakeCrypto() as never,
    chain.tx as never,
    { apply: jest.fn(() => Promise.resolve()) } as never,
    { names: jest.fn(() => Promise.resolve(new Map())) } as never,
    { condition: jest.fn(() => ({ sql: 'TRUE', params: {} })) } as never,
    writer as never,
  );
  return { service, rows, settlements, chain, writer, loans };
}

const settleDto = {
  receiptId: RECEIPT.toUpperCase().replace('0X', '0x'),
  loanReference: ' wg-ln-1 ',
  amountOwed: '10000',
  pricePerKg: '30',
};

describe('settlementPortion', () => {
  it('takes the whole units needed, rounded up, and all of crop worth less', () => {
    // 10,000 taka at 30 a kg: 3.34 units, so 400 kg.
    expect(settlementPortion(1_000_000n, 3_000n, 1000, 100)).toEqual({
      quantity: 400,
      stillOwed: 0n,
    });
    // In the receipt's own units: 75 kg at 30 a kg is 2,250 a unit, so 5 units.
    expect(settlementPortion(1_000_000n, 3_000n, 1050, 75)).toEqual({
      quantity: 375,
      stillOwed: 0n,
    });
    // Exactly the tonne: all of it, nothing owed.
    expect(settlementPortion(3_000_000n, 3_000n, 1000, 100)).toEqual({
      quantity: 1000,
      stillOwed: 0n,
    });
    // More than the tonne is worth: all of it, the rest still owed.
    expect(settlementPortion(4_000_000n, 3_000n, 1000, 100)).toEqual({
      quantity: 1000,
      stillOwed: 1_000_000n,
    });
  });
});

describe('SettlementsService', () => {
  it('settles, keeping the loan reference encrypted, and tells the seller', async () => {
    const w = setup();
    const shown = await w.service.settle(ACCOUNTS, settleDto);
    expect(w.chain.methods()).toEqual(['settleWithCrop']);
    // A loan made outside the exchange: no loan of the ledger's.
    expect(w.chain.sent[0]!.args.slice(1, 5)).toEqual([
      RECEIPT,
      ZERO_BYTES32,
      1_000_000n,
      3_000n,
    ]);
    expect(w.loans.update).not.toHaveBeenCalled();
    expect(shown).toMatchObject({
      status: SettlementStatus.SUBMITTED,
      loanReference: 'WG-LN-1',
      quantityTaken: 400,
      worth: '12000.00',
      stillOwed: '0.00',
    });
    const [, to, note] = w.writer.send.mock.calls[0] as unknown[];
    expect(to).toEqual([SELLER.id]);
    expect(note).toMatchObject({
      kind: 'loan.settled',
      params: { quantity: '400', product: 'Maize', productBn: 'ভুট্টা' },
    });
    // An auditor sees no reference; the seller sees their own.
    expect((await w.service.one(AUDITOR, shown.id)).loanReference).toBeNull();
    expect((await w.service.one(SELLER, shown.id)).loanReference).toBe(
      'WG-LN-1',
    );
    await expect(
      w.service.one(actor(Role.SELLER), shown.id),
    ).rejects.toMatchObject({ response: { code: 'SETTLEMENT_NOT_FOUND' } });
  });

  it('pays a running WeGro loan on the exchange: covered, it closes', async () => {
    const w = setup();
    const { loanReference: _, ...rest } = settleDto;
    const shown = await w.service.settle(ACCOUNTS, { ...rest, loanId: LOAN });
    expect(w.chain.sent[0]!.args.slice(1, 3)).toEqual([
      RECEIPT,
      uuidToBytes32(LOAN),
    ]);
    // Who closed it is kept, as Mark Repaid keeps it.
    expect(w.loans.update).toHaveBeenCalledWith(
      { id: LOAN, status: LoanStatus.ACTIVE },
      { closedById: ACCOUNTS.id },
    );
    expect(shown).toMatchObject({ loanId: LOAN, loanReference: null });
    expect(w.rows[0]).toMatchObject({ loanRefEnc: null, loanRefHash: null });
    // The seller hears the crop was taken, and that the loan is repaid.
    const notes = w.writer.send.mock.calls.map((c) => c[2]);
    expect(notes).toEqual([
      expect.objectContaining({ kind: 'loan.settled' }),
      expect.objectContaining({
        kind: 'loan.repaid',
        params: { lender: 'WeGro', lenderBn: 'WeGro', amountAsked: '20000.00' },
        subject: { type: 'loan', id: LOAN },
      }),
    ]);

    // WeGro's names as the lender list has them; a failed notice is only logged.
    const named = setup({ wegro: { name: 'WeGro Ltd', nameBn: 'ওয়েগ্রো' } });
    named.writer.send
      .mockResolvedValueOnce(1)
      .mockRejectedValueOnce(new Error('db'));
    await named.service.settle(ACCOUNTS, { ...rest, loanId: LOAN });
    expect(named.writer.send.mock.calls[1]![2]).toMatchObject({
      params: { lender: 'WeGro Ltd', lenderBn: 'ওয়েগ্রো' },
    });

    // Crop worth less than it: the loan keeps running.
    const short = setup();
    await short.service.settle(ACCOUNTS, {
      ...rest,
      amountOwed: '40000',
      loanId: LOAN,
    });
    expect(short.loans.update).not.toHaveBeenCalled();
    expect(short.writer.send).toHaveBeenCalledTimes(1);
    const [, , left] = short.writer.send.mock.calls[0] as unknown[];
    expect(left).toMatchObject({ params: { stillOwed: '10000.00' } });
  });

  it('keeps who closed a loan only once the ledger has the settlement', async () => {
    const { loanReference: _, ...rest } = settleDto;
    const w = setup();
    w.chain.fail(revert('WrongLoanStatus'));
    await expect(
      w.service.settle(ACCOUNTS, { ...rest, loanId: LOAN }),
    ).rejects.toThrow();
    expect(w.loans.update).toHaveBeenLastCalledWith(
      { id: LOAN, status: LoanStatus.ACTIVE },
      { closedById: null },
    );
    // Not refused, perhaps sent: kept until the ledger says.
    const slow = setup();
    slow.chain.fail(new Error('node down'));
    await expect(
      slow.service.settle(ACCOUNTS, { ...rest, loanId: LOAN }),
    ).rejects.toThrow('node down');
    expect(slow.loans.update).toHaveBeenCalledTimes(1);
  });

  it('pays one loan: the seller’s running WeGro loan, or an outside one’s reference', async () => {
    const { loanReference: _, ...rest } = settleDto;
    for (const dto of [rest, { ...settleDto, loanId: LOAN }]) {
      await expect(setup().service.settle(ACCOUNTS, dto)).rejects.toMatchObject(
        { response: { code: 'SETTLEMENT_ONE_LOAN' } },
      );
    }
    for (const loan of [
      loanRow({ id: 'other' }),
      loanRow({ status: LoanStatus.REPAID }),
      loanRow({ lenderId: 'a-bank' }),
      loanRow({ borrowerId: 'someone-else' }),
    ]) {
      const w = setup({ loans: [loan] });
      await expect(
        w.service.settle(ACCOUNTS, { ...rest, loanId: LOAN }),
      ).rejects.toMatchObject({
        response: { code: 'SETTLEMENT_LOAN_NOT_RUNNING' },
      });
      expect(w.chain.sent).toHaveLength(0);
    }
  });

  it('offers the office the seller’s running WeGro loans, with what is owed today', async () => {
    // A month at 12% on 20,000 taka: 197.26 interest.
    const view = await setup().service.forReceipt(ACCOUNTS, RECEIPT);
    expect(view.loans).toEqual([
      expect.objectContaining({
        id: LOAN,
        amount: '20000.00',
        dueOn: '2027-05-17',
        amountOwed: '20197.26',
        partlySettled: false,
      }),
    ]);
    expect(view.loans[0]!.receipt).toMatchObject({ id: RECEIPT, kg: 1000 });
    // Paid in part already: what that settlement left owed.
    const partly = await setup({
      rows: [settled({ loanId: LOAN, stillOwed: 500_000n })],
    }).service.forReceipt(ACCOUNTS, RECEIPT);
    expect(partly.loans[0]).toMatchObject({
      amountOwed: '5000.00',
      partlySettled: true,
    });
    // None running; and the seller is offered nothing.
    expect(
      (await setup({ loans: [] }).service.forReceipt(ACCOUNTS, RECEIPT)).loans,
    ).toEqual([]);
    expect((await setup().service.forReceipt(SELLER, RECEIPT)).loans).toEqual(
      [],
    );
  });

  it('forgets a settlement the ledger refused, but keeps one it may still have', async () => {
    const w = setup();
    w.chain.fail(revert('PurposeNotAllowed'));
    await expect(w.service.settle(ACCOUNTS, settleDto)).rejects.toThrow();
    expect(w.settlements.delete).toHaveBeenCalledTimes(1);
    w.chain.fail(new Error('node down'));
    await expect(
      w.service.returnReceipt(ACCOUNTS, {
        receiptId: RECEIPT,
        reason: 'Owes nothing',
      }),
    ).rejects.toThrow('node down');
    expect(w.settlements.delete).toHaveBeenCalledTimes(1);
  });

  it('lets one settlement at a time be sent, and passes on other database failures', async () => {
    const w = setup();
    w.settlements.insert.mockRejectedValueOnce(uniqueViolation());
    await expect(w.service.settle(ACCOUNTS, settleDto)).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_SENDING' },
    });
    w.settlements.insert.mockRejectedValueOnce(new Error('disk full'));
    await expect(w.service.settle(ACCOUNTS, settleDto)).rejects.toThrow(
      'disk full',
    );
    expect(w.chain.sent).toHaveLength(0);
  });

  it('settles only an issued Loan Settlement receipt a seller holds', async () => {
    for (const receipt of [
      receiptRow({ status: ReceiptStatus.SOLD_OUT }),
      receiptRow({ purpose: ReceiptPurpose.FOR_SALE }),
    ]) {
      await expect(
        setup({ receipt }).service.settle(ACCOUNTS, settleDto),
      ).rejects.toMatchObject({
        response: { code: 'SETTLEMENT_RECEIPT_NOT_READY' },
      });
    }
    await expect(
      setup({ byLender: true }).service.returnReceipt(ACCOUNTS, {
        receiptId: RECEIPT,
        reason: 'Owes nothing',
      }),
    ).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_RECEIPT_NOT_READY' },
    });
    await expect(
      setup({ receipt: null }).service.settle(ACCOUNTS, settleDto),
    ).rejects.toMatchObject({ response: { code: 'RECEIPT_NOT_FOUND' } });
  });

  it('returns a receipt, and still answers when telling the seller fails', async () => {
    const w = setup();
    w.writer.send.mockRejectedValueOnce(new Error('db'));
    const shown = await w.service.returnReceipt(ACCOUNTS, {
      receiptId: RECEIPT,
      reason: 'Owes nothing',
    });
    expect(w.chain.methods()).toEqual(['returnSettlement']);
    // A return shows no figures, before the ledger has it and after.
    expect(shown).toMatchObject({
      reason: 'Owes nothing',
      amountOwed: null,
      worth: null,
      loanReference: null,
    });
    w.rows[0]!.status = SettlementStatus.RETURNED;
    expect(await w.service.one(ACCOUNTS, shown.id)).toMatchObject({
      amountOwed: null,
      quantityTaken: null,
    });
    // Nor does a settlement the ledger marked returned.
    const odd = setup({
      rows: [settled({ status: SettlementStatus.RETURNED })],
    });
    expect(
      (await odd.service.one(ACCOUNTS, settled().id)).amountOwed,
    ).toBeNull();
  });

  it('guides with the last trade’s price, else the reference price, else none', async () => {
    const view = async (opts: Parameters<typeof setup>[0]) =>
      (await setup(opts).service.forReceipt(ACCOUNTS, RECEIPT)).guide;
    expect(await view({})).toEqual({ pricePerKg: '31.25', basis: 'last' });
    expect(
      await view({
        market: { traded: false, lastPrice: 3_125n, openingPrice: 3_000n },
      }),
    ).toEqual({ pricePerKg: '30.00', basis: 'reference' });
    // Priced a quintal (100 kg): a kilogram's share, to the poisha.
    expect(
      await view({
        product: { code: 'MAIZE-BOG', name: 'Maize', priceUnitSize: 100 },
        market: { traded: true, lastPrice: 312_550n, openingPrice: null },
      }),
    ).toEqual({ pricePerKg: '31.26', basis: 'last' });
    expect(await view({ market: null })).toBeNull();
    expect(
      await view({
        market: { traded: false, lastPrice: null, openingPrice: null },
      }),
    ).toBeNull();
    expect(await view({ product: null })).toBeNull();
    expect(
      await view({ receipt: receiptRow({ productCode: null }) }),
    ).toBeNull();
  });

  it('shows a seller only their own receipts, and the guide only to the office', async () => {
    const w = setup();
    expect((await w.service.forReceipt(SELLER, RECEIPT)).guide).toBeNull();
    await expect(
      w.service.forReceipt(actor(Role.SELLER), RECEIPT),
    ).rejects.toMatchObject({ response: { code: 'RECEIPT_NOT_FOUND' } });
    await expect(
      setup({ receipt: null }).service.forReceipt(ACCOUNTS, RECEIPT),
    ).rejects.toMatchObject({ response: { code: 'RECEIPT_NOT_FOUND' } });
    // One on its way: not to be settled again until the ledger says.
    const sending = setup({
      rows: [settled({ status: SettlementStatus.SUBMITTED })],
    });
    expect(
      (await sending.service.forReceipt(ACCOUNTS, RECEIPT)).settleable,
    ).toBe(false);
    // Taken whole by WeGro: no seller to show, nothing to settle.
    const taken = await setup({
      byLender: true,
      rows: [settled()],
    }).service.forReceipt(ACCOUNTS, RECEIPT);
    expect(taken).toMatchObject({ seller: null, settleable: false });
    expect(taken.settlements).toHaveLength(1);
  });

  it('lists what waits and what was done, by the seller or the crop', async () => {
    const w = setup({ rows: [settled()] });
    const waiting = await w.service.waiting({
      q: 'maize',
      skip: 0,
      limit: 20,
    } as never);
    expect(waiting.items[0]).toMatchObject({
      receipt: { id: RECEIPT, product: { name: 'Maize' } },
      seller: { id: SELLER.id },
      issuedAt: receiptRow().createdAt,
    });
    for (const tab of ['settled', 'returned'] as const) {
      const done = await w.service.list(ACCOUNTS, {
        tab,
        skip: 0,
        limit: 20,
      } as never);
      expect(done.items).toHaveLength(1);
    }
    // A receipt with no standard product shows its crop.
    const plain = setup({
      receipt: receiptRow({ productCode: null }),
      product: null,
    });
    expect(
      (await plain.service.waiting({ skip: 0, limit: 20 } as never)).items[0]!
        .receipt.product,
    ).toMatchObject({ code: 'MAIZE', name: 'MAIZE' });
    expect(
      await setup({ rows: [] }).service.list(ACCOUNTS, {
        tab: 'settled',
        skip: 0,
        limit: 20,
      } as never),
    ).toMatchObject({ items: [] });
  });
});

describe('SettlementsSync', () => {
  it('records what the ledger worked out, and starts again on a reset', async () => {
    const handlers = { on: jest.fn(), onReset: jest.fn() };
    const sync = new SettlementsSync(handlers as never);
    sync.onModuleInit();
    expect(handlers.on).toHaveBeenCalledTimes(2);
    const m = { createQueryBuilder: jest.fn(), query: jest.fn() };
    await sync.apply(
      {
        eventName: 'LoanSettled',
        args: { settlementId: `0x${'f'.repeat(64)}` },
      } as never,
      m as never,
    );
    expect(m.createQueryBuilder).not.toHaveBeenCalled();
    const reset = handlers.onReset.mock.calls[0][0] as (
      x: unknown,
    ) => Promise<void>;
    await reset(m);
    expect(m.query.mock.calls[0][0]).toContain(`"status" = 'submitted'`);
    const id = `0x${'0'.repeat(32)}${'2'.repeat(32)}`;
    for (const [eventName, args] of [
      [
        'LoanSettled',
        {
          settlementId: id,
          quantityTaken: 400n,
          owed: 1_000_000n,
          pricePerKg: 3_000n,
          stillOwed: 0n,
          takenReceiptId: `0x${'EF'.repeat(32)}`,
        },
      ],
      ['SettlementReturned', { settlementId: id }],
    ] as const) {
      const { qb, calls } = fakeQueryBuilder();
      m.createQueryBuilder.mockReturnValue(qb);
      await sync.apply(
        {
          eventName,
          blockNumber: 1,
          logIndex: 0,
          blockTime: null,
          args,
        } as never,
        m as never,
      );
      const set = calls.find((c) => c[0] === 'set')![1] as Record<
        string,
        unknown
      >;
      expect(set.status).toBe(
        eventName === 'LoanSettled' ? 'settled' : 'returned',
      );
      if (eventName === 'LoanSettled') {
        expect(set).toMatchObject({
          quantityTaken: 400,
          takenReceiptId: `0x${'ef'.repeat(32)}`,
        });
      }
    }
  });
});
