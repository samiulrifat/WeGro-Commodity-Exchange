import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { uuidToBytes32, ZERO_BYTES32 } from '../../blockchain/utils/ids';
import { QueryFailedError } from 'typeorm';
import { IdentityCryptoService } from '../../common/crypto/identity-crypto.service';
import {
  actor,
  ChainState,
  config,
  fakeQueryBuilder,
  fakeRepo,
  fakeTx,
  matchesWhere,
  ParticipantStatus,
  revert,
  Role,
} from '../../../test/support/unit';
import { PersonalDetails } from '../users/entities/personal-details.entity';
import { User } from '../users/entities/user.entity';
import { PersonalDetailsCodec } from '../users/personal-details.codec';
import { CHAIN_ROLE, type ParticipantRole } from '../users/roles';
import {
  assertConfirmed,
  mapUniqueViolation,
  maskEmail,
  ParticipantsService,
} from './participants.service';

const codec = new PersonalDetailsCodec(
  new IdentityCryptoService(config({ IDENTITY_MASTER_KEY: 'ab'.repeat(32) })),
);

const person = {
  fullName: 'Rahim Uddin',
  phone: '01711000001',
  nid: '5839204716',
  dateOfBirth: '1980-05-05',
  district: 'BOGURA',
  address: 'Village 1, Shibganj, Bogura',
};

/**
 * People and their encrypted details in memory, and a ledger that records
 * what registration sent and answers getParticipant from it.
 */
