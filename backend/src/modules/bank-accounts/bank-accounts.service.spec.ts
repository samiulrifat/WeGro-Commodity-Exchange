import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  actor,
  fakeDataSource,
  fakeQueryBuilder,
  fakeRepo,
  Role,
} from '../../../test/support/unit';
import { QueryFailedError } from 'typeorm';
import { BankAccountsService } from './bank-accounts.service';
import {
  type BankAccount,
  BankAccountStatus,
} from './entities/bank-account.entity';

const PAYEE = 'f1';
/** What is entered: the branch only by its routing number. */
const DETAILS = {
  holderName: 'Rahim Uddin',
  accountNumber: '0012345678',
  routingNumber: '035100000',
};
/** What is kept: the names come from the bank list. */
const STORED = {
  holderName: 'Rahim Uddin',
  bankName: 'KRISHI BANK',
  branchName: 'BOGRA',
  districtName: 'BOGRA',
  accountNumber: '0012345678',
  routingNumber: '035100000',
};
const BRANCH = {
  routingNumber: '035100000',
  name: 'BOGRA',
  branchCode: 0,
  bank: { code: 35, name: 'KRISHI BANK' },
  district: { code: 610, name: 'BOGRA' },
};

/** Bank accounts in memory, with the conditional updates the service relies on. */
function store() {
  const rows: BankAccount[] = [];
  let clock = 0;
  const match = (r: BankAccount, where: Partial<BankAccount>) =>
    Object.entries(where).every(([k, v]) => {
      const value = r[k as keyof BankAccount];
      // In(...) is the only operator used here.
      if (v && typeof v === 'object' && '_type' in v && v._type === 'in') {
        return (v as unknown as { _value: unknown[] })._value.includes(value);
      }
      return value === v;
    });
  const update = (where: Partial<BankAccount>, patch: Partial<BankAccount>) => {
    const hit = rows.filter((r) => match(r, where));
    hit.forEach((r) => Object.assign(r, patch));
    return Promise.resolve({ affected: hit.length });
  };
  const manager = fakeRepo({
    update: jest.fn((_e: unknown, w: Partial<BankAccount>, p: object) =>
      update(w, p),
    ),
    insert: jest.fn((_e: unknown, row: BankAccount) => {
      rows.push({
        ...row,
        createdAt: new Date(++clock * 1000),
        decidedById: null,
        decidedAt: null,
        rejectionReason: null,
      });
      return Promise.resolve({});
    }),
  });
  const accounts = fakeRepo({
    update: jest.fn(update),
    findOneBy: jest.fn((w: Partial<BankAccount>) =>
      Promise.resolve(rows.find((r) => match(r, w)) ?? null),
    ),
    find: jest.fn(({ where }: { where: Partial<BankAccount> }) =>
      Promise.resolve(
        rows
          .filter((r) => match(r, where))
          .sort((a, b) => +b.createdAt - +a.createdAt),
      ),
    ),
  });
  return { rows, manager, accounts };
}

