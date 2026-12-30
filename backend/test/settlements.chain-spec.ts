/**
 * Loan Settlement end to end: Output and the seller agree a price, Output
 * confirms and WeGro takes the crop the loan and its commission need;
 * Accounts pays the seller what is over. Or Output hands the receipt back.
 */
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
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
import { market } from './support/market';

const RUN = randomBytes(4).toString('hex').toUpperCase();

interface SettlementBody {
  id: string;
  status: string;
  receipt: { id: string; kg: number; product: { code: string; name: string } };
  seller: { id: string };
  loanReference: string | null;
  loanId: string | null;
  amountOwed: string | null;
  pricePerKg: string | null;
  quantityTaken: number | null;
  worth: string | null;
  commissionBps: number | null;
  commission: string | null;
  stillOwed: string | null;
  extra: string | null;
  steps: Array<{ step: string; side: string; pricePerKg: string | null }>;
  payout: { status: string; finalPayable: string } | null;
  takenReceiptId: string | null;
  reason: string | null;
  decidedBy: { id: string };
  confirmedBy: { id: string } | null;
  decidedAt: string | null;
}

interface ReceiptSettlementBody {
  receipt: { id: string; kg: number };
  seller: { id: string } | null;
  settleable: boolean;
  commissionBps: number;
  guide: { pricePerKg: string; basis: string } | null;
  loans: Array<{ id: string; amountOwed: string; partlySettled: boolean }>;
  settlements: SettlementBody[];
}