function world() {
  const users: User[] = [];
  const details: PersonalDetails[] = [];
  const extraOnLedger = new Map<string, string[]>();
  const ledger = new Map<
    string,
    { status: number; role: string; account: string; detailsHash: string }
  >();
  const find = (id: string) => users.find((u) => u.id === id) ?? null;
  const manager = fakeRepo({
    insert: jest.fn((entity: unknown, row: object) => {
      // Column defaults the database would fill in.
      if (entity === User)
        users.push({
          pendingKeyIndex: null,
          statusReason: null,
          tokenVersion: 0,
          ...row,
        } as User);
      if (entity === PersonalDetails) details.push(row as PersonalDetails);
      return Promise.resolve({});
    }),
    update: jest.fn((_e: unknown, where: { id: string }, patch: object) => {
      Object.assign(find(where.id)!, patch);
      return Promise.resolve({ affected: 1 });
    }),
  });
  const usersRepo = fakeRepo({
    exists: jest.fn(({ where }: { where: Record<string, unknown> }) =>
      Promise.resolve(users.some((u) => matchesWhere(u as never, where))),
    ),
    findOne: jest.fn(({ where }: { where: { id: string } }) => {
      const u = find(where.id);
      return Promise.resolve(
        u && {
          ...u,
          details: details.find((d) => d.userId === u.id) ?? null,
        },
      );
    }),
    update: jest.fn(({ id }: { id: string }, patch: object) => {
      Object.assign(find(id)!, patch);
      return Promise.resolve({ affected: 1 });
    }),
    delete: jest.fn(({ id }: { id: string }) => {
      users.splice(users.indexOf(find(id)!), 1);
      return Promise.resolve({ affected: 1 });
    }),
    find: jest.fn(({ where }: { where: Record<string, unknown> }) =>
      Promise.resolve(users.filter((u) => matchesWhere(u as never, where))),
    ),
    // Sign-ups still waiting for the ledger, with their details.
    createQueryBuilder: jest.fn(
      () =>
        fakeQueryBuilder({
          getMany: users
            .filter((u) => u.chainState === ChainState.SUBMITTED)
            .map((u) => ({
              ...u,
              details: details.find((d) => d.userId === u.id),
            })),
        }).qb,
    ),
  });
  const detailsRepo = fakeRepo({
    exists: jest.fn(({ where }: { where: Record<string, unknown> }) =>
      Promise.resolve(details.some((d) => matchesWhere(d as never, where))),
    ),
  });
  const chain = fakeTx((call) => {
    const [id] = call.args as [string];
    if (call.method === 'registerParticipant') {
      const [, role, account, detailsHash] = call.args as string[];
      ledger.set(id, { status: 1, role, account, detailsHash });
    }
    if (call.method === 'selfRegisterParticipant') {
      const [, roles, account, detailsHash] = call.args as [
        string,
        string[],
        string,
        string,
      ];
      ledger.set(id, { status: 2, role: roles[0], account, detailsHash });
      extraOnLedger.set(id, roles.slice(1));
    }
    if (call.method === 'verifyParticipant') ledger.get(id)!.status = 2;
    if (call.method === 'rejectParticipant') ledger.get(id)!.status = 3;
    return [];
  });
  // The receipt applier would copy ledger events into the users table.
  const receipts = {
    apply: jest.fn(() => {
      for (const u of users) {
        const l = ledger.get(uuidToBytes32(u.id));
        if (!l) continue;
        u.chainState = ChainState.CONFIRMED;
        u.status = (['', 'pending', 'verified', 'rejected'] as const)[
          l.status
        ] as ParticipantStatus;
      }
      return Promise.resolve();
    }),
    announce: jest.fn(() => Promise.resolve()),
  };
  const contracts = {
    get: () => ({
      extraRolesOf: jest.fn((id: string) =>
        Promise.resolve(extraOnLedger.get(id) ?? []),
      ),
      getParticipant: jest.fn((id: string) =>
        Promise.resolve(
          ledger.get(id) ?? {
            status: 0,
            role: ZERO_BYTES32,
            account: '0x0000000000000000000000000000000000000000',
            detailsHash: ZERO_BYTES32,
          },
        ),
      ),
    }),
  };
  let nextKey = 100;
  const keys = {
    allocateIndex: jest.fn(() => Promise.resolve(++nextKey)),
    addressOf: (i: number) => `0x${String(i).padStart(40, '0')}`,
  };
  const tokens = { revokeAllForUser: jest.fn(() => Promise.resolve()) };
  const sms = { send: jest.fn(() => Promise.resolve()) };
  // Every sign-up code matches.
  const codes = {
    check: jest.fn(() => Promise.resolve({ ok: true, row: { id: 1 } })),
    close: jest.fn(() => Promise.resolve()),
  };
  const dataSource = {
    transaction: jest.fn((work: (m: unknown) => unknown) => work(manager)),
    // Open-work counts: nothing is open in this world.
    manager: {
      query: jest.fn(() => Promise.resolve([{ count: 0 }])),
    },
  };
  // One partner bank, 'bank-1'; placing puts the person there.
  const lenders = {
    bank: jest.fn((id: string) =>
      id === 'bank-1'
        ? Promise.resolve({ id })
        : Promise.reject(new UnprocessableEntityException('not a bank')),
    ),
    placeStaff: jest.fn((_by: unknown, lenderId: string, id: string) => {
      find(id)!.lenderId = lenderId;
      return Promise.resolve();
    }),
  };
  const lenderRows = fakeRepo({
    findOneBy: jest.fn(({ id }: { id: string }) =>
      Promise.resolve(
        id === 'bank-1'
          ? {
              id,
              name: 'BANGLADESH KRISHI BANK',
              nameBn: 'বাংলাদেশ কৃষি ব্যাংক',
            }
          : null,
      ),
    ),
  });
  const service = new ParticipantsService(
    dataSource as never,
    usersRepo as never,
    detailsRepo as never,
    codec,
    { hash: (pw: string) => Promise.resolve(`hash:${pw}`) } as never,
    keys as never,
    chain.tx as never,
    contracts as never,
    receipts as never,
    tokens as never,
    sms as never,
    codes as never,
    { write: jest.fn(() => Promise.resolve()) } as never,
    { apply: (qb: unknown) => qb } as never,
    lenders as never,
    lenderRows as never,
  );
  const warn = jest
    .spyOn(
      (service as unknown as { logger: { warn: () => void } }).logger,
      'warn',
    )
    .mockImplementation(() => undefined);
  return {
    service,
    users,
    details,
    ledger,
    extraOnLedger,
    chain,
    tokens,
    usersRepo,
    sms,
    manager,
    dataSource,
    lenders,
    warn,
  };
}

