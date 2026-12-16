/** Loan Settlement end to end: Accounts settles a seller's WeGro loan with their crop, or hands the receipt back. */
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
  amountOwed: string | null;
  pricePerKg: string | null;
  quantityTaken: number | null;
  worth: string | null;
  stillOwed: string | null;
  takenReceiptId: string | null;
  reason: string | null;
  decidedBy: { id: string };
  decidedAt: string | null;
}

interface ReceiptSettlementBody {
  receipt: { id: string; kg: number };
  seller: { id: string } | null;
  settleable: boolean;
  guide: { pricePerKg: string; basis: string } | null;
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

  const view = async (receiptId: string, token = t.accounts) =>
    (await as(token).get(`/loan-settlements/receipt/${receiptId}`).expect(200))
      .body.data as ReceiptSettlementBody;

  const settle = (
    receiptId: string,
    amountOwed: string,
    pricePerKg = '30',
    token = t.accounts,
  ) =>
    as(token).post('/loan-settlements', {
      receiptId,
      loanReference: `WG-LN-${RUN}-${receiptId.slice(2, 8)}`,
      amountOwed,
      pricePerKg,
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

  it('settles a WeGro loan with the whole units it needs; the rest is For Sale again', async () => {
    const receipt = await m.receipt({
      quantity: 1000,
      purpose: 'loan_settlement',
    });
    // Waiting for Accounts, with the market's price as a guide.
    const waiting = (
      await as(t.accounts).get('/loan-settlements/waiting').expect(200)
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
    const before = await view(receipt);
    expect(before).toMatchObject({
      receipt: { id: receipt, kg: 1000 },
      seller: { id: user.seller.id },
      settleable: true,
      guide: { pricePerKg: '30.00', basis: 'reference' },
      settlements: [],
    });
    // The seller sees their receipt, without the guide.
    expect((await view(receipt, t.seller)).guide).toBeNull();
    // Only Accounts (and the super admin) settle; buyers see nothing.
    await as(t.buyer).get(`/loan-settlements/receipt/${receipt}`).expect(403);
    await settle(receipt, '10000', '30', t.admin).expect(403);
    await settle(receipt, '10000', '30', t.seller).expect(403);
    await settle(receipt, '0', '30').expect(400);

    // 10,000 taka at 3,000 a unit: 4 units, 400 kg.
    const done = (await settle(receipt, '10000').expect(201)).body
      .data as SettlementBody;
    expect(done).toMatchObject({
      status: 'settled',
      receipt: { id: receipt, kg: 600 },
      seller: { id: user.seller.id },
      loanReference: expect.stringMatching(/^WG-LN-/),
      amountOwed: '10000.00',
      pricePerKg: '30.00',
      quantityTaken: 400,
      worth: '12000.00',
      stillOwed: '0.00',
      decidedBy: { id: user.accounts.id },
      decidedAt: expect.any(String),
    });
    expect(done.takenReceiptId).not.toBe(receipt);
    expect(await held(receipt)).toMatchObject({
      owner_id: user.seller.id,
      purpose: 'for_sale',
      quantity: 600,
    });
    expect(await held(done.takenReceiptId!)).toMatchObject({
      owner_id: WEGRO_LENDER_ID,
      purpose: 'loan_settlement',
      quantity: 400,
    });
    // Settled once: the crop left is For Sale, not for settling.
    await settle(receipt, '10000')
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_RECEIPT_NOT_READY'));
    await settle(done.takenReceiptId!, '10000')
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_RECEIPT_NOT_READY'));
    await settle(`0x${'ab'.repeat(32)}`, '10000')
      .expect(404)
      .expect((r) => expect(r.body.code).toBe('RECEIPT_NOT_FOUND'));

    // The seller is told and sees it; auditors see no loan reference.
    expect(await kinds(t.seller)).toContain('loan.settled');
    expect(await kinds(t.accounts)).not.toContain('loan.settled');
    expect(
      (await as(t.seller).get(`/loan-settlements/${done.id}`).expect(200)).body
        .data.loanReference,
    ).toBe(done.loanReference);
    expect(
      (await as(t.auditor).get(`/loan-settlements/${done.id}`).expect(200)).body
        .data.loanReference,
    ).toBeNull();
    await as(t.buyer).get(`/loan-settlements/${done.id}`).expect(403);
    await as(t.accounts)
      .get('/loan-settlements/00000000-0000-4000-8000-0000000000ff')
      .expect(404)
      .expect((r) => expect(r.body.code).toBe('SETTLEMENT_NOT_FOUND'));
    const after = await view(receipt);
    expect(after.settleable).toBe(false);
    expect(after.guide).toBeNull();
    expect(after.settlements.map((s) => s.id)).toEqual([done.id]);
    // WeGro's part shows what it was taken by, without a seller.
    const taken = await view(done.takenReceiptId!);
    expect(taken.seller).toBeNull();
    expect(taken.settlements.map((s) => s.id)).toEqual([done.id]);

    // Listed as settled, found by the crop's name; no longer waiting.
    const word = done.receipt.product.name.split(/[ ,]+/)[0]!;
    const settled = (
      await as(t.accounts)
        .get(`/loan-settlements?tab=settled&q=${encodeURIComponent(word)}`)
        .expect(200)
    ).body.data as SettlementBody[];
    expect(settled.map((s) => s.id)).toContain(done.id);
    expect(
      (
        await as(t.accounts)
          .get('/loan-settlements?tab=settled&q=nothingsuch')
          .expect(200)
      ).body.data,
    ).toEqual([]);
    const left = (
      await as(t.accounts)
        .get('/loan-settlements/waiting?limit=100')
        .expect(200)
    ).body.data as Array<{ receipt: { id: string } }>;
    expect(left.map((w) => w.receipt.id)).not.toContain(receipt);
  });

  it('takes all of crop worth less than the loan, and records what is still owed', async () => {
    const receipt = await m.receipt({
      quantity: 500,
      purpose: 'loan_settlement',
    });
    // The super admin holds Accounts' power.
    const done = (
      await settle(receipt, '20000', '30', t.super_admin).expect(201)
    ).body.data as SettlementBody;
    expect(done).toMatchObject({
      quantityTaken: 500,
      worth: '15000.00',
      stillOwed: '5000.00',
      takenReceiptId: receipt,
    });
    expect(await held(receipt)).toMatchObject({
      owner_id: WEGRO_LENDER_ID,
      purpose: 'loan_settlement',
    });
    // The seller still sees what their receipt went to.
    const mine = await view(receipt, t.seller);
    expect(mine).toMatchObject({ seller: null, settleable: false });
    expect(mine.settlements[0]).toMatchObject({ stillOwed: '5000.00' });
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
      as(t.accounts).post('/loan-settlements/return', {
        receiptId: id,
        reason,
      });
    await back('no').expect(400);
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
      await as(t.accounts).get('/loan-settlements?tab=returned').expect(200)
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
      await as(t.accounts).get('/loan-settlements?tab=settled').expect(200)
    ).body.data as SettlementBody[];
    for (const s of [returned, settled[0]!]) {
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
});
