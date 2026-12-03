import {
  actor,
  fakeDataSource,
  fakeRepo,
  Role,
} from '../../../test/support/unit';
import { ReconciliationService, signedTaka } from './reconciliation.service';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const STRAY = '33333333-3333-4333-8333-333333333333';
const accounts = actor(Role.ACCOUNTS);

function build(
  opts: {
    ledger?: bigint;
    sums?: Array<string | null>;
    send?: () => Promise<unknown>;
  } = {},
) {
  const sums = [...(opts.sums ?? [null, null])];
  const manager = fakeRepo({
    create: jest.fn((_entity: unknown, x: object) => x),
    save: jest.fn((x: object) => Promise.resolve({ ...x, id: 'r1' })),
  });
  const dataSource = fakeDataSource(manager, {
    // An empty table sums to no row at all as often as to a NULL sum.
    query: jest.fn(() => {
      const sum = sums.shift();
      return Promise.resolve(sum === undefined ? [] : [{ sum }]);
    }),
  });
  const reconciliations = fakeRepo();
  const writer = {
    withRole: jest.fn(() => Promise.resolve(['admin'])),
    send: jest.fn(opts.send ?? (() => Promise.resolve())),
  };
  const service = new ReconciliationService(
    dataSource as never,
    reconciliations as never,
    fakeRepo({
      find: jest.fn(() => Promise.resolve([{ id: A }, { id: B }])),
    }) as never,
    {
      get: () => ({ total: () => Promise.resolve(opts.ledger ?? 0n) }),
    } as never,
    { names: () => Promise.resolve(new Map()) } as never,
    writer as never,
  );
  // What was saved, read back as the answer.
  jest.spyOn(service, 'one').mockImplementation(() => {
    const row = manager.save.mock.calls[0]![0] as Record<string, unknown>;
    return Promise.resolve(row as never);
  });
  return { service, manager, writer };
}

const both = (a: string, b: string) => ({
  balances: [
    { paymentAccountId: A, balance: a },
    { paymentAccountId: B, balance: b },
  ],
});

describe('ReconciliationService', () => {
  it('wants one balance for each balance account in use, and only those', async () => {
    for (const [balances, missing, unknown] of [
      [[{ paymentAccountId: A, balance: '1' }], [B], []],
      [
        [
          { paymentAccountId: A, balance: '1' },
          { paymentAccountId: B, balance: '1' },
          { paymentAccountId: STRAY, balance: '1' },
        ],
        [],
        [STRAY],
      ],
      [
        [
          { paymentAccountId: A, balance: '1' },
          { paymentAccountId: B, balance: '1' },
          { paymentAccountId: A, balance: '2' },
        ],
        [],
        [A],
      ],
    ] as const) {
      const { service, manager } = build();
      await expect(
        service.record(accounts, { balances: [...balances] }),
      ).rejects.toMatchObject({
        response: {
          code: 'RECONCILIATION_ACCOUNTS_MISMATCH',
          details: { missing, unknown },
        },
      });
      expect(manager.save).not.toHaveBeenCalled();
    }
  });

  it('matches when the bank holds the ledger, plus pay-ins not yet approved, less payouts not yet confirmed', async () => {
    const { service, manager, writer } = build({
      ledger: 5_000_000n,
      sums: ['2000000', '1000000'],
    });
    const result = await service.record(accounts, {
      ...both('40000', '20000'),
      note: '   ',
    });
    expect(result).toMatchObject({
      bankTotal: 6_000_000n,
      pendingPayIns: 2_000_000n,
      unconfirmedPayouts: 1_000_000n,
      difference: 0n,
      status: 'matched',
      note: null,
    });
    expect(manager.insert).toHaveBeenCalledWith(expect.anything(), [
      { reconciliationId: 'r1', paymentAccountId: A, balance: 4_000_000n },
      { reconciliationId: 'r1', paymentAccountId: B, balance: 2_000_000n },
    ]);
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('tells the super admin and admins of a shortfall, but not the one who found it', async () => {
    const { service, writer } = build({ ledger: 5_000_000n, sums: [] });
    const result = await service.record(accounts, {
      ...both('49999.50', '0'),
      note: ' Counted twice ',
    });
    expect(result).toMatchObject({
      difference: -50n,
      status: 'mismatch',
      note: 'Counted twice',
    });
    expect(writer.withRole).toHaveBeenCalledWith(
      expect.anything(),
      [Role.SUPER_ADMIN, Role.ADMIN],
      [accounts.id],
    );
    expect(writer.send).toHaveBeenCalledWith(expect.anything(), ['admin'], {
      category: 'action',
      kind: 'reconciliation.mismatch',
      title: 'The bank and the cash ledger differ by ৳-0.50',
      body: 'Check the latest count against the bank statements.',
      params: { difference: '-0.50' },
      subject: { type: 'reconciliation', id: 'r1' },
      key: 'reconciliation:r1:mismatch',
    });
  });

  it('keeps the result when telling admins fails', async () => {
    for (const failure of [new Error('mail down'), 'odd']) {
      const { service } = build({
        ledger: 0n,
        send: () => Promise.reject(failure),
      });
      await expect(
        service.record(accounts, both('1', '0')),
      ).resolves.toMatchObject({ status: 'mismatch', difference: 100n });
    }
  });

  it('answers a reconciliation that is not there as not found', async () => {
    const service = new ReconciliationService(
      fakeDataSource() as never,
      fakeRepo() as never,
      fakeRepo() as never,
      {} as never,
      { names: () => Promise.resolve(new Map()) } as never,
      {} as never,
    );
    await expect(service.one(A)).rejects.toMatchObject({
      response: { code: 'RECONCILIATION_NOT_FOUND' },
    });
  });

  it('writes a shortfall with its sign', () => {
    expect(signedTaka(-123_456n)).toBe('-1234.56');
    expect(signedTaka(0n)).toBe('0.00');
    expect(signedTaka(5n)).toBe('0.05');
  });

  it('finds a day, or words of the note, as written', async () => {
    const reconciliations = fakeRepo({
      findAndCount: jest.fn(() => Promise.resolve([[], 0])),
    });
    const service = new ReconciliationService(
      fakeDataSource() as never,
      reconciliations as never,
      fakeRepo() as never,
      {} as never,
      { names: () => Promise.resolve(new Map()) } as never,
      {} as never,
    );
    const where = async (q: object) => {
      await service.list({ page: 1, limit: 20, skip: 0, ...q } as never);
      const call = reconciliations.findAndCount.mock.lastCall as unknown as [
        { where: Record<string, unknown> },
      ];
      return call[0].where;
    };
    expect(await where({})).toEqual({});
    expect(await where({ q: ' 2026-12-03 ', status: 'mismatch' })).toEqual({
      status: 'mismatch',
      day: '2026-12-03',
    });
    const note = (await where({ q: '50%_off' })).note as { value: string };
    expect(note.value).toBe('%50\\%\\_off%');
  });
});
