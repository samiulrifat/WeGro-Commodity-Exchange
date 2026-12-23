import { QueryFailedError } from 'typeorm';
import {
  actor,
  fakeCrypto,
  fakeRepo,
  fakeTx,
  revert,
  Role,
  uniqueViolation,
} from '../../../test/support/unit';
import { WarehouseSite } from '../warehouse/entities/warehouse-site.entity';
import { WEGRO_LENDER_ID } from '../lenders/entities/lender.entity';
import { Language } from '../users/language';
import { ReleasesService } from './releases.service';
import { ReleaseStatus } from './releases.enums';

const RECEIPT = `0x${'ab'.repeat(32)}`;
const SITE = '11111111-1111-4111-8111-111111111111';

/** How each ledger call leaves the release, as its event would. */
const AFTER: Record<string, ReleaseStatus> = {
  requestRelease: ReleaseStatus.REQUESTED,
  recordHandover: ReleaseStatus.HANDED_OVER,
  confirmRelease: ReleaseStatus.CLOSED,
  disputeRelease: ReleaseStatus.DISPUTED,
  resolveRelease: ReleaseStatus.CLOSED,
  cancelRelease: ReleaseStatus.CANCELLED,
};

/** The service over fakes: a seller holding a 1,000 kg receipt at a site an operator runs. */
function setup(
  over: {
    language?: Language | null;
    productCode?: string | null;
    smsFails?: boolean;
    /** Who holds the receipt: the seller by default. */
    owner?: string;
    /** People's key indexes; 7 for anyone not named. */
    keys?: Record<string, number>;
  } = {},
) {
  const me = actor(Role.SELLER);
  const operator = actor(Role.WAREHOUSE);
  const rows = new Map<string, Record<string, unknown>>();
  const chain = fakeTx();
  const releases = fakeRepo({
    existsBy: jest.fn(() => Promise.resolve(false)),
    insert: jest.fn((row: Record<string, unknown>) => {
      rows.set(row.id as string, {
        codeTries: 0,
        handedOver: null,
        operatorId: null,
        handoverNotes: null,
        disputedById: null,
        createdAt: new Date(),
        ...row,
      });
      return Promise.resolve({});
    }),
    findOneBy: jest.fn(({ id }: { id: string }) =>
      Promise.resolve(rows.get(id) ?? null),
    ),
    findOneByOrFail: jest.fn(({ id }: { id: string }) =>
      Promise.resolve(rows.get(id)),
    ),
    update: jest.fn(({ id }: { id: string }, values: object) => {
      Object.assign(rows.get(id)!, values);
      return Promise.resolve({ affected: 1 });
    }),
    delete: jest.fn(({ id }: { id: string }) => {
      rows.delete(id);
      return Promise.resolve({ affected: 1 });
    }),
    query: jest.fn(() => Promise.resolve([{ held: null }])),
  });
  const site = { id: SITE, name: 'Bogura Hub' };
  const product = { code: 'MAIZE-BOG', name: 'Maize', nameBn: 'ভুট্টা' };
  Object.assign(releases, {
    manager: {
      find: jest.fn(() => Promise.resolve([])),
      findOneByOrFail: jest.fn(() => Promise.resolve(site)),
      findOneBy: jest.fn(() => Promise.resolve(product)),
      findBy: jest.fn((entity: unknown) =>
        Promise.resolve(entity === WarehouseSite ? [site] : [product]),
      ),
    },
  });
  const receipt = {
    id: RECEIPT,
    ownerId: over.owner ?? me.id,
    siteId: SITE,
    status: 'issued',
    purpose: 'for_sale',
    quantity: 1000,
    unitKg: 100,
    produceCode: 'MAIZE',
    productCode:
      over.productCode === undefined ? 'MAIZE-BOG' : over.productCode,
    expiresOn: '2027-04-12',
  };
  const receipts = fakeRepo({
    findOneBy: jest.fn(() => Promise.resolve(receipt)),
    findOne: jest.fn(() => Promise.resolve(receipt)),
    findOneByOrFail: jest.fn(() => Promise.resolve(receipt)),
    findBy: jest.fn(() => Promise.resolve([receipt])),
  });
  const operators = fakeRepo({
    findOneBy: jest.fn(({ operatorId }: { operatorId: string }) =>
      Promise.resolve(
        operatorId === operator.id ? { operatorId, siteId: SITE } : null,
      ),
    ),
  });
  const users = fakeRepo({
    findOneByOrFail: jest.fn(({ id }: { id: string }) =>
      Promise.resolve({
        id,
        keyIndex: over.keys?.[id] ?? 7,
        language: over.language === undefined ? null : over.language,
      }),
    ),
  });
  const details = fakeRepo({
    findOneByOrFail: jest.fn(() =>
      Promise.resolve({ userId: me.id, phoneEnc: 'x' }),
    ),
  });
  const codec = { openPhone: jest.fn(() => '+8801711000000') };
  const sms = {
    send: jest.fn(() =>
      over.smsFails
        ? Promise.reject(new Error('gateway down'))
        : Promise.resolve(),
    ),
  };
  const people = {
    names: jest.fn((ids: string[]) =>
      Promise.resolve(new Map(ids.map((i) => [i, `Name of ${i}`]))),
    ),
  };
  const applier = {
    apply: jest.fn(() => {
      const last = chain.sent.at(-1)!;
      const id = [...rows.keys()].find(
        (k) => `0x${'0'.repeat(32)}${k.replace(/-/g, '')}` === last.args[0],
      )!;
      rows.get(id)!.status = AFTER[last.method];
      return Promise.resolve();
    }),
  };
  const service = new ReleasesService(
    releases as never,
    receipts as never,
    operators as never,
    users as never,
    details as never,
    codec as never,
    fakeCrypto() as never,
    sms as never,
    people as never,
    { condition: jest.fn(() => null) } as never,
    chain.tx as never,
    applier as never,
  );
  return { service, me, operator, rows, chain, releases, sms };
}

