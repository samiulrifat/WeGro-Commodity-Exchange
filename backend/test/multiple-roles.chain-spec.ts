/**
 * Someone who signs up as both buyer and seller holds
 * each of them, their permissions merged, on the ledger as in the API;
 * and being on both sides of the order book must not undo its rules: nobody
 * trades with themselves, and the other side of each trade stays unknown.
 */
import { randomBytes, randomInt } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ContractsRegistry } from '../src/blockchain/contracts.registry';
import { uuidToBytes32 } from '../src/blockchain/utils/ids';
import { bdDate } from '../src/common/time/bd-dates';
import { ChainClock } from '../src/blockchain/chain-clock';
import { MemorySmsSender, SmsSender } from '../src/modules/auth/sms/sms-sender';
import { normalisePhone } from '../src/modules/participants/id-check/id-check';
import { User } from '../src/modules/users/entities/user.entity';
import {
  CHAIN_ROLE,
  type ParticipantRole,
  Role,
} from '../src/modules/users/roles';
import {
  type ChainApp,
  demoToken,
  startChainApp,
  waitForDemoAccounts,
} from './support/chain-app';
import { market } from './support/market';

const RUN = randomBytes(4).toString('hex').toUpperCase();
const PASSWORD = 'my-own-password-1';
/** Names are letters only. */
const NAME = `Merged ${RUN.replace(/\d/g, (d) => 'GHIJKLMNOP'[Number(d)])} Person`;

function jpeg(label: string): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x07]),
    Buffer.from('JFIF\0', 'latin1'),
    Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02]),
    Buffer.from(label, 'latin1'),
    Buffer.from([0xff, 0xd9]),
  ]);
}

