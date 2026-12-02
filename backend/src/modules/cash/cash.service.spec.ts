import { Logger } from '@nestjs/common';
import {
  actor,
  ChainState,
  config,
  fakeCrypto,
  fakeDataSource,
  fakeRepo,
  fakeTx,
  ParticipantStatus,
  revert,
  Role,
} from '../../../test/support/unit';
import { PaymentMethod } from '../payment-proofs/payment-proof.enums';
import { PayInStatus } from './cash.enums';
import { CashService, rejectionFingerprint } from './cash.service';

const TRADER = '22222222-2222-4222-8222-222222222222';
const ACCOUNT = '33333333-3333-4333-8333-333333333333';
const PAY_IN = '44444444-4444-4444-8444-444444444444';
const accounts = actor(Role.ACCOUNTS);
const buyer = actor(Role.BUYER, { id: TRADER });

const stored = (over: object = {}) => ({
  id: PAY_IN,
  participantId: TRADER,
  paymentAccountId: ACCOUNT,
  amount: 500_000n,
  transferredOn: '2026-10-14',
  method: PaymentMethod.CASH,
  bankName: null,
  branchName: null,
  districtName: null,
  routingNumber: null,
  referenceEnc: null,
  note: null,
  status: PayInStatus.SUBMITTED,
  creditedAmount: null,
  statementRefEnc: null,
  statementRefHash: null,
  recordedById: null,
  recordedAt: null,
  decidedById: null,
  decidedAt: null,
  rejectionReason: null,
  createdAt: new Date(),
  files: [],
  ...over,
});

function build(
  opts: {
    row?: object | null;
    user?: object | null;
    fileData?: Buffer | null;
    insertFails?: boolean;
    notifyFails?: boolean;
    updateAffects?: number;
  } = {},
) {
  const payIns = fakeRepo({
    findOneBy: jest.fn(() =>
      Promise.resolve(opts.row === undefined ? stored() : opts.row),
    ),
    findOne: jest.fn(() =>
      Promise.resolve(opts.row === undefined ? stored() : opts.row),
    ),
    update: jest.fn(() =>
      Promise.resolve({ affected: opts.updateAffects ?? 1 }),
    ),
  });
  const files = fakeRepo({
    findOne: jest.fn(() =>
      Promise.resolve({
        id: 'f1',
        sha256: 'not-the-hash',
        mimeType: 'image/jpeg',
        payIn: { participantId: TRADER },
      }),
    ),
  });
  const manager = fakeRepo({
    insert: jest.fn(() =>
      opts.insertFails
        ? Promise.reject(new Error('disk full'))
        : Promise.resolve({}),
    ),
  });
  const store = {
    check: jest.fn((files: Buffer[]) => files.map(() => 'image/jpeg')),
    store: jest.fn(() =>
      Promise.resolve({ id: 'f1', storagePath: 'proofs/f1' }),
    ),
    remove: jest.fn(() => Promise.resolve()),
    read: jest.fn(() =>
      Promise.resolve(opts.fileData === undefined ? Buffer.from('x') : null),
    ),
  };
  const chain = fakeTx();
  const writer = {
    send: jest.fn(() =>
      opts.notifyFails
        ? Promise.reject(new Error('mail down'))
        : Promise.resolve(),
    ),
    withRole: jest.fn(() => Promise.resolve(['acc'])),
  };
  const service = new CashService(
    config({ PAYMENT_REF_SECRET: 'secret' }),
    fakeDataSource(manager) as never,
    payIns as never,
    files as never,
    fakeRepo() as never,
    fakeRepo({
      findOneBy: jest.fn(() =>
        Promise.resolve({ id: ACCOUNT, active: true, holdsBalances: true }),
      ),
      findBy: jest.fn(() =>
        Promise.resolve([{ id: ACCOUNT, holdsBalances: true }]),
      ),
    }) as never,
    fakeRepo({
      findOneBy: jest.fn(() =>
        Promise.resolve(
          opts.user === undefined
            ? {
                id: TRADER,
                role: Role.BUYER,
                status: ParticipantStatus.VERIFIED,
                chainState: ChainState.CONFIRMED,
              }
            : opts.user,
        ),
      ),
    }) as never,
    store as never,
    fakeCrypto() as never,
    { find: jest.fn() } as never,
    { names: () => Promise.resolve(new Map()) } as never,
    writer as never,
    { condition: () => null } as never,
    chain.tx as never,
    { apply: jest.fn(() => Promise.resolve()) } as never,
  );
  return { service, payIns, store, chain, writer };
}

const dto = {
  paymentAccountId: ACCOUNT,
  amount: '5000',
  transferredOn: '2026-10-14',
  method: PaymentMethod.CASH,
};

