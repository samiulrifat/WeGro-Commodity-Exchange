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
} from '../../../test/support/unit';
import {
  type Lender,
  LenderKind,
  WEGRO_LENDER_ID,
} from '../lenders/entities/lender.entity';
import { ReceiptPurpose, ReceiptStatus } from '../warehouse/warehouse.enums';
import type { Loan } from './entities/loan.entity';
import { LoanStatus } from './loans.enums';
import { LoansService, simpleInterest } from './loans.service';
import { LoansSync } from './loans.sync';

const BANK_ID = '7d3f2c1a-0b4e-4f6a-9c8d-1e2f3a4b5c6d';
const RECEIPT = `0x${'ab'.repeat(32)}`;
const SELLER = actor(Role.SELLER);
const STAFF = actor(Role.LENDER);
const ACCOUNTS = actor(Role.ACCOUNTS);

const BANK = {
  id: BANK_ID,
  kind: LenderKind.BANK,
  name: 'BANGLADESH KRISHI BANK',
  nameBn: 'বাংলাদেশ কৃষি ব্যাংক',
  active: true,
  onLedger: true,
} as Lender;
const WEGRO = {
  ...BANK,
  id: WEGRO_LENDER_ID,
  kind: LenderKind.WEGRO,
  name: 'WeGro',
} as Lender;

function loanRow(over: Partial<Loan> = {}): Loan {
  return {
    id: '11111111-2222-4333-8444-555555555555',
    receiptId: RECEIPT,
    borrowerId: SELLER.id,
    lenderId: BANK_ID,
    amountAsked: 5_000_000n,
    termMonths: 6,
    note: null,
    detailsHash: `0x${'1'.repeat(64)}`,
    status: LoanStatus.APPLIED,
    decidedById: null,
    decidedAt: null,
    declineReason: null,
    amount: null,
    rateBps: null,
    dueOn: null,
    termsHash: null,
    paymentRefEnc: null,
    paymentRefHash: null,
    closedById: null,
    closedAt: null,
    createdAt: new Date('2026-10-01T00:00:00Z'),
    ...over,
  } as Loan;
}

/** One loan (or none) and the people around it, in memory; nothing reaches a ledger. */
function setup(
  opts: {
    loan?: Loan;
    lender?: Lender;
    receipt?: object | null;
    placed?: string | null;
  } = {},
) {
  const store = opts.loan ? [opts.loan] : [];
  const lender = opts.lender ?? BANK;
  const loans = fakeRepo({
    create: jest.fn(
      (x: Partial<Loan>) => ({ ...x, createdAt: new Date() }) as Loan,
    ),
    insert: jest.fn((row: Loan) => {
      store.push(row);
      return Promise.resolve({});
    }),
    findOneBy: jest.fn(({ id }: { id: string }) =>
      Promise.resolve(store.find((l) => l.id === id) ?? null),
    ),
    findOneByOrFail: jest.fn(({ id }: { id: string }) =>
      Promise.resolve(store.find((l) => l.id === id)),
    ),
    createQueryBuilder: jest.fn(() => {
      qb = fakeQueryBuilder({
        getManyAndCount: [store, store.length],
        execute: exec.value,
      });
      return qb.qb;
    }),
  });
  /** What the next update through the query builder gives (an Error fails it). */
  const exec: { value: unknown } = { value: { affected: 1 } };
  let qb = fakeQueryBuilder();
  const lenders = fakeRepo({
    findOneBy: jest.fn(({ id }: { id: string }) =>
      Promise.resolve(id === lender.id ? lender : null),
    ),
    findOneByOrFail: jest.fn(() => Promise.resolve(lender)),
    findBy: jest.fn(() => Promise.resolve([lender])),
  });
  const receipt =
    opts.receipt === undefined
      ? {
          id: RECEIPT,
          ownerId: SELLER.id,
          status: ReceiptStatus.ISSUED,
          purpose: ReceiptPurpose.NEW_LOAN,
          produceCode: 'MAIZE',
          productCode: 'MAIZE-BOG',
          siteId: 'site',
          quantity: 1000,
        }
      : opts.receipt;
  const receipts = fakeRepo({
    findOneBy: jest.fn(() => Promise.resolve(receipt)),
    findBy: jest.fn(() => Promise.resolve(receipt ? [receipt] : [])),
  });
  const users = fakeRepo({
    findOneBy: jest.fn(({ id }: { id: string }) =>
      Promise.resolve(
        id === STAFF.id
          ? { id, lenderId: opts.placed === undefined ? BANK_ID : opts.placed }
          : null,
      ),
    ),
  });
  const chain = fakeTx();
  const writer = {
    send: jest.fn(() => Promise.resolve(1)),
    withRole: jest.fn(() => Promise.resolve([ACCOUNTS.id])),
  };
  const dataSource = {
    manager: {},
    query: jest.fn(() => Promise.resolve([{ id: STAFF.id }])),
  };
  const service = new LoansService(
    config({ PAYMENT_REF_SECRET: 'x'.repeat(32) }),
    dataSource as never,
    loans as never,
    lenders as never,
    receipts as never,
    fakeRepo() as never,
    fakeRepo() as never,
    users as never,
    fakeRepo() as never,
    { open: jest.fn() } as never,
    fakeCrypto() as never,
    chain.tx as never,
    { apply: jest.fn(() => Promise.resolve()) } as never,
    fakeClock() as never,
    { names: jest.fn(() => Promise.resolve(new Map())) } as never,
    { apply: jest.fn() } as never,
    writer as never,
  );
  return { service, store, loans, chain, writer, exec, calls: () => qb.calls };
}