describe('Loan settlements (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let m: ReturnType<typeof market>;

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      http.put(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    delete: (path: string) =>
      http.delete(`/api${path}`).auth(token, { type: 'bearer' }),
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

  const held = async (id: string) => {
    const [r] = (await db.query(
      `SELECT owner_id, purpose, quantity::int AS quantity FROM warehouse_receipts WHERE id = $1`,
      [id],
    )) as Array<{ owner_id: string; purpose: string; quantity: number }>;
    return r!;
  };

  const view = async (receiptId: string, token = t.output) =>
    (await as(token).get(`/loan-settlements/receipt/${receiptId}`).expect(200))
      .body.data as ReceiptSettlementBody;

  /** Output's terms for a receipt, on an outside loan unless `extra` names one. */
  const offer = (
    receiptId: string,
    amountOwed: string,
    pricePerKg = '30',
    token = t.output,
    extra: object = { loanReference: `WG-LN-${RUN}-${receiptId.slice(2, 8)}` },
  ) =>
    as(token).post('/loan-settlements/offer', {
      receiptId,
      amountOwed,
      pricePerKg,
      ...extra,
    });

  /** Offered, accepted by the seller and confirmed by Output. */
  const settle = async (
    receiptId: string,
    amountOwed: string,
    pricePerKg = '30',
    extra?: object,
  ) => {
    const { id } = (
      await offer(receiptId, amountOwed, pricePerKg, t.output, extra).expect(
        201,
      )
    ).body.data as SettlementBody;
    await as(t.seller).post(`/loan-settlements/${id}/accept`).expect(200);
    return (
      await as(t.output).post(`/loan-settlements/${id}/confirm`).expect(200)
    ).body.data as SettlementBody;
  };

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
      Role.OUTPUT,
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
  }, 120_000);

  afterAll(async () => {
    await chain?.close();
  });

  it('agrees a price with the seller, takes the whole units the loan and commission need, and pays out what is over', async () => {
    const receipt = await m.receipt({
      quantity: 1000,
      purpose: 'loan_settlement',
    });
    // Waiting for Output, with the market's price as a guide.
    const waiting = (
      await as(t.output).get('/loan-settlements/waiting').expect(200)
    ).body.data as Array<{ receipt: { id: string }; seller: { id: string } }>;
    expect(waiting.find((w) => w.receipt.id === receipt)).toMatchObject({
      seller: { id: user.seller.id },
    });
    // No price yet: no guide. With the product's reference price, that one.
    expect((await view(receipt)).guide).toBeNull();
    await as(t.admin)
      .put(`/products/${await m.product('MAIZE')}/opening-price`, {
        price: '30',
      })
      .expect(200);
    expect(await view(receipt)).toMatchObject({
      receipt: { id: receipt, kg: 1000 },
      seller: { id: user.seller.id },
      settleable: true,
      commissionBps: 100,
      guide: { pricePerKg: '30.00', basis: 'reference' },
      settlements: [],
    });
    // The seller sees their receipt, without the guide.
    expect((await view(receipt, t.seller)).guide).toBeNull();
    // Only Output (and the super admin) offers; buyers see nothing.
    await as(t.buyer).get(`/loan-settlements/receipt/${receipt}`).expect(403);
    for (const token of [t.accounts, t.admin, t.seller]) {
      await offer(receipt, '10000', '30', token).expect(403);
    }
    await offer(receipt, '0').expect(400);

    // Output offers 30 a kg: the seller sees what it would mean at 1%.
    const offered = (await offer(receipt, '10000').expect(201)).body
      .data as SettlementBody;
    expect(offered).toMatchObject({
      status: 'offered',
      loanReference: expect.stringMatching(/^WG-LN-/),
      amountOwed: '10000.00',
      pricePerKg: '30.00',
      quantityTaken: 400,
      worth: '12000.00',
      commissionBps: 100,
      commission: '120.00',
      extra: '1880.00',
      decidedBy: { id: user.output.id },
    });
    expect(await kinds(t.seller)).toContain('loan.settlement-offered');
    // One being agreed per receipt.
    await offer(receipt, '10000')
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_WRONG_STEP'));
    expect((await view(receipt)).settleable).toBe(false);

    // The seller asks 33; only higher than the offer.
    const id = offered.id;
    await as(t.seller)
      .post(`/loan-settlements/${id}/counter`, { pricePerKg: '30' })
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_PRICE_NOT_HIGHER'));
    await as(t.output)
      .post(`/loan-settlements/${id}/counter`, { pricePerKg: '33' })
      .expect(403);
    await as(t.seller)
      .post(`/loan-settlements/${id}/counter`, { pricePerKg: '33' })
      .expect(200);
    expect(await kinds(t.output)).toContain('loan.settlement-countered');
    // Waiting for Output: the seller can't accept their own price.
    await as(t.seller)
      .post(`/loan-settlements/${id}/accept`)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_WRONG_STEP'));
    // Output answers with 32; the guide and loans are offered again.
    expect((await view(receipt)).guide).not.toBeNull();
    expect(
      (
        (await offer(receipt, '10000', '32').expect(201)).body
          .data as SettlementBody
      ).id,
    ).toBe(id);
    // The seller accepts; Output hears and confirms.
    await as(t.seller).post(`/loan-settlements/${id}/accept`).expect(200);
    expect(await kinds(t.output)).toContain('loan.settlement-agreed');
    await as(t.seller).post(`/loan-settlements/${id}/confirm`).expect(403);
    await as(t.seller)
      .post(`/loan-settlements/${id}/reject`)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_WRONG_STEP'));
    const done = (
      await as(t.output).post(`/loan-settlements/${id}/confirm`).expect(200)
    ).body.data as SettlementBody;
    // 10,000 at 32 a kg less 1%: 4 units (12,800 less 128), 2,672 over.
    expect(done).toMatchObject({
      status: 'settled',
      receipt: { id: receipt, kg: 600 },
      pricePerKg: '32.00',
      quantityTaken: 400,
      worth: '12800.00',
      commission: '128.00',
      stillOwed: '0.00',
      extra: '2672.00',
      confirmedBy: { id: user.output.id },
      decidedAt: expect.any(String),
      payout: { status: 'to_pay', finalPayable: '2672.00' },
    });
    expect(done.steps.map((s) => [s.step, s.side, s.pricePerKg])).toEqual([
      ['offered', 'output', '30.00'],
      ['countered', 'seller', '33.00'],
      ['offered', 'output', '32.00'],
      ['agreed', 'seller', '32.00'],
    ]);
    expect(done.takenReceiptId).not.toBe(receipt);
    expect(await held(receipt)).toMatchObject({
      owner_id: user.seller.id,
      purpose: 'for_sale',
      quantity: 600,
    });
    expect(await held(done.takenReceiptId!)).toMatchObject({
      owner_id: WEGRO_LENDER_ID,
      purpose: 'for_sale',
      quantity: 400,
    });
    // Settled once: the crop left is For Sale, not for settling.
    await offer(receipt, '10000')
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_RECEIPT_NOT_READY'));
    await offer(`0x${'ab'.repeat(32)}`, '10000')
      .expect(404)
      .expect((r) => expect(r.body.code).toBe('RECEIPT_NOT_FOUND'));

    // The seller is told and sees it; auditors see no loan reference.
    expect(await kinds(t.seller)).toContain('loan.settled');
    expect(
      (await as(t.seller).get(`/loan-settlements/${id}`).expect(200)).body.data
        .loanReference,
    ).toBe(done.loanReference);
    expect(
      (await as(t.auditor).get(`/loan-settlements/${id}`).expect(200)).body.data
        .loanReference,
    ).toBeNull();
    await as(t.buyer).get(`/loan-settlements/${id}`).expect(403);
    await as(t.output)
      .get('/loan-settlements/00000000-0000-4000-8000-0000000000ff')
      .expect(404)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_NOT_FOUND'));
    // WeGro's part shows what it was taken by, without a seller.
    const taken = await view(done.takenReceiptId!);
    expect(taken.seller).toBeNull();
    expect(taken.settlements.map((s) => s.id)).toEqual([id]);

    // Listed as settled, found by the crop's name; no longer waiting.
    const word = done.receipt.product.name.split(/[ ,]+/)[0]!;
    const settled = (
      await as(t.output)
        .get(`/loan-settlements?tab=settled&q=${encodeURIComponent(word)}`)
        .expect(200)
    ).body.data as SettlementBody[];
    expect(settled.map((s) => s.id)).toContain(id);
    expect(
      (
        await as(t.output)
          .get('/loan-settlements?tab=settled&q=nothingsuch')
          .expect(200)
      ).body.data,
    ).toEqual([]);
    const left = (
      await as(t.output).get('/loan-settlements/waiting?limit=100').expect(200)
    ).body.data as Array<{ receipt: { id: string } }>;
    expect(left.map((w) => w.receipt.id)).not.toContain(receipt);

    // Accounts pays what is over, apart from trades' payouts.
    const payout = async (token = t.accounts) =>
      (await as(token).get(`/settlement-payouts/${id}`).expect(200)).body
        .data as {
        finalPayable: string;
        status: string;
        bankAccount: object | null;
      };
    expect(
      (
        (await as(t.accounts).get('/settlement-payouts').expect(200)).body
          .data as Array<{ settlementId: string }>
      ).map((p) => p.settlementId),
    ).toContain(id);
    expect(await payout(t.seller)).toMatchObject({
      finalPayable: '2672.00',
      bankAccount: null,
    });
    await as(t.output).get(`/settlement-payouts/${id}`).expect(403);
    await as(t.accounts)
      .post(`/settlement-payouts/${id}/pay`, {
        paymentReference: `SP-${RUN}-0`,
      })
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('SELLER_NO_BANK_ACCOUNT'));
    await as(t.seller)
      .put('/me/bank-account', {
        holderName: 'Demo Seller',
        accountNumber: '1234567890123',
        routingNumber: '200100405',
      })
      .expect(200);
    await as(t.admin)
      .post(`/participants/${user.seller.id}/bank-account/verify`)
      .expect(200);
    // A cost put on by mistake comes off again.
    const wrong = (
      await as(t.accounts)
        .post(`/settlement-payouts/${id}/costs`, {
          description: 'Entered twice',
          amount: '10',
        })
        .expect(201)
    ).body.data as { costs: { id: string }[]; finalPayable: string };
    expect(wrong.finalPayable).toBe('2662.00');
    const removed = (
      await as(t.accounts)
        .delete(`/settlement-payouts/${id}/costs/${wrong.costs[0]!.id}`)
        .expect(200)
    ).body.data as { costs: unknown[]; finalPayable: string };
    expect(removed.costs).toEqual([]);
    expect(removed.finalPayable).toBe('2672.00');
    await as(t.accounts)
      .post(`/settlement-payouts/${id}/costs`, {
        description: 'Bags and loading',
        amount: '72',
      })
      .expect(201);
    expect(await kinds(t.seller)).toContain('loan.settlement-cost-added');
    const paid = (
      await as(t.accounts)
        .post(`/settlement-payouts/${id}/pay`, {
          paymentReference: `SP-${RUN}-1`,
        })
        .expect(200)
    ).body.data as { finalPayable: string; status: string };
    expect(paid).toMatchObject({ status: 'paid', finalPayable: '2600.00' });
    expect(await kinds(t.seller)).toContain('loan.settlement-paid-out');
    await as(t.accounts)
      .post(`/settlement-payouts/${id}/pay`, {
        paymentReference: `SP-${RUN}-2`,
      })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('PAYOUT_ALREADY_PAID'));
    expect(
      (
        (await as(t.accounts).get('/settlement-payouts?tab=paid').expect(200))
          .body.data as Array<{ settlementId: string }>
      ).map((p) => p.settlementId),
    ).toContain(id);
    // Not among trades' payouts.
    expect(
      JSON.stringify(
        (await as(t.accounts).get('/payouts?tab=paid').expect(200)).body.data,
      ),
    ).not.toContain(id);
  });

  it('hands the receipt back when the seller turns the terms down', async () => {
    const receipt = await m.receipt({
      quantity: 300,
      purpose: 'loan_settlement',
    });
    const { id } = (await offer(receipt, '5000').expect(201)).body
      .data as SettlementBody;
    await as(t.seller)
      .post(`/loan-settlements/${id}/counter`, { pricePerKg: '40' })
      .expect(200);
    const turned = (
      await as(t.seller).post(`/loan-settlements/${id}/reject`).expect(200)
    ).body.data as SettlementBody;
    expect(turned).toMatchObject({ status: 'rejected', pricePerKg: '40.00' });
    expect(await kinds(t.output)).toContain('loan.settlement-rejected');
    expect((await held(receipt)).purpose).toBe('not_chosen');
    expect(
      (
        (await as(t.output).get('/loan-settlements?tab=returned').expect(200))
          .body.data as SettlementBody[]
      ).map((s) => s.id),
    ).toContain(id);
    await chain.app.get(EventIndexerService).catchUp();
    expect(
      (await as(t.auditor).get(`/audit/verify/settlement/${id}`).expect(200))
        .body.data,
    ).toMatchObject({ onLedger: true, mismatches: [] });
  });

  it('takes all of crop worth less than the loan, and records what is still owed', async () => {
    const receipt = await m.receipt({
      quantity: 500,
      purpose: 'loan_settlement',
    });
    // The super admin holds Output's power.
    const { id } = (
      await offer(receipt, '20000', '30', t.super_admin).expect(201)
    ).body.data as SettlementBody;
    await as(t.seller).post(`/loan-settlements/${id}/accept`).expect(200);
    const done = (
      await as(t.super_admin)
        .post(`/loan-settlements/${id}/confirm`)
        .expect(200)
    ).body.data as SettlementBody;
    // 15,000 less 150 commission: 5,150 still owed, nothing over.
    expect(done).toMatchObject({
      quantityTaken: 500,
      worth: '15000.00',
      commission: '150.00',
      stillOwed: '5150.00',
      extra: '0.00',
      payout: null,
      takenReceiptId: receipt,
    });
    expect(await held(receipt)).toMatchObject({
      owner_id: WEGRO_LENDER_ID,
      purpose: 'for_sale',
    });
    // The seller still sees what their receipt went to.
    const mine = await view(receipt, t.seller);
    expect(mine).toMatchObject({ seller: null, settleable: false });
    expect(mine.settlements[0]).toMatchObject({ stillOwed: '5150.00' });
    // Nothing over: nothing for Accounts to pay.
    await as(t.accounts)
      .get(`/settlement-payouts/${done.id}`)
      .expect(404)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_NO_PAYOUT'));
    // Not theirs any more for others: a buyer finds nothing.
    await as(t.buyer).get(`/loan-settlements/${done.id}`).expect(403);
  });

  it('returns a receipt to a seller who owes WeGro nothing, to choose again', async () => {
    const receipt = await m.receipt({
      quantity: 300,
      purpose: 'loan_settlement',
    });
    const forSale = await m.receipt({ quantity: 300 });
    const back = (reason: string, id = receipt) =>
      as(t.output).post('/loan-settlements/return', {
        receiptId: id,
        reason,
      });
    await back('no').expect(400);
    await as(t.accounts)
      .post('/loan-settlements/return', {
        receiptId: receipt,
        reason: 'Owes nothing',
      })
      .expect(403);
    await back('No WeGro loan', forSale)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_RECEIPT_NOT_READY'));
    const returned = (await back('No WeGro loan in this name').expect(201)).body
      .data as SettlementBody;
    expect(returned).toMatchObject({
      status: 'returned',
      reason: 'No WeGro loan in this name',
      loanReference: null,
      amountOwed: null,
      quantityTaken: null,
      takenReceiptId: null,
    });
    expect((await held(receipt)).purpose).toBe('not_chosen');
    expect(await kinds(t.seller)).toContain('loan.settlement-returned');
    const list = (
      await as(t.output).get('/loan-settlements?tab=returned').expect(200)
    ).body.data as SettlementBody[];
    expect(list.map((s) => s.id)).toContain(returned.id);
    // The seller chooses again.
    await as(t.seller)
      .post(`/warehouse-receipts/${receipt}/purpose`, { purpose: 'for_sale' })
      .expect(200);

    // Its history, and the ledger agrees with every record.
    await chain.app.get(EventIndexerService).catchUp();
    const history = (
      await as(t.auditor)
        .get(`/audit/history/settlement/${returned.id}`)
        .expect(200)
    ).body.data as Array<{ event: string }>;
    expect(history.map((h) => h.event)).toEqual(['SettlementReturned']);
    const settled = (
      await as(t.output).get('/loan-settlements?tab=settled').expect(200)
    ).body.data as SettlementBody[];
    // The first one's whole history: offers, answers, confirming, paying out.
    const first = settled.find((s) => s.payout?.status === 'paid')!;
    expect(
      (
        (
          await as(t.auditor)
            .get(`/audit/history/settlement/${first.id}`)
            .expect(200)
        ).body.data as Array<{ event: string }>
      ).map((h) => h.event),
    ).toEqual(
      expect.arrayContaining([
        'SettlementOffered',
        'SettlementCountered',
        'SettlementAgreed',
        'LoanSettled',
        'SettlementCommission',
        'SettlementPaidOut',
      ]),
    );
    for (const s of [returned, ...settled]) {
      expect(
        (
          await as(t.auditor)
            .get(`/audit/verify/settlement/${s.id}`)
            .expect(200)
        ).body.data,
      ).toMatchObject({ onLedger: true, mismatches: [] });
    }
    expect(await ledgerDisagreements(chain)).toEqual([]);
  });

  it('pays a running WeGro loan on the exchange: in part, then the rest, which closes it', async () => {
    // The seller's WeGro loan of 10,000 taka against 500 kg.
    const pledged = await m.receipt({ quantity: 500, purpose: 'new_loan' });
    const loan = (
      await as(t.seller)
        .post('/loans', {
          receiptId: pledged,
          lenderId: WEGRO_LENDER_ID,
          amount: '10000',
          termMonths: 6,
          note: 'For the next planting',
        })
        .expect(201)
    ).body.data as { id: string };
    // Recorded and its terms set (the super admin holds Operations' and
    // CRM's powers), then disbursed by Accounts.
    await as(t.super_admin).post(`/loans/${loan.id}/record`).expect(200);
    await as(t.super_admin)
      .post(`/loans/${loan.id}/recommend`, {
        amount: '10000',
        ratePercent: '12',
        dueDate: await day(180),
      })
      .expect(200);
    await as(t.accounts)
      .post(`/loans/${loan.id}/disburse`, {
        paymentReference: `WG-PAY-${RUN}-${pledged.slice(2, 8)}`,
      })
      .expect(200);

    // 300 kg at 30 taka is worth 9,000, 8,910 after 1%: all taken, the loan keeps running.
    const first = await m.receipt({
      quantity: 300,
      purpose: 'loan_settlement',
    });
    const offered = await view(first);
    expect(offered.loans).toEqual([
      expect.objectContaining({ id: loan.id, partlySettled: false }),
    ]);
    // Output opens the WeGro loan it settles.
    await as(t.output).get(`/loans/${loan.id}`).expect(200);
    await offer(first, '10000', '30', t.output, {
      loanId: loan.id,
      loanReference: 'WG-LN-BOTH',
    })
      .expect(400)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_ONE_LOAN'));
    const part = await settle(first, '10000', '30', { loanId: loan.id });
    expect(part).toMatchObject({
      loanId: loan.id,
      loanReference: null,
      quantityTaken: 300,
      stillOwed: '1090.00',
    });
    const running = async () =>
      (await as(t.accounts).get(`/loans/${loan.id}`).expect(200)).body.data as {
        status: string;
        closedBy: { id: string } | null;
      };
    expect((await running()).status).toBe('active');
    expect(await held(pledged)).toMatchObject({ purpose: 'new_loan' });

    // The next receipt is offered what is left, and pays it: the loan closes.
    const second = await m.receipt({
      quantity: 200,
      purpose: 'loan_settlement',
    });
    expect((await view(second)).loans[0]).toMatchObject({
      amountOwed: '1090.00',
      partlySettled: true,
    });
    // 1,090 at 2,970 a unit after 1%: one unit, 1,880 over.
    const rest = await settle(second, '1090', '30', { loanId: loan.id });
    expect(rest).toMatchObject({
      quantityTaken: 100,
      stillOwed: '0.00',
      extra: '1880.00',
    });
    expect(await running()).toMatchObject({
      status: 'repaid',
      closedBy: { id: user.output.id },
    });
    expect(await held(pledged)).toMatchObject({
      owner_id: user.seller.id,
      purpose: 'for_sale',
    });
    // Closed, it is offered no more and can't be paid again.
    const third = await m.receipt({
      quantity: 200,
      purpose: 'loan_settlement',
    });
    expect((await view(third)).loans).toEqual([]);
    await offer(third, '1000', '30', t.output, { loanId: loan.id })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_LOAN_NOT_RUNNING'));

    // The ledger agrees with the settlements and the loan.
    await chain.app.get(EventIndexerService).catchUp();
    for (const path of [
      `settlement/${part.id}`,
      `settlement/${rest.id}`,
      `loan/${loan.id}`,
    ]) {
      expect(
        (await as(t.auditor).get(`/audit/verify/${path}`).expect(200)).body
          .data,
      ).toMatchObject({ onLedger: true, mismatches: [] });
    }
    expect(await ledgerDisagreements(chain)).toEqual([]);
  });
});
