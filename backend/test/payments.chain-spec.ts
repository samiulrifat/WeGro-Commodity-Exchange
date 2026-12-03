/**
 * Where money goes, end to end: WeGro's own accounts buyers pay into, the
 * payees' bank details sellers are paid out to, and the bank list both are
 * checked against.
 */
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { User } from '../src/modules/users/entities/user.entity';
import { Role } from '../src/modules/users/roles';
import {
  type ChainApp,
  demoToken,
  startChainApp,
  waitForDemoAccounts,
} from './support/chain-app';
import { registerPerson } from './support/people';

describe('Payments (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let secondSeller: string;

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    patch: (path: string, body: object) =>
      http.patch(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      http.put(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });
  const bank = (account: string) => ({
    holderName: 'Account Holder',
    accountNumber: account,
    // Sonali Bank, Bogra Bazar branch (on the bank list).
    routingNumber: '200100405',
  });

  beforeAll(async () => {
    chain = await startChainApp({ DEMO_MODE: 'true' });
    http = request(chain.app.getHttpServer());
    await waitForDemoAccounts(chain);
    const db = chain.app.get(DataSource);
    for (const r of [
      Role.SUPER_ADMIN,
      Role.ADMIN,
      Role.ACCOUNTS,
      Role.AUDITOR,
      Role.BUYER,
      Role.SELLER,
    ]) {
      t[r] = await demoToken(http, r);
      user[r] = await db
        .getRepository(User)
        .findOneByOrFail({ role: r, isDemo: true });
    }
    // A seller with no bank details yet, for an admin to enter them.
    secondSeller = (
      await registerPerson(http, as, t.admin, 'seller', 'Second Seller')
    ).id;
  });

  afterAll(async () => {
    await chain?.close();
  });

  describe('payment accounts', () => {
    it('are kept by Accounts from the bank list, and shown to buyers while in use', async () => {
      const made = await as(t.accounts)
        .post('/payment-accounts', {
          routingNumber: '200100405',
          accountName: 'WEGRO TECHNOLOGIES LTD',
          accountNumber: '1042 1120 0000 0463',
        })
        .expect(201);
      expect(made.body.data).toMatchObject({
        bankName: 'SONALI BANK LTD.',
        branchName: 'BOGRA BAZAR',
        accountNumber: '1042112000000463',
        active: true,
      });
      await as(t.buyer).post('/payment-accounts', made.body.data).expect(403);
      await as(t.accounts)
        .post('/payment-accounts', {
          routingNumber: '999999999',
          accountName: 'X',
          accountNumber: '123456',
        })
        .expect(422);
      // The same branch and number once only.
      const again = await as(t.accounts)
        .post('/payment-accounts', {
          routingNumber: '200100405',
          accountName: 'WEGRO TECHNOLOGIES LTD',
          accountNumber: '1042112000000463',
        })
        .expect(409);
      expect(again.body.code).toBe('PAYMENT_ACCOUNT_EXISTS');
      const shown = await as(t.buyer).get('/payment-accounts').expect(200);
      expect(shown.body.data.map((a: { id: string }) => a.id)).toContain(
        made.body.data.id,
      );
      await as(t.accounts)
        .patch(`/payment-accounts/${made.body.data.id}`, { active: false })
        .expect(200);
      const after = await as(t.buyer).get('/payment-accounts').expect(200);
      expect(after.body.data.map((a: { id: string }) => a.id)).not.toContain(
        made.body.data.id,
      );
      const all = await as(t.accounts).get('/payment-accounts/all').expect(200);
      expect(all.body.data.map((a: { id: string }) => a.id)).toContain(
        made.body.data.id,
      );
      await as(t.buyer).get('/payment-accounts/all').expect(403);
      // Moved to another branch: its bank, branch and district follow.
      const moved = await as(t.accounts)
        .patch(`/payment-accounts/${made.body.data.id}`, {
          routingNumber: '200010074',
        })
        .expect(200);
      expect(moved.body.data).toMatchObject({
        routingNumber: '200010074',
        branchName: 'BAGERHAT',
      });
      const missing = await as(t.accounts)
        .patch(`/payment-accounts/${randomUUID()}`, { active: true })
        .expect(404);
      expect(missing.body.code).toBe('PAYMENT_ACCOUNT_NOT_FOUND');
    });
  });

  describe('bank accounts', () => {
    it("take effect once an admin verifies the payee's own entry", async () => {
      const mine = await as(t.seller)
        .put('/me/bank-account', bank(`0123-4567 ${randomInt(1e5, 1e6)}`))
        .expect(200);
      expect(mine.body.data.pending).toMatchObject({
        status: 'pending',
        routingNumber: '200100405',
        // Names come from the bank list, not from what was sent.
        bankName: 'SONALI BANK LTD.',
        branchName: 'BOGRA BAZAR',
        districtName: 'BOGRA',
        enteredBy: { id: user.seller.id },
      });
      expect(mine.body.data.pending.accountNumber).toMatch(/^\d{14}$/);
      const res = await as(t.admin)
        .post(`/participants/${user.seller.id}/bank-account/verify`)
        .expect(200);
      expect(res.body.data).toMatchObject({
        verified: { status: 'verified', decidedBy: { id: user.admin.id } },
        pending: null,
      });
    });

    it('need a second person when an admin enters them', async () => {
      await as(t.admin)
        .put(`/participants/${secondSeller}/bank-account`, bank('99887766554'))
        .expect(200);
      const same = await as(t.admin)
        .post(`/participants/${secondSeller}/bank-account/verify`)
        .expect(403);
      expect(same.body.code).toBe('SAME_PERSON');
      await as(t.super_admin)
        .post(`/participants/${secondSeller}/bank-account/verify`)
        .expect(200);
      // A later change can be turned down, keeping the verified account.
      await as(t.admin)
        .put(`/participants/${secondSeller}/bank-account`, bank('55443322110'))
        .expect(200);
      const turnedDown = await as(t.super_admin)
        .post(`/participants/${secondSeller}/bank-account/reject`, {
          reason: 'Account holder name does not match',
        })
        .expect(200);
      expect(turnedDown.body.data).toMatchObject({
        verified: { status: 'verified' },
        pending: null,
      });
      expect(turnedDown.body.data.history[0]).toMatchObject({
        status: 'rejected',
        rejectionReason: 'Account holder name does not match',
      });
    });

    it('keep the verified account while a change waits, and keep history', async () => {
      const verified = (await as(t.seller).get('/me/bank-account').expect(200))
        .body.data.verified;
      const { holderName, accountNumber, routingNumber } = verified;
      await as(t.seller)
        .put('/me/bank-account', { holderName, accountNumber, routingNumber })
        .expect(409);
      await as(t.seller)
        .put('/me/bank-account', bank('11112222333'))
        .expect(200);
      const queue = await as(t.admin)
        .get('/bank-accounts/pending?limit=100')
        .expect(200);
      expect(
        queue.body.data.find(
          (p: { owner: { id: string } }) => p.owner.id === user.seller.id,
        ),
      ).toMatchObject({ isChange: true, ownerRole: 'seller' });
      const seen = await as(t.auditor)
        .get(`/participants/${user.seller.id}/bank-account`)
        .expect(200);
      expect(seen.body.data.verified.accountNumber).toMatch(/^•+\d{4}$/);
      expect(seen.body.data.pending.accountNumber).toBe('•••••••2333');
    });

    it('refuse bad numbers and non-payees', async () => {
      await as(t.seller)
        .put('/me/bank-account', { ...bank('123456'), routingNumber: '12345' })
        .expect(400);
      // Nine digits, but no branch on the bank list.
      const unlisted = await as(t.seller)
        .put('/me/bank-account', {
          ...bank('123456'),
          routingNumber: '999999999',
        })
        .expect(422);
      expect(unlisted.body.code).toBe('BANK_BRANCH_NOT_FOUND');
      // Buyers and sellers are paid out; staff are not.
      await as(t.admin)
        .put(`/participants/${user.auditor.id}/bank-account`, bank('123456789'))
        .expect(422);
      await as(t.accounts).get('/me/bank-account').expect(403);
    });
  });

  describe('bank list', () => {
    it('is loaded at startup: bank, then district, then branch with its routing number', async () => {
      const status = await as(t.seller).get('/bank-list').expect(200);
      expect(status.body.data).toMatchObject({
        source: 'bundled',
        importedBy: null,
      });
      expect(status.body.data.branchCount).toBeGreaterThan(10_000);
      const banks = await as(t.seller).get('/bank-list/banks').expect(200);
      expect(banks.body.data).toContainEqual({
        code: 200,
        name: 'SONALI BANK LTD.',
      });
      const districts = await as(t.seller)
        .get('/bank-list/banks/200/districts')
        .expect(200);
      expect(districts.body.data).toContainEqual({ code: 610, name: 'BOGRA' });
      const branches = await as(t.seller)
        .get('/bank-list/banks/200/districts/610/branches')
        .expect(200);
      expect(branches.body.data).toContainEqual({
        routingNumber: '200100405',
        name: 'BOGRA BAZAR',
      });
      // Banks below 100 keep the leading zero their file dropped.
      const agrani = await as(t.seller)
        .get('/bank-list/branches/010010048')
        .expect(200);
      expect(agrani.body.data).toMatchObject({
        name: 'BADHAL BAZAR',
        bank: { code: 10, name: 'AGRANI BANK LTD.' },
        district: { code: 401, name: 'BAGERHAT' },
      });
      await as(t.seller).get('/bank-list/branches/10010048').expect(404);
    });

    it('is replaced whole by an admin import, checked first', async () => {
      const list = (banks: object[]) => Buffer.from(JSON.stringify({ banks }));
      const upload = (token: string, file: Buffer) =>
        http
          .post('/api/bank-list/import')
          .auth(token, { type: 'bearer' })
          .attach('branches', file, 'bank_branches.json');
      await upload(t.seller, list([])).expect(403);
      const bad = await upload(
        t.admin,
        list([{ bank_code: 200, bank_name: 'SONALI', branches: [{}] }]),
      ).expect(422);
      expect(bad.body.code).toBe('BANK_LIST_INVALID');
      expect(bad.body.details.problems[0].code).toBe('BANK_LIST_ENTRY_INVALID');
      // Not JSON at all; no branches file; names missing in either file.
      const notJson = await upload(
        t.admin,
        Buffer.from('bank,branch\n'),
      ).expect(422);
      expect(notJson.body.code).toBe('BANK_LIST_INVALID');
      const noFile = await http
        .post('/api/bank-list/import')
        .auth(t.admin, { type: 'bearer' })
        .attach('districts', Buffer.from('{"districts":[]}'), 'districts.json')
        .expect(400);
      expect(noFile.body.code).toBe('BANK_LIST_FILE_MISSING');
      const unnamed = await http
        .post('/api/bank-list/import')
        .auth(t.admin, { type: 'bearer' })
        .attach(
          'branches',
          list([
            {
              bank_code: 200,
              bank_name: 'SONALI BANK PLC',
              branches: [
                {
                  district_code: 610,
                  district_name: '',
                  branch_code: 40,
                  branch_name: 'BOGURA BAZAR',
                  routing_number: '200100405',
                },
              ],
            },
          ]),
          'bank_branches.json',
        )
        .attach(
          'districts',
          Buffer.from(JSON.stringify({ districts: [{ district_code: 610 }] })),
          'districts.json',
        )
        .expect(422);
      expect(
        unnamed.body.details.problems.map(
          (p: { details: { field: string } }) => p.details.field,
        ),
      ).toEqual(expect.arrayContaining(['district_name']));
      expect(unnamed.body.details.problems.length).toBe(2);
      const sonali = {
        bank_code: 200,
        bank_name: 'SONALI BANK PLC',
        branches: [
          {
            district_code: 610,
            district_name: 'BOGURA',
            branch_code: 40,
            branch_name: 'BOGURA BAZAR',
            routing_number: '200100405',
          },
        ],
      };
      const done = await upload(t.admin, list([sonali])).expect(200);
      expect(done.body.data).toMatchObject({
        bankCount: 1,
        districtCount: 1,
        branchCount: 1,
        source: 'upload',
        importedBy: { id: user.admin.id },
      });
      const branch = await as(t.seller)
        .get('/bank-list/branches/200100405')
        .expect(200);
      expect(branch.body.data.bank.name).toBe('SONALI BANK PLC');
      // Details entered earlier keep the names they were entered with.
      const mine = await as(t.seller).get('/me/bank-account').expect(200);
      expect(mine.body.data.verified.bankName).toBe('SONALI BANK LTD.');
    });
  });
});
