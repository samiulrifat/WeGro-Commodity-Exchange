import { Check, Column, Entity, Index, OneToMany } from 'typeorm';
import { BaseEntity } from '../../../database/base.entity';
import { bigintTransformer } from '../../../database/transformers';
import { PaymentMethod } from '../../payment-proofs/payment-proof.enums';
import { PayInStatus } from '../cash.enums';
import { PayInFile } from './pay-in-file.entity';

/**
 * Money a trader says they paid into one of the exchange's balance
 * accounts, with proof. One Accounts person records it against the bank
 * statement (the amount seen there, and its reference, fingerprinted on
 * the ledger: CashLedger.recordDeposit under this id), a second approves it
 * and the trader's balance goes up.
 */
@Entity('pay_ins')
@Index('ix_pay_ins_participant', ['participantId'])
@Index('ix_pay_ins_open', ['createdAt'], {
  where: `"status" IN ('submitted', 'recorded')`,
})
@Index('uq_pay_ins_statement_ref', ['statementRefHash'], {
  unique: true,
  where: `"statement_ref_hash" IS NOT NULL AND "status" <> 'rejected'`,
})
@Check('ck_pay_ins_amount', `"amount" > 0`)
@Check(
  'ck_pay_ins_credited',
  `"credited_amount" IS NULL OR "credited_amount" > 0`,
)
@Check(
  'ck_pay_ins_status',
  `"status" IN ('submitted', 'recorded', 'approved', 'rejected')`,
)
@Check('ck_pay_ins_method', `"method" IN ('bank_deposit', 'cash', 'cheque')`)
export class PayIn extends BaseEntity {
  @Column({ type: 'uuid' })
  participantId: string;

  /** The exchange account paid into (one holding traders' balances). */
  @Column({ type: 'uuid' })
  paymentAccountId: string;

  /** Poisha, as the trader says they paid. */
  @Column({ type: 'bigint', transformer: bigintTransformer })
  amount: bigint;

  @Column({ type: 'date' })
  transferredOn: string;

  @Column({ type: 'varchar', length: 12 })
  method: PaymentMethod;

  /** The branch paid from, from the bank list (deposits and cheques). */
  @Column({ type: 'varchar', length: 100, nullable: true })
  bankName: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  branchName: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  districtName: string | null;

  @Column({ type: 'char', length: 9, nullable: true })
  routingNumber: string | null;

  /** The trader's transaction or cheque number, encrypted to this row. */
  @Column({ type: 'text', nullable: true })
  referenceEnc: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ type: 'varchar', length: 10 })
  status: PayInStatus;

  /** What Accounts found on the bank statement, and credits once approved. */
  @Column({ type: 'bigint', transformer: bigintTransformer, nullable: true })
  creditedAmount: bigint | null;

  /** The bank statement's reference, encrypted to this row, and its fingerprint. */
  @Column({ type: 'text', nullable: true })
  statementRefEnc: string | null;

  @Column({ type: 'char', length: 66, nullable: true })
  statementRefHash: string | null;

  @Column({ type: 'uuid', nullable: true })
  recordedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  recordedAt: Date | null;

  /** Who approved or rejected it, and when. */
  @Column({ type: 'uuid', nullable: true })
  decidedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  rejectionReason: string | null;

  @OneToMany(() => PayInFile, (f) => f.payIn)
  files?: PayInFile[];
}
