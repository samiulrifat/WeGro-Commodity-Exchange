import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ChainState,
  config,
  fakeRepo,
  ParticipantStatus,
  Role,
} from '../../../test/support/unit';
import type { User } from '../users/entities/user.entity';
import { Language } from '../users/language';
import { AuthService, MAX_FAILED_LOGINS } from './auth.service';

const PHONE = '01711000000';

describe('AuthService', () => {
  const build = (
    opts: {
      user?: Partial<User> | null;
      demo?: boolean;
      rehash?: boolean;
    } = {},
  ) => {
    const user =
      opts.user === null
        ? null
        : ({
            id: 'u1',
            role: Role.SELLER,
            status: ParticipantStatus.VERIFIED,
            chainState: ChainState.CONFIRMED,
            passwordHash: 'hash:right',
            tokenVersion: 0,
            lockedUntil: null,
            ...opts.user,
          } as User);
    const manager = fakeRepo({
      findOne: jest.fn(() => Promise.resolve(user)),
      findOneOrFail: jest.fn(() => Promise.resolve(user)),
    });
    manager.transaction = jest.fn((work: (m: unknown) => unknown) =>
      work(manager),
    ) as never;
    const users = fakeRepo({
      findOne: jest.fn(() => Promise.resolve(user)),
      findOneOrFail: jest.fn(() => Promise.resolve(user)),
      manager,
    });
    const hasher = {
      verify: jest.fn((pw: string, hash: string) =>
        Promise.resolve(hash === `hash:${pw}`),
      ),
      verifyDummy: jest.fn(() => Promise.resolve(false)),
      needsRehash: jest.fn(() => opts.rehash ?? false),
      hash: jest.fn((pw: string) => Promise.resolve(`hash:${pw}`)),
    };
    const codec = {
      phoneIndex: jest.fn((p: string) => `idx:${p}`),
      openName: jest.fn(() => 'Rahim Uddin'),
      openEmail: jest.fn(() => null),
      emailIndex: jest.fn((e: string) => `email:${e}`),
      open: jest.fn(() => ({
        fullName: 'Rahim Uddin',
        phone: '+8801711000000',
        district: 'BOGURA',
      })),
    };
    const details = fakeRepo({
      findOneOrFail: jest.fn(() => Promise.resolve({ userId: 'u1' })),
    });
    const tokens = {
      issue: jest.fn(() => Promise.resolve({ accessToken: 'a' })),
      // Rotation hands the stored session's user to `load`, as the store would.
      rotate: jest.fn(
        async (
          _token: string,
          load: (id: string, m: unknown) => Promise<User | null>,
        ) => {
          const loaded = await load('u1', manager);
          if (!loaded) throw new Error('Session expired');
          return { user: loaded, tokens: { accessToken: 'b' } };
        },
      ),
      revokeAllForUser: jest.fn(() => Promise.resolve()),
      revokeFamilyOf: jest.fn(() => Promise.resolve()),
    };
    const service = new AuthService(
      config({ DEMO_MODE: opts.demo ?? false }),
      users as never,
      details as never,
      hasher as never,
      codec as never,
      tokens as never,
    );
    return { service, users, manager, hasher, codec, tokens };
  };

  describe('sign-in', () => {
    it('signs in with the right password, clearing failures', async () => {
      const { service, users, codec, tokens } = build();
      const res = await service.login({ phone: '+8801711000000' }, 'right');
      expect(codec.phoneIndex).toHaveBeenCalledWith('+8801711000000');
      expect(users.update).toHaveBeenCalledWith(
        { id: 'u1' },
        expect.objectContaining({ failedLoginCount: 0, lockedUntil: null }),
      );
      expect(res.tokens).toEqual({ accessToken: 'a' });
      expect(tokens.issue).toHaveBeenCalledTimes(1);
    });

    it('signs in by a confirmed email address, however it is typed', async () => {
      const { service, users, codec } = build();
      await service.login({ email: '  Rahim@Example.COM ' }, 'right');
      expect(codec.emailIndex).toHaveBeenCalledWith('rahim@example.com');
      expect(users.findOne).toHaveBeenCalledWith({
        where: { emailIndex: 'email:rahim@example.com' },
      });
    });

    it('treats a number and an email together as unknown', async () => {
      const { service, users, hasher } = build();
      await expect(
        service.login({ phone: PHONE, email: 'a@b.co' }, 'right'),
      ).rejects.toThrow(UnauthorizedException);
      await expect(service.login({}, 'right')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(users.findOne).not.toHaveBeenCalled();
      expect(hasher.verifyDummy).toHaveBeenCalledTimes(2);
    });

    it('spends the same hashing time on an unknown phone, with the same message', async () => {
      const { service, hasher } = build({ user: null });
      const err = await service
        .login({ phone: PHONE }, 'x')
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect((err as Error).message).toBe(
        'Phone number, email or password is incorrect',
      );
      expect((err as HttpException).getResponse()).toMatchObject({
        code: 'BAD_CREDENTIALS',
      });
      expect(hasher.verifyDummy).toHaveBeenCalledTimes(1);
    });

    it('treats a malformed phone as unknown, without a lookup', async () => {
      const { service, users, hasher } = build();
      await expect(service.login({ phone: '12345' }, 'x')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(users.findOne).not.toHaveBeenCalled();
      expect(hasher.verifyDummy).toHaveBeenCalled();
    });

    it('counts a wrong password in one statement, against the lockout limit', async () => {
      const { service, manager } = build();
      await expect(service.login({ phone: PHONE }, 'wrong')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(manager.query).toHaveBeenCalledWith(
        expect.stringContaining('"failed_login_count" + 1'),
        ['u1', MAX_FAILED_LOGINS, 60],
      );
    });

    it('refuses a locked account before checking the password', async () => {
      const { service, hasher } = build({
        user: { lockedUntil: new Date(Date.now() + 90_000) },
      });
      const err = await service
        .login({ phone: PHONE }, 'right')
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(429);
      expect((err as Error).message).toContain('2 minutes');
      // The app words it in the reader's language from the code and values.
      expect((err as HttpException).getResponse()).toMatchObject({
        code: 'ACCOUNT_LOCKED',
        details: { minutes: 2 },
      });
      expect(hasher.verify).not.toHaveBeenCalled();
    });

    it('only says why an account cannot sign in once the password is right', async () => {
      const rejected = build({ user: { status: ParticipantStatus.REJECTED } });
      await expect(
        rejected.service.login({ phone: PHONE }, 'wrong'),
      ).rejects.toThrow(UnauthorizedException);
      await expect(
        rejected.service.login({ phone: PHONE }, 'right'),
      ).rejects.toThrow(
        new ForbiddenException('This account was not approved'),
      );
      const unconfirmed = build({
        user: { chainState: ChainState.SUBMITTED },
      });
      await expect(
        unconfirmed.service.login({ phone: PHONE }, 'right'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('lets a pending participant sign in to see their status', async () => {
      const { service } = build({
        user: { status: ParticipantStatus.PENDING },
      });
      await expect(
        service.login({ phone: PHONE }, 'right'),
      ).resolves.toBeDefined();
    });

    it('upgrades an old password hash on a good sign-in', async () => {
      const { service, users } = build({ rehash: true });
      await service.login({ phone: PHONE }, 'right');
      expect(users.update).toHaveBeenCalledWith(
        { id: 'u1' },
        expect.objectContaining({ passwordHash: 'hash:right' }),
      );
    });
  });

  describe('demo sign-in', () => {
    it('does not exist outside demo mode', async () => {
      const { service } = build({ demo: false });
      await expect(service.demoLogin(Role.ADMIN)).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.demoAccounts()).rejects.toThrow(NotFoundException);
    });

    it('says when a role has no ready-made account yet', async () => {
      const { service } = build({ demo: true, user: null });
      await expect(service.demoLogin(Role.WAREHOUSE)).rejects.toMatchObject({
        response: {
          code: 'NO_DEMO_ACCOUNT',
          details: { role: Role.WAREHOUSE },
        },
      });
    });

    it('signs in as the ready-made account for a role', async () => {
      const { service, users } = build({ demo: true });
      await service.demoLogin(Role.SELLER);
      expect(users.findOne).toHaveBeenCalledWith({
        where: { role: Role.SELLER, isDemo: true },
      });
    });
  });

  describe('changing the password', () => {
    it('counts a wrong current password like a failed sign-in', async () => {
      const { service, manager } = build();
      await expect(
        service.changePassword('u1', 'wrong', 'new-password-1'),
      ).rejects.toThrow(BadRequestException);
      expect(manager.query).toHaveBeenCalled();
    });

    it('refuses the same password, however it is typed', async () => {
      const { service } = build({ user: { passwordHash: 'hash:ｐａｓｓ' } });
      await expect(
        service.changePassword('u1', 'ｐａｓｓ', 'pass'),
      ).rejects.toThrow('New password must differ from the current one');
    });

    it('replaces the hash, ends every session and starts a new one', async () => {
      const { service, manager, tokens } = build();
      await service.changePassword('u1', 'right', 'new-password-1');
      expect(manager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'u1' },
        expect.objectContaining({
          passwordHash: 'hash:new-password-1',
          mustChangePassword: false,
        }),
      );
      expect(manager.increment).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'u1' },
        'tokenVersion',
        1,
      );
      expect(tokens.revokeAllForUser).toHaveBeenCalledWith('u1', manager);
      expect(tokens.issue).toHaveBeenCalled();
    });
  });

  describe('my settings', () => {
    it('saves the language and answers with my details', async () => {
      const { service, users } = build();
      users.findOneOrFail.mockResolvedValueOnce({
        id: 'u1',
        role: Role.SELLER,
        status: ParticipantStatus.VERIFIED,
        language: Language.BENGALI,
      });
      const me = await service.updateMe({ id: 'u1' } as never, {
        language: Language.BENGALI,
      });
      expect(users.update).toHaveBeenCalledWith(
        { id: 'u1' },
        { language: Language.BENGALI },
      );
      expect(me).toMatchObject({
        id: 'u1',
        fullName: 'Rahim Uddin',
        language: 'bn',
      });
    });
  });

  it('signs out everywhere by bumping the token version and revoking refresh tokens', async () => {
    const { service, manager, tokens } = build();
    await service.logoutEverywhere('u1');
    expect(manager.increment).toHaveBeenCalled();
    expect(tokens.revokeAllForUser).toHaveBeenCalledWith('u1', manager);
  });

  it('signs out one session only when a token is presented', async () => {
    const { service, tokens } = build();
    await service.logout(undefined);
    expect(tokens.revokeFamilyOf).not.toHaveBeenCalled();
    await service.logout('t');
    expect(tokens.revokeFamilyOf).toHaveBeenCalledWith('t');
  });
  describe('renewing a session', () => {
    it('renews for someone who may still sign in', async () => {
      await expect(build().service.refresh('t')).resolves.toMatchObject({
        tokens: { accessToken: 'b' },
      });
    });

    it('ends it for someone whose access was revoked or who is gone', async () => {
      await expect(
        build({
          user: {
            status: ParticipantStatus.REJECTED,
            accessRevokedAt: new Date(),
          },
        }).service.refresh('t'),
      ).rejects.toThrow('Session expired');
      await expect(build({ user: null }).service.refresh('t')).rejects.toThrow(
        'Session expired',
      );
    });
  });
});
