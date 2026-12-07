/** Collecting crop end to end: the request, the gate code, the hand-over, disputes. */
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
import { bdDate } from '../src/common/time/bd-dates';
import { MemorySmsSender, SmsSender } from '../src/modules/auth/sms/sms-sender';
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

interface Release {
  id: string;
  status: string;
  quantity: number;
  handedOver: number | null;
  code: string | null;
  codeLocked: boolean;
  holder: { id: string; fullName: string } | null;
  collector: { name: string; phone: string } | null;
  operator: { id: string } | null;
  disputedBy: string | null;
  receipt: { id: string; quantity: number };
}

describe('Collection (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  let sms: MemorySmsSender;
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

  const ask = (body: object) => as(t.seller).post('/releases', body);
  const handOver = (id: string, quantity: number, code: string) =>
    as(t.warehouse).post(`/releases/${id}/hand-over`, {
      quantity,
      code,
      notes: 'Truck, 20 bags, weighbridge slip 4471',
    });
  const release = async (token: string, id: string) =>
    (await as(token).get(`/releases/${id}`).expect(200)).body.data as Release;
  const receipt = async (id: string) =>
    (await as(t.seller).get(`/warehouse-receipts/${id}`).expect(200)).body
      .data as {
      quantity: number;
      status: string;
      releasing: number;
      openReleaseId: string | null;
      heldForOrders: number;
      heldIn: Array<{ units: number[] }>;
      collectedAt: string | null;
    };
  const units = (r: { heldIn: Array<{ units: number[] }> }) =>
    r.heldIn.reduce((n, p) => n + p.units.length, 0);
  /** A collection's notices in someone's inbox: kind and category, with params. */
  const notes = async (token: string, id: string) => {
    // Written right after the action commits; give them a moment.
    await new Promise((r) => setTimeout(r, 50));
    const items = (await as(token).get('/notifications?limit=100').expect(200))
      .body.data.items as Array<{
      kind: string;
      category: string;
      params: Record<string, unknown>;
      subject: { type: string; id: string } | null;
    }>;
    return items.filter((n) => n.subject?.id === id);
  };
  const kinds = async (token: string, id: string) =>
    (await notes(token, id)).map((n) => `${n.category}:${n.kind}`).sort();
  /** Lets a new code go out at once, as if the minute had passed. */
  const minuteLater = (id: string) =>
    db.query(
      `UPDATE "releases" SET "code_sent_at" = now() - interval '2 minutes' WHERE "id" = $1`,
      [id],
    );

  beforeAll(async () => {
    chain = await startChainApp({ DEMO_MODE: 'true' });
    http = request(chain.app.getHttpServer());
    db = chain.app.get(DataSource);
    sms = chain.app.get(SmsSender) as MemorySmsSender;
    await waitForDemoAccounts(chain);
    for (const r of [
      Role.SUPER_ADMIN,
      Role.ADMIN,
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
  });

  afterAll(async () => {
    await chain?.close();
  });

  it('collects part of a receipt with the code at the gate, then the rest', async () => {
    const id = await m.receipt({ quantity: 5000 });
    const before = units(await receipt(id));

    // Checked before the ledger: whole units, no more than is free, the holder's own.
    const odd = await ask({ receiptId: id, quantity: 150 }).expect(422);
    expect(odd.body).toMatchObject({
      code: 'RELEASE_QUANTITY_INVALID',
      details: { available: 5000 },
    });
    await ask({ receiptId: id, quantity: 5100 }).expect(422);
    const notMine = await as(t.buyer)
      .post('/releases', { receiptId: id, quantity: 100 })
      .expect(404);
    expect(notMine.body.code).toBe('RECEIPT_NOT_FOUND');
    await as(t.warehouse)
      .post('/releases', { receiptId: id, quantity: 100 })
      .expect(403);

    const sent = sms.outbox.length;
    const asked = (await ask({ receiptId: id, quantity: 2000 }).expect(201))
      .body.data as Release;
    expect(asked).toMatchObject({
      status: 'requested',
      quantity: 2000,
      handedOver: null,
      collector: null,
      codeLocked: false,
      holder: { id: user.seller.id },
    });
    expect(asked.code).toMatch(/^\d{6}$/);
    // The holder collects: the code goes to their own number.
    expect(sms.outbox.slice(sent)).toHaveLength(1);
    expect(sms.outbox.at(-1)!.text).toContain(asked.code!);
    expect(sms.outbox.at(-1)!.text).toContain('2,000 kg');
    // The site has crop to hand over; the holder asked, so is not told.
    expect(await notes(t.warehouse, asked.id)).toMatchObject([
      {
        category: 'action',
        kind: 'release.requested',
        params: { quantity: '2000', site: expect.any(String) },
        subject: { type: 'release', id: asked.id },
      },
    ]);
    expect(await kinds(t.seller, asked.id)).toEqual([]);

    // Set aside: one request at a time, and not on offer.
    expect(await receipt(id)).toMatchObject({
      releasing: 2000,
      openReleaseId: asked.id,
      heldForOrders: 0,
    });
    const again = await ask({ receiptId: id, quantity: 100 }).expect(409);
    expect(again.body.code).toBe('RELEASE_OPEN');
    await as(t.admin)
      .put(`/products/${await m.product('MAIZE')}/opening-price`, {
        price: '30',
      })
      .expect(200);
    const short = await as(t.seller)
      .post('/orders/asks', {
        receiptId: id,
        quantity: 3100,
        minQuantity: 100,
        price: '30',
        endsOn: await day(3),
      })
      .expect(422);
    expect(short.body).toMatchObject({
      code: 'ORDER_RECEIPT_SHORT',
      details: { free: 3000 },
    });

    // The site sees it, with the holder and without the code; nobody else does.
    const queue = (
      await as(t.warehouse).get('/releases?status=open').expect(200)
    ).body.data as Release[];
    expect(queue.map((r) => r.id)).toContain(asked.id);
    const atGate = await release(t.warehouse, asked.id);
    expect(atGate.code).toBeNull();
    expect(atGate.holder?.fullName).toBeTruthy();
    await as(t.buyer).get(`/releases/${asked.id}`).expect(404);
    await as(t.inspector).get(`/releases/${asked.id}`).expect(403);
    await as(t.warehouse).post(`/releases/${asked.id}/cancel`).expect(403);

    // A wrong code counts; the right one hands 1,500 kg over and closes it.
    const wrong = asked.code === '000000' ? '111111' : '000000';
    const miss = await handOver(asked.id, 1500, wrong).expect(422);
    expect(miss.body).toMatchObject({
      code: 'RELEASE_CODE_WRONG',
      details: { triesLeft: 4 },
    });
    const over = await handOver(asked.id, 2100, asked.code!).expect(422);
    expect(over.body).toMatchObject({
      code: 'RELEASE_QUANTITY_INVALID',
      details: { available: 2000 },
    });
    const closed = (await handOver(asked.id, 1500, asked.code!).expect(200))
      .body.data as Release;
    expect(closed).toMatchObject({
      status: 'closed',
      handedOver: 1500,
      operator: { id: user.warehouse.id },
    });
    const after = await receipt(id);
    expect(after).toMatchObject({
      quantity: 3500,
      status: 'issued',
      releasing: 0,
      openReleaseId: null,
    });
    expect(units(after)).toBe(before - 15);
    // The holder hears what left, though their own key confirmed it at the gate.
    expect(await notes(t.seller, asked.id)).toMatchObject([
      { kind: 'release.closed', params: { quantity: '1500' } },
    ]);
    expect(await kinds(t.warehouse, asked.id)).toEqual([
      'action:release.requested',
    ]);
    // The holder's copy: no code once closed, no operator name.
    expect(await release(t.seller, asked.id)).toMatchObject({
      status: 'closed',
      code: null,
      operator: null,
    });
    await handOver(asked.id, 1500, asked.code!).expect(409);

    // The rest, collected by someone the holder names.
    const named = (
      await ask({
        receiptId: id,
        quantity: 3500,
        collector: { name: 'Abdul Karim', phone: '01712 345678' },
      }).expect(201)
    ).body.data as Release;
    expect(named.collector).toEqual({
      name: 'Abdul Karim',
      phone: '+8801712345678',
    });
    expect(sms.outbox.at(-1)).toMatchObject({ phone: '+8801712345678' });
    expect(sms.outbox.at(-1)!.text).toContain(named.code!);
    const done = (await handOver(named.id, 3500, named.code!).expect(200)).body
      .data as Release;
    expect(done.status).toBe('closed');
    const gone = await receipt(id);
    expect(gone).toMatchObject({ quantity: 0, status: 'collected' });
    expect(gone.collectedAt).toBeTruthy();
    expect(units(gone)).toBe(0);
    const finished = await ask({ receiptId: id, quantity: 100 }).expect(409);
    expect(finished.body.code).toBe('RECEIPT_NOT_ISSUED');

    // Each step on the ledger, in the release's history, once indexed.
    await chain.app.get(EventIndexerService).catchUp();
    const history = (
      await as(t.auditor).get(`/audit/history/release/${asked.id}`).expect(200)
    ).body.data as Array<{ event: string }>;
    expect(history.map((e) => e.event).sort()).toEqual([
      'HandoverRecorded',
      'ReleaseClosed',
      'ReleaseRequested',
    ]);
  });

  it('stops a code after five wrong tries, until the holder sends a new one', async () => {
    const id = await m.receipt({ quantity: 1000 });
    const bad = await ask({
      receiptId: id,
      quantity: 1000,
      collector: { name: 'Abdul Karim', phone: '12345' },
    }).expect(422);
    expect(bad.body.code).toBe('PHONE_INVALID');
    const asked = (await ask({ receiptId: id, quantity: 1000 }).expect(201))
      .body.data as Release;
    const wrong = asked.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) await handOver(asked.id, 1000, wrong);
    const fifth = await handOver(asked.id, 1000, wrong).expect(422);
    expect(fifth.body.code).toBe('RELEASE_CODE_LOCKED');
    const locked = await handOver(asked.id, 1000, asked.code!).expect(422);
    expect(locked.body.code).toBe('RELEASE_CODE_LOCKED');
    expect((await release(t.seller, asked.id)).codeLocked).toBe(true);

    // A new code: not within the minute, then a fresh one with every try back.
    const soon = await as(t.seller)
      .post(`/releases/${asked.id}/code`)
      .expect(429);
    expect(soon.body.code).toBe('RELEASE_CODE_TOO_SOON');
    await as(t.buyer).post(`/releases/${asked.id}/code`).expect(404);
    await minuteLater(asked.id);
    const fresh = (
      await as(t.seller).post(`/releases/${asked.id}/code`).expect(200)
    ).body.data as Release;
    expect(fresh.codeLocked).toBe(false);
    expect(sms.outbox.at(-1)!.text).toContain(fresh.code!);
    await handOver(asked.id, 1000, fresh.code!).expect(200);
  });

  it('lets the holder take a request back until the crop is handed over', async () => {
    const id = await m.receipt({ quantity: 1000 });
    const asked = (await ask({ receiptId: id, quantity: 600 }).expect(201)).body
      .data as Release;
    await as(t.buyer).post(`/releases/${asked.id}/cancel`).expect(404);
    const back = (
      await as(t.seller).post(`/releases/${asked.id}/cancel`).expect(200)
    ).body.data as Release;
    expect(back).toMatchObject({ status: 'cancelled', code: null });
    expect(await notes(t.warehouse, asked.id)).toMatchObject([
      { kind: 'release.cancelled', params: { site: expect.any(String) } },
      { kind: 'release.requested' },
    ]);
    expect(await kinds(t.seller, asked.id)).toEqual([]);
    expect(await receipt(id)).toMatchObject({
      quantity: 1000,
      releasing: 0,
      openReleaseId: null,
    });
    const twice = await as(t.seller)
      .post(`/releases/${asked.id}/cancel`)
      .expect(409);
    expect(twice.body).toMatchObject({
      code: 'RELEASE_WRONG_STATUS',
      details: { status: 'cancelled' },
    });
    await minuteLater(asked.id);
    await as(t.seller).post(`/releases/${asked.id}/code`).expect(409);
  });

  it('takes a disputed collection to an admin, who settles what left the warehouse', async () => {
    const id = await m.receipt({ quantity: 3000 });
    const asked = (await ask({ receiptId: id, quantity: 2000 }).expect(201))
      .body.data as Release;
    // Only a dispute is settled, and only the holder or the site disputes.
    await as(t.admin)
      .post(`/releases/${asked.id}/resolve`, { quantity: 0, reason: 'x x x' })
      .expect(409);
    await as(t.buyer)
      .post(`/releases/${asked.id}/dispute`, { reason: 'Not mine' })
      .expect(404);
    const raised = (
      await as(t.warehouse)
        .post(`/releases/${asked.id}/dispute`, {
          reason: 'The collector says 2 bags are short',
        })
        .expect(200)
    ).body.data as Release;
    expect(raised).toMatchObject({
      status: 'disputed',
      disputedBy: 'operator',
    });
    await handOver(asked.id, 2000, asked.code!).expect(409);
    // Admins settle it; the holder hears of it; the operator raised it.
    expect(await kinds(t.admin, asked.id)).toEqual(['action:release.disputed']);
    expect(await notes(t.seller, asked.id)).toMatchObject([
      {
        category: 'outcome',
        kind: 'release.disputed',
        params: { reason: 'The collector says 2 bags are short' },
      },
    ]);
    expect(await kinds(t.warehouse, asked.id)).toEqual([
      'action:release.requested',
    ]);
    await as(t.seller)
      .post(`/releases/${asked.id}/dispute`, { reason: 'Again please' })
      .expect(409);
    // The holder's copy shows no code while it waits.
    expect((await release(t.seller, asked.id)).code).toBeNull();

    // Admins and auditors see every one; only an admin settles.
    const disputes = (
      await as(t.auditor).get('/releases?status=disputed').expect(200)
    ).body.data as Release[];
    expect(disputes.map((r) => r.id)).toContain(asked.id);
    await as(t.auditor)
      .post(`/releases/${asked.id}/resolve`, { quantity: 0, reason: 'x x x' })
      .expect(403);
    const tooMuch = await as(t.admin)
      .post(`/releases/${asked.id}/resolve`, {
        quantity: 2100,
        reason: 'Weighed again',
      })
      .expect(422);
    expect(tooMuch.body.code).toBe('RELEASE_QUANTITY_INVALID');
    const settled = (
      await as(t.admin)
        .post(`/releases/${asked.id}/resolve`, {
          quantity: 1800,
          reason: 'Weighed again with both present: 1,800 kg left',
        })
        .expect(200)
    ).body.data as Release;
    expect(settled).toMatchObject({ status: 'closed', handedOver: 1800 });
    expect(await receipt(id)).toMatchObject({ quantity: 1200, releasing: 0 });
    for (const token of [t.seller, t.warehouse]) {
      expect(
        (await notes(token, asked.id)).find(
          (n) => n.kind === 'release.settled',
        ),
      ).toMatchObject({
        params: {
          quantity: '1800',
          reason: 'Weighed again with both present: 1,800 kg left',
        },
      });
    }
    expect(await kinds(t.admin, asked.id)).toEqual(['action:release.disputed']);

    // The holder disputes the next; the super admin finds nothing left.
    const next = (await ask({ receiptId: id, quantity: 1200 }).expect(201)).body
      .data as Release;
    expect(
      (
        (
          await as(t.seller)
            .post(`/releases/${next.id}/dispute`, {
              reason: 'Turned away at the gate',
            })
            .expect(200)
        ).body.data as Release
      ).disputedBy,
    ).toBe('holder');
    const cancelled = (
      await as(t.super_admin)
        .post(`/releases/${next.id}/resolve`, {
          quantity: 0,
          reason: 'Nothing left the warehouse',
        })
        .expect(200)
    ).body.data as Release;
    expect(cancelled.status).toBe('cancelled');
    expect(await kinds(t.warehouse, next.id)).toEqual([
      'action:release.requested',
      'outcome:release.disputed',
      'outcome:release.settled',
    ]);
    expect(await notes(t.seller, next.id)).toMatchObject([
      {
        kind: 'release.settled',
        params: { quantity: '0', reason: 'Nothing left the warehouse' },
      },
    ]);
    expect(await kinds(t.super_admin, next.id)).toEqual([]);
    expect(await receipt(id)).toMatchObject({ quantity: 1200, releasing: 0 });
  });

  it('finds requests by receipt number, product or holder', async () => {
    const id = await m.receipt({ quantity: 1000 });
    const asked = (await ask({ receiptId: id, quantity: 100 }).expect(201)).body
      .data as Release;
    const find = async (token: string, q: string) =>
      (
        (
          await as(token)
            .get(`/releases?q=${encodeURIComponent(q)}`)
            .expect(200)
        ).body.data as Release[]
      ).map((r) => r.id);
    expect(await find(t.seller, `WR-${id.slice(2, 10)}`)).toContain(asked.id);
    expect(await find(t.seller, await m.product('MAIZE'))).toContain(asked.id);
    const holderName = (await release(t.admin, asked.id)).holder!.fullName;
    expect(await find(t.admin, holderName)).toContain(asked.id);
    expect(await find(t.warehouse, holderName)).toContain(asked.id);
    // A trader finds only their own, and never by a person.
    expect(await find(t.seller, holderName)).not.toContain(asked.id);
    expect(await find(t.buyer, `WR-${id.slice(2, 10)}`)).toEqual([]);
    const closedOnes = (
      await as(t.seller).get('/releases?status=closed').expect(200)
    ).body.data as Release[];
    expect(closedOnes.every((r) => r.status === 'closed')).toBe(true);
    await as(t.seller).post(`/releases/${asked.id}/cancel`).expect(200);
  });

  it('collects a receipt past its term, and the database agrees with the ledger', async () => {
    const id = await m.receipt({ quantity: 500 });
    await travel(chain.app, 200 * 86_400);
    const asked = (await ask({ receiptId: id, quantity: 500 }).expect(201)).body
      .data as Release;
    await handOver(asked.id, 500, asked.code!).expect(200);
    expect((await receipt(id)).status).toBe('collected');

    const findings = (await ledgerDisagreements(chain)).filter(
      (f) => f.type === 'release' || f.type === 'receipt',
    );
    expect(findings).toEqual([]);
    const check = await as(t.auditor)
      .get(`/audit/verify/release/${asked.id}`)
      .expect(200);
    expect(check.body.data).toMatchObject({ onLedger: true, mismatches: [] });
  });
});
