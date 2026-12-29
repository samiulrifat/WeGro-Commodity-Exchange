/** Loans end to end: a seller applies against a New Loan receipt; the lender decides, then is repaid or takes the crop. */
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { ContractsRegistry } from '../src/blockchain/contracts.registry';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
import { bdDate } from '../src/common/time/bd-dates';
import { WEGRO_LENDER_ID } from '../src/modules/lenders/entities/lender.entity';
import { User } from '../src/modules/users/entities/user.entity';
import { Role } from '../src/modules/users/roles';
import {
  type ChainApp,
  demoToken,
  ledgerDisagreements,
  startChainApp,
  waitForDemoAccounts,
} from './support/chain-app';
import { travel } from './support/chain-time';
import { market } from './support/market';

// Payment references are used once, across runs too: make them unique.
const RUN = randomBytes(4).toString('hex').toUpperCase();
const ref = (name: string) => `${name}-${RUN}`;

interface LoanBody {
  id: string;
  status: string;
  receipt: { id: string; kg: number; site: string; product: { code: string } };
  lender: { id: string; kind: string; name: string };
  borrower: { id: string; fullName: string };
  borrowerDetails: {
    phone: string;
    nid: string | null;
    dateOfBirth: string | null;
    address: string | null;
    district: string | null;
  } | null;
  amountAsked: string;
  termMonths: number;
  note: string | null;
  decidedBy: { id: string } | null;
  declineReason: string | null;
  amount: string | null;
  ratePercent: string | null;
  dueOn: string | null;
  interest: string | null;
  amountDue: string | null;
  paymentReference: string | null;
  closedBy: { id: string } | null;
  closedAt: string | null;
  defaultClaimable: boolean;
  lenderSide: boolean;
  waitingFor: string | null;
  myStep: boolean;
  recordedBy: { id: string } | null;
  recordNote: string | null;
  recommendedBy: { id: string } | null;
  recommended: { amount: string; full: boolean } | null;
  sentBackReason: string | null;
  sentBackBy: { id: string } | null;
}