describe('LoansService', () => {
  it('works out simple interest by the day, never below nothing', () => {
    // ৳30,000 at 12% for a year: ৳3,600.
    expect(simpleInterest(3_000_000n, 1200, 365)).toBe(360_000n);
    expect(simpleInterest(3_000_000n, 1200, -5)).toBe(0n);
  });

  it('shows a lender’s staff not yet placed at a bank no loans', async () => {
    const w = setup({ placed: null });
    await w.service.list(STAFF, {
      tab: 'waiting',
      skip: 0,
      limit: 20,
      page: 1,
    } as never);
    expect(w.calls()).toContainEqual([
      'andWhere',
      'l.lender_id = :lender',
      { lender: '00000000-0000-0000-0000-000000000000' },
    ]);
  });

  it('refuses a lender taking no new applications', async () => {
    const w = setup({ lender: { ...BANK, active: false } as Lender });
    await expect(
      w.service.apply(SELLER, {
        receiptId: RECEIPT,
        lenderId: BANK_ID,
        amount: '100',
        termMonths: 3,
      }),
    ).rejects.toMatchObject({ response: { code: 'LOAN_LENDER_INACTIVE' } });
  });

  it('forgets an application the ledger refused, but keeps one it may still have', async () => {
    const w = setup();
    w.chain.fail(revert('ReceiptPledged'));
    await expect(
      w.service.apply(SELLER, {
        receiptId: RECEIPT,
        lenderId: BANK_ID,
        amount: '100',
        termMonths: 3,
      }),
    ).rejects.toThrow();
    expect(w.loans.delete).toHaveBeenCalled();
    w.loans.delete.mockClear();
    w.chain.fail(new Error('node down'));
    await expect(
      w.service.apply(SELLER, {
        receiptId: RECEIPT,
        lenderId: BANK_ID,
        amount: '100',
        termMonths: 3,
      }),
    ).rejects.toThrow('node down');
    expect(w.loans.delete).not.toHaveBeenCalled();
  });

  it('lets only the seller who applied withdraw, even someone who sees the loan', async () => {
    const w = setup({ loan: loanRow() });
    for (const who of [STAFF, ACCOUNTS]) {
      await expect(w.service.withdraw(who, loanRow().id)).rejects.toMatchObject(
        {
          response: { code: 'LOAN_NOT_BORROWER' },
        },
      );
    }
    expect(w.chain.tx.send).not.toHaveBeenCalled();
  });

  it('lets one person decide at a time, and frees the decision when the ledger refuses it', async () => {
    const w = setup({ loan: loanRow() });
    w.exec.value = { affected: 0 };
    await expect(
      w.service.decline(STAFF, loanRow().id, 'No'),
    ).rejects.toMatchObject({
      response: { code: 'LOAN_DECIDING' },
    });
    w.exec.value = { affected: 1 };
    w.chain.fail(revert('WrongLoanStatus'));
    await expect(
      w.service.decline(STAFF, loanRow().id, 'No'),
    ).rejects.toThrow();
    w.chain.fail(revert('WrongLoanStatus'));
    await expect(
      w.service.approve(STAFF, loanRow().id, {
        amount: '100',
        ratePercent: '10',
        dueDate: '2027-01-31',
        paymentReference: 'REF-1',
      }),
    ).rejects.toThrow();
    expect(w.loans.update).toHaveBeenCalledTimes(2);
    expect(w.loans.update.mock.calls[0][1]).toMatchObject({
      decidedById: null,
      paymentRefHash: null,
    });
  });

  it('passes on a database failure other than a reused reference', async () => {
    const w = setup({ loan: loanRow() });
    w.exec.value = new Error('disk full');
    await expect(
      w.service.approve(STAFF, loanRow().id, {
        amount: '100',
        ratePercent: '10',
        dueDate: '2027-01-31',
        paymentReference: 'REF-1',
      }),
    ).rejects.toThrow('disk full');
  });

  it('takes back who closed a loan when the ledger refuses, and still answers when notifying fails', async () => {
    const running = loanRow({
      status: LoanStatus.ACTIVE,
      amount: 100n,
      rateBps: 1000,
      dueOn: '2026-10-20',
      decidedAt: new Date('2026-10-01T00:00:00Z'),
    });
    const w = setup({ loan: running });
    w.chain.fail(revert('WrongLoanStatus'));
    await expect(w.service.markRepaid(STAFF, running.id)).rejects.toThrow();
    expect(w.loans.update.mock.calls[1][1]).toEqual({ closedById: null });
    w.chain.fail(new Error('node down'));
    await expect(w.service.markRepaid(STAFF, running.id)).rejects.toThrow(
      'node down',
    );
    w.writer.send.mockRejectedValueOnce(new Error('db'));
    const shown = await w.service.markRepaid(STAFF, running.id);
    expect(shown.receipt.product.code).toBe('MAIZE');
    expect(shown.receipt.site).toBe('');
  });

  it('shows a loan whose receipt has no standard product by its crop', async () => {
    const w = setup({
      loan: loanRow({ lenderId: WEGRO_LENDER_ID }),
      lender: WEGRO,
      receipt: {
        id: RECEIPT,
        ownerId: SELLER.id,
        status: ReceiptStatus.ISSUED,
        purpose: ReceiptPurpose.NEW_LOAN,
        produceCode: 'RICE',
        productCode: null,
        siteId: 'site',
        quantity: 500,
      },
    });
    const shown = await w.service.one(SELLER, loanRow().id);
    expect(shown.receipt.product).toMatchObject({ code: 'RICE', name: 'RICE' });
    expect(shown.lenderSide).toBe(false);
  });
});

