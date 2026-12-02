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
