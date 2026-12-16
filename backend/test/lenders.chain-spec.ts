/** Lenders end to end: WeGro, partner banks from the bank list, and their staff. */
import { randomInt } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ContractsRegistry } from '../src/blockchain/contracts.registry';
import { uuidToBytes32 } from '../src/blockchain/utils/ids';
import { WEGRO_LENDER_ID } from '../src/modules/lenders/entities/lender.entity';
import { LendersService } from '../src/modules/lenders/lenders.service';
import { User } from '../src/modules/users/entities/user.entity';
import { Role } from '../src/modules/users/roles';
import {
  type ChainApp,
  demoToken,
  ledgerDisagreements,
  startChainApp,
  waitForDemoAccounts,
} from './support/chain-app';

interface LenderBody {
  id: string;
  kind: 'wegro' | 'bank';
  bankCode: number | null;
  name: string;
  nameBn: string;
  active: boolean;
  onLedger: boolean;
  holdings: { receipts: number; kg: number };
  staff: Array<{ id: string; fullName: string }>;
}

describe('Lenders (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  let demoLender: User;
  /** The demo lender's bank: Bangladesh Krishi Bank. */
  let demoBank: LenderBody;
  /** A bank this suite adds: Agrani Bank. */
  let added: LenderBody;

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    patch: (path: string, body: object) =>
      http.patch(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });

  const staffMember = (over: object = {}) => ({
    role: 'lender',
    fullName: 'Nasrin Akter',
    phone: `0193${String(randomInt(1e6, 1e7))}`,
    nid: `${randomInt(2, 9)}${randomInt(1e8, 1e9)}`,
    dateOfBirth: '1986-06-06',
    district: 'DHAKA',
    address: 'Made-up bank staff address, Dhaka',
    ...over,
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
      Role.SELLER,
      Role.LENDER,
    ]) {
      t[r] = await demoToken(http, r);
    }
    demoLender = await db
      .getRepository(User)
      .findOneByOrFail({ role: Role.LENDER, isDemo: true });
  }, 120_000);

  afterAll(async () => {
    await chain?.close();
  });

  it('starts with WeGro, whose place the ledger fixes, and the demo bank with the demo lender', async () => {
    const list = (await as(t.accounts).get('/lenders').expect(200)).body
      .data as LenderBody[];
    expect(list[0]).toMatchObject({
      id: WEGRO_LENDER_ID,
      kind: 'wegro',
      name: 'WeGro',
      onLedger: true,
      active: true,
      staff: [],
    });
    demoBank = list.find((l) => l.bankCode === 35)!;
    expect(demoBank).toMatchObject({
      name: 'BANGLADESH KRISHI BANK',
      nameBn: 'বাংলাদেশ কৃষি ব্যাংক',
      onLedger: true,
      staff: [{ id: demoLender.id }],
    });
    await as(t.super_admin)
      .patch(`/lenders/${WEGRO_LENDER_ID}`, { nameBn: 'ওয়েগ্রো' })
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('LENDER_NOT_A_BANK'));
    const book = chain.app.get(ContractsRegistry).get('LoanBook');
    expect(await book.isLender(uuidToBytes32(WEGRO_LENDER_ID))).toBe(true);
    expect(await book.lenderOf(uuidToBytes32(demoLender.id))).toBe(
      uuidToBytes32(demoBank.id),
    );
  });

  it('lets only the super admin add a bank from the bank list, once', async () => {
    await as(t.admin)
      .post('/lenders', { bankCode: 10, nameBn: 'অগ্রণী ব্যাংক' })
      .expect(403);
    added = (
      await as(t.super_admin)
        .post('/lenders', { bankCode: 10, nameBn: 'অগ্রণী ব্যাংক' })
        .expect(201)
    ).body.data as LenderBody;
    expect(added).toMatchObject({
      kind: 'bank',
      bankCode: 10,
      name: 'AGRANI BANK LTD.',
      onLedger: true,
      active: true,
    });
    await as(t.super_admin)
      .post('/lenders', { bankCode: 10, nameBn: 'আবার' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LENDER_BANK_TAKEN'));
    await as(t.super_admin)
      .post('/lenders', { bankCode: 999, nameBn: 'নেই' })
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('LENDER_BANK_UNKNOWN'));
    // Found by either name.
    for (const q of ['agrani', 'অগ্রণী']) {
      const found = (
        await as(t.auditor)
          .get(`/lenders?q=${encodeURIComponent(q)}`)
          .expect(200)
      ).body.data as LenderBody[];
      expect(found.map((l) => l.id)).toEqual([added.id]);
    }
  });

  it('renames a bank in Bengali and takes it off new loans and back on', async () => {
    const renamed = (
      await as(t.super_admin)
        .patch(`/lenders/${added.id}`, { nameBn: 'অগ্রণী ব্যাংক লিমিটেড' })
        .expect(200)
    ).body.data as LenderBody;
    expect(renamed.nameBn).toBe('অগ্রণী ব্যাংক লিমিটেড');
    const off = (
      await as(t.super_admin)
        .post(`/lenders/${added.id}/active`, { active: false })
        .expect(200)
    ).body.data as LenderBody;
    expect(off.active).toBe(false);
    const book = chain.app.get(ContractsRegistry).get('LoanBook');
    expect((await book.getLender(uuidToBytes32(added.id))).active).toBe(false);
    await as(t.super_admin)
      .post(`/lenders/${added.id}/active`, { active: true })
      .expect(200);
    await as(t.admin)
      .post(`/lenders/${added.id}/active`, { active: false })
      .expect(403);
  });

  it('registers a lender’s staff member at the bank chosen, for good', async () => {
    await as(t.super_admin)
      .post('/participants', staffMember())
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('LENDER_STAFF_NEEDS_BANK'));
    await as(t.super_admin)
      .post('/participants', staffMember({ lenderId: WEGRO_LENDER_ID }))
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('LENDER_NOT_A_BANK'));
    await as(t.admin)
      .post('/participants', staffMember({ lenderId: added.id }))
      .expect(403);

    const reg = await as(t.super_admin)
      .post('/participants', staffMember({ lenderId: added.id }))
      .expect(201);
    const staff = reg.body.data.participant as {
      id: string;
      lender: { id: string; name: string } | null;
    };
    expect(staff.lender).toMatchObject({
      id: added.id,
      name: 'AGRANI BANK LTD.',
    });
    const bank = (await as(t.admin).get(`/lenders/${added.id}`).expect(200))
      .body.data as LenderBody;
    expect(bank.staff).toEqual([{ id: staff.id, fullName: 'Nasrin Akter' }]);
    // Placed for good: not again, not at another bank.
    await as(t.super_admin)
      .post(`/lenders/${demoBank.id}/staff`, { staffId: staff.id })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('LENDER_STAFF_PLACED'));
    // Only lender staff are placed.
    const seller = await db
      .getRepository(User)
      .findOneByOrFail({ role: Role.SELLER, isDemo: true });
    await as(t.super_admin)
      .post(`/lenders/${added.id}/staff`, { staffId: seller.id })
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('LENDER_STAFF_ONLY'));
  });

  it('lets the super admin place one the ledger was too slow to place at registration', async () => {
    // Placing fails as the ledger would if it had not confirmed them yet.
    const place = jest
      .spyOn(chain.app.get(LendersService), 'placeStaff')
      .mockRejectedValueOnce(new Error('not confirmed yet'));
    const reg = await as(t.super_admin)
      .post('/participants', staffMember({ lenderId: added.id }))
      .expect(201);
    place.mockRestore();
    const staff = reg.body.data.participant as {
      id: string;
      lender: unknown;
    };
    expect(staff.lender).toBeNull();
    await as(t.admin)
      .post(`/lenders/${added.id}/staff`, { staffId: staff.id })
      .expect(403);
    const bank = (
      await as(t.super_admin)
        .post(`/lenders/${added.id}/staff`, { staffId: staff.id })
        .expect(200)
    ).body.data as LenderBody;
    expect(bank.staff.map((s) => s.id)).toContain(staff.id);
    const person = (
      await as(t.super_admin).get(`/participants/${staff.id}`).expect(200)
    ).body.data as { lender: { id: string } | null };
    expect(person.lender?.id).toBe(added.id);
  });

  it('shows a lender’s staff their own bank only, and keeps everyone else out', async () => {
    const mine = (await as(t.lender).get('/lenders/mine').expect(200)).body
      .data as LenderBody;
    expect(mine.id).toBe(demoBank.id);
    await as(t.lender).get(`/lenders/${demoBank.id}`).expect(200);
    await as(t.lender).get(`/lenders/${added.id}`).expect(404);
    await as(t.lender).get('/lenders').expect(403);
    await as(t.seller).get('/lenders').expect(403);
    await as(t.seller).get(`/lenders/${demoBank.id}`).expect(403);
    await as(t.admin).get('/lenders/mine').expect(403);
    await as(t.admin)
      .get('/lenders/00000000-0000-4000-8000-0000000000ff')
      .expect(404);
  });

  it('agrees with the ledger, lender by lender and in a sweep', async () => {
    for (const id of [WEGRO_LENDER_ID, demoBank.id, added.id]) {
      const v = (
        await as(t.auditor).get(`/audit/verify/lender/${id}`).expect(200)
      ).body.data as { onLedger: boolean; mismatches: string[] };
      expect(v).toMatchObject({ onLedger: true, mismatches: [] });
    }
    // A Bengali name changed behind the ledger is caught.
    await db.query(`UPDATE lenders SET name_bn = 'বদল' WHERE id = $1`, [
      added.id,
    ]);
    const changed = (
      await as(t.auditor).get(`/audit/verify/lender/${added.id}`).expect(200)
    ).body.data as { mismatches: string[] };
    expect(changed.mismatches).toEqual(['fingerprint']);
    await db.query(
      `UPDATE lenders SET name_bn = 'অগ্রণী ব্যাংক লিমিটেড' WHERE id = $1`,
      [added.id],
    );
    expect(await ledgerDisagreements(chain)).toEqual([]);
  });
});
