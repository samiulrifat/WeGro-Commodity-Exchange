import { Check, Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../database/base.entity';
import { bigintTransformer } from '../../../database/transformers';
import { WithdrawalStatus } from '../cash.enums';

/**
 * Money a trader asked to take out of their balance to their verified bank
 * account (CashLedger.requestWithdrawal under this id, locking it). The
 * account is kept as it was when asked. One Accounts person pays it and
 * records the reference (fingerprinted on the ledger), a second confirms it.
 */
@Entity('withdrawals')
@Index('ix_withdrawals_participant', ['participantId'])
@Index('ix_withdrawals_open', ['createdAt'], {
  where: `"status" IN ('requested', 'paid')`,
})
@Index('uq_withdrawals_payout_ref', ['payoutRefHash'], {
  unique: true,
  where: `"payout_ref_hash" IS NOT NULL AND "status" IN ('paid', 'confirmed')`,
})
@Check('ck_withdrawals_amount', `"amount" > 0`)
@Check(
  'ck_withdrawals_status',
  `"status" IN ('submitted', 'requested', 'paid', 'confirmed', 'refused', 'cancelled')`,
)
export class Withdrawal extends BaseEntity {
  @Column({ type: 'uuid' })
  participantId: string;

  /** Poisha. */
  @Column({ type: 'bigint', transformer: bigintTransformer })
  amount: bigint;

  /** The verified bank account when asked: where the money goes. */
  @Column({ type: 'varchar', length: 100 })
  holderName: string;

  @Column({ type: 'varchar', length: 100 })
  bankName: string;

  @Column({ type: 'varchar', length: 100 })
  branchName: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  districtName: string | null;

  @Column({ type: 'char', length: 9 })
  routingNumber: string;

  /** Encrypted to this row. */
  @Column({ type: 'text' })
  accountNumberEnc: string;

  @Column({ type: 'varchar', length: 10 })
  status: WithdrawalStatus;

  /** The payment's reference, encrypted to this row, and its fingerprint. */
  @Column({ type: 'text', nullable: true })
  payoutRefEnc: string | null;

  @Column({ type: 'char', length: 66, nullable: true })
  payoutRefHash: string | null;

  @Column({ type: 'uuid', nullable: true })
  paidById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  /** Who confirmed or refused it (or the trader who cancelled), and when. */
  @Column({ type: 'uuid', nullable: true })
  decidedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  /** Why Accounts refused it; the trader reads this. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  refusalReason: string | null;

  /** Why the second Accounts person sent a payout back to be paid again. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  returnReason: string | null;
}