describe('Loans (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let m: ReturnType<typeof market>;
  /** The demo lender's bank. */
  let bank: string;

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      http.put(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });

  async function day(offset = 0): Promise<string> {
    const now = await chain.app.get(ChainClock).now();
    return bdDate(new Date(now.getTime() + offset * 86_400_000));
  }

  const kinds = async (token: string): Promise<string[]> =>
    (
      (await as(token).get('/notifications?limit=50').expect(200)).body.data
        .items as Array<{ kind: string }>
    ).map((n) => n.kind);

  const loan = async (id: string, token = t.seller) =>
    (await as(token).get(`/loans/${id}`).expect(200)).body.data as LoanBody;

  const receiptOf = async (id: string, token = t.seller) =>
    (await as(token).get(`/warehouse-receipts/${id}`).expect(200)).body
      .data as {
      purpose: string;
      ownerId?: string;
      owner?: { id: string };
    };

  const apply = (receiptId: string, lenderId: string, amount = '50000') =>
    as(t.seller).post('/loans', {
      receiptId,
      lenderId,
      amount,
      termMonths: 6,
      note: 'For the next planting',
    });

  beforeAll(async () => {
    chain = await startChainApp({ DEMO_MODE: 'true' });
    http = request(chain.app.getHttpServer());
    db = chain.app.get(DataSource);
    await waitForDemoAccounts(chain);
    for (const r of [
      Role.SUPER_ADMIN,
      Role.ADMIN,
      Role.ACCOUNTS,
      Role.AUDITOR,
      Role.BUYER,
      Role.SELLER,
      Role.WAREHOUSE,
      Role.INSPECTOR,
      Role.LENDER,
      Role.OPERATIONS,
      Role.CRM,
    ]) {
      t[r] = await demoToken(http, r);
      user[r] = await db
        .getRepository(User)
        .findOneByOrFail({ role: r, isDemo: true });
    }
    m = market(
      as,
      { t, sellerId: user.seller.id, operatorId: user.warehouse.id },
      day,
    );
    bank = user.lender.lenderId!;
  }, 120_000);

  afterAll(async () => {
    await chain?.close();
  });

  it('offers a seller the lenders taking applications, WeGro first', async () => {
    const open = (await as(t.seller).get('/loans/lenders').expect(200)).body
      .data as Array<{ id: string; kind: string }>;
    expect(open[0]).toMatchObject({ id: WEGRO_LENDER_ID, kind: 'wegro' });
    expect(open.map((l) => l.id)).toContain(bank);
    await as(t.buyer).get('/loans/lenders').expect(403);
  });

  it('holds a New Loan receipt for one application at a time, and shows the bank its applicant in full', async () => {
    const receipt = await m.receipt({ quantity: 1000, purpose: 'new_loan' });
    const forSale = await m.receipt({ quantity: 1000 });
    // Only crop chosen for a New Loan, only a seller's own, only to a lender that exists.
    await apply(forSale, bank)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOAN_RECEIPT_NOT_NEW_LOAN'));
    await apply(`0x${'ab'.repeat(32)}`, bank)
      .expect(404)
      .expect((r) => expect(r.body.code).toBe('RECEIPT_NOT_FOUND'));
    await apply(receipt, '00000000-0000-4000-8000-0000000000ff')
      .expect(404)
      .expect((r) => expect(r.body.code).toBe('LENDER_NOT_FOUND'));
    await as(t.buyer)
      .post('/loans', {
        receiptId: receipt,
        lenderId: bank,
        amount: '1',
        termMonths: 1,
      })
      .expect(403);

    const applied = (await apply(receipt, bank).expect(201)).body
      .data as LoanBody;
    expect(applied).toMatchObject({
      status: 'applied',
      receipt: { id: receipt, kg: 1000 },
      lender: { id: bank, kind: 'bank' },
      borrower: { id: user.seller.id },
      amountAsked: '50000.00',
      termMonths: 6,
      note: 'For the next planting',
      borrowerDetails: null,
      lenderSide: false,
    });
    const book = chain.app.get(ContractsRegistry).get('WarehouseReceipt');
    expect(await book.pledged(receipt)).toBe(true);

    // Held for it: no second application, no going back to For Sale.
    await apply(receipt, WEGRO_LENDER_ID)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOAN_RECEIPT_TAKEN'));
    await as(t.seller)
      .post(`/warehouse-receipts/${receipt}/purpose`, { purpose: 'for_sale' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOAN_OPEN'));

    // The bank's staff see whom they would lend to, and are told.
    const seen = await loan(applied.id, t.lender);
    expect(seen.lenderSide).toBe(true);
    expect(seen.borrowerDetails).toMatchObject({
      phone: expect.stringMatching(/^\+?\d+/),
      nid: expect.stringMatching(/^\d+$/),
      dateOfBirth: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      address: expect.any(String),
    });
    expect(await kinds(t.lender)).toContain('loan.applied');
    const waiting = (await as(t.lender).get('/loans?tab=waiting').expect(200))
      .body.data as LoanBody[];
    expect(waiting.map((l) => l.id)).toContain(applied.id);
    // Accounts sees it but decides only WeGro's; auditors see no ID details.
    expect((await loan(applied.id, t.accounts)).lenderSide).toBe(false);
    await as(t.accounts)
      .post(`/loans/${applied.id}/decline`, { reason: 'Not ours to decide' })
      .expect(403)
      .expect((r) => expect(r.body.code).toBe('LOAN_NOT_LENDER_SIDE'));
    expect((await loan(applied.id, t.auditor)).borrowerDetails).toBeNull();

    // The seller takes it back: the receipt is free, still for a New Loan.
    await as(t.lender).post(`/loans/${applied.id}/withdraw`).expect(403);
    expect(
      (await as(t.seller).post(`/loans/${applied.id}/withdraw`).expect(200))
        .body.data.status,
    ).toBe('withdrawn');
    expect(await book.pledged(receipt)).toBe(false);
    await as(t.seller)
      .post(`/loans/${applied.id}/withdraw`)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOAN_WRONG_STATUS'));
    expect(await kinds(t.lender)).toContain('loan.withdrawn');
    await as(t.seller)
      .post(`/warehouse-receipts/${receipt}/purpose`, { purpose: 'for_sale' })
      .expect(200);
  });

  it('takes a WeGro application through Operations, CRM and Accounts: the crop is For Sale again once repaid', async () => {
    const receipt = await m.receipt({ quantity: 1000, purpose: 'new_loan' });
    const first = (await apply(receipt, WEGRO_LENDER_ID).expect(201)).body
      .data as LoanBody;
    expect(first).toMatchObject({ waitingFor: 'operations', myStep: false });
    expect(await kinds(t.operations)).toContain('loan.applied');
    // Only Operations' step now: CRM can't decline it yet, Accounts can't approve it.
    await as(t.crm)
      .post(`/loans/${first.id}/decline`, { reason: 'Too much' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOAN_WRONG_STATUS'));
    await as(t.accounts).post(`/loans/${first.id}/record`).expect(403);
    await as(t.accounts)
      .post(`/loans/${first.id}/approve`, {
        amount: '50000',
        ratePercent: '12',
        dueDate: await day(365),
        paymentReference: ref('LOAN-WEGRO-0'),
      })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOAN_WEGRO_STEPS'));
    // A bank's loans are not Operations' to see.
    await as(t.lender)
      .post(`/loans/${first.id}/decline`, { reason: 'Not our bank' })
      .expect(404);

    const recorded = (
      await as(t.operations)
        .post(`/loans/${first.id}/record`, {
          note: 'Receipt and seller checked',
        })
        .expect(200)
    ).body.data as LoanBody;
    expect(recorded).toMatchObject({
      status: 'recorded',
      waitingFor: 'crm',
      recordedBy: { id: user.operations.id },
      recordNote: 'Receipt and seller checked',
    });
    // The office's note is not the seller's.
    expect((await loan(first.id)).recordNote).toBeNull();
    await as(t.operations)
      .post(`/loans/${first.id}/record`)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOAN_WRONG_STATUS'));
    expect(await kinds(t.crm)).toContain('loan.recorded');

    // CRM declines it, with the reason the seller is told.
    const declined = (
      await as(t.crm)
        .post(`/loans/${first.id}/decline`, {
          reason: 'Too much for this crop',
        })
        .expect(200)
    ).body.data as LoanBody;
    expect(declined).toMatchObject({
      status: 'declined',
      declineReason: 'Too much for this crop',
      decidedBy: { id: user.crm.id },
      waitingFor: null,
    });
    expect(await kinds(t.seller)).toContain('loan.declined');

    // Again: CRM offers less than asked, the seller accepts.
    const second = (await apply(receipt, WEGRO_LENDER_ID, '30000').expect(201))
      .body.data as LoanBody;
    await as(t.super_admin).post(`/loans/${second.id}/record`).expect(200);
    const terms = {
      amount: '20000',
      ratePercent: '12',
      dueDate: await day(365),
    };
    await as(t.crm)
      .post(`/loans/${second.id}/recommend`, { ...terms, amount: '30000.01' })
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('LOAN_ABOVE_ASKED'));
    await as(t.crm)
      .post(`/loans/${second.id}/recommend`, { ...terms, dueDate: await day() })
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('LOAN_DUE_DATE_PAST'));
    await as(t.operations)
      .post(`/loans/${second.id}/recommend`, terms)
      .expect(403);
    const offered = (
      await as(t.crm).post(`/loans/${second.id}/recommend`, terms).expect(200)
    ).body.data as LoanBody;
    expect(offered).toMatchObject({
      status: 'recommended',
      waitingFor: 'seller',
      recommendedBy: { id: user.crm.id },
      recommended: {
        amount: '20000.00',
        ratePercent: '12.00',
        dueOn: terms.dueDate,
        full: false,
      },
      amount: null,
    });
    const mine = await loan(second.id);
    expect(mine).toMatchObject({ myStep: true, waitingFor: 'seller' });
    expect(await kinds(t.seller)).toContain('loan.recommended');
    await as(t.accounts)
      .post(`/loans/${second.id}/disburse`, {
        paymentReference: ref('LOAN-WEGRO'),
      })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOAN_WRONG_STATUS'));
    await as(t.buyer).post(`/loans/${second.id}/accept`).expect(403);
    expect(
      (await as(t.seller).post(`/loans/${second.id}/accept`).expect(200)).body
        .data,
    ).toMatchObject({ status: 'accepted', waitingFor: 'accounts' });
    expect(await kinds(t.accounts)).toContain('loan.terms-agreed');

    // Accounts sends the terms back; CRM's next terms are all that was asked.
    await as(t.crm)
      .post(`/loans/${second.id}/send-back`, { reason: 'Rate is wrong' })
      .expect(403);
    const back = (
      await as(t.accounts)
        .post(`/loans/${second.id}/send-back`, { reason: 'Rate is wrong' })
        .expect(200)
    ).body.data as LoanBody;
    expect(back).toMatchObject({
      status: 'recorded',
      waitingFor: 'crm',
      recommended: null,
      sentBackReason: 'Rate is wrong',
      sentBackBy: { id: user.accounts.id },
    });
    expect((await loan(second.id)).sentBackReason).toBeNull();
    expect(await kinds(t.crm)).toContain('loan.sent-back');
    const full = (
      await as(t.crm)
        .post(`/loans/${second.id}/recommend`, {
          ...terms,
          amount: '30000',
          ratePercent: '9',
        })
        .expect(200)
    ).body.data as LoanBody;
    // All that was asked needs no accepting.
    expect(full).toMatchObject({
      status: 'accepted',
      waitingFor: 'accounts',
      recommended: { amount: '30000.00', full: true },
    });

    const disbursed = (
      await as(t.accounts)
        .post(`/loans/${second.id}/disburse`, {
          paymentReference: ref('LOAN-WEGRO'),
        })
        .expect(200)
    ).body.data as LoanBody;
    expect(disbursed).toMatchObject({
      status: 'active',
      amount: '30000.00',
      ratePercent: '9.00',
      dueOn: terms.dueDate,
      // A year at 9%.
      interest: '2700.00',
      amountDue: '32700.00',
      paymentReference: ref('LOAN-WEGRO'),
      decidedBy: { id: user.accounts.id },
      defaultClaimable: false,
      waitingFor: null,
    });
    // The seller sees the terms and the reference of the money paid to them.
    expect((await loan(second.id)).paymentReference).toBe(ref('LOAN-WEGRO'));
    expect(await kinds(t.seller)).toContain('loan.disbursed');
    expect(await kinds(t.crm)).toContain('loan.disbursed');
    await as(t.accounts)
      .post(`/loans/${second.id}/default`)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOAN_NOT_DUE'));

    // The super admin holds Accounts' power for WeGro.
    const repaid = (
      await as(t.super_admin).post(`/loans/${second.id}/repaid`).expect(200)
    ).body.data as LoanBody;
    expect(repaid).toMatchObject({
      status: 'repaid',
      closedBy: { id: user.super_admin.id },
    });
    expect((await receiptOf(receipt)).purpose).toBe('for_sale');
    expect(await kinds(t.seller)).toContain('loan.repaid');

    // The reference is used once; the seller may withdraw at any step before the money.
    const receipt2 = await m.receipt({ quantity: 1000, purpose: 'new_loan' });
    const third = (await apply(receipt2, WEGRO_LENDER_ID).expect(201)).body
      .data as LoanBody;
    await as(t.operations).post(`/loans/${third.id}/record`).expect(200);
    await as(t.crm)
      .post(`/loans/${third.id}/recommend`, { ...terms, amount: '50000' })
      .expect(200);
    await as(t.accounts)
      .post(`/loans/${third.id}/disburse`, {
        paymentReference: ref('LOAN-WEGRO'),
      })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('PAYMENT_REF_ALREADY_USED'));
    expect(
      (await as(t.seller).post(`/loans/${third.id}/withdraw`).expect(200)).body
        .data.status,
    ).toBe('withdrawn');
    expect(await kinds(t.accounts)).toContain('loan.withdrawn');
  });

  it('keeps WeGro’s office steps to WeGro’s loans, each seeing only WeGro’s', async () => {
    const receipt = await m.receipt({ quantity: 1000, purpose: 'new_loan' });
    const banks = (await apply(receipt, bank).expect(201)).body
      .data as LoanBody;
    expect(banks.waitingFor).toBeNull();
    await as(t.operations).get(`/loans/${banks.id}`).expect(404);
    await as(t.crm)
      .post(`/loans/${banks.id}/recommend`, {
        amount: '100',
        ratePercent: '1',
        dueDate: await day(30),
      })
      .expect(404);
    await as(t.accounts).post(`/loans/${banks.id}/record`).expect(403);
    await as(t.super_admin)
      .post(`/loans/${banks.id}/record`)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOAN_WRONG_STATUS'));
    const listed = (await as(t.crm).get('/loans?tab=waiting').expect(200)).body
      .data as LoanBody[];
    expect(listed.every((l) => l.lender.id === WEGRO_LENDER_ID)).toBe(true);
    await as(t.seller)
      .post(`/loans/${banks.id}/accept`)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOAN_WRONG_STATUS'));
    await as(t.seller).post(`/loans/${banks.id}/withdraw`).expect(200);
  });

  it('hands the whole receipt to the bank once the due date has passed unpaid', async () => {
    const receipt = await m.receipt({ quantity: 2000, purpose: 'new_loan' });
    const applied = (await apply(receipt, bank, '80000').expect(201)).body
      .data as LoanBody;
    const dueDate = await day(30);
    const approved = (
      await as(t.lender)
        .post(`/loans/${applied.id}/approve`, {
          amount: '80000',
          ratePercent: '10',
          dueDate,
          paymentReference: ref('LOAN-BANK'),
        })
        .expect(200)
    ).body.data as LoanBody;
    expect(approved.status).toBe('active');
    await as(t.lender)
      .post(`/loans/${applied.id}/default`)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LOAN_NOT_DUE'));

    await travel(chain.app, 32 * 86_400);
    expect((await loan(applied.id, t.lender)).defaultClaimable).toBe(true);
    const defaulted = (
      await as(t.lender).post(`/loans/${applied.id}/default`).expect(200)
    ).body.data as LoanBody;
    expect(defaulted).toMatchObject({
      status: 'defaulted',
      closedBy: { id: user.lender.id },
      defaultClaimable: false,
    });
    expect(await kinds(t.seller)).toContain('loan.defaulted');
    // The bank holds the crop now; the seller no longer sees the receipt.
    const owner = await db.query(
      'SELECT owner_id FROM warehouse_receipts WHERE id = $1',
      [receipt],
    );
    expect(owner[0].owner_id).toBe(bank);
    await as(t.seller).get(`/warehouse-receipts/${receipt}`).expect(404);
    const lender = (await as(t.lender).get('/lenders/mine').expect(200)).body
      .data as { holdings: { receipts: number; kg: number } };
    expect(lender.holdings.receipts).toBeGreaterThanOrEqual(1);
    expect(lender.holdings.kg).toBeGreaterThanOrEqual(2000);
  });

  it('lists loans by tab, lender, receipt and borrower, each to whom it concerns', async () => {
    const closed = (await as(t.seller).get('/loans?tab=closed').expect(200))
      .body.data as LoanBody[];
    expect(closed.map((l) => l.status)).toEqual(
      expect.arrayContaining(['withdrawn', 'declined', 'repaid', 'defaulted']),
    );
    const wegro = (
      await as(t.accounts)
        .get(`/loans?tab=closed&lenderId=${WEGRO_LENDER_ID}`)
        .expect(200)
    ).body.data as LoanBody[];
    expect(wegro.every((l) => l.lender.id === WEGRO_LENDER_ID)).toBe(true);
    const [one] = closed;
    const byReceipt = (
      await as(t.seller).get(`/loans?receiptId=${one.receipt.id}`).expect(200)
    ).body.data as LoanBody[];
    expect(byReceipt.every((l) => l.receipt.id === one.receipt.id)).toBe(true);
    // Found by the borrower's name; the bank sees only its own loans.
    const words = one.borrower.fullName.split(' ')[0];
    const found = (
      await as(t.accounts)
        .get(`/loans?tab=closed&q=${encodeURIComponent(words)}`)
        .expect(200)
    ).body.data as LoanBody[];
    expect(found.length).toBeGreaterThan(0);
    // A seller finds theirs by the lender's name, or the crop's.
    const byBank = (
      await as(t.seller).get('/loans?tab=closed&q=krishi').expect(200)
    ).body.data as LoanBody[];
    expect(byBank.length).toBeGreaterThan(0);
    expect(byBank.every((l) => l.lender.id === bank)).toBe(true);
    expect(
      (
        await as(t.seller)
          .get(`/loans?tab=closed&q=${encodeURIComponent('no such words')}`)
          .expect(200)
      ).body.data,
    ).toEqual([]);
    const banks = (await as(t.lender).get('/loans?tab=closed').expect(200)).body
      .data as LoanBody[];
    expect(banks.every((l) => l.lender.id === bank)).toBe(true);
    const wegroLoan = closed.find((l) => l.lender.id === WEGRO_LENDER_ID)!;
    await as(t.lender).get(`/loans/${wegroLoan.id}`).expect(404);
    await as(t.buyer).get(`/loans/${wegroLoan.id}`).expect(403);
  });

  it('keeps each loan’s history, and agrees with the ledger', async () => {
    const [any] = (await as(t.seller).get('/loans?tab=closed').expect(200)).body
      .data as LoanBody[];
    await chain.app.get(EventIndexerService).catchUp();
    const history = (
      await as(t.auditor).get(`/audit/history/loan/${any.id}`).expect(200)
    ).body.data as Array<{ event: string }>;
    expect(history[0].event).toBe('LoanApplied');
    expect(
      (await as(t.auditor).get(`/audit/verify/loan/${any.id}`).expect(200)).body
        .data,
    ).toMatchObject({ onLedger: true, mismatches: [] });
    expect(await ledgerDisagreements(chain)).toEqual([]);
  });
});