describe('ParticipantsService', () => {
  const admin = actor(Role.ADMIN);
  const superAdmin = actor(Role.SUPER_ADMIN, { keyIndex: 0 });
  /** Staff, but not an admin: may read people, never manage them. */
  const auditor = actor(Role.AUDITOR);

  describe('registering', () => {
    it('saves encrypted details and registers the fingerprint and a fresh key on the ledger', async () => {
      const w = world();
      const res = await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      const user = w.users[0];
      expect(user).toMatchObject({
        role: Role.SELLER,
        mustChangePassword: true,
        keyIndex: 101,
        registeredById: admin.id,
        chainState: ChainState.CONFIRMED,
      });
      const stored = w.details[0];
      expect(JSON.stringify(stored)).not.toContain('Rahim');
      expect(stored.detailsHash).toBe(
        codec.fingerprint(user.id, Role.SELLER, codec.open(stored) as never),
      );
      expect(w.chain.sent[0]).toMatchObject({
        method: 'registerParticipant',
        args: [
          uuidToBytes32(user.id),
          CHAIN_ROLE[Role.SELLER],
          user.account,
          stored.detailsHash,
        ],
      });
      expect(res.temporaryPassword).toMatch(/^\w{4}-\w{4}-\w{4}$/);
      expect(user.passwordHash).toBe(`hash:${res.temporaryPassword}`);
      // Texted to them as well, in the language chosen for them.
      expect(res.smsSent).toBe(true);
      expect(w.sms.send).toHaveBeenCalledWith(
        '+8801711000001',
        expect.stringContaining(res.temporaryPassword),
      );
    });

    it('lets only the super admin register staff, and admins everyone else', async () => {
      const w = world();
      await expect(
        w.service.register(admin, { role: Role.ACCOUNTS, ...person } as never),
      ).rejects.toThrow(ForbiddenException);
      for (const by of [auditor, actor(Role.BUYER)]) {
        const refused = await w.service
          .register(by, { role: Role.SELLER, ...person } as never)
          .catch((e: ForbiddenException) => e.getResponse());
        expect(refused).toMatchObject({ code: 'REGISTRATION_NOT_ALLOWED' });
      }
      await expect(
        w.service.register(admin, { role: Role.WAREHOUSE, ...person } as never),
      ).resolves.toBeDefined();
    });

    it('stops at a failed ID check, listing only the failures', async () => {
      const err = await world()
        .service.register(admin, {
          role: Role.SELLER,
          ...person,
          phone: '12345',
        } as never)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnprocessableEntityException);
      const body = (err as UnprocessableEntityException).getResponse() as {
        code: string;
        details: { checks: Array<{ result: string }> };
      };
      expect(body.code).toBe('ID_CHECK_FAILED');
      expect(body.details.checks.every((c) => c.result === 'fail')).toBe(true);
    });

    it('refuses a phone or NID already registered', async () => {
      const w = world();
      await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      const again = (over: object) =>
        w.service
          .register(admin, { role: Role.BUYER, ...person, ...over } as never)
          .catch((e: ConflictException) => e.getResponse());
      await expect(again({ nid: '7192835460' })).resolves.toMatchObject({
        code: 'PHONE_ALREADY_REGISTERED',
      });
      await expect(again({ phone: '01711000002' })).resolves.toMatchObject({
        code: 'NID_ALREADY_REGISTERED',
      });
    });

    it('removes the saved person when the ledger refuses the registration', async () => {
      const w = world();
      w.chain.fail(revert('AccountInUse'));
      await expect(
        w.service.register(admin, { role: Role.SELLER, ...person } as never),
      ).rejects.toThrow();
      expect(w.users).toEqual([]);
    });

    it('keeps the person as submitted when the node fails, still handing over the password', async () => {
      const w = world();
      w.chain.fail(new Error('timeout'));
      const res = await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      expect(res.participant.chainState).toBe(ChainState.SUBMITTED);
      expect(res.temporaryPassword).toBeTruthy();
      expect(w.users[0].chainState).toBe(ChainState.SUBMITTED);
    });

    it('registers even when the SMS cannot be sent, and says so', async () => {
      const w = world();
      w.sms.send.mockRejectedValueOnce(new Error('gateway down'));
      jest
        .spyOn(
          (w.service as unknown as { logger: { error: () => void } }).logger,
          'error',
        )
        .mockImplementation(() => undefined);
      const res = await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      expect(res.smsSent).toBe(false);
      expect(res.participant.id).toBeTruthy();
    });
  });

  describe('registering a lender’s staff', () => {
    const lender = { role: Role.LENDER, ...person };

    it('places them at the partner bank chosen, shown on their record', async () => {
      const w = world();
      const res = await w.service.register(superAdmin, {
        ...lender,
        lenderId: 'bank-1',
      } as never);
      expect(w.lenders.placeStaff).toHaveBeenCalledWith(
        superAdmin,
        'bank-1',
        res.participant.id,
      );
      expect(res.participant.lender).toEqual({
        id: 'bank-1',
        name: 'BANGLADESH KRISHI BANK',
        nameBn: 'বাংলাদেশ কৃষি ব্যাংক',
      });
    });

    it('needs a bank, and only a lender’s staff names one', async () => {
      const w = world();
      await expect(
        w.service.register(superAdmin, lender as never),
      ).rejects.toMatchObject({
        response: { code: 'LENDER_STAFF_NEEDS_BANK' },
      });
      await expect(
        w.service.register(admin, {
          role: Role.SELLER,
          ...person,
          lenderId: 'bank-1',
        } as never),
      ).rejects.toMatchObject({ response: { code: 'LENDER_STAFF_ONLY' } });
      await expect(
        w.service.register(superAdmin, {
          ...lender,
          lenderId: 'nowhere',
        } as never),
      ).rejects.toThrow(UnprocessableEntityException);
      expect(w.users).toEqual([]);
    });

    it('registers them anyway when placing fails, or waits while the ledger has not confirmed them', async () => {
      const w = world();
      w.lenders.placeStaff.mockRejectedValueOnce(new Error('node down'));
      const res = await w.service.register(superAdmin, {
        ...lender,
        lenderId: 'bank-1',
      } as never);
      expect(res.participant.lender).toBeNull();
      expect(w.warn).toHaveBeenCalled();

      const slow = world();
      slow.chain.fail(new Error('timeout'));
      await slow.service.register(superAdmin, {
        ...lender,
        lenderId: 'bank-1',
      } as never);
      expect(slow.lenders.placeStaff).not.toHaveBeenCalled();
    });
  });

  describe('verifying', () => {
    const registered = async () => {
      const w = world();
      const { participant } = await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      return { ...w, id: participant.id };
    };

    it('verifies on the ledger once the stored details still match it', async () => {
      const w = await registered();
      const res = await w.service.verify(admin, w.id);
      expect(res.status).toBe(ParticipantStatus.VERIFIED);
      expect(w.chain.methods()).toEqual([
        'registerParticipant',
        'verifyParticipant',
      ]);
    });

    it('refuses when the stored details were changed after registration', async () => {
      const w = await registered();
      w.details[0].detailsHash = '0x' + '1'.repeat(64);
      const err = await w.service
        .verify(admin, w.id)
        .catch((e: ConflictException) => e.getResponse());
      expect(err).toMatchObject({
        code: 'DETAILS_MISMATCH',
        details: { mismatches: ['storedHash'] },
      });
    });

    it('needs ID-check flags acknowledged', async () => {
      const w = await registered();
      w.details[0].idCheck = {
        version: 1,
        outcome: 'flagged',
        checks: [{ code: 'X', result: 'warn', message: 'look' }],
      } as never;
      await expect(w.service.verify(admin, w.id)).rejects.toThrow(
        UnprocessableEntityException,
      );
      await expect(w.service.verify(admin, w.id, true)).resolves.toBeDefined();
    });

    it('lets admins and the super admin verify participants, not other staff', async () => {
      const w = await registered();
      await expect(w.service.verify(auditor, w.id)).rejects.toThrow(
        'Only admins manage participants',
      );
      await expect(w.service.verify(superAdmin, w.id)).resolves.toBeDefined();
    });
  });

  it('rejects on the ledger and ends every session the person had', async () => {
    const w = world();
    const { participant } = await w.service.register(admin, {
      role: Role.BUYER,
      ...person,
    } as never);
    await w.service.reject(admin, participant.id, 'Documents do not match');
    expect(w.users[0]).toMatchObject({
      status: ParticipantStatus.REJECTED,
      statusReason: 'Documents do not match',
    });
    expect(w.tokens.revokeAllForUser).toHaveBeenCalledWith(
      participant.id,
      expect.anything(),
    );
  });

  describe('revoking access', () => {
    /** A verified person of `role`, registered by whoever manages them. */
    async function verified(w: ReturnType<typeof world>, role: Role) {
      const by = role === Role.ACCOUNTS ? superAdmin : admin;
      const { participant } = await w.service.register(by, {
        role,
        ...person,
        phone: `0171100${String(w.users.length).padStart(4, '0')}`,
        nid: `58392047${String(w.users.length).padStart(2, '0')}`,
      } as never);
      await w.service.verify(by, participant.id);
      return participant.id;
    }

    it('refuses to reject someone verified: their access is revoked instead', async () => {
      const w = world();
      const id = await verified(w, Role.BUYER);
      await expect(w.service.reject(admin, id, 'Gone')).rejects.toMatchObject({
        response: { code: 'REJECT_VERIFIED' },
      });
    });

    it('revokes with a reason, ends their sessions, and restores on verifying again', async () => {
      const w = world();
      const id = await verified(w, Role.BUYER);
      await expect(
        w.service.revoke(admin, id, { reason: 'other' } as never),
      ).rejects.toMatchObject({
        response: { code: 'REVOCATION_NOTE_REQUIRED' },
      });

      const res = await w.service.revoke(admin, id, {
        reason: 'left_platform',
        note: 'Closed their account',
      } as never);
      expect(res).toMatchObject({
        status: ParticipantStatus.REJECTED,
        accessRevoked: true,
        revocation: { reason: 'left_platform', note: 'Closed their account' },
      });
      expect(w.tokens.revokeAllForUser).toHaveBeenCalledWith(
        id,
        expect.anything(),
      );
      await expect(
        w.service.revoke(admin, id, { reason: 'left_platform' } as never),
      ).rejects.toMatchObject({ response: { code: 'ACCESS_NOT_ACTIVE' } });

      const back = await w.service.verify(admin, id);
      expect(back).toMatchObject({
        status: ParticipantStatus.VERIFIED,
        accessRevoked: false,
        revocation: null,
        statusReason: null,
      });
    });
  });

  it('marks the new key pending before replacing a key, and clears it if the ledger refuses', async () => {
    const w = world();
    const { participant } = await w.service.register(admin, {
      role: Role.SELLER,
      ...person,
    } as never);
    w.chain.fail(revert('AccountInUse'));
    await expect(w.service.replaceKey(admin, participant.id)).rejects.toThrow();
    expect(w.usersRepo.update.mock.calls.map((c) => c[1])).toEqual([
      { pendingKeyIndex: 102 },
      { pendingKeyIndex: null },
    ]);
  });

  describe('syncing with the ledger', () => {
    it('registers again someone the ledger has lost (a reset chain)', async () => {
      const w = world();
      const { participant } = await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      w.ledger.clear();
      await w.service.syncWithLedger(admin, participant.id);
      expect(w.chain.methods()).toEqual([
        'registerParticipant',
        'registerParticipant',
      ]);
    });

    it('refuses to copy a ledger record that belongs to a different person', async () => {
      const w = world();
      const { participant } = await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      w.ledger.get(uuidToBytes32(participant.id))!.detailsHash =
        '0x' + '2'.repeat(64);
      await expect(
        w.service.syncWithLedger(admin, participant.id),
      ).rejects.toThrow('The ledger record does not match this person');
    });
  });

  describe('reading', () => {
    it('masks phone, NID, birth date and address for auditors', async () => {
      const w = world();
      const { participant } = await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      const seen = await w.service.findOne(actor(Role.AUDITOR), participant.id);
      expect(seen).toMatchObject({
        masked: true,
        phone: '+88017•••••001',
        nid: '••••••4716',
        dateOfBirth: null,
        address: null,
      });
      const full = await w.service.findOne(admin, participant.id);
      expect(full).toMatchObject({ masked: false, nid: '5839204716' });
    });

    it('never shows the super admin as a participant', async () => {
      const w = world();
      w.users.push({ id: 'sa', role: Role.SUPER_ADMIN } as User);
      await expect(w.service.findOne(admin, 'sa')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  it('reports every way stored details and the ledger disagree', async () => {
    const w = world();
    const { participant } = await w.service.register(admin, {
      role: Role.SELLER,
      ...person,
    } as never);
    w.users[0].status = ParticipantStatus.VERIFIED; // database says verified, ledger pending
    const res = await w.service.integrity(participant.id);
    expect(res).toMatchObject({ matches: false, mismatches: ['status'] });
  });

  describe('someone holding both roles', () => {
    const signedUp = async (w: ReturnType<typeof world>) => {
      const { participant } = await w.service.register(admin, {
        role: Role.BUYER,
        ...person,
      } as never);
      w.users[0].extraRoles = [Role.SELLER];
      w.extraOnLedger.set(uuidToBytes32(participant.id), [
        CHAIN_ROLE[Role.SELLER],
      ]);
      return participant.id;
    };

    it('agrees with the ledger when both hold the same', async () => {
      const w = world();
      const id = await signedUp(w);
      await expect(w.service.integrity(id)).resolves.toMatchObject({
        matches: true,
      });
    });

    it.each([
      ['a role the database does not have', [Role.SELLER, Role.WAREHOUSE]],
      ['a different role', [Role.WAREHOUSE]],
      ['none at all', []],
    ])('reports a ledger with %s', async (_what, roles) => {
      const w = world();
      const id = await signedUp(w);
      w.extraOnLedger.set(
        uuidToBytes32(id),
        roles.map((r) => CHAIN_ROLE[r as ParticipantRole]),
      );
      await expect(w.service.integrity(id)).resolves.toMatchObject({
        matches: false,
        mismatches: ['role'],
      });
      await expect(w.service.syncWithLedger(admin, id)).rejects.toThrow(
        'The ledger record does not match this person',
      );
    });

    it('reports a further role the ledger holds and this code does not know', async () => {
      const w = world();
      const id = await signedUp(w);
      w.extraOnLedger.set(uuidToBytes32(id), [
        CHAIN_ROLE[Role.SELLER],
        '0x' + '9'.repeat(64),
      ]);
      await expect(w.service.integrity(id)).resolves.toMatchObject({
        matches: false,
        mismatches: ['role'],
      });
    });

    it('registers every role again when the ledger lost the sign-up', async () => {
      const w = world();
      const id = await signedUp(w);
      w.ledger.clear();
      w.extraOnLedger.clear();
      w.users[0].chainState = ChainState.SUBMITTED;
      w.users[0].registeredById = null;
      await w.service.retrySignUps(10);
      expect(w.chain.sent.at(-1)).toMatchObject({
        method: 'selfRegisterParticipant',
      });
      expect(w.chain.sent.at(-1)!.args).toEqual([
        uuidToBytes32(id),
        [Role.BUYER, Role.SELLER].map((r) => CHAIN_ROLE[r as ParticipantRole]),
        expect.any(String),
        expect.any(String),
      ]);
    });

    it('lists open work from every role they hold', async () => {
      const w = world();
      const id = await signedUp(w);
      // A role with open work of its own, and a further role with more.
      w.users[0].role = Role.SELLER;
      w.users[0].extraRoles = [Role.BUYER];
      const query = jest.fn((sql: string) =>
        Promise.resolve([{ count: sql.includes('FROM orders') ? 2 : 1 }]),
      );
      w.dataSource.manager.query = query as never;
      const work = await w.service.openWork(admin, id);
      // What both roles share is counted once.
      expect(work.items).toEqual([
        expect.objectContaining({ kind: 'receipts_held', count: 1 }),
        expect.objectContaining({ kind: 'orders_open', count: 2 }),
      ]);
      expect(query).toHaveBeenCalledTimes(2);
    });
  });

  it('stops a second key replacement while one is in progress', async () => {
    const w = world();
    const { participant } = await w.service.register(admin, {
      role: Role.SELLER,
      ...person,
    } as never);
    w.users[0].pendingKeyIndex = 5;
    await expect(w.service.replaceKey(admin, participant.id)).rejects.toThrow(
      ConflictException,
    );
  });
  describe('edges', () => {
    const dbError = (constraint: string, code = '23505') =>
      new QueryFailedError('INSERT ...', [], {
        code,
        constraint,
      } as unknown as Error);

    it('names a phone or NID taken meanwhile by its constraint, and passes other errors on', () => {
      expect(mapUniqueViolation(dbError('uq_users_phone_index'))).toMatchObject(
        { response: { code: 'PHONE_ALREADY_REGISTERED' } },
      );
      expect(
        mapUniqueViolation(dbError('uq_personal_details_nid_index')),
      ).toMatchObject({ response: { code: 'NID_ALREADY_REGISTERED' } });
      for (const other of [
        dbError('uq_something_else'),
        dbError('uq_users_phone_index', '23503'),
        new Error('disk full'),
      ]) {
        expect(mapUniqueViolation(other)).toBe(other);
      }
    });

    it('turns a duplicate found while saving a registration into its own error', async () => {
      const w = world();
      w.manager.insert.mockRejectedValueOnce(dbError('uq_users_phone_index'));
      await expect(
        w.service.register(admin, { role: Role.SELLER, ...person } as never),
      ).rejects.toMatchObject({
        response: { code: 'PHONE_ALREADY_REGISTERED' },
      });
    });

    it('turns a duplicate found while saving a sign-up into its own error', async () => {
      const w = world();
      w.manager.insert.mockRejectedValueOnce(
        dbError('uq_personal_details_nid_index'),
      );
      await expect(
        w.service.signUp({
          roles: [Role.BUYER],
          ...person,
          password: 'correct horse battery',
          phoneCode: '123456',
        } as never),
      ).rejects.toMatchObject({
        response: { code: 'NID_ALREADY_REGISTERED' },
      });
    });

    it('reports someone the ledger has never heard of', async () => {
      const w = world();
      const { participant } = await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      w.ledger.clear();
      expect(await w.service.integrity(participant.id)).toMatchObject({
        matches: false,
        mismatches: ['notOnLedger'],
      });
    });

    it('masks an email to its first two letters and the domain', () => {
      expect(maskEmail('rahim@example.com')).toBe('ra•••@example.com');
    });

    it('waits for the ledger to confirm a registration before acting on it', () => {
      expect(() =>
        assertConfirmed({ chainState: ChainState.SUBMITTED } as User),
      ).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'PARTICIPANT_UNCONFIRMED',
          }),
        }),
      );
    });

    it('will not reject the same registration twice', async () => {
      const w = world();
      const { participant } = await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      await w.service.reject(admin, participant.id, {
        reason: 'Blurred NID',
      } as never);
      await expect(
        w.service.reject(admin, participant.id, { reason: 'Again' } as never),
      ).rejects.toThrow('Already rejected');
    });

    it('answers 503 when a sync could not reach the ledger, and keeps the person', async () => {
      const w = world();
      const { participant } = await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      w.ledger.clear();
      w.chain.fail(new Error('node unreachable'));
      const error = await w.service
        .syncWithLedger(admin, participant.id)
        .catch(
          (e: { getStatus: () => number; getResponse: () => object }) => e,
        );
      expect((error as { getStatus: () => number }).getStatus()).toBe(503);
      expect(w.users).toHaveLength(1);
    });

    it('settles sign-ups the ledger lost, counting those it confirms', async () => {
      const w = world();
      const { participant } = await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      w.ledger.clear();
      w.users[0].chainState = ChainState.SUBMITTED;
      await expect(w.service.retrySignUps(10)).resolves.toBe(1);
      // Registered again by the platform's own key, as a sign-up is.
      expect(w.chain.sent.at(-1)).toMatchObject({
        method: 'selfRegisterParticipant',
      });
      expect(w.chain.sent.at(-1)!.args[0]).toBe(uuidToBytes32(participant.id));
    });

    it('cannot register someone again without their stored fingerprint', async () => {
      const w = world();
      const { participant } = await w.service.register(admin, {
        role: Role.SELLER,
        ...person,
      } as never);
      w.ledger.clear();
      w.details[0].detailsHash = null as never;
      await expect(
        w.service.syncWithLedger(admin, participant.id),
      ).rejects.toMatchObject({ response: { code: 'NO_FINGERPRINT' } });
    });
  });
});
