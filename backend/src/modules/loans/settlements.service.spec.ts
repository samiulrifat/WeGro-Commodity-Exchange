import {
  actor,
  config,
  fakeCrypto,
  fakeQueryBuilder,
  fakeRepo,
  fakeTx,
  matchesWhere,
  revert,
  Role,
  uniqueViolation,
} from '../../../test/support/unit';
import {
  SUPER_ADMIN_ID,
  uuidToBytes32,
  ZERO_BYTES32,
} from '../../blockchain/utils/ids';
import { WEGRO_LENDER_ID } from '../lenders/entities/lender.entity';
import { ReceiptPurpose, ReceiptStatus } from '../warehouse/warehouse.enums';
import type { Loan } from './entities/loan.entity';
import type { LoanSettlement } from './entities/loan-settlement.entity';
import type { SettlementStepRow } from './entities/settlement-step.entity';
import { LoanStatus, SettlementStatus, SettlementStep } from './loans.enums';
import { SettlementsService, settlementPortion } from './settlements.service';
import { SettlementsSync } from './settlements.sync';

const RECEIPT = `0x${'cd'.repeat(32)}`;
const SELLER = actor(Role.SELLER);
const OUTPUT = actor(Role.OUTPUT);
const OTHER_OUTPUT = actor(Role.OUTPUT);
const ACCOUNTS = actor(Role.ACCOUNTS);
const AUDITOR = actor(Role.AUDITOR);
const SUPER = actor(Role.SUPER_ADMIN);
const ID = '22222222-3333-4444-8555-666666666666';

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