describe('BankAccountsService', () => {
  const admin = actor(Role.ADMIN);
  const otherAdmin = actor(Role.ADMIN);

  const build = (payeeRole: Role | null = Role.SELLER) => {
    const s = store();
    const users = fakeRepo({
      findOne: jest.fn(() =>
        Promise.resolve(payeeRole ? { id: PAYEE, role: payeeRole } : null),
      ),
    });
    const crypto = {
      encrypt: (text: string, ctx: string) => `enc[${ctx}]${text}`,
      decrypt: (enc: string, ctx: string) => {
        const prefix = `enc[${ctx}]`;
        if (!enc.startsWith(prefix)) throw new Error('wrong context');
        return enc.slice(prefix.length);
      },
    };
    const writer = {
      send: jest.fn(() => Promise.resolve(1)),
      withRole: jest.fn(() => Promise.resolve([otherAdmin.id])),
    };
    const service = new BankAccountsService(
      fakeDataSource(s.manager) as never,
      s.accounts as never,
      users as never,
      crypto as never,
      { names: () => Promise.resolve(new Map()) } as never,
      writer as never,
      {
        find: (routing: string) =>
          Promise.resolve(routing === BRANCH.routingNumber ? BRANCH : null),
      } as never,
      { apply: (qb: unknown) => qb } as never,
    );
    jest
      .spyOn(
        (service as unknown as { logger: { error: () => void } }).logger,
        'error',
      )
      .mockImplementation(() => undefined);
    return { service, writer, ...s };
  };

  it('keeps details encrypted, bound to their row, until another admin verifies them', async () => {
    const { service, rows, writer } = build();
    const res = await service.submit(admin, PAYEE, DETAILS as never);
    expect(rows[0].detailsEnc).toBe(
      `enc[bank_accounts.details:${rows[0].id}]${JSON.stringify(STORED)}`,
    );
    expect(res.pending).toMatchObject({ ...STORED, status: 'pending' });
    expect(res.verified).toBeNull();
    // Other admins are asked to verify.
    expect(writer.withRole).toHaveBeenCalledWith(
      expect.anything(),
      [Role.ADMIN],
      [admin.id],
    );
    await expect(service.verify(admin, PAYEE)).rejects.toThrow(
      ForbiddenException,
    );
    const done = await service.verify(otherAdmin, PAYEE);
    expect(done.verified).toMatchObject({ status: 'verified' });
    expect(done.pending).toBeNull();
  });

  it('replaces details still waiting, and keeps the verified ones until the new are verified', async () => {
    const { service, rows } = build();
    await service.submit(admin, PAYEE, DETAILS as never);
    await service.verify(otherAdmin, PAYEE);
    await service.submit(admin, PAYEE, {
      ...DETAILS,
      accountNumber: '1',
    } as never);
    await service.submit(admin, PAYEE, {
      ...DETAILS,
      accountNumber: '2',
    } as never);
    expect(rows.map((r) => r.status)).toEqual([
      BankAccountStatus.VERIFIED,
      BankAccountStatus.SUPERSEDED,
      BankAccountStatus.PENDING,
    ]);
    await service.verify(otherAdmin, PAYEE);
    expect(rows.map((r) => r.status)).toEqual([
      BankAccountStatus.SUPERSEDED,
      BankAccountStatus.SUPERSEDED,
      BankAccountStatus.VERIFIED,
    ]);
  });

  it('refuses to re-enter details that are already verified', async () => {
    const { service } = build();
    await service.submit(admin, PAYEE, DETAILS as never);
    await service.verify(otherAdmin, PAYEE);
    await expect(
      service.submit(admin, PAYEE, DETAILS as never),
    ).rejects.toThrow(ConflictException);
  });

  it('records why details were rejected', async () => {
    const { service, rows } = build();
    await service.submit(admin, PAYEE, DETAILS as never);
    const res = await service.reject(otherAdmin, PAYEE, 'Name does not match');
    expect(rows[0]).toMatchObject({
      status: BankAccountStatus.REJECTED,
      rejectionReason: 'Name does not match',
    });
    expect(res.history).toHaveLength(1);
    await expect(service.reject(otherAdmin, PAYEE, 'x')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('shows full numbers to admins and the payee, and the last four to others', async () => {
    const { service } = build();
    await service.submit(admin, PAYEE, DETAILS as never);
    const own = await service.forUser(actor(Role.SELLER, { id: PAYEE }), PAYEE);
    expect(own.pending?.accountNumber).toBe('0012345678');
    const auditor = await service.forUser(actor(Role.AUDITOR), PAYEE);
    expect(auditor.pending?.accountNumber).toBe('••••••5678');
  });

  it('only buyers and sellers have accounts', async () => {
    await expect(
      build(Role.WAREHOUSE).service.submit(admin, PAYEE, DETAILS as never),
    ).rejects.toThrow(UnprocessableEntityException);
    // A buyer takes money out of their balance too.
    await expect(
      build(Role.BUYER).service.submit(admin, PAYEE, DETAILS as never),
    ).resolves.toBeDefined();
    await expect(build(null).service.forUser(admin, PAYEE)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('takes a partner bank’s details, named as the bank in the queue', async () => {
    // No person by that id: a bank, paid for the crop it sells.
    const s = build(null);
    s.manager.existsBy.mockResolvedValue(true);
    s.manager.find.mockResolvedValue([{ id: PAYEE, name: 'Sonali Bank' }]);
    await expect(
      s.service.submit(admin, PAYEE, DETAILS as never),
    ).resolves.toBeDefined();
    s.accounts.createQueryBuilder = jest.fn(
      () => fakeQueryBuilder({ getManyAndCount: [s.rows, 1] }).qb,
    );
    const queue = await s.service.listPending(otherAdmin, {
      skip: 0,
      limit: 20,
    } as never);
    expect(queue.items[0]).toMatchObject({
      owner: { id: PAYEE, name: 'Sonali Bank' },
      ownerRole: 'lender',
      isChange: false,
    });
    // Neither a person nor a bank: nobody to pay.
    await expect(
      build(null).service.submit(admin, PAYEE, DETAILS as never),
    ).rejects.toThrow(NotFoundException);
  });

  it('gives a payout sheet verified details and flags pending changes', async () => {
    const { service } = build();
    await service.submit(admin, PAYEE, DETAILS as never);
    await service.verify(otherAdmin, PAYEE);
    await service.submit(admin, PAYEE, {
      ...DETAILS,
      accountNumber: '9',
    } as never);
    const { verified, pendingChange } = await service.forPayout([PAYEE, PAYEE]);
    expect(verified.get(PAYEE)).toMatchObject(STORED);
    expect(pendingChange.has(PAYEE)).toBe(true);
    await expect(service.forPayout([])).resolves.toEqual({
      verified: new Map(),
      pendingChange: new Set(),
    });
  });

  it('takes the bank, branch and district from the list, refusing routing numbers not on it', async () => {
    const { service, rows } = build();
    await expect(
      service.submit(admin, PAYEE, {
        ...DETAILS,
        routingNumber: '999999999',
      } as never),
    ).rejects.toMatchObject({
      response: { code: 'BANK_BRANCH_NOT_FOUND' },
    });
    expect(rows).toHaveLength(0);
    // Names sent along are not used.
    const res = await service.submit(admin, PAYEE, {
      ...DETAILS,
      bankName: 'Made-up Bank',
    } as never);
    expect(res.pending?.bankName).toBe('KRISHI BANK');
  });

  it('reads details kept before the bank list as having no district', async () => {
    const { service, rows } = build();
    await service.submit(admin, PAYEE, DETAILS as never);
    const { districtName: _, ...older } = STORED;
    rows[0].detailsEnc = `enc[bank_accounts.details:${rows[0].id}]${JSON.stringify(older)}`;
    const res = await service.forUser(admin, PAYEE);
    expect(res.pending).toMatchObject({ ...older, districtName: null });
  });

  it('keeps the change when the notice fails', async () => {
    const { service, writer, rows } = build();
    writer.send.mockRejectedValueOnce(new Error('db hiccup'));
    await expect(
      service.submit(admin, PAYEE, DETAILS as never),
    ).resolves.toBeDefined();
    expect(rows).toHaveLength(1);
  });
  describe('two admins at once', () => {
    it('says other details were entered meanwhile, and passes other failures on', async () => {
      const { service, manager } = build();
      manager.insert.mockRejectedValueOnce(
        new QueryFailedError(
          'INSERT ...',
          [],
          new Error(
            'duplicate key value violates unique constraint "uq_bank_accounts_pending"',
          ),
        ),
      );
      await expect(
        service.submit(admin, PAYEE, DETAILS as never),
      ).rejects.toMatchObject({ response: { code: 'CHANGED_MEANWHILE' } });
      manager.insert.mockRejectedValueOnce(new Error('disk full'));
      await expect(
        service.submit(admin, PAYEE, DETAILS as never),
      ).rejects.toThrow('disk full');
    });

    it('says the details changed meanwhile when verifying or rejecting loses the race', async () => {
      const verifying = build();
      await verifying.service.submit(admin, PAYEE, DETAILS as never);
      verifying.manager.update.mockResolvedValue({ affected: 0 });
      await expect(
        verifying.service.verify(otherAdmin, PAYEE),
      ).rejects.toMatchObject({ response: { code: 'CHANGED_MEANWHILE' } });

      const rejecting = build();
      await rejecting.service.submit(admin, PAYEE, DETAILS as never);
      rejecting.accounts.update.mockResolvedValueOnce({ affected: 0 });
      await expect(
        rejecting.service.reject(otherAdmin, PAYEE, 'Wrong name'),
      ).rejects.toMatchObject({ response: { code: 'CHANGED_MEANWHILE' } });
    });
  });
});
