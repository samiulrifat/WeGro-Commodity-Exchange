import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  bigintTransformer,
  numericBigintTransformer,
} from '../../../database/transformers';
import { LoanStatus } from '../loans.enums';

/**
 * A seller's application to WeGro or a partner bank for a loan against one
 * of their New Loan receipts, and the loan once it is approved. The money
 * is paid and repaid outside the exchange; the ledger holds the receipt for
 * it, keeps each decision, and fingerprints what was applied for and the
 * terms (with the payment reference only as a keyed hash).
 */
@Entity('loans')
// One application or loan per receipt at a time: the ledger holds the
// receipt for it (a reset replays every loan, so no unique index here).
@Index('ix_loans_receipt', ['receiptId'])
@Index('ix_loans_lender', ['lenderId', 'status'])
@Index('ix_loans_borrower', ['borrowerId', 'status'])
@Index('uq_loans_payment_ref', ['paymentRefHash'], {
  unique: true,
  where: '"payment_ref_hash" IS NOT NULL',
})
@Check('ck_loans_term', '"term_months" BETWEEN 1 AND 60')
export class Loan {
  /** Chosen here; also the loan's ledger id. */
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ type: 'char', length: 66 })
  receiptId: string;

  /** The seller holding the receipt. */
  @Column({ type: 'uuid' })
  borrowerId: string;

  @Column({ type: 'uuid' })
  lenderId: string;

  /** What the seller asked for (poisha). */
  @Column({ type: 'bigint', transformer: bigintTransformer })
  amountAsked: bigint;

  @Column({ type: 'smallint' })
  termMonths: number;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  /** Fingerprint of the application, as sent to the ledger. */
  @Column({ type: 'char', length: 66 })
  detailsHash: string;

  @Column({ type: 'varchar', length: 12, default: LoanStatus.SUBMITTED })
  status: LoanStatus;

  /** Who decided (or is deciding) for the lender: approved or declined. */
  @Column({ type: 'uuid', nullable: true })
  decidedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  declineReason: string | null;

  /** The amount lent (poisha). */
  @Column({
    type: 'bigint',
    transformer: bigintTransformer,
    nullable: true,
  })
  amount: bigint | null;

  /** Interest, basis points a year. */
  @Column({ type: 'integer', nullable: true })
  rateBps: number | null;

  /** Repaid by the end of this day (Bangladesh); default may be claimed from the next. */
  @Column({ type: 'date', nullable: true })
  dueOn: string | null;

  /** Fingerprint of the terms, as sent to the ledger. */
  @Column({ type: 'char', length: 66, nullable: true })
  termsHash: string | null;

  /** The reference of the lender's payment to the seller, encrypted. */
  @Column({ type: 'text', nullable: true })
  paymentRefEnc: string | null;

  @Column({ type: 'char', length: 66, nullable: true })
  paymentRefHash: string | null;

  /** Who marked it repaid or claimed the default. */
  @Column({ type: 'uuid', nullable: true })
  closedById: string | null;

  /** Withdrawn, repaid or defaulted: when, as on the ledger. */
  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  /** The ledger event last applied, so an older one never overwrites it. */
  @Column({
    type: 'bigint',
    default: -1,
    transformer: numericBigintTransformer,
  })
  chainEventBlock: number;

  @Column({ type: 'integer', default: -1 })
  chainEventLog: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