/** A settlement row; settled by default, as the ledger left it. */
const settled = (over: Partial<LoanSettlement> = {}): LoanSettlement =>
  ({
    id: ID,
    receiptId: RECEIPT,
    sellerId: SELLER.id,
    status: SettlementStatus.SETTLED,
    loanId: null,
    loanRefEnc: null,
    loanRefHash: null,
    amountOwed: 1_000_000n,
    pricePerKg: 3_000n,
    quantityTaken: 400,
    stillOwed: 0n,
    commissionBps: 100,
    commission: 12_000n,
    extra: 188_000n,
    takenReceiptId: `0x${'ef'.repeat(32)}`,
    returnReason: null,
    termsHash: `0x${'1'.repeat(64)}`,
    decidedById: OUTPUT.id,
    confirmedById: OUTPUT.id,
    stepAt: null,
    decidedAt: new Date('2026-10-03T00:00:00Z'),
    payoutAmount: null,
    payoutRefEnc: null,
    payoutRefHash: null,
    payoutHash: null,
    paidOutById: null,
    paidOutAt: null,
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

/**
 * A receipt (or none), its settlements and the market, in memory. The
 * "ledger" moves a settlement as LoanBook would once each step is sent.
 */
function setup(
  opts: {
    receipt?: object | null;
    rows?: LoanSettlement[];
    steps?: Partial<SettlementStepRow>[];
    costs?: object[];
    market?: object | null;
    product?: object | null;
    byLender?: boolean;
    loans?: Loan[];
    wegro?: object;
    bps?: number | null;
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
  const find = (where: object) =>
    rows.find((r) => matchesWhere(r as never, where as never)) ?? null;
  const settlements = fakeRepo({
    insert: jest.fn((row: LoanSettlement) => {
      // As the database fills in what was not given.
      rows.push({
        ...settled({
          status: SettlementStatus.SUBMITTED,
          amountOwed: null,
          pricePerKg: null,
          quantityTaken: null,
          stillOwed: null,
          commissionBps: null,
          commission: null,
          extra: null,
          takenReceiptId: null,
          confirmedById: null,
          decidedAt: null,
        }),
        ...row,
        createdAt: new Date(),
      });
      return Promise.resolve({});
    }),
    findOneBy: jest.fn((where: object) => Promise.resolve(find(where))),
    findOneByOrFail: jest.fn((where: object) => Promise.resolve(find(where))),
    find: jest.fn(() => Promise.resolve(rows)),
    update: jest.fn((where: object, set: object) => {
      const row = find(where);
      if (row) Object.assign(row, set);
      return Promise.resolve({ affected: row ? 1 : 0 });
    }),
    delete: jest.fn((where: object) => {
      const row = find(where);
      if (row) rows.splice(rows.indexOf(row), 1);
      return Promise.resolve({ affected: row ? 1 : 0 });
    }),
    createQueryBuilder: jest.fn(
      () => fakeQueryBuilder({ getManyAndCount: [rows, rows.length] }).qb,
    ),
  });
  const stepRows = opts.steps ?? [];
  const steps = fakeRepo({ find: jest.fn(() => Promise.resolve(stepRows)) });
  const costs = fakeRepo({
    findBy: jest.fn(() => Promise.resolve(opts.costs ?? [])),
  });
  const receipts = fakeRepo({
    findOneBy: jest.fn(() => Promise.resolve(receipt)),
    findOneByOrFail: jest.fn(() => Promise.resolve(receipt)),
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
  const bps = opts.bps === undefined ? 100 : opts.bps;
  const exchange = fakeRepo({
    findOneBy: jest.fn(() =>
      Promise.resolve(bps === null ? null : { commissionBps: bps }),
    ),
  });
  const chain = fakeTx();
  // What LoanBook does with each step, as its events would tell.
  const ledger = (method: string, args: unknown[]) => {
    const row = rows.find((r) => uuidToBytes32(r.id) === args[0]);
    if (!row) return;
    switch (method) {
      case 'offerSettlement':
        Object.assign(row, {
          status: SettlementStatus.OFFERED,
          amountOwed: args[3],
          pricePerKg: args[4],
        });
        break;
      case 'counterSettlement':
        Object.assign(row, {
          status: SettlementStatus.COUNTERED,
          pricePerKg: args[1],
        });
        break;
      case 'acceptSettlement':
        row.status = SettlementStatus.AGREED;
        break;
      case 'rejectSettlement':
        row.status = SettlementStatus.REJECTED;
        break;
      case 'confirmSettlement': {
        const p = settlementPortion(
          row.amountOwed!,
          row.pricePerKg!,
          1000,
          100,
          bps ?? 0,
        );
        Object.assign(row, {
          status: SettlementStatus.SETTLED,
          quantityTaken: p.quantity,
          commissionBps: bps ?? 0,
          commission: p.commission,
          stillOwed: p.stillOwed,
          extra: p.extra,
        });
        break;
      }
      default:
        row.status = SettlementStatus.RETURNED;
    }
  };
  const applier = {
    apply: jest.fn(() => {
      const last = chain.sent[chain.sent.length - 1]!;
      ledger(last.method, last.args);
      return Promise.resolve();
    }),
  };
  const writer = {
    send: jest.fn((...args: unknown[]) => Promise.resolve(args.length)),
    withRole: jest.fn((_m: unknown, _roles: unknown, except: string[]) =>
      Promise.resolve(
        [OUTPUT.id, OTHER_OUTPUT.id].filter((id) => !except.includes(id)),
      ),
    ),
  };
  const service = new SettlementsService(
    config({ PAYMENT_REF_SECRET: 'x'.repeat(32) }),
    { manager: {} } as never,
    settlements as never,
    steps as never,
    costs as never,
    receipts as never,
    fakeRepo() as never,
    products as never,
    markets as never,
    lenders as never,
    loans as never,
    exchange as never,
    clock as never,
    fakeCrypto() as never,
    chain.tx as never,
    applier as never,
    { names: jest.fn(() => Promise.resolve(new Map())) } as never,
    { condition: jest.fn(() => ({ sql: 'TRUE', params: {} })) } as never,
    writer as never,
  );
  /** The notes sent: to whom, and what. */
  const notes = () =>
    writer.send.mock.calls.map((c) => ({
      to: c[1] as string[],
      note: c[2] as { kind: string; params: Record<string, string> },
    }));
  return { service, rows, settlements, chain, writer, loans, notes };
}

const offerDto = {
  receiptId: RECEIPT.toUpperCase().replace('0X', '0x'),
  loanReference: ' wg-ln-1 ',
  amountOwed: '10000',
  pricePerKg: '30',
};
const { loanReference: _ref, ...onLoan } = offerDto;
const loanDto = { ...onLoan, loanId: LOAN };

describe('settlementPortion', () => {
  it('takes the whole units the loan and commission need, rounded up, and all of crop worth less', () => {
    // 10,000 taka at 30 a kg, no commission: 3.34 units, so 400 kg; 2,000 over.
    expect(settlementPortion(1_000_000n, 3_000n, 1000, 100)).toEqual({
      quantity: 400,
      worth: 1_200_000n,
      commission: 0n,
      stillOwed: 0n,
      extra: 200_000n,
    });
    // With 1% off first: 11,880 is just 4 units; a poisha more needs a fifth.
    expect(settlementPortion(1_188_000n, 3_000n, 1000, 100, 100)).toMatchObject(
      { quantity: 400, commission: 12_000n, extra: 0n, stillOwed: 0n },
    );
    expect(settlementPortion(1_188_001n, 3_000n, 1000, 100, 100)).toMatchObject(
      { quantity: 500, commission: 15_000n, extra: 296_999n },
    );
    // In the receipt's own units: 75 kg at 30 a kg is 2,250 a unit, so 5 units.
    expect(settlementPortion(1_000_000n, 3_000n, 1050, 75).quantity).toBe(375);
    // More than the tonne is worth, less its commission: all of it, the rest owed.
    expect(settlementPortion(4_000_000n, 3_000n, 1000, 100, 100)).toEqual({
      quantity: 1000,
      worth: 3_000_000n,
      commission: 30_000n,
      stillOwed: 1_030_000n,
      extra: 0n,
    });
  });
});

describe('SettlementsService', () => {
  it('offers terms, keeping the loan reference encrypted, and shows the seller what they would mean', async () => {
    const w = setup();
    const shown = await w.service.offer(OUTPUT, offerDto);
    expect(w.chain.methods()).toEqual(['offerSettlement']);
    // A loan made outside the exchange: no loan of the ledger's.
    expect(w.chain.sent[0]!.args.slice(1, 5)).toEqual([
      RECEIPT,
      ZERO_BYTES32,
      1_000_000n,
      3_000n,
    ]);
    // At 1%: 4 units (12,000 less 120) cover the 10,000; 1,880 over.
    expect(shown).toMatchObject({
      status: SettlementStatus.OFFERED,
      loanReference: 'WG-LN-1',
      amountOwed: '10000.00',
      pricePerKg: '30.00',
      quantityTaken: 400,
      worth: '12000.00',
      commissionBps: 100,
      commission: '120.00',
      stillOwed: '0.00',
      extra: '1880.00',
      payout: null,
      decidedBy: { id: OUTPUT.id },
      confirmedBy: null,
    });
    expect(w.notes()).toEqual([
      {
        to: [SELLER.id],
        note: expect.objectContaining({
          kind: 'loan.settlement-offered',
          params: expect.objectContaining({
            product: 'Maize',
            productBn: 'ভুট্টা',
            kg: '1000',
            pricePerKg: '30.00',
          }),
        }),
      },
    ]);
    // An auditor sees no reference; the seller sees their own; another seller nothing.
    expect((await w.service.one(AUDITOR, shown.id)).loanReference).toBeNull();
    expect((await w.service.one(SELLER, shown.id)).loanReference).toBe(
      'WG-LN-1',
    );
    await expect(
      w.service.one(actor(Role.SELLER), shown.id),
    ).rejects.toMatchObject({ response: { code: 'SETTLEMENT_NOT_FOUND' } });
    // One being agreed: not offered again, nor returned.
    await expect(w.service.offer(OUTPUT, offerDto)).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_WRONG_STEP' },
    });
  });

  it('bargains: the seller asks higher, Output answers with new terms, the seller accepts and Output confirms', async () => {
    const w = setup();
    const { id } = await w.service.offer(OUTPUT, offerDto);
    // Only the seller asks, and only higher.
    await expect(
      w.service.counter(actor(Role.SELLER), id, { pricePerKg: '35' }),
    ).rejects.toMatchObject({ response: { code: 'SETTLEMENT_NOT_FOUND' } });
    await expect(
      w.service.counter(SELLER, id, { pricePerKg: '30' }),
    ).rejects.toMatchObject({
      response: {
        code: 'SETTLEMENT_PRICE_NOT_HIGHER',
        details: { offered: '30.00' },
      },
    });
    const asked = await w.service.counter(SELLER, id, { pricePerKg: '35' });
    expect(asked).toMatchObject({ status: 'countered', pricePerKg: '35.00' });
    // Everyone in Output hears it.
    expect(w.notes()[1]).toEqual({
      to: [OUTPUT.id, OTHER_OUTPUT.id],
      note: expect.objectContaining({
        kind: 'loan.settlement-countered',
        params: expect.objectContaining({ pricePerKg: '35.00' }),
      }),
    });
    // Waiting for Output now: the seller can't ask again or accept their own price.
    await expect(
      w.service.counter(SELLER, id, { pricePerKg: '36' }),
    ).rejects.toMatchObject({ response: { code: 'SETTLEMENT_WRONG_STEP' } });
    await expect(w.service.accept(SELLER, id)).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_WRONG_STEP' },
    });
    // Nor can Output confirm what isn't agreed.
    await expect(w.service.confirm(OUTPUT, id)).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_WRONG_STEP' },
    });

    // New terms: the seller's running loan on the exchange at 32.
    const answered = await w.service.offer(OUTPUT, {
      ...loanDto,
      pricePerKg: '32',
    });
    expect(answered.id).toBe(id);
    expect(w.chain.sent[2]!.args[2]).toBe(uuidToBytes32(LOAN));
    expect(w.rows[0]).toMatchObject({
      loanId: LOAN,
      loanRefEnc: null,
      loanRefHash: null,
    });
    expect(answered).toMatchObject({ loanId: LOAN, loanReference: null });

    // The seller accepts: Output hears, not the seller.
    await w.service.accept(SELLER, id);
    expect(w.rows[0]!.status).toBe(SettlementStatus.AGREED);
    expect(w.notes()[3]).toEqual({
      to: [OUTPUT.id, OTHER_OUTPUT.id],
      note: expect.objectContaining({
        kind: 'loan.settlement-agreed',
        params: expect.objectContaining({ by: 'seller' }),
      }),
    });
    // Agreed: no turning it down now.
    await expect(w.service.reject(SELLER, id)).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_WRONG_STEP' },
    });

    // Output confirms: the loan is covered, so it closes.
    const done = await w.service.confirm(OTHER_OUTPUT, id);
    expect(w.chain.methods().at(-1)).toBe('confirmSettlement');
    expect(w.loans.update).toHaveBeenCalledWith(
      { id: LOAN, status: LoanStatus.ACTIVE },
      { closedById: OTHER_OUTPUT.id },
    );
    // 10,000 at 32 a kg, less 1%: 4 units (12,800 less 128); 2,672 over, for Accounts to pay.
    expect(done).toMatchObject({
      status: 'settled',
      quantityTaken: 400,
      commission: '128.00',
      extra: '2672.00',
      confirmedBy: { id: OTHER_OUTPUT.id },
      payout: { status: 'to_pay', finalPayable: '2672.00', paidOutAt: null },
    });
    const told = w.notes().slice(4);
    expect(told).toEqual([
      {
        to: [SELLER.id],
        note: expect.objectContaining({
          kind: 'loan.settled',
          params: expect.objectContaining({
            quantity: '400',
            extra: '2672.00',
            stillOwed: '0.00',
          }),
        }),
      },
      {
        to: [SELLER.id],
        note: expect.objectContaining({
          kind: 'loan.repaid',
          params: {
            lender: 'WeGro',
            lenderBn: 'WeGro',
            amountAsked: '20000.00',
          },
        }),
      },
    ]);
  });

  it('lets Output accept the seller’s price, and the seller turn terms down', async () => {
    const w = setup();
    const { id } = await w.service.offer(SUPER, offerDto);
    await w.service.counter(SELLER, id, { pricePerKg: '35' });
    // Someone outside Output and the seller: nothing to see.
    await expect(w.service.accept(ACCOUNTS, id)).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_NOT_FOUND' },
    });
    // The super admin holds Output's power; the seller hears.
    await w.service.accept(SUPER, id);
    expect(w.notes().at(-1)).toEqual({
      to: [SELLER.id],
      note: expect.objectContaining({
        kind: 'loan.settlement-agreed',
        params: expect.objectContaining({ pricePerKg: '35.00', by: 'output' }),
      }),
    });

    // Turned down while offered, or while their own price waits.
    for (const countered of [false, true]) {
      const r = setup();
      const { id: rid } = await r.service.offer(OUTPUT, offerDto);
      if (countered) await r.service.counter(SELLER, rid, { pricePerKg: '33' });
      const shown = await r.service.reject(SELLER, rid);
      expect(shown).toMatchObject({
        status: 'rejected',
        // Terms turned down keep the last ones, with nothing worked out.
        pricePerKg: countered ? '33.00' : '30.00',
        quantityTaken: null,
      });
      expect(r.notes().at(-1)).toEqual({
        to: [OUTPUT.id, OTHER_OUTPUT.id],
        note: expect.objectContaining({ kind: 'loan.settlement-rejected' }),
      });
    }
  });

  it('confirms crop worth less than the loan, which keeps running', async () => {
    const w = setup();
    const { id } = await w.service.offer(OUTPUT, {
      ...loanDto,
      amountOwed: '40000',
    });
    await w.service.accept(SELLER, id);
    const done = await w.service.confirm(OUTPUT, id);
    expect(w.loans.update).not.toHaveBeenCalled();
    expect(done).toMatchObject({ stillOwed: '10300.00', payout: null });
    expect(w.notes().map((n) => n.note.kind)).toEqual([
      'loan.settlement-offered',
      'loan.settlement-agreed',
      'loan.settled',
    ]);
    // WeGro's names as the lender list has them; a failed notice is only logged.
    const named = setup({ wegro: { name: 'WeGro Ltd', nameBn: 'ওয়েগ্রো' } });
    const n = await named.service.offer(OUTPUT, loanDto);
    await named.service.accept(SELLER, n.id);
    named.writer.send
      .mockResolvedValueOnce(1)
      .mockRejectedValueOnce(new Error('db'));
    await named.service.confirm(OUTPUT, n.id);
    expect(named.writer.send.mock.calls.at(-1)![2]).toMatchObject({
      params: { lender: 'WeGro Ltd', lenderBn: 'ওয়েগ্রো' },
    });
    // No commission rate kept yet: none taken.
    const free = setup({ bps: null });
    const f = await free.service.offer(OUTPUT, offerDto);
    expect(f).toMatchObject({ commissionBps: 0, commission: '0.00' });
  });

  it('undoes what it kept when the ledger refuses a step, but keeps it when the ledger may have it', async () => {
    // A first offer refused: forgotten.
    const first = setup();
    first.chain.fail(revert('SettlementOpen'));
    await expect(first.service.offer(OUTPUT, offerDto)).rejects.toThrow();
    expect(first.rows).toHaveLength(0);
    // New terms refused: the earlier loan's reference is back.
    const again = setup();
    const { id } = await again.service.offer(OUTPUT, offerDto);
    await again.service.counter(SELLER, id, { pricePerKg: '35' });
    const before = { ...again.rows[0]! };
    again.chain.fail(revert('NotSellersWeGroLoan'));
    await expect(again.service.offer(OUTPUT, loanDto)).rejects.toThrow();
    expect(again.rows[0]).toMatchObject({
      loanId: null,
      loanRefEnc: before.loanRefEnc,
      loanRefHash: before.loanRefHash,
    });
    // Not refused, perhaps sent: kept until the ledger says.
    again.chain.fail(new Error('node down'));
    await expect(again.service.offer(OUTPUT, loanDto)).rejects.toThrow(
      'node down',
    );
    expect(again.rows[0]!.loanId).toBe(LOAN);
    const slow = setup();
    slow.chain.fail(new Error('node down'));
    await expect(slow.service.offer(OUTPUT, offerDto)).rejects.toThrow();
    expect(slow.rows).toHaveLength(1);

    // A confirm refused: who confirmed it and who closed the loan are let go.
    const c = setup();
    const made = await c.service.offer(OUTPUT, loanDto);
    await c.service.accept(SELLER, made.id);
    c.chain.fail(revert('WrongLoanStatus'));
    await expect(c.service.confirm(OUTPUT, made.id)).rejects.toThrow();
    expect(c.rows[0]!.confirmedById).toBeNull();
    expect(c.loans.update).toHaveBeenLastCalledWith(
      { id: LOAN, status: LoanStatus.ACTIVE },
      { closedById: null },
    );
    c.chain.fail(new Error('node down'));
    await expect(c.service.confirm(OUTPUT, made.id)).rejects.toThrow(
      'node down',
    );
    expect(c.rows[0]!.confirmedById).toBe(OUTPUT.id);
    // Short of the loan, refused: nothing to undo on the loan.
    const s = setup();
    const short = await s.service.offer(OUTPUT, {
      ...loanDto,
      amountOwed: '40000',
    });
    await s.service.accept(SELLER, short.id);
    s.chain.fail(revert('WrongLoanStatus'));
    await expect(s.service.confirm(OUTPUT, short.id)).rejects.toThrow();
    expect(s.loans.update).not.toHaveBeenCalled();
  });

  it('pays one loan: the seller’s running WeGro loan, or an outside one’s reference', async () => {
    for (const dto of [onLoan, { ...offerDto, loanId: LOAN }]) {
      await expect(setup().service.offer(OUTPUT, dto)).rejects.toMatchObject({
        response: { code: 'SETTLEMENT_ONE_LOAN' },
      });
    }
    for (const loan of [
      loanRow({ id: 'other' }),
      loanRow({ status: LoanStatus.REPAID }),
      loanRow({ lenderId: 'a-bank' }),
      loanRow({ borrowerId: 'someone-else' }),
    ]) {
      const w = setup({ loans: [loan] });
      await expect(w.service.offer(OUTPUT, loanDto)).rejects.toMatchObject({
        response: { code: 'SETTLEMENT_LOAN_NOT_RUNNING' },
      });
      expect(w.chain.sent).toHaveLength(0);
    }
    // Repaid another way after it was agreed: not confirmed.
    const w = setup();
    const { id } = await w.service.offer(OUTPUT, loanDto);
    await w.service.accept(SELLER, id);
    w.loans.findOneBy.mockResolvedValueOnce(
      loanRow({ status: LoanStatus.REPAID }),
    );
    await expect(w.service.confirm(OUTPUT, id)).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_LOAN_NOT_RUNNING' },
    });
    await expect(w.service.confirm(OUTPUT, 'missing')).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_NOT_FOUND' },
    });
  });

  it('lets one settlement at a time be agreed, and passes on other database failures', async () => {
    const w = setup();
    w.settlements.insert.mockRejectedValueOnce(uniqueViolation());
    await expect(w.service.offer(OUTPUT, offerDto)).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_SENDING' },
    });
    w.settlements.insert.mockRejectedValueOnce(new Error('disk full'));
    await expect(w.service.offer(OUTPUT, offerDto)).rejects.toThrow(
      'disk full',
    );
    expect(w.chain.sent).toHaveLength(0);
    // One on its way to the ledger already.
    const sending = setup({
      rows: [settled({ status: SettlementStatus.SUBMITTED })],
    });
    await expect(sending.service.offer(OUTPUT, offerDto)).rejects.toMatchObject(
      { response: { code: 'SETTLEMENT_SENDING' } },
    );
  });

  it('settles only an issued Loan Settlement receipt a seller holds', async () => {
    for (const receipt of [
      receiptRow({ status: ReceiptStatus.SOLD_OUT }),
      receiptRow({ purpose: ReceiptPurpose.FOR_SALE }),
    ]) {
      await expect(
        setup({ receipt }).service.offer(OUTPUT, offerDto),
      ).rejects.toMatchObject({
        response: { code: 'SETTLEMENT_RECEIPT_NOT_READY' },
      });
    }
    await expect(
      setup({ byLender: true }).service.returnReceipt(OUTPUT, {
        receiptId: RECEIPT,
        reason: 'Owes nothing',
      }),
    ).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_RECEIPT_NOT_READY' },
    });
    await expect(
      setup({ receipt: null }).service.offer(OUTPUT, offerDto),
    ).rejects.toMatchObject({ response: { code: 'RECEIPT_NOT_FOUND' } });
  });

  it('returns a receipt, and still answers when telling the seller fails', async () => {
    const w = setup();
    w.writer.send.mockRejectedValueOnce(new Error('db'));
    const shown = await w.service.returnReceipt(OUTPUT, {
      receiptId: RECEIPT,
      reason: 'Owes nothing',
    });
    expect(w.chain.methods()).toEqual(['returnSettlement']);
    // A return shows no figures.
    expect(shown).toMatchObject({
      status: 'returned',
      reason: 'Owes nothing',
      amountOwed: null,
      worth: null,
      loanReference: null,
      steps: [],
    });
    // Refused: forgotten; perhaps sent: kept.
    const refused = setup();
    refused.chain.fail(revert('SettlementOpen'));
    await expect(
      refused.service.returnReceipt(OUTPUT, {
        receiptId: RECEIPT,
        reason: 'Owes nothing',
      }),
    ).rejects.toThrow();
    expect(refused.rows).toHaveLength(0);
    refused.chain.fail(new Error('node down'));
    await expect(
      refused.service.returnReceipt(OUTPUT, {
        receiptId: RECEIPT,
        reason: 'Owes nothing',
      }),
    ).rejects.toThrow('node down');
    expect(refused.rows).toHaveLength(1);
    // A receipt with no standard product is named by its crop; with nobody
    // else in Output, nobody is told of the seller's answer.
    const plain = setup({ receipt: receiptRow({ productCode: null }) });
    const { id } = await plain.service.offer(OUTPUT, offerDto);
    expect(plain.notes()[0]!.note.params).toMatchObject({
      product: 'MAIZE',
      productBn: 'MAIZE',
    });
    plain.writer.withRole.mockResolvedValueOnce([]);
    await plain.service.counter(SELLER, id, { pricePerKg: '40' });
    expect(plain.notes()).toHaveLength(1);
  });

  it('shows each offer and answer, and what is over until Accounts pays it', async () => {
    const at = new Date('2026-10-02T00:00:00Z');
    const w = setup({
      rows: [
        settled({
          payoutAmount: 180_000n,
          paidOutAt: new Date('2026-10-05T00:00:00Z'),
        }),
      ],
      steps: [
        {
          settlementId: ID,
          step: SettlementStep.OFFERED,
          byId: OUTPUT.id,
          pricePerKg: 3_000n,
          amountOwed: 1_000_000n,
          at,
        },
        {
          settlementId: ID,
          step: SettlementStep.COUNTERED,
          byId: SELLER.id,
          pricePerKg: 3_200n,
          amountOwed: null,
          at,
        },
        {
          settlementId: ID,
          step: SettlementStep.AGREED,
          byId: null,
          pricePerKg: 3_200n,
          amountOwed: null,
          at,
        },
        {
          settlementId: ID,
          step: SettlementStep.AGREED,
          byId: SELLER.id,
          pricePerKg: 3_200n,
          amountOwed: null,
          at,
        },
        {
          settlementId: 'another',
          step: SettlementStep.REJECTED,
          byId: SELLER.id,
          pricePerKg: null,
          amountOwed: null,
          at,
        },
      ],
    });
    const shown = await w.service.one(ACCOUNTS, ID);
    expect(shown.steps.map((s) => [s.step, s.side, s.by?.id ?? null])).toEqual([
      ['offered', 'output', OUTPUT.id],
      ['countered', 'seller', SELLER.id],
      ['agreed', 'output', null],
      ['agreed', 'seller', SELLER.id],
    ]);
    expect(shown.steps[0]).toMatchObject({
      pricePerKg: '30.00',
      amountOwed: '10000.00',
    });
    // Paid: what was paid.
    expect(shown.payout).toEqual({
      status: 'paid',
      finalPayable: '1800.00',
      paidOutAt: new Date('2026-10-05T00:00:00Z'),
    });
    // To pay: what is over, less Other Costs.
    const due = setup({
      rows: [settled()],
      costs: [
        { settlementId: ID, amount: 30_000n },
        { settlementId: 'another', amount: 1n },
      ],
    });
    expect((await due.service.one(ACCOUNTS, ID)).payout).toMatchObject({
      status: 'to_pay',
      finalPayable: '1580.00',
    });
    // Settled with nothing over, or before the ledger worked it out.
    const none = setup({
      rows: [
        settled({
          extra: 0n,
          commission: null,
          stillOwed: null,
          commissionBps: null,
        }),
      ],
    });
    expect(await none.service.one(ACCOUNTS, ID)).toMatchObject({
      payout: null,
      commission: '0.00',
      stillOwed: '0.00',
      commissionBps: 0,
    });
    const blank = setup({ rows: [settled({ extra: null })] });
    expect((await blank.service.one(ACCOUNTS, ID)).extra).toBe('0.00');
    // Being agreed before the ledger has the terms: nothing worked out.
    const early = setup({
      rows: [settled({ status: SettlementStatus.SUBMITTED, amountOwed: null })],
    });
    expect(await early.service.one(ACCOUNTS, ID)).toMatchObject({
      quantityTaken: null,
      commissionBps: null,
    });
  });

  it('offers Output the seller’s running WeGro loans, with what is owed today', async () => {
    // A month at 12% on 20,000 taka: 197.26 interest.
    const view = await setup().service.forReceipt(OUTPUT, RECEIPT);
    expect(view).toMatchObject({ settleable: true, commissionBps: 100 });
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
      rows: [
        settled({
          loanId: LOAN,
          stillOwed: 500_000n,
          receiptId: `0x${'ab'.repeat(32)}`,
        }),
      ],
    }).service.forReceipt(OUTPUT, RECEIPT);
    expect(partly.loans[0]).toMatchObject({
      amountOwed: '5000.00',
      partlySettled: true,
    });
    // None running; the seller is offered nothing.
    expect(
      (await setup({ loans: [] }).service.forReceipt(OUTPUT, RECEIPT)).loans,
    ).toEqual([]);
    expect((await setup().service.forReceipt(SELLER, RECEIPT)).loans).toEqual(
      [],
    );
    // Their price waiting for an answer: Output may name new terms.
    const answering = await setup({
      rows: [settled({ status: SettlementStatus.COUNTERED })],
    }).service.forReceipt(OUTPUT, RECEIPT);
    expect(answering).toMatchObject({ settleable: false });
    expect(answering.loans).toHaveLength(1);
    expect(answering.guide).not.toBeNull();
    // Waiting for the seller: nothing for Output to name.
    const offered = await setup({
      rows: [settled({ status: SettlementStatus.OFFERED })],
    }).service.forReceipt(OUTPUT, RECEIPT);
    expect(offered).toMatchObject({
      settleable: false,
      loans: [],
      guide: null,
    });
  });

  it('guides with the last trade’s price, else the reference price, else none', async () => {
    const view = async (opts: Parameters<typeof setup>[0]) =>
      (await setup(opts).service.forReceipt(OUTPUT, RECEIPT)).guide;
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
      setup({ receipt: null }).service.forReceipt(OUTPUT, RECEIPT),
    ).rejects.toMatchObject({ response: { code: 'RECEIPT_NOT_FOUND' } });
    // Taken whole by WeGro: no seller to show, nothing to settle.
    const taken = await setup({
      byLender: true,
      rows: [settled()],
    }).service.forReceipt(OUTPUT, RECEIPT);
    expect(taken).toMatchObject({ seller: null, settleable: false });
    expect(taken.settlements).toHaveLength(1);
  });

  it('lists what waits, what is being agreed and what was done, by the seller or the crop', async () => {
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
    for (const tab of ['open', 'settled', 'returned'] as const) {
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
  const id = `0x${'0'.repeat(32)}${'2'.repeat(32)}`;
  const LOAN32 = uuidToBytes32(LOAN);

  function world(affected = 1) {
    const handlers = { on: jest.fn(), onReset: jest.fn() };
    const sync = new SettlementsSync(handlers as never);
    sync.onModuleInit();
    const built: Array<ReturnType<typeof fakeQueryBuilder>> = [];
    const m = {
      createQueryBuilder: jest.fn(() => {
        const b = fakeQueryBuilder({ execute: { affected } });
        built.push(b);
        return b.qb;
      }),
      query: jest.fn(() => Promise.resolve([{ id: SUPER.id }])),
    };
    const apply = (eventName: string, args: object) =>
      sync.apply(
        {
          eventName,
          blockNumber: 1,
          logIndex: 0,
          blockTime: null,
          args: { settlementId: id, ...args },
        } as never,
        m as never,
      );
    const set = (i: number) =>
      built[i]!.calls.find((c) => c[0] === 'set')![1] as Record<
        string,
        unknown
      >;
    const values = (i: number) =>
      built[i]!.calls.find((c) => c[0] === 'values')![1] as Record<
        string,
        unknown
      >;
    return { handlers, sync, m, apply, set, values, built };
  }

  it('records each offer and answer, what the ledger worked out and the payout', async () => {
    const w = world();
    expect(w.handlers.on).toHaveBeenCalledTimes(8);
    await w.apply('SettlementOffered', {
      loanId: ZERO_BYTES32,
      owed: 1_000_000n,
      pricePerKg: 3_000n,
      termsHash: `0x${'AB'.repeat(32)}`,
      by: uuidToBytes32(OUTPUT.id),
    });
    expect(w.set(0)).toMatchObject({
      status: 'offered',
      loanId: null,
      amountOwed: 1_000_000n,
      pricePerKg: 3_000n,
      termsHash: `0x${'ab'.repeat(32)}`,
    });
    expect(w.values(1)).toMatchObject({
      step: 'offered',
      byId: OUTPUT.id,
      pricePerKg: 3_000n,
      amountOwed: 1_000_000n,
      loanId: null,
    });
    await w.apply('SettlementOffered', {
      loanId: LOAN32,
      owed: 1n,
      pricePerKg: 1n,
      termsHash: '0x01',
      by: SUPER_ADMIN_ID,
    });
    expect(w.set(2).loanId).toBe(LOAN);
    // The super admin, as the people here have them.
    expect(w.values(3)).toMatchObject({ byId: SUPER.id, loanId: LOAN });
    await w.apply('SettlementCountered', {
      pricePerKg: 3_500n,
      termsHash: '0x02',
      by: uuidToBytes32(SELLER.id),
    });
    expect(w.set(4)).toMatchObject({ status: 'countered', pricePerKg: 3_500n });
    expect(w.values(5)).toMatchObject({
      step: 'countered',
      amountOwed: null,
      loanId: null,
    });
    await w.apply('SettlementAgreed', {
      pricePerKg: 3_500n,
      by: SUPER_ADMIN_ID,
    });
    expect(w.set(6).status).toBe('agreed');
    await w.apply('SettlementRejected', { by: uuidToBytes32(SELLER.id) });
    expect(w.set(8)).toMatchObject({ status: 'rejected' });
    expect(w.values(9)).toMatchObject({ step: 'rejected', pricePerKg: null });
    await w.apply('LoanSettled', {
      quantityTaken: 400n,
      owed: 1_000_000n,
      pricePerKg: 3_000n,
      stillOwed: 0n,
      takenReceiptId: `0x${'EF'.repeat(32)}`,
    });
    expect(w.set(10)).toMatchObject({
      status: 'settled',
      quantityTaken: 400,
      takenReceiptId: `0x${'ef'.repeat(32)}`,
    });
    await w.apply('SettlementCommission', {
      commissionBps: 100n,
      commission: 12_000n,
      extra: 188_000n,
    });
    expect(w.set(11)).toMatchObject({
      commissionBps: 100,
      commission: 12_000n,
      extra: 188_000n,
    });
    await w.apply('SettlementReturned', {});
    expect(w.set(12).status).toBe('returned');
    await w.apply('SettlementPaidOut', { payoutHash: `0x${'CC'.repeat(32)}` });
    expect(w.set(13).payoutHash).toBe(`0x${'cc'.repeat(32)}`);
    // Only steps make history rows.
    expect(w.built).toHaveLength(14);
  });

  it('ignores ids made elsewhere and steps it already had, and starts again on a reset', async () => {
    const w = world(0);
    await w.sync.apply(
      {
        eventName: 'LoanSettled',
        args: { settlementId: `0x${'f'.repeat(64)}` },
      } as never,
      w.m as never,
    );
    expect(w.m.createQueryBuilder).not.toHaveBeenCalled();
    // Already applied: no second history row.
    await w.apply('SettlementAgreed', { pricePerKg: 1n, by: SUPER_ADMIN_ID });
    expect(w.built).toHaveLength(1);
    // No super admin here: nobody named.
    const lone = world();
    lone.m.query.mockResolvedValueOnce([] as never);
    await lone.apply('SettlementAgreed', {
      pricePerKg: 1n,
      by: SUPER_ADMIN_ID,
    });
    expect(lone.values(1).byId).toBeNull();
    const reset = w.handlers.onReset.mock.calls[0][0] as (
      x: unknown,
    ) => Promise<void>;
    await reset(w.m);
    expect(w.m.query.mock.calls[0]).toEqual(['DELETE FROM "settlement_steps"']);
    expect((w.m.query.mock.calls[1] as unknown[])[0]).toContain(
      `"status" = 'submitted'`,
    );
  });
});