describe('LoansSync', () => {
  it('leaves events it does not know, or for loans not made here', async () => {
    const handlers = { on: jest.fn(), onReset: jest.fn() };
    const sync = new LoansSync(handlers as never);
    sync.onModuleInit();
    expect(handlers.on).toHaveBeenCalledTimes(6);
    const m = { createQueryBuilder: jest.fn(), query: jest.fn() };
    await sync.apply(
      { eventName: 'LenderAdded', args: {} } as never,
      m as never,
    );
    await sync.apply(
      {
        eventName: 'LoanApplied',
        args: { loanId: `0x${'f'.repeat(64)}` },
      } as never,
      m as never,
    );
    expect(m.createQueryBuilder).not.toHaveBeenCalled();
    const reset = handlers.onReset.mock.calls[0][0] as (
      x: unknown,
    ) => Promise<void>;
    await reset(m);
    expect(m.query.mock.calls[0][0]).toContain(`"status" = 'submitted'`);
    const { qb } = fakeQueryBuilder();
    m.createQueryBuilder.mockReturnValue(qb);
    await sync.apply(
      {
        eventName: 'LoanApplied',
        blockNumber: 1,
        logIndex: 0,
        blockTime: null,
        args: { loanId: `0x${'0'.repeat(32)}${'1'.repeat(32)}` },
      } as never,
      m as never,
    );
    expect(m.createQueryBuilder).toHaveBeenCalled();
  });
});