describe('Signing up with several roles (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let contracts: ContractsRegistry;
  const t: Record<string, string> = {};
  const demo: Record<string, User> = {};
  /** Buyer and seller, ticked the other way round. */
  const both = { id: '', token: '', phone: '' };
  /** A buyer only. */
  const one = { id: '', token: '', phone: '', user: {} as object };

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      http.put(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });

  const details = () => {
    const phone = `0181${String(randomInt(1e6, 1e7))}`;
    return {
      fullName: NAME,
      phone,
      nid: `${randomInt(2, 9)}${String(randomInt(1e8, 1e9))}`,
      dateOfBirth: '1988-03-21',
      district: 'BOGURA',
      address: 'Made-up test address, Bogura',
    };
  };

  const code = async (phone: string): Promise<string> => {
    await http
      .post('/api/auth/sign-up/code')
      .send({ phone, language: 'en' })
      .expect(200);
    const text = (chain.app.get(SmsSender) as MemorySmsSender).outbox
      .filter((m) => m.phone === normalisePhone(phone))
      .at(-1)!.text;
    return /\b(\d{6})\b/.exec(text)![1];
  };

  const signUp = async (roles: string[]) => {
    const d = details();
    const res = await http
      .post('/api/auth/sign-up')
      .send({
        ...d,
        roles,
        password: PASSWORD,
        phoneCode: await code(d.phone),
      })
      .expect(201);
    return {
      id: res.body.data.user.id as string,
      token: res.body.data.accessToken as string,
      phone: d.phone,
      user: res.body.data.user as {
        role: string;
        extraRoles: string[];
        status: string;
      },
    };
  };

  const day = async (offset = 0) =>
    bdDate(
      new Date(
        (await chain.app.get(ChainClock).now()).getTime() + offset * 86_400_000,
      ),
    );

  /** Money paid in, recorded by Accounts and approved by the super admin. */
  let balanceAccount = '';
  const fund = async (token: string, amount: string) => {
    balanceAccount ||= (
      await as(t.accounts)
        .post('/payment-accounts', {
          routingNumber: '200100405',
          accountName: 'EXCHANGE TRADERS ACCOUNT',
          accountNumber: String(randomInt(1e9, 1e10)),
          holdsBalances: true,
        })
        .expect(201)
    ).body.data.id as string;
    const id = (
      await http
        .post('/api/pay-ins')
        .auth(token, { type: 'bearer' })
        .field('paymentAccountId', balanceAccount)
        .field('amount', amount)
        .field('transferredOn', bdDate(new Date()))
        .field('method', 'cash')
        .field('reference', 'Counter slip')
        .attach('files', jpeg(randomBytes(6).toString('hex')), 'slip.jpg')
        .expect(201)
    ).body.data.id as string;
    await as(t.accounts)
      .post(`/pay-ins/${id}/record`, {
        statementReference: `MR-${RUN}-${randomInt(1e9)}`,
        amount,
      })
      .expect(200);
    await as(t.super_admin).post(`/pay-ins/${id}/approve`).expect(200);
  };

  const holds = (account: string, role: ParticipantRole) =>
    contracts.get('AccessRegistry').hasRole(CHAIN_ROLE[role], account);

  beforeAll(async () => {
    chain = await startChainApp({ DEMO_MODE: 'true' });
    http = request(chain.app.getHttpServer());
    contracts = chain.app.get(ContractsRegistry);
    await waitForDemoAccounts(chain);
    const db = chain.app.get(DataSource);
    for (const r of [
      Role.SUPER_ADMIN,
      Role.ADMIN,
      Role.BUYER,
      Role.SELLER,
      Role.ACCOUNTS,
      Role.WAREHOUSE,
      Role.INSPECTOR,
    ]) {
      t[r] = await demoToken(http, r);
      demo[r] = await db
        .getRepository(User)
        .findOneByOrFail({ role: r, isDemo: true });
    }
  });

  afterAll(async () => {
    await chain?.close();
  });

  describe('choosing', () => {
    it.each([
      ['nothing chosen', []],
      ['the same role twice', ['buyer', 'buyer']],
      ['a role nobody may choose', ['investor']],
      ['an allowed role beside one nobody may choose', ['buyer', 'admin']],
      ['an unknown role', ['buyer', 'trader']],
      ['a single word in place of a list', 'buyer'],
    ])('refuses %s', async (_what, roles) => {
      const d = details();
      await http
        .post('/api/auth/sign-up')
        .send({ ...d, roles, password: PASSWORD, phoneCode: '123456' })
        .expect(400);
    });

    it('no longer takes a single role in place of the list', async () => {
      const d = details();
      await http
        .post('/api/auth/sign-up')
        .send({ ...d, role: 'buyer', password: PASSWORD, phoneCode: '123456' })
        .expect(400);
    });

    it('keeps one role as just that', async () => {
      Object.assign(one, await signUp(['buyer']));
      expect(one.user).toMatchObject({ role: 'buyer', extraRoles: [] });
    });

    it('holds every role chosen, whichever way round, on the ledger too', async () => {
      const a = await signUp(['seller', 'buyer']);
      Object.assign(both, a);
      expect(a.user).toMatchObject({
        role: 'buyer',
        extraRoles: ['seller'],
        status: 'verified',
      });

      const registry = contracts.get('AccessRegistry');
      for (const role of [Role.BUYER, Role.SELLER] as const) {
        await expect(
          registry.isVerifiedAs(uuidToBytes32(both.id), CHAIN_ROLE[role]),
        ).resolves.toBe(true);
      }

      // The office sees them both, and their record agrees with the ledger.
      const detail = await as(t.admin)
        .get(`/participants/${both.id}`)
        .expect(200);
      expect(detail.body.data).toMatchObject({
        role: 'buyer',
        extraRoles: ['seller'],
        selfRegistered: true,
        chainState: 'confirmed',
      });
      const integrity = await as(t.admin)
        .get(`/participants/${both.id}/integrity`)
        .expect(200);
      expect(integrity.body.data.matches).toBe(true);
      expect(integrity.body.data.ledger.extraRoles).toEqual(['seller']);

      // Counted once under each role they hold.
      const figures = (await as(t.admin).get('/dashboard').expect(200)).body
        .data.figures.participants as Record<string, number>;
      for (const role of ['buyer', 'seller']) {
        const [{ n }] = await chain.app.get(DataSource).query<[{ n: string }]>(
          `SELECT COUNT(*) AS n FROM users
            WHERE status = 'verified' AND (role = $1 OR $1 = ANY(extra_roles))`,
          [role],
        );
        expect(figures[role]).toBe(Number(n));
      }
      const primaryOnly = await chain.app
        .get(DataSource)
        .query<[{ n: string }]>(
          `SELECT COUNT(*) AS n FROM users WHERE status = 'verified' AND role = 'seller'`,
        );
      expect(figures.seller).toBeGreaterThan(Number(primaryOnly[0].n));
    });

    it('stays in their session and comes back on signing in', async () => {
      const me = await as(both.token).get('/auth/me').expect(200);
      expect(me.body.data).toMatchObject({
        role: 'buyer',
        extraRoles: ['seller'],
      });
      const signedIn = await http
        .post('/api/auth/login')
        .send({ phone: both.phone, password: PASSWORD })
        .expect(200);
      expect(signedIn.body.data.user).toMatchObject({
        role: 'buyer',
        extraRoles: ['seller'],
      });
    });

    it('is found under each role they hold, and no other', async () => {
      const found = async (role: string, name: string) => {
        const res = await as(t.admin)
          .get(
            `/participants?role=${role}&limit=100&q=${encodeURIComponent(name)}`,
          )
          .expect(200);
        return (res.body.data as Array<{ id: string }>).map((p) => p.id);
      };
      const name = NAME;
      expect(await found('buyer', name)).toContain(both.id);
      expect(await found('seller', name)).toContain(both.id);
      expect(await found('seller', name)).not.toContain(one.id);
      expect(await found('warehouse', name)).not.toContain(both.id);
    });
  });

  describe('permissions merged', () => {
    it('opens to someone all that each of their roles may', async () => {
      await as(both.token).get('/orders').expect(200);
      await as(both.token).get('/me/balance').expect(200);
      await as(both.token).get('/me/bank-account').expect(200);
    });

    it('gives nothing they did not choose', async () => {
      // Nobody gets an office power by holding several.
      await as(both.token).post('/warehouse-sites', {}).expect(403);
      await as(both.token).get('/dashboard').expect(403);
      await as(both.token).get('/participants').expect(403);
      await as(both.token).put('/trading-fees', { slabs: [] }).expect(403);
    });

    it('changes nothing for someone with one role', async () => {
      // Only a buyer bids.
      const bid = await as(t.seller)
        .post('/orders/bids', {
          productCode: 'MAIZE-NONE',
          quantity: 100,
          price: '30',
          endsOn: await day(),
        })
        .expect(403);
      expect(bid.body.code).toBe('ORDER_NOT_A_BUYER');
      await as(t.buyer).post('/warehouse-sites', {}).expect(403);
    });

    it('lets a buyer who also sells keep bank details, as a seller', async () => {
      await as(both.token).get('/me/bank-account').expect(200);
    });
  });

  describe('on both sides of the order book', () => {
    let product: string;
    let sale: number;
    let purchase: number;
    let othersReceipt: string;

    const tradeOf = async (token: string, order: string) =>
      (
        (await as(token).get(`/orders/${order}/trades`).expect(200)).body
          .data as Array<{ id: number }>
      )[0].id;

    beforeAll(async () => {
      const m = market(
        as,
        { t, sellerId: demo.seller.id, operatorId: demo.warehouse.id },
        day,
      );
      product = await m.product('MAIZE');
      await as(t.admin)
        .put(`/products/${product}/opening-price`, { price: '30' })
        .expect(200);
      await fund(both.token, '10000');
      await fund(t.buyer, '10000');
      // They sell their own crop; the demo buyer takes some.
      const own = await m.receipt({ quantity: 1000, sellerId: both.id });
      const ask = (
        await as(both.token)
          .post('/orders/asks', {
            receiptId: own,
            quantity: 1000,
            minQuantity: 100,
            price: '30',
            endsOn: await day(7),
          })
          .expect(201)
      ).body.data.id as string;
      await as(t.buyer)
        .post('/orders/bids', {
          productCode: product,
          quantity: 100,
          price: '30',
          endsOn: await day(7),
        })
        .expect(201);
      sale = await tradeOf(both.token, ask);
      // They buy from the demo seller, at a price their own ask is above.
      othersReceipt = await m.receipt({ quantity: 1000 });
      await as(t.seller)
        .post('/orders/asks', {
          receiptId: othersReceipt,
          quantity: 1000,
          minQuantity: 100,
          price: '29',
          endsOn: await day(7),
        })
        .expect(201);
      const bid = (
        await as(both.token)
          .post('/orders/bids', {
            productCode: product,
            quantity: 100,
            price: '29',
            endsOn: await day(7),
          })
          .expect(201)
      ).body.data.id as string;
      purchase = await tradeOf(both.token, bid);
    });

    it('cannot trade with themselves', async () => {
      // A bid that would meet their own waiting ask.
      const res = await as(both.token)
        .post('/orders/bids', {
          productCode: product,
          quantity: 100,
          price: '30',
          endsOn: await day(7),
        })
        .expect(409);
      expect(res.body.code).toBe('ORDER_CROSSES_OWN');
    });

    it('never learns who buys from them', async () => {
      const res = await as(both.token).get(`/trades/${sale}`).expect(200);
      expect(res.body.data).toMatchObject({ mySide: 'sold' });
      expect(res.body.data.buy).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain(demo.buyer.id);
      expect(JSON.stringify(res.body)).not.toContain('Demo Buyer');
    });

    it('never learns who sells to them, even from the receipt they now hold', async () => {
      const res = await as(both.token).get(`/trades/${purchase}`).expect(200);
      expect(res.body.data).toMatchObject({ mySide: 'bought' });
      expect(res.body.data.sell).toBeUndefined();
      const bought = await as(both.token)
        .get(`/warehouse-receipts/${res.body.data.buy.receiptId}`)
        .expect(200);
      for (const body of [res.body, bought.body]) {
        expect(JSON.stringify(body)).not.toContain(demo.seller.id);
        expect(JSON.stringify(body)).not.toContain('Demo Seller');
      }
      // Nor open the receipt it came from.
      await as(both.token)
        .get(`/warehouse-receipts/${othersReceipt}`)
        .expect(404);
    });

    it('sees buying and selling apart, or together', async () => {
      const sides = async (query: string) =>
        (
          (await as(both.token).get(`/orders?limit=100${query}`).expect(200))
            .body.data as Array<{ side: string }>
        ).map((o) => o.side);
      expect(await sides('&status=closed&side=bid')).toEqual(['bid']);
      expect(await sides('&status=open&side=ask')).toEqual(['ask']);
      expect((await sides('')).sort()).toEqual(['ask', 'bid']);
      const trades = (await as(both.token).get('/trades').expect(200)).body
        .data as Array<{ id: number; mySide: string }>;
      expect(trades.map((x) => [x.id, x.mySide])).toEqual(
        expect.arrayContaining([
          [sale, 'sold'],
          [purchase, 'bought'],
        ]),
      );
    });

    it('still lets the office find both sides', async () => {
      const res = await as(t.admin).get(`/trades/${sale}`).expect(200);
      expect(res.body.data.buy.person.id).toBe(demo.buyer.id);
      expect(res.body.data.sell.person.id).toBe(both.id);
    });
  });

  describe('leaving', () => {
    it('loses every role when access is revoked, and regains them all', async () => {
      const leaver = await signUp(['buyer', 'seller']);
      const account = (
        await as(t.admin).get(`/participants/${leaver.id}`).expect(200)
      ).body.data.account as string;
      const roles = [Role.BUYER, Role.SELLER] as const;
      for (const r of roles)
        await expect(holds(account, r)).resolves.toBe(true);

      await as(t.admin)
        .post(`/participants/${leaver.id}/revoke`, {
          reason: 'contract_ended',
        })
        .expect(200);
      for (const r of roles)
        await expect(holds(account, r)).resolves.toBe(false);
      await as(leaver.token).get('/orders').expect(401);

      await as(t.admin)
        .post(`/participants/${leaver.id}/verify`, {})
        .expect(200);
      for (const r of roles)
        await expect(holds(account, r)).resolves.toBe(true);
    });

    it('keeps every role on a new key', async () => {
      const person = await signUp(['buyer', 'seller']);
      const before = (
        await as(t.admin).get(`/participants/${person.id}`).expect(200)
      ).body.data.account as string;
      await as(t.admin)
        .post(`/participants/${person.id}/replace-key`)
        .expect((res) => {
          expect([200, 201]).toContain(res.status);
        });
      const after = (
        await as(t.admin).get(`/participants/${person.id}`).expect(200)
      ).body.data.account as string;
      expect(after).not.toBe(before);
      await expect(holds(after, Role.BUYER)).resolves.toBe(true);
      await expect(holds(after, Role.SELLER)).resolves.toBe(true);
      await expect(holds(before, Role.SELLER)).resolves.toBe(false);
    });
  });
});
