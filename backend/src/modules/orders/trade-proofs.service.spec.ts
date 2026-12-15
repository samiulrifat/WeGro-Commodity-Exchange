import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import {
  actor,
  config,
  fakeClock,
  fakeCrypto,
  fakeRepo,
  revert,
  Role,
} from '../../../test/support/unit';
import { TradeStatus } from './orders.enums';
import { TradeProofsService } from './trade-proofs.service';

const NOW = new Date('2026-10-14T06:00:00Z');

/**
 * What the HTTP tests cannot reach: a proof undone when saving it or
 * stopping the clock fails, a notice that fails, a stored file that no
 * longer opens or matches its hash (refused). The rest is in
 * test/trade-payments.chain-spec.ts.
 */
describe('TradeProofsService', () => {
  const buyer = actor(Role.BUYER);
  const accounts = actor(Role.ACCOUNTS);
  const dto = {
    paymentAccountId: 'acc-1',
    amount: '5000',
    transferredOn: '2026-10-01',
    method: 'cash',
  };

  const build = (
    opts: {
      saveError?: Error;
      pauseError?: Error;
      notifyError?: Error;
      trade?: Record<string, unknown>;
    } = {},
  ) => {
    const manager = fakeRepo({
      insert: jest.fn(() =>
        opts.saveError ? Promise.reject(opts.saveError) : Promise.resolve({}),
      ),
    });
    const dataSource = {
      manager,
      transaction: jest.fn((work: (m: unknown) => unknown) => work(manager)),
    };
    const proofs = fakeRepo();
    const files = fakeRepo();
    const row = {
      id: 1,
      buyerId: buyer.id,
      status: TradeStatus.AWAITING_PAYMENT,
      quantity: 100,
      // 100 kg at Tk 100.50: Tk 10,050.
      total: 1_005_000n,
      pausedRemaining: null,
      dueAt: new Date(NOW.getTime() + 3_600_000),
      ...opts.trade,
    };
    const trades = fakeRepo({
      findOneBy: jest.fn(() => Promise.resolve(row)),
      findOneByOrFail: jest.fn(() => Promise.resolve(row)),
    });
    const accountsRepo = fakeRepo({
      findOneBy: jest.fn(() =>
        Promise.resolve({ id: 'acc-1', active: true, holdsBalances: true }),
      ),
    });
    const orders = {
      payments: jest.fn(() => Promise.resolve(new Map())),
    };
    const payments = {
      pause: jest.fn(() =>
        opts.pauseError ? Promise.reject(opts.pauseError) : Promise.resolve(),
      ),
      resume: jest.fn(() => Promise.resolve()),
      confirm: jest.fn(() => Promise.resolve()),
    };
    let stored = 0;
    const store = {
      check: jest.fn((uploads: Buffer[]) => uploads.map(() => 'image/jpeg')),
      store: jest.fn(() =>
        Promise.resolve({
          storagePath: `proofs/${++stored}`,
          sha256: 'ab'.repeat(32),
          mimeType: 'image/jpeg',
          size: 3,
        }),
      ),
      remove: jest.fn(() => Promise.resolve()),
      read: jest.fn(() => Promise.resolve(Buffer.from('jpg'))),
    };
    const writer = {
      withRole: jest.fn(() => Promise.resolve(['accounts-1'])),
      send: jest.fn(() =>
        opts.notifyError ? Promise.reject(opts.notifyError) : Promise.resolve(),
      ),
    };
    const service = new TradeProofsService(
      config({ PAYMENT_REF_SECRET: 'payment-secret-for-tests-only-32b' }),
      dataSource as never,
      proofs as never,
      files as never,
      trades as never,
      fakeRepo() as never,
      accountsRepo as never,
      orders as never,
      payments as never,
      store as never,
      fakeCrypto() as never,
      { find: jest.fn() } as never,
      {} as never,
      writer as never,
      { apply: (qb: unknown) => qb } as never,
      fakeClock(NOW) as never,
    );
    // The proof as shown afterwards: not what these tests are about.
    jest
      .spyOn(service as unknown as { one: () => Promise<object> }, 'one')
      .mockResolvedValue({ id: 'proof' });
    return {
      service,
      store,
      proofs,
      files,
      accountsRepo,
      orders,
      payments,
      writer,
    };
  };

  const two = [Buffer.from('a'), Buffer.from('b')];

  it('removes the stored files when the proof cannot be saved', async () => {
    const { service, store } = build({ saveError: new Error('db down') });
    await expect(service.submit(buyer, 1, dto as never, two)).rejects.toThrow(
      'db down',
    );
    expect(store.remove.mock.calls).toEqual([['proofs/1'], ['proofs/2']]);
  });

  it('undoes the proof when the ledger will not stop the clock', async () => {
    const { service, store, proofs } = build({
      pauseError: revert('PaymentOverdue'),
    });
    await expect(service.submit(buyer, 1, dto as never, two)).rejects.toThrow();
    expect(proofs.delete).toHaveBeenCalledTimes(1);
    expect(store.remove).toHaveBeenCalledTimes(2);
  });

  it('keeps the proof when the ledger could not be reached (it is retried)', async () => {
    const { service, store, proofs } = build({
      pauseError: new Error('node unreachable'),
    });
    await expect(service.submit(buyer, 1, dto as never, two)).rejects.toThrow(
      'node unreachable',
    );
    expect(proofs.delete).not.toHaveBeenCalled();
    expect(store.remove).not.toHaveBeenCalled();
  });

  it('takes the proof even if telling Accounts fails', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { service } = build({ notifyError: new Error('mail down') });
    await expect(service.submit(buyer, 1, dto as never, two)).resolves.toEqual({
      id: 'proof',
    });
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('trade-proof.submitted failed: mail down'),
    );
    error.mockRestore();
  });

  it('takes exactly what is left to pay, and not a poisha more', async () => {
    const { service } = build();
    await expect(
      service.submit(buyer, 1, { ...dto, amount: '10050' } as never, two),
    ).resolves.toEqual({ id: 'proof' });
    await expect(
      service.submit(buyer, 1, { ...dto, amount: '10050.01' } as never, two),
    ).rejects.toMatchObject({
      response: {
        code: 'PROOF_AMOUNT_INVALID',
        details: { remaining: '10050.00' },
      },
    });
  });

  it('refuses a proof past the deadline before storing anything, unless the clock is stopped', async () => {
    const past = new Date(NOW.getTime() - 1);
    const late = build({ trade: { dueAt: past } });
    await expect(
      late.service.submit(buyer, 1, dto as never, two),
    ).rejects.toMatchObject({ response: { code: 'PAYMENT_OVERDUE' } });
    expect(late.store.store).not.toHaveBeenCalled();

    // A second part while the first is reviewed: no second stop on the ledger.
    const held = build({ trade: { dueAt: past, pausedRemaining: 60 } });
    await expect(
      held.service.submit(buyer, 1, dto as never, two),
    ).resolves.toEqual({ id: 'proof' });
    expect(held.payments.pause).not.toHaveBeenCalled();
  });

  it('shows a trade’s proofs only to its buyer and payment staff', async () => {
    const { service, proofs } = build();
    proofs.find.mockResolvedValue([]);
    await expect(service.forTrade(buyer, 1)).resolves.toEqual([]);
    await expect(service.forTrade(accounts, 1)).resolves.toEqual([]);
    await expect(service.forTrade(actor(Role.BUYER), 1)).rejects.toMatchObject({
      response: { code: 'TRADE_NOT_FOUND' },
    });
    // Only the buyer sends proof for their trade, never the office.
    await expect(
      service.submit(accounts, 1, dto as never, two),
    ).rejects.toMatchObject({ response: { code: 'TRADE_NOT_FOUND' } });
  });

  it('refuses a proof into an account that does not take buyers’ payments, or for a trade no longer waiting', async () => {
    for (const account of [
      null,
      { id: 'acc-1', active: false, holdsBalances: true },
      { id: 'acc-1', active: true, holdsBalances: false },
    ]) {
      const { service, accountsRepo } = build();
      accountsRepo.findOneBy.mockResolvedValue(account);
      await expect(
        service.submit(buyer, 1, dto as never, two),
      ).rejects.toMatchObject({
        response: { code: 'NOT_A_BUYER_PAYMENT_ACCOUNT' },
      });
    }
    const paid = build({ trade: { status: TradeStatus.PAID } });
    await expect(
      paid.service.submit(buyer, 1, dto as never, two),
    ).rejects.toMatchObject({
      response: { code: 'TRADE_NOT_AWAITING_PAYMENT' },
    });
    const replaying = build({ trade: { status: null } });
    await expect(replaying.service.forTrade(buyer, 1)).rejects.toMatchObject({
      response: { code: 'TRADE_NOT_FOUND' },
    });
  });

  it('refuses a decision when another one got there first', async () => {
    const { service, proofs } = build();
    proofs.findOneBy.mockResolvedValue({ id: 'p1', status: 'pending' });
    proofs.update.mockResolvedValue({ affected: 0 });
    await expect(
      service.reject(accounts, 'p1', 'Wrong amount'),
    ).rejects.toMatchObject({ response: { code: 'CHANGED_MEANWHILE' } });
    await expect(service.accept(accounts, 'p1', 'REF 1')).rejects.toMatchObject(
      { response: { code: 'CHANGED_MEANWHILE' } },
    );
  });

  it('refuses a statement or refund reference the ledger cannot take', async () => {
    const { service, proofs } = build();
    proofs.findOneBy.mockResolvedValue({ id: 'p1', status: 'pending' });
    for (const ref of ['   ', 'R'.repeat(129)]) {
      await expect(service.accept(accounts, 'p1', ref)).rejects.toMatchObject({
        response: { code: 'PAYMENT_REF_INVALID' },
      });
      await expect(
        service.recordRefund(accounts, 'p1', ref),
      ).rejects.toMatchObject({ response: { code: 'PAYMENT_REF_INVALID' } });
    }
  });

  describe('a decision on a proof', () => {
    const under = (paid: bigint, underReview: bigint) =>
      Promise.resolve(new Map([[1, { paid, underReview }]]));
    const proof = {
      id: 'p1',
      tradeId: 1,
      buyerId: buyer.id,
      amount: 500_000n,
      status: 'pending',
    };

    it('leaves the clock stopped while another proof is under review', async () => {
      const { service, proofs, orders, payments } = build({
        trade: { pausedRemaining: 60 },
      });
      proofs.findOneBy.mockResolvedValue(proof);
      orders.payments.mockReturnValue(under(500_000n, 100n));
      await service.accept(accounts, 'p1', 'REF 1');
      expect(payments.resume).not.toHaveBeenCalled();
      expect(payments.confirm).not.toHaveBeenCalled();
      await service.reject(accounts, 'p1', 'Wrong amount');
      expect(payments.resume).not.toHaveBeenCalled();
    });

    it('does not start a clock that never stopped', async () => {
      const { service, proofs, orders, payments } = build();
      proofs.findOneBy.mockResolvedValue(proof);
      orders.payments.mockReturnValue(under(500_000n, 0n));
      await service.accept(accounts, 'p1', 'REF 1');
      await service.reject(accounts, 'p1', 'Wrong amount');
      expect(payments.resume).not.toHaveBeenCalled();
    });

    it('does not touch the ledger for a trade that has lapsed', async () => {
      const { service, proofs, orders, payments } = build({
        trade: { status: TradeStatus.EXPIRED, pausedRemaining: null },
      });
      proofs.findOneBy.mockResolvedValue(proof);
      await service.accept(accounts, 'p1', 'REF 1');
      await service.reject(accounts, 'p1', 'Wrong amount');
      expect(orders.payments).not.toHaveBeenCalled();
      expect(payments.confirm).not.toHaveBeenCalled();
      expect(payments.resume).not.toHaveBeenCalled();
    });

    it('confirms a trade paid in full with the single reference as it is', async () => {
      const { service, proofs, orders, payments } = build();
      proofs.findOneBy.mockResolvedValue(proof);
      proofs.find.mockResolvedValue([
        { id: 'p1', verifiedRefEnc: 'enc[trade_proofs.verified_ref:p1]REF 1' },
      ]);
      orders.payments.mockReturnValue(under(1_005_000n, 0n));
      await service.accept(accounts, 'p1', 'REF 1');
      expect(payments.confirm).toHaveBeenCalledWith(accounts, 1, 'REF 1');
    });

    it('fingerprints several references too long for the ledger', async () => {
      const { service, proofs, orders, payments } = build();
      proofs.findOneBy.mockResolvedValue(proof);
      const long = 'R'.repeat(100);
      proofs.find.mockResolvedValue([
        {
          id: 'p1',
          verifiedRefEnc: `enc[trade_proofs.verified_ref:p1]${long}`,
        },
        {
          id: 'p2',
          verifiedRefEnc: `enc[trade_proofs.verified_ref:p2]${long}`,
        },
      ]);
      orders.payments.mockReturnValue(under(1_005_000n, 0n));
      await service.accept(accounts, 'p1', 'REF 1');
      expect(payments.confirm).toHaveBeenCalledWith(
        accounts,
        1,
        expect.stringMatching(/^PROOFS [0-9A-F]{64}$/),
      );
    });
  });

  it('refuses a stored file that no longer matches its hash, and tells the super admin and admins', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { service, files, writer } = build();
    files.findOne.mockResolvedValue({
      id: 'f1',
      sha256: 'not-the-hash',
      mimeType: 'image/jpeg',
      proof: { buyerId: buyer.id, tradeId: 7 },
    });
    await expect(service.file(accounts, 'f1')).rejects.toMatchObject({
      response: { code: 'PROOF_FILE_ALTERED' },
    });
    expect(error).toHaveBeenCalledWith(
      'Trade proof file f1 will not open or does not match its hash',
    );
    expect(writer.withRole).toHaveBeenCalledWith(expect.anything(), [
      Role.SUPER_ADMIN,
      Role.ADMIN,
    ]);
    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      ['accounts-1'],
      expect.objectContaining({
        kind: 'system.trade-proof-file-altered',
        params: { tradeId: '7' },
        subject: { type: 'trade', id: 7 },
        // Once per file, however often it is opened.
        key: 'trade-proof-file:f1:altered',
      }),
    );
    error.mockRestore();
  });

  it('refuses a stored file that will not open', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { service, files, store, writer } = build();
    store.read.mockResolvedValue(null as never);
    files.findOne.mockResolvedValue({
      id: 'f3',
      sha256: 'ab'.repeat(32),
      mimeType: 'image/jpeg',
      proof: { buyerId: buyer.id, tradeId: 7 },
    });
    await expect(service.file(buyer, 'f3')).rejects.toMatchObject({
      response: { code: 'PROOF_FILE_ALTERED' },
    });
    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      ['accounts-1'],
      expect.objectContaining({ key: 'trade-proof-file:f3:altered' }),
    );
    error.mockRestore();
  });

  it('serves a stored file to its buyer and payment staff, not another buyer', async () => {
    const { service, files, writer } = build();
    files.findOne.mockResolvedValue({
      id: 'f2',
      sha256: createHash('sha256').update('jpg').digest('hex'),
      mimeType: 'image/jpeg',
      proof: { buyerId: buyer.id, tradeId: 7 },
    });
    await expect(service.file(buyer, 'f2')).resolves.toEqual({
      data: Buffer.from('jpg'),
      mimeType: 'image/jpeg',
    });
    await expect(service.file(accounts, 'f2')).resolves.toBeDefined();
    await expect(service.file(actor(Role.BUYER), 'f2')).rejects.toMatchObject({
      response: { code: 'PROOF_FILE_MISSING' },
    });
    expect(writer.send).not.toHaveBeenCalled();
  });
});