describe('CashService', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('pay-ins sent', () => {
    it('lets only a verified buyer or seller confirmed on the ledger pay in', async () => {
      for (const user of [
        null,
        {
          id: TRADER,
          role: Role.WAREHOUSE,
          status: 'verified',
          chainState: 'confirmed',
        },
        {
          id: TRADER,
          role: Role.BUYER,
          status: 'pending',
          chainState: 'confirmed',
        },
        {
          id: TRADER,
          role: Role.SELLER,
          status: 'verified',
          chainState: 'submitted',
        },
      ]) {
        await expect(
          build({ user }).service.submit(buyer, dto as never, [
            Buffer.from('x'),
          ]),
        ).rejects.toMatchObject({ response: { code: 'NOT_A_TRADER' } });
      }
    });

    it('removes the stored files when the pay-in cannot be saved', async () => {
      const { service, store } = build({ insertFails: true });
      await expect(
        service.submit(buyer, dto as never, [Buffer.from('x')]),
      ).rejects.toThrow('disk full');
      expect(store.remove).toHaveBeenCalledWith('proofs/f1');
    });

    it('keeps the pay-in when telling Accounts fails, and logs it', async () => {
      const logged = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const { service } = build({ notifyFails: true });
      await service.submit(buyer, dto as never, [Buffer.from('x')]);
      expect(logged).toHaveBeenCalledWith(
        expect.stringContaining('pay-in.submitted failed: mail down'),
      );
    });

    it('shows its files in the order they came', async () => {
      const older = new Date('2026-10-14T01:00:00Z');
      const newer = new Date('2026-10-14T02:00:00Z');
      const { service } = build({
        row: stored({
          files: [
            { id: 'b', createdAt: newer, mimeType: 'image/png', sizeBytes: 2 },
            { id: 'a', createdAt: older, mimeType: 'image/png', sizeBytes: 1 },
          ],
        }),
      });
      const view = await service.one(buyer, PAY_IN);
      expect(view.files.map((f) => f.id)).toEqual(['a', 'b']);
    });
  });

  describe('when the ledger refuses', () => {
    it('takes back a recording the ledger would not take', async () => {
      const { service, payIns, chain } = build();
      chain.fail(revert('RefAlreadyUsed'));
      await expect(
        service.record(accounts, PAY_IN, {
          statementReference: 'STMT 9',
          amount: '5000',
        }),
      ).rejects.toThrow();
      expect(payIns.update).toHaveBeenLastCalledWith(
        { id: PAY_IN },
        expect.objectContaining({ recordedById: null, statementRefHash: null }),
      );
    });

    it('keeps a recording when the node itself fails', async () => {
      const { service, payIns, chain } = build();
      chain.fail(new Error('node down'));
      await expect(
        service.record(accounts, PAY_IN, {
          statementReference: 'STMT 9',
          amount: '5000',
        }),
      ).rejects.toThrow('node down');
      expect(payIns.update).toHaveBeenCalledTimes(1);
    });

    it('takes back a rejection’s reason the ledger would not take', async () => {
      const { service, payIns, chain } = build({
        row: stored({ status: PayInStatus.RECORDED }),
      });
      chain.fail(revert('DepositNotRecorded'));
      await expect(service.reject(accounts, PAY_IN, 'wrong')).rejects.toThrow();
      expect(payIns.update).toHaveBeenLastCalledWith(
        { id: PAY_IN },
        { rejectionReason: null },
      );
      expect(rejectionFingerprint(PAY_IN, 'wrong')).toMatch(/^0x[0-9a-f]{64}$/);
    });
  });

  describe('changed meanwhile', () => {
    it('says so when another Accounts person got there first', async () => {
      const raced = build({ updateAffects: 0 });
      await expect(
        raced.service.record(accounts, PAY_IN, {
          statementReference: 'STMT 9',
          amount: '5000',
        }),
      ).rejects.toMatchObject({ response: { code: 'CHANGED_MEANWHILE' } });
      await expect(
        build({ updateAffects: 0 }).service.reject(accounts, PAY_IN, 'no'),
      ).rejects.toMatchObject({ response: { code: 'CHANGED_MEANWHILE' } });
    });

    it('passes other database failures on', async () => {
      const { service, payIns } = build();
      payIns.update.mockRejectedValueOnce(new Error('disk full'));
      await expect(
        service.record(accounts, PAY_IN, {
          statementReference: 'STMT 9',
          amount: '5000',
        }),
      ).rejects.toThrow('disk full');
    });
  });

  describe('proof files', () => {
    it('does not show a file that no longer matches the one sent', async () => {
      const logged = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      await expect(build().service.file(buyer, 'f1')).rejects.toMatchObject({
        response: { code: 'PROOF_FILE_ALTERED' },
      });
      await expect(
        build({ fileData: null }).service.file(buyer, 'f1'),
      ).rejects.toMatchObject({ response: { code: 'PROOF_FILE_ALTERED' } });
      expect(logged).toHaveBeenCalled();
    });
  });
});
