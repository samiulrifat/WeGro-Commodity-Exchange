import { QueryFailedError } from 'typeorm';
import {
  actor,
  ChainState,
  config,
  fakeCrypto,
  fakeQueryBuilder,
  fakeRepo,
  fakeTx,
  ParticipantStatus,
  revert,
  Role,
} from '../../../test/support/unit';
import { WithdrawalStatus } from './cash.enums';
import { reasonFingerprint, WithdrawalsService } from './withdrawals.service';

const TRADER = '22222222-2222-4222-8222-222222222222';
const ID = '55555555-5555-4555-8555-555555555555';
const accounts = actor(Role.ACCOUNTS);
const buyer = actor(Role.BUYER, { id: TRADER });

const stored = (over: object = {}) => ({
  id: ID,
  participantId: TRADER,
  amount: 100_000n,
  holderName: 'Rahim',
  bankName: 'SONALI BANK LTD.',
  branchName: 'BOGRA BAZAR',
  districtName: 'BOGRA',
  routingNumber: '200100405',
  accountNumberEnc: `enc[withdrawals.account_number:${ID}]1042112000000463`,
  status: WithdrawalStatus.REQUESTED,
  payoutRefEnc: null,
  payoutRefHash: null,
  paidById: null,
  paidAt: null,
  decidedById: null,
  decidedAt: null,
  refusalReason: null,
  returnReason: null,
  createdAt: new Date(),
  ...over,
});

function build(opts: { row?: object | null; user?: object | null } = {}) {
  const withdrawals = fakeRepo({
    findOneBy: jest.fn(() =>
      Promise.resolve(opts.row === undefined ? stored() : opts.row),
    ),
    // The reference is not taken yet.
    createQueryBuilder: jest.fn(
      () => fakeQueryBuilder({ getExists: false }).qb,
    ),
  });
  const chain = fakeTx();
  const service = new WithdrawalsService(
    config({ PAYMENT_REF_SECRET: 'secret' }),
    withdrawals as never,
    fakeRepo({
      findOneBy: jest.fn(() =>
        Promise.resolve({ participantId: TRADER, available: 500_000n }),
      ),
    }) as never,
    fakeRepo({
      findOneBy: jest.fn(() =>
        Promise.resolve(
          opts.user === undefined
            ? {
                id: TRADER,
                role: Role.SELLER,
                status: ParticipantStatus.VERIFIED,
                chainState: ChainState.CONFIRMED,
              }
            : opts.user,
        ),
      ),
    }) as never,
    {
      forPayout: jest.fn(() =>
        Promise.resolve({
          verified: new Map([
            [
              TRADER,
              {
                holderName: 'Rahim',
                bankName: 'SONALI BANK LTD.',
                branchName: 'BOGRA BAZAR',
                districtName: 'BOGRA',
                routingNumber: '200100405',
                accountNumber: '1042112000000463',
              },
            ],
          ]),
          pendingChange: new Set(),
        }),
      ),
    } as never,
    fakeCrypto() as never,
    { names: () => Promise.resolve(new Map()) } as never,
    { condition: () => null } as never,
    chain.tx as never,
    { apply: jest.fn(() => Promise.resolve()) } as never,
  );
  return { service, withdrawals, chain };
}

describe('WithdrawalsService', () => {
  it('lets only a verified buyer or seller confirmed on the ledger take money out', async () => {
    for (const user of [
      null,
      {
        id: TRADER,
        role: Role.ACCOUNTS,
        status: 'verified',
        chainState: 'confirmed',
      },
      {
        id: TRADER,
        role: Role.BUYER,
        status: 'rejected',
        chainState: 'confirmed',
      },
      {
        id: TRADER,
        role: Role.BUYER,
        status: 'verified',
        chainState: 'submitted',
      },
    ]) {
      await expect(
        build({ user }).service.request(buyer, '100'),
      ).rejects.toMatchObject({ response: { code: 'NOT_A_TRADER' } });
    }
  });

  describe('when the ledger refuses', () => {
    it('removes a withdrawal it would not lock, and keeps one when the node fails', async () => {
      const refused = build();
      refused.chain.fail(revert('InsufficientBalance'));
      await expect(refused.service.request(buyer, '100')).rejects.toThrow();
      expect(refused.withdrawals.delete).toHaveBeenCalledWith({
        id: expect.any(String),
      });
      const down = build();
      down.chain.fail(new Error('node down'));
      await expect(down.service.request(buyer, '100')).rejects.toThrow(
        'node down',
      );
      expect(down.withdrawals.delete).not.toHaveBeenCalled();
    });

    it('forgets a payment it would not record, but not when the node fails', async () => {
      const refused = build();
      refused.chain.fail(revert('RefAlreadyUsed'));
      await expect(
        refused.service.pay(accounts, ID, 'OUT 1'),
      ).rejects.toThrow();
      expect(refused.withdrawals.update).toHaveBeenLastCalledWith(
        { id: ID },
        expect.objectContaining({ paidById: null, payoutRefHash: null }),
      );
      const down = build();
      down.chain.fail(new Error('node down'));
      await expect(down.service.pay(accounts, ID, 'OUT 1')).rejects.toThrow(
        'node down',
      );
      expect(down.withdrawals.update).toHaveBeenCalledTimes(1);
    });

    it('takes back a refusal’s or a return’s reason the ledger would not take', async () => {
      const refusing = build();
      refusing.chain.fail(revert('WithdrawalNotRequested'));
      await expect(
        refusing.service.refuse(accounts, ID, 'closed'),
      ).rejects.toThrow();
      expect(refusing.withdrawals.update).toHaveBeenLastCalledWith(
        { id: ID },
        { refusalReason: null },
      );
      const returning = build({
        row: stored({
          status: WithdrawalStatus.PAID,
          paidById: 'someone-else',
          returnReason: 'earlier',
        }),
      });
      returning.chain.fail(revert('PayoutNotRecorded'));
      await expect(
        returning.service.sendBack(accounts, ID, 'bounced'),
      ).rejects.toThrow();
      expect(returning.withdrawals.update).toHaveBeenLastCalledWith(
        { id: ID },
        { returnReason: 'earlier' },
      );
      expect(reasonFingerprint('return', ID, 'bounced')).not.toBe(
        reasonFingerprint('refusal', ID, 'bounced'),
      );
    });

    it('answers a reference taken in the meantime as already used', async () => {
      const { service, chain } = build();
      chain.fail(
        new QueryFailedError('UPDATE', [], {
          code: '23505',
        } as unknown as Error),
      );
      await expect(service.pay(accounts, ID, 'OUT 1')).rejects.toMatchObject({
        response: { code: 'PAYMENT_REF_ALREADY_USED' },
      });
    });
  });
});