describe('ReleasesService', () => {
  it('texts the code in Bengali to a Bengali-speaking holder', async () => {
    const s = setup({ language: Language.BENGALI });
    const r = await s.service.request(s.me, {
      receiptId: RECEIPT,
      quantity: 1000,
    });
    expect(s.sms.send).toHaveBeenCalledWith(
      '+8801711000000',
      expect.stringContaining(`ভুট্টা ১,০০০ কেজি তোলার কোড ${r.code}`),
    );
  });

  it('keeps the request when the SMS fails: the holder has the code in the app', async () => {
    const s = setup({ smsFails: true, productCode: null });
    const r = await s.service.request(s.me, {
      receiptId: RECEIPT,
      quantity: 500,
    });
    expect(r).toMatchObject({ status: 'requested', product: null });
    expect(r.code).toMatch(/^\d{6}$/);
    // Without a product, the crop's code names it.
    expect(s.sms.send).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('500 kg of MAIZE at Bogura Hub'),
    );
  });

  it('answers a request that lost the race for the receipt as already open', async () => {
    const s = setup();
    s.releases.insert.mockRejectedValueOnce(uniqueViolation());
    await expect(
      s.service.request(s.me, { receiptId: RECEIPT, quantity: 100 }),
    ).rejects.toMatchObject({ response: { code: 'RELEASE_OPEN' } });
    const other = new QueryFailedError('INSERT', [], new Error('disk full'));
    s.releases.insert.mockRejectedValueOnce(other);
    await expect(
      s.service.request(s.me, { receiptId: RECEIPT, quantity: 100 }),
    ).rejects.toBe(other);
  });

  it('drops a request the ledger refuses, and keeps one whose fate is unknown', async () => {
    const s = setup();
    s.chain.fail(revert('ReleaseOpen'));
    await expect(
      s.service.request(s.me, { receiptId: RECEIPT, quantity: 100 }),
    ).rejects.toMatchObject({ revert: { name: 'ReleaseOpen' } });
    expect(s.rows.size).toBe(0);
    s.chain.fail(new Error('node unreachable'));
    await expect(
      s.service.request(s.me, { receiptId: RECEIPT, quantity: 100 }),
    ).rejects.toThrow('node unreachable');
    expect(s.rows.size).toBe(1);
  });

  it('takes the hand-over record back if the ledger refuses it, and only confirms once it is on the ledger', async () => {
    const s = setup();
    const r = await s.service.request(s.me, {
      receiptId: RECEIPT,
      quantity: 1000,
    });
    const body = { quantity: 1000, code: r.code!, notes: 'Truck, 20 bags' };
    s.chain.fail(revert('NotSiteOperator'));
    await expect(s.service.handOver(s.operator, r.id, body)).rejects.toThrow();
    expect(s.rows.get(r.id)).toMatchObject({
      handoverNotes: null,
      handoverHash: null,
      status: 'requested',
    });
    s.chain.fail(new Error('timeout'));
    await expect(s.service.handOver(s.operator, r.id, body)).rejects.toThrow(
      'timeout',
    );
    expect(s.rows.get(r.id)!.handoverNotes).toBe('Truck, 20 bags');

    // Recorded, but the confirmation did not go through: the code again sends just that.
    s.rows.get(r.id)!.status = ReleaseStatus.HANDED_OVER;
    const before = s.chain.methods().length;
    const done = await s.service.handOver(s.operator, r.id, body);
    expect(s.chain.methods().slice(before)).toEqual(['confirmRelease']);
    expect(s.chain.sent.at(-1)!.signer).toBe(7); // the holder's key
    expect(done.status).toBe('closed');
  });

  it('lets who acts for a lender collect its crop, always by someone named', async () => {
    const admin = actor(Role.ADMIN);
    const s = setup({
      owner: WEGRO_LENDER_ID,
      keys: { [admin.id]: 42 },
    });
    const ask = { receiptId: RECEIPT, quantity: 400 };
    // Not the trader's, nor Accounts' to collect.
    await expect(s.service.request(s.me, ask)).rejects.toMatchObject({
      response: { code: 'RECEIPT_NOT_FOUND' },
    });
    await expect(
      s.service.request(actor(Role.ACCOUNTS), ask),
    ).rejects.toMatchObject({ response: { code: 'RECEIPT_NOT_FOUND' } });
    // A lender sends nobody itself: who collects is named.
    await expect(s.service.request(admin, ask)).rejects.toMatchObject({
      response: { code: 'COLLECTOR_REQUIRED' },
    });
    const r = await s.service.request(admin, {
      ...ask,
      collector: { name: 'Jamal Uddin', phone: '01711000000' },
    });
    expect(s.rows.get(r.id)).toMatchObject({
      holderId: WEGRO_LENDER_ID,
      requestedById: admin.id,
    });
    expect(s.chain.sent.at(-1)).toMatchObject({
      method: 'requestRelease',
      signer: admin.keyIndex,
    });
    // The hand-over is confirmed with the key of who asked.
    await s.service.handOver(s.operator, r.id, {
      quantity: 400,
      code: r.code!,
      notes: null,
    } as never);
    expect(s.chain.sent.at(-1)).toMatchObject({
      method: 'confirmRelease',
      signer: 42,
    });
  });

  it('takes a dispute reason back if the ledger refuses it', async () => {
    const s = setup();
    const r = await s.service.request(s.me, {
      receiptId: RECEIPT,
      quantity: 1000,
    });
    s.chain.fail(revert('WrongReleaseStatus'));
    await expect(
      s.service.dispute(s.me, r.id, 'Turned away'),
    ).rejects.toThrow();
    expect(s.rows.get(r.id)).toMatchObject({
      disputeReason: null,
      disputedById: null,
    });
    s.chain.fail(new Error('timeout'));
    await expect(s.service.dispute(s.me, r.id, 'Turned away')).rejects.toThrow(
      'timeout',
    );
    expect(s.rows.get(r.id)!.disputeReason).toBe('Turned away');
  });

  it('never shows a request not yet on the ledger', async () => {
    const s = setup();
    s.chain.fail(new Error('timeout'));
    await expect(
      s.service.request(s.me, { receiptId: RECEIPT, quantity: 100 }),
    ).rejects.toThrow();
    const [id] = [...s.rows.keys()];
    await expect(s.service.one(s.me, id!)).rejects.toMatchObject({
      response: { code: 'RELEASE_NOT_FOUND' },
    });
  });
});
