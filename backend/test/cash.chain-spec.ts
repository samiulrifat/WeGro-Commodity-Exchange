/** Paying money in end to end: proof, two Accounts people, the balance. */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ContractsRegistry } from '../src/blockchain/contracts.registry';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
import { uuidToBytes32 } from '../src/blockchain/utils/ids';
import { User } from '../src/modules/users/entities/user.entity';
import { Role } from '../src/modules/users/roles';
import {
  type ChainApp,
  demoToken,
  ledgerDisagreements,
  startChainApp,
  waitForDemoAccounts,
} from './support/chain-app';

// Bank references are used once, across runs too: make them unique.
const RUN = randomBytes(4).toString('hex').toUpperCase();
const ref = (name: string) => `${name}-${RUN}`;

/** A minimal JPEG (structure only). */
function jpeg(label: string): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x07]),
    Buffer.from('JFIF\0', 'latin1'),
    Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02]),
    Buffer.from(label, 'latin1'),
    Buffer.from([0xff, 0xd9]),
  ]);
}

const today = () =>
  new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);

describe('Cash accounts (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let balanceAccount: string;
  let dealAccount: string;
  const cash = () => chain.app.get(ContractsRegistry).get('CashLedger');

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      http.put(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });

  /** A pay-in: the fields as a multipart form with a slip photo. */
  const payIn = (fields: Record<string, string>, token = t.buyer) => {
    let req = http.post('/api/pay-ins').auth(token, { type: 'bearer' });
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return req.attach('files', jpeg(`slip-${randomInt(1e9)}`), 'slip.jpg');
  };
  const cashDeposit = (amount: string, token = t.buyer) =>
    payIn(
      {
        paymentAccountId: balanceAccount,
        amount,
        transferredOn: today(),
        method: 'cash',
        reference: 'Counter slip 12',
      },
      token,
    );
  const balance = async (token = t.buyer) =>
    (await as(token).get('/me/balance').expect(200)).body.data as {
      available: string;
      locked: string;
      awaiting: string;
    };

  beforeAll(async () => {
    chain = await startChainApp({ DEMO_MODE: 'true' });
    http = request(chain.app.getHttpServer());
    db = chain.app.get(DataSource);
    await waitForDemoAccounts(chain);
    for (const r of [
      Role.ACCOUNTS,
      Role.SUPER_ADMIN,
      Role.ADMIN,
      Role.AUDITOR,
      Role.BUYER,
      Role.SELLER,
      Role.WAREHOUSE,
    ]) {
      t[r] = await demoToken(http, r);
      user[r] = await db
        .getRepository(User)
        .findOneByOrFail({ role: r, isDemo: true });
    }
    const account = async (holdsBalances: boolean) =>
      (
        await as(t.accounts)
          .post('/payment-accounts', {
            routingNumber: '200100405',
            accountName: 'EXCHANGE TRADERS ACCOUNT',
            accountNumber: String(randomInt(1e9, 1e10)),
            holdsBalances,
          })
          .expect(201)
      ).body.data.id as string;
    balanceAccount = await account(true);
    dealAccount = await account(false);
  });

  afterAll(async () => {
    await chain?.close();
  });

  describe('balance accounts', () => {
    it('lists the accounts for pay-ins apart from those for deal payments', async () => {
      const ids = async (use: string) =>
        (
          (await as(t.buyer).get(`/payment-accounts?for=${use}`).expect(200))
            .body.data as Array<{ id: string; holdsBalances: boolean }>
        ).map((a) => a.id);
      expect(await ids('balances')).toContain(balanceAccount);
      expect(await ids('balances')).not.toContain(dealAccount);
      expect(await ids('deals')).toContain(dealAccount);
      expect(await ids('deals')).not.toContain(balanceAccount);
    });
  });

  describe('paying in', () => {
    it('credits the balance once one Accounts person records it and another approves', async () => {
      const before = await balance();
      const sent = await payIn({
        paymentAccountId: balanceAccount,
        amount: '5000',
        transferredOn: today(),
        method: 'bank_deposit',
        routingNumber: '200100405',
        reference: 'TRX 77',
        note: 'For maize',
      }).expect(201);
      const id = sent.body.data.id as string;
      expect(sent.body.data).toMatchObject({
        status: 'submitted',
        amount: '5000.00',
        bankName: 'SONALI BANK LTD.',
        reference: 'TRX 77',
        trader: { id: user.buyer.id },
        paymentAccount: { id: balanceAccount, holdsBalances: true },
        statementReference: null,
      });
      expect(sent.body.data.files).toHaveLength(1);
      expect(await balance()).toMatchObject({
        available: before.available,
        awaiting: (Number(before.awaiting) + 5000).toFixed(2),
      });
      // The trader sees their file; another trader does not.
      const file = sent.body.data.files[0].url as string;
      await http
        .get(file)
        .auth(t.buyer, { type: 'bearer' })
        .expect(200)
        .expect('content-type', 'image/jpeg');
      await http.get(file).auth(t.seller, { type: 'bearer' }).expect(404);
      await as(t.seller).get(`/pay-ins/${id}`).expect(404);

      // Accounts records what the statement shows: a little less here.
      await as(t.buyer)
        .post(`/pay-ins/${id}/record`, {
          statementReference: ref('STMT-1'),
          amount: '4990',
        })
        .expect(403);
      const recorded = await as(t.accounts)
        .post(`/pay-ins/${id}/record`, {
          statementReference: ref('STMT-1'),
          amount: '4990',
        })
        .expect(200);
      expect(recorded.body.data).toMatchObject({
        status: 'recorded',
        creditedAmount: '4990.00',
        statementReference: ref('STMT-1').toUpperCase(),
        recordedBy: { id: user.accounts.id },
      });
      const onLedger = await cash().getDeposit(uuidToBytes32(id));
      expect(onLedger.amount).toBe(499_000n);
      expect(onLedger.participantId).toBe(uuidToBytes32(user.buyer.id));
      // The trader never sees the statement's reference.
      expect(
        (await as(t.buyer).get(`/pay-ins/${id}`).expect(200)).body.data
          .statementReference,
      ).toBeNull();

      // Not by the one who recorded it.
      const same = await as(t.accounts)
        .post(`/pay-ins/${id}/approve`)
        .expect(403);
      expect(same.body.code).toBe('SAME_ACCOUNTS_PERSON');
      const approved = await as(t.super_admin)
        .post(`/pay-ins/${id}/approve`)
        .expect(200);
      expect(approved.body.data).toMatchObject({ status: 'approved' });
      expect(await balance()).toMatchObject({
        available: (Number(before.available) + 4990).toFixed(2),
        awaiting: before.awaiting,
      });
      const onChain = await cash().balanceOf(uuidToBytes32(user.buyer.id));
      expect(onChain.available).toBe(
        BigInt(Math.round(Number(before.available) * 100)) + 499_000n,
      );
      const again = await as(t.accounts)
        .post(`/pay-ins/${id}/approve`)
        .expect(409);
      expect(again.body.code).toBe('PAY_IN_WRONG_STATUS');
    });

    it('rejects a pay-in before it is recorded, or after, freeing its reference', async () => {
      const first = (await cashDeposit('300').expect(201)).body.data.id;
      const no = await as(t.accounts)
        .post(`/pay-ins/${first}/reject`, { reason: 'No such deposit' })
        .expect(200);
      expect(no.body.data).toMatchObject({
        status: 'rejected',
        rejectionReason: 'No such deposit',
        decidedBy: { id: user.accounts.id },
      });
      await as(t.accounts)
        .post(`/pay-ins/${first}/record`, {
          statementReference: ref('X'),
          amount: '300',
        })
        .expect(409);

      const second = (await cashDeposit('400').expect(201)).body.data.id;
      await as(t.accounts)
        .post(`/pay-ins/${second}/record`, {
          statementReference: ref('STMT-2'),
          amount: '400',
        })
        .expect(200);
      const rejected = await as(t.super_admin)
        .post(`/pay-ins/${second}/reject`, { reason: 'Credited to another' })
        .expect(200);
      expect(rejected.body.data).toMatchObject({
        status: 'rejected',
        rejectionReason: 'Credited to another',
      });
      expect(
        Number((await cash().getDeposit(uuidToBytes32(second))).status),
      ).toBe(3);
      await as(t.accounts)
        .post(`/pay-ins/${second}/reject`, { reason: 'again' })
        .expect(409);
      // Its reference may be recorded again, rightly this time (by the
      // super admin: Accounts is then asked to approve it).
      const third = (await cashDeposit('400').expect(201)).body.data.id;
      await as(t.super_admin)
        .post(`/pay-ins/${third}/record`, {
          statementReference: ref('STMT-2'),
          amount: '400',
        })
        .expect(200);
      // A reference recorded once is refused for another.
      const fourth = (await cashDeposit('10').expect(201)).body.data.id;
      const dup = await as(t.accounts)
        .post(`/pay-ins/${fourth}/record`, {
          statementReference: ref('STMT-2'),
          amount: '10',
        })
        .expect(409);
      expect(dup.body.code).toBe('PAYMENT_REF_ALREADY_USED');
    });

    it('refuses pay-ins to deal accounts, bad details, and anyone but a trader', async () => {
      const code = async (req: request.Test, status: number) =>
        (await req.expect(status)).body.code as string;
      expect(
        await code(
          payIn({
            paymentAccountId: dealAccount,
            amount: '10',
            transferredOn: today(),
            method: 'cash',
          }),
          422,
        ),
      ).toBe('NOT_A_BALANCE_ACCOUNT');
      expect(
        await code(
          payIn({
            paymentAccountId: randomUUID(),
            amount: '10',
            transferredOn: today(),
            method: 'cash',
          }),
          422,
        ),
      ).toBe('NOT_A_BALANCE_ACCOUNT');
      expect(await code(cashDeposit('0'), 422)).toBe('PROOF_AMOUNT_INVALID');
      expect(
        await code(
          payIn({
            paymentAccountId: balanceAccount,
            amount: '10',
            transferredOn: '2999-01-01',
            method: 'cash',
          }),
          422,
        ),
      ).toBe('PROOF_DATE_FUTURE');
      expect(
        await code(
          payIn({
            paymentAccountId: balanceAccount,
            amount: '10',
            transferredOn: today(),
            method: 'cheque',
          }),
          422,
        ),
      ).toBe('PROOF_BANK_REQUIRED');
      await http
        .post('/api/pay-ins')
        .auth(t.buyer, { type: 'bearer' })
        .field('paymentAccountId', balanceAccount)
        .field('amount', '10')
        .field('transferredOn', today())
        .field('method', 'cash')
        .expect(400);
      await cashDeposit('10', t.warehouse).expect(403);
      await as(t.warehouse).get('/me/balance').expect(403);

      // Recording: an amount and a reference that can be one.
      const id = (await cashDeposit('10').expect(201)).body.data.id;
      expect(
        await code(
          as(t.accounts).post(`/pay-ins/${id}/record`, {
            statementReference: 'R',
            amount: '0',
          }),
          422,
        ),
      ).toBe('PROOF_AMOUNT_INVALID');
      expect(
        await code(
          as(t.accounts).post(`/pay-ins/${id}/record`, {
            statementReference: '   ',
            amount: '10',
          }),
          422,
        ),
      ).toBe('PAYMENT_REF_INVALID');
      expect(
        await code(as(t.accounts).get(`/pay-ins/${randomUUID()}`), 404),
      ).toBe('PAY_IN_NOT_FOUND');
      expect(
        await code(
          as(t.accounts).post(`/pay-ins/${randomUUID()}/reject`, {
            reason: 'gone',
          }),
          404,
        ),
      ).toBe('PAY_IN_NOT_FOUND');
    });

    it('lists the trader’s own, and every one for the office, found by the trader', async () => {
      const mine = (await as(t.buyer).get('/pay-ins?limit=100').expect(200))
        .body.data as Array<{ trader: { id: string } }>;
      expect(mine.every((p) => p.trader.id === user.buyer.id)).toBe(true);
      expect(
        (await as(t.seller).get('/pay-ins').expect(200)).body.data,
      ).toEqual([]);
      const waiting = await as(t.auditor)
        .get('/pay-ins?status=submitted&limit=100')
        .expect(200);
      expect(waiting.body.data.length).toBeGreaterThan(0);
      expect(
        (await as(t.accounts).get('/pay-ins?q=Demo%20Buyer').expect(200)).body
          .meta.total,
      ).toBeGreaterThan(0);
      expect(
        (await as(t.accounts).get('/pay-ins?q=Nobody%20Here').expect(200)).body
          .data,
      ).toEqual([]);
    });

    it('tells Accounts and the trader at each step', async () => {
      const kinds = async (token: string) =>
        (
          (await as(token).get('/notifications?limit=100').expect(200)).body
            .data.items as Array<{ kind: string }>
        ).map((n) => n.kind);
      expect(await kinds(t.accounts)).toContain('pay-in.submitted');
      expect(await kinds(t.accounts)).toContain('pay-in.recorded');
      // The super admin is told only of what they alone act on.
      expect(await kinds(t.super_admin)).not.toContain('pay-in.recorded');
      expect(await kinds(t.buyer)).toEqual(
        expect.arrayContaining(['pay-in.approved', 'pay-in.rejected']),
      );
    });
  });

  describe('taking money out', () => {
    const ask = (amount: string, token = t.buyer) =>
      as(token).post('/withdrawals', { amount });

    it('asks for verified bank details, and no more than is available', async () => {
      const none = await ask('100').expect(422);
      expect(none.body.code).toBe('NO_VERIFIED_BANK_ACCOUNT');
      // A buyer has bank details too, to take money out.
      await as(t.buyer)
        .put('/me/bank-account', {
          holderName: 'Demo Buyer',
          accountNumber: `0987 6543 ${randomInt(1e5, 1e6)}`,
          routingNumber: '200100405',
        })
        .expect(200);
      await as(t.admin)
        .post(`/participants/${user.buyer.id}/bank-account/verify`)
        .expect(200);
      const { available } = await balance();
      const over = await ask((Number(available) + 1).toFixed(2)).expect(422);
      expect(over.body).toMatchObject({
        code: 'INSUFFICIENT_BALANCE',
        details: { available },
      });
      await ask('0').expect(422);
      await ask('10', t.warehouse).expect(403);
    });

    it('locks the amount at once, and the trader may take it back before it is paid', async () => {
      const before = await balance();
      const asked = await ask('1000').expect(201);
      const id = asked.body.data.id as string;
      expect(asked.body.data).toMatchObject({
        status: 'requested',
        amount: '1000.00',
        trader: { id: user.buyer.id },
        account: { holderName: 'Demo Buyer', bankName: 'SONALI BANK LTD.' },
      });
      expect(await balance()).toMatchObject({
        available: (Number(before.available) - 1000).toFixed(2),
        locked: '1000.00',
      });
      const onLedger = await cash().balanceOf(uuidToBytes32(user.buyer.id));
      expect(onLedger.locked).toBe(100_000n);
      // The account in full for the trader and Accounts; the last four for an auditor.
      const number = asked.body.data.account.accountNumber as string;
      expect(number).toMatch(/^\d+$/);
      expect(
        (await as(t.auditor).get(`/withdrawals/${id}`).expect(200)).body.data
          .account.accountNumber,
      ).toBe(`••••${number.slice(-4)}`);

      await as(t.seller).post(`/withdrawals/${id}/cancel`).expect(404);
      const back = await as(t.buyer)
        .post(`/withdrawals/${id}/cancel`)
        .expect(200);
      expect(back.body.data).toMatchObject({
        status: 'cancelled',
        decidedBy: { id: user.buyer.id },
      });
      expect(await balance()).toMatchObject({
        available: before.available,
        locked: '0.00',
      });
      const again = await as(t.buyer)
        .post(`/withdrawals/${id}/cancel`)
        .expect(409);
      expect(again.body.code).toBe('WITHDRAWAL_WRONG_STATUS');
    });

    it('is refused by Accounts before payment with a reason: unlocked', async () => {
      const before = await balance();
      const id = (await ask('2000').expect(201)).body.data.id;
      const no = await as(t.accounts)
        .post(`/withdrawals/${id}/refuse`, { reason: 'Account closed' })
        .expect(200);
      expect(no.body.data).toMatchObject({
        status: 'refused',
        refusalReason: 'Account closed',
        decidedBy: { id: user.accounts.id },
      });
      expect(await balance()).toMatchObject({
        available: before.available,
        locked: '0.00',
      });
    });

    it('is paid by one Accounts person and confirmed by another, or sent back', async () => {
      const before = await balance();
      const id = (await ask('1500').expect(201)).body.data.id;
      const queue = await as(t.accounts)
        .get('/withdrawals?status=requested&limit=100')
        .expect(200);
      expect(queue.body.data.map((w: { id: string }) => w.id)).toContain(id);

      const paid = await as(t.accounts)
        .post(`/withdrawals/${id}/pay`, { paymentReference: ref('OUT-1') })
        .expect(200);
      expect(paid.body.data).toMatchObject({
        status: 'paid',
        paymentReference: ref('OUT-1').toUpperCase(),
        paidBy: { id: user.accounts.id },
      });
      // Paid: no longer the trader's to cancel, nor Accounts' to refuse.
      await as(t.buyer).post(`/withdrawals/${id}/cancel`).expect(409);
      await as(t.accounts)
        .post(`/withdrawals/${id}/refuse`, { reason: 'late' })
        .expect(409);
      const same = await as(t.accounts)
        .post(`/withdrawals/${id}/confirm`)
        .expect(403);
      expect(same.body.code).toBe('SAME_ACCOUNTS_PERSON');
      await as(t.accounts)
        .post(`/withdrawals/${id}/return`, { reason: 'mine' })
        .expect(403);

      // The second person sends it back: it waits to be paid again.
      const returned = await as(t.super_admin)
        .post(`/withdrawals/${id}/return`, { reason: 'Transfer bounced' })
        .expect(200);
      expect(returned.body.data).toMatchObject({
        status: 'requested',
        paymentReference: null,
        paidBy: null,
        returnReason: 'Transfer bounced',
      });
      expect((await balance()).locked).toBe('1500.00');

      // Paid again (its reference free again), and confirmed by the other.
      await as(t.super_admin)
        .post(`/withdrawals/${id}/pay`, { paymentReference: ref('OUT-1') })
        .expect(200);
      const done = await as(t.accounts)
        .post(`/withdrawals/${id}/confirm`)
        .expect(200);
      expect(done.body.data).toMatchObject({
        status: 'confirmed',
        decidedBy: { id: user.accounts.id },
      });
      expect(await balance()).toMatchObject({
        available: (Number(before.available) - 1500).toFixed(2),
        locked: '0.00',
      });

      // A payment reference is recorded once.
      const next = (await ask('10').expect(201)).body.data.id;
      const dup = await as(t.accounts)
        .post(`/withdrawals/${next}/pay`, { paymentReference: ref('OUT-1') })
        .expect(409);
      expect(dup.body.code).toBe('PAYMENT_REF_ALREADY_USED');
      await as(t.accounts)
        .post(`/withdrawals/${next}/pay`, { paymentReference: '  ' })
        .expect(422);
      await as(t.accounts)
        .post(`/withdrawals/${randomUUID()}/pay`, { paymentReference: 'X' })
        .expect(404);
    });

    it('lists the trader’s own, and every one for the office, found by the trader', async () => {
      const mine = (await as(t.buyer).get('/withdrawals?limit=100').expect(200))
        .body.data as Array<{ trader: { id: string } }>;
      expect(mine.length).toBeGreaterThan(0);
      expect(mine.every((w) => w.trader.id === user.buyer.id)).toBe(true);
      expect(
        (await as(t.seller).get('/withdrawals').expect(200)).body.data,
      ).toEqual([]);
      await as(t.seller).get(`/withdrawals/${mine[0]!.trader.id}`).expect(404);
      expect(
        (await as(t.accounts).get('/withdrawals?q=Demo%20Buyer').expect(200))
          .body.meta.total,
      ).toBe(mine.length);
      expect(
        (await as(t.accounts).get('/withdrawals?q=Nobody%20Here').expect(200))
          .body.data,
      ).toEqual([]);
    });

    it('tells Accounts and the trader at each step', async () => {
      const kinds = async (token: string) =>
        (
          (await as(token).get('/notifications?limit=100').expect(200)).body
            .data.items as Array<{ kind: string }>
        ).map((n) => n.kind);
      expect(await kinds(t.accounts)).toEqual(
        expect.arrayContaining([
          'withdrawal.requested',
          'withdrawal.cancelled',
          'withdrawal.paid',
          'withdrawal.returned',
        ]),
      );
      expect(await kinds(t.buyer)).toEqual(
        expect.arrayContaining(['withdrawal.refused', 'withdrawal.confirmed']),
      );
    });
  });

  describe('the daily reconciliation', () => {
    interface Result {
      id: string;
      bankTotal: string;
      ledgerTotal: string;
      pendingPayIns: string;
      unconfirmedPayouts: string;
      difference: string;
      status: 'matched' | 'mismatch';
    }
    /** Every balance account in use: ours holds `bank`, the rest nothing. */
    const counted = async (bank: string) => {
      const inUse = (
        await as(t.accounts).get('/payment-accounts?for=balances').expect(200)
      ).body.data as Array<{ id: string }>;
      return inUse.map((a) => ({
        paymentAccountId: a.id,
        balance: a.id === balanceAccount ? bank : '0',
      }));
    };
    const reconcile = async (bank: string, note?: string) =>
      (
        await as(t.accounts)
          .post('/reconciliations', { balances: await counted(bank), note })
          .expect(201)
      ).body.data as Result;
    /** What the bank should hold now, read from a count of nothing. */
    let owed: number;

    it('alerts the super admin and admins at once when the bank holds less', async () => {
      const short = await reconcile('0', 'Counted before lunch');
      expect(short).toMatchObject({
        bankTotal: '0.00',
        status: 'mismatch',
        recordedBy: { id: user.accounts.id },
        note: 'Counted before lunch',
      });
      owed = -Number(short.difference);
      expect(owed).toBeGreaterThan(0);
      expect(owed).toBeCloseTo(
        Number(short.ledgerTotal) +
          Number(short.pendingPayIns) -
          Number(short.unconfirmedPayouts),
        2,
      );
      expect(await cash().total()).toBe(
        BigInt(Math.round(Number(short.ledgerTotal) * 100)),
      );

      const told = async (token: string) =>
        (
          (await as(token).get('/notifications?limit=100').expect(200)).body
            .data.items as Array<{
            kind: string;
            subject: { id: string } | null;
          }>
        ).filter(
          (n) =>
            n.kind === 'reconciliation.mismatch' && n.subject?.id === short.id,
        );
      expect(await told(t.super_admin)).toHaveLength(1);
      expect(await told(t.admin)).toHaveLength(1);
      // Not the one who found it.
      expect(await told(t.accounts)).toEqual([]);
    });

    it('matches when the bank holds every balance, a pay-in not yet approved and less a payout not yet confirmed', async () => {
      const bank = (extra: number) => (owed + extra).toFixed(2);
      expect(await reconcile(bank(0))).toMatchObject({
        status: 'matched',
        difference: '0.00',
      });

      // Money arrives and is recorded: in the bank, not yet in a balance.
      const sent = await cashDeposit('700').expect(201);
      const id = sent.body.data.id as string;
      await as(t.accounts)
        .post(`/pay-ins/${id}/record`, {
          statementReference: ref('STMT-REC'),
          amount: '700',
        })
        .expect(200);
      const pending = await reconcile(bank(700));
      expect(pending).toMatchObject({ status: 'matched' });
      await as(t.super_admin).post(`/pay-ins/${id}/approve`).expect(200);
      expect(await reconcile(bank(700))).toMatchObject({
        status: 'matched',
        ledgerTotal: (Number(pending.ledgerTotal) + 700).toFixed(2),
        pendingPayIns: (Number(pending.pendingPayIns) - 700).toFixed(2),
      });

      // A payout leaves the bank before a second person confirms it.
      const asked = await as(t.buyer)
        .post('/withdrawals', { amount: '300' })
        .expect(201);
      const out = asked.body.data.id as string;
      await as(t.accounts)
        .post(`/withdrawals/${out}/pay`, { paymentReference: ref('OUT-REC') })
        .expect(200);
      expect(await reconcile(bank(400))).toMatchObject({ status: 'matched' });
      await as(t.super_admin).post(`/withdrawals/${out}/confirm`).expect(200);
      expect(await reconcile(bank(400))).toMatchObject({ status: 'matched' });
      // A poisha off is a mismatch.
      expect(await reconcile(bank(400.01))).toMatchObject({
        status: 'mismatch',
        difference: '0.01',
      });
    });

    it('wants one balance for each balance account in use, and only those', async () => {
      // A second balance account: leaving ours out still sends one.
      await as(t.accounts)
        .post('/payment-accounts', {
          routingNumber: '200100405',
          accountName: 'EXCHANGE TRADERS ACCOUNT 2',
          accountNumber: String(randomInt(1e9, 1e10)),
          holdsBalances: true,
        })
        .expect(201);
      const all = await counted('1');
      const missing = await as(t.accounts)
        .post('/reconciliations', {
          balances: all.filter((b) => b.paymentAccountId !== balanceAccount),
        })
        .expect(422);
      expect(missing.body).toMatchObject({
        code: 'RECONCILIATION_ACCOUNTS_MISMATCH',
        details: { missing: [balanceAccount], unknown: [] },
      });
      const extra = await as(t.accounts)
        .post('/reconciliations', {
          balances: [...all, { paymentAccountId: dealAccount, balance: '1' }],
        })
        .expect(422);
      expect(extra.body.details).toEqual({
        missing: [],
        unknown: [dealAccount],
      });
      await as(t.accounts)
        .post('/reconciliations', {
          balances: [{ paymentAccountId: balanceAccount, balance: '-5' }],
        })
        .expect(400);
    });

    it('is recorded by Accounts and read by the office', async () => {
      await as(t.admin)
        .post('/reconciliations', { balances: await counted('1') })
        .expect(403);
      await as(t.buyer).get('/reconciliations').expect(403);
      const list = await as(t.auditor)
        .get('/reconciliations?status=mismatch&limit=5')
        .expect(200);
      const items = list.body.data as Result[];
      expect(items.length).toBeGreaterThan(0);
      expect(items.every((r) => r.status === 'mismatch')).toBe(true);
      const one = await as(t.auditor)
        .get(`/reconciliations/${items[0]!.id}`)
        .expect(200);
      expect(one.body.data.lines).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            paymentAccount: expect.objectContaining({ id: balanceAccount }),
          }),
        ]),
      );
      const none = await as(t.auditor)
        .get(`/reconciliations/${randomUUID()}`)
        .expect(404);
      expect(none.body.code).toBe('RECONCILIATION_NOT_FOUND');
    });
  });

  describe('the statement and the queues', () => {
    it('ends each trader’s statement at their balance on the ledger', async () => {
      await as(t.accounts).get('/me/statement').expect(403);
      // The statement reads the ledger's events, as the indexer copies them.
      await chain.app.get(EventIndexerService).catchUp();
      for (const who of [Role.BUYER, Role.SELLER]) {
        const page = await as(t[who])
          .get('/me/statement?limit=100')
          .expect(200);
        const entries = page.body.data as Array<{
          kind: string;
          amount: string;
          availableAfter: string;
          lockedAfter: string;
          recordType: string;
          recordId: string;
        }>;
        const onLedger = await cash().balanceOf(uuidToBytes32(user[who].id));
        const [last] = entries;
        const taka = (p: bigint) => (Number(p) / 100).toFixed(2);
        expect(last?.availableAfter ?? '0.00').toBe(taka(onLedger.available));
        expect(last?.lockedAfter ?? '0.00').toBe(taka(onLedger.locked));
        if (who === Role.BUYER) {
          expect(new Set(entries.map((e) => e.kind))).toEqual(
            new Set([
              'pay-in',
              'withdrawal-requested',
              'withdrawal-cancelled',
              'withdrawal-refused',
              'payout-confirmed',
            ]),
          );
          // Its records are the trader's own, to open.
          const payIn = entries.find((e) => e.recordType === 'pay-in')!;
          await as(t.buyer).get(`/pay-ins/${payIn.recordId}`).expect(200);
          const found = await as(t.buyer)
            .get(
              `/me/statement?q=${encodeURIComponent(`৳${Number(payIn.amount).toLocaleString('en-US')}`)}`,
            )
            .expect(200);
          expect(found.body.data.length).toBeGreaterThan(0);
          expect(
            (found.body.data as typeof entries).every(
              (e) => e.amount === payIn.amount,
            ),
          ).toBe(true);
        }
      }
    });

    it('counts each step waiting for Accounts on the dashboard', async () => {
      const queues = (await as(t.accounts).get('/dashboard').expect(200)).body
        .data.queues as Array<{ key: string; count: number }>;
      const count = (key: string) => queues.find((q) => q.key === key)?.count;
      const [submitted, recorded, requested, paid] = await Promise.all(
        [
          ['pay_ins', 'submitted'],
          ['pay_ins', 'recorded'],
          ['withdrawals', 'requested'],
          ['withdrawals', 'paid'],
        ].map(async ([table, status]) =>
          Number(
            (
              await db.query(
                `SELECT COUNT(*) AS n FROM ${table} WHERE status = $1`,
                [status],
              )
            )[0].n,
          ),
        ),
      );
      expect(count('pay-ins.to-record')).toBe(submitted);
      expect(count('pay-ins.to-approve')).toBe(recorded);
      expect(count('withdrawals.to-pay')).toBe(requested);
      expect(count('withdrawals.to-confirm')).toBe(paid);
      expect(submitted + recorded + requested).toBeGreaterThan(0);
    });
  });

  describe('integrity', () => {
    it('agrees with the ledger on every record', async () => {
      expect(await ledgerDisagreements(chain)).toEqual([]);
    });

    it('rebuilds identical pay-ins and balances from the ledger', async () => {
      const snapshot = async () => ({
        payIns: await db.query(
          'SELECT id, status, decided_by_id FROM pay_ins ORDER BY id',
        ),
        balances: await db.query(
          'SELECT participant_id, available, locked FROM cash_balances ORDER BY participant_id',
        ),
        withdrawals: await db.query(
          'SELECT id, status, decided_by_id FROM withdrawals ORDER BY id',
        ),
      });
      const indexer = chain.app.get(EventIndexerService);
      await indexer.catchUp();
      const before = await snapshot();
      await indexer.reindex();
      await indexer.catchUp();
      expect(await snapshot()).toEqual(before);
    });
  });
});
