import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';
import {
  bigintTransformer,
  numericBigintTransformer,
} from '../../../database/transformers';
import { SettlementStatus } from '../loans.enums';

/**
 * Settling a seller's WeGro loan with the crop of their Loan Settlement
 * receipt: Output offers terms (the loan, what is owed, a price a kg), the
 * seller accepts, turns them down or asks a higher price, and Output
 * confirms what both agreed. The ledger works out the whole units WeGro
 * takes, its commission on them, and what is left owed or over; Accounts
 * pays what is over to the seller. Or Output hands the receipt back to a
 * seller who owes WeGro nothing. The loan's reference and the payout's
 * reference are kept on the ledger only as keyed hashes.
 */
@Entity('loan_settlements')
@Index('ix_loan_settlements_receipt', ['receiptId'])
@Index('ix_loan_settlements_taken', ['takenReceiptId'])
@Index('ix_loan_settlements_seller', ['sellerId', 'status'])
@Index('ix_loan_settlements_status', ['status', 'createdAt'])
@Index('ix_loan_settlements_loan', ['loanId'])
// One being agreed per receipt at a time.
@Index('uq_loan_settlements_open', ['receiptId'], {
  unique: true,
  where: `"status" IN ('submitted', 'offered', 'countered', 'agreed')`,
})
@Index('ix_loan_settlements_to_pay_out', ['decidedAt'], {
  where: `"status" = 'settled' AND "extra" > 0 AND "paid_out_at" IS NULL`,
})
@Index('uq_loan_settlements_payout_ref', ['payoutRefHash'], {
  unique: true,
  where: `"payout_ref_hash" IS NOT NULL`,
})
export class LoanSettlement {
  /** Chosen here; also the settlement's ledger id. */
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ type: 'char', length: 66 })
  receiptId: string;

  /** The receipt's holder when it was settled or returned. */
  @Column({ type: 'uuid' })
  sellerId: string;

  @Column({ type: 'varchar', length: 12, default: SettlementStatus.SUBMITTED })
  status: SettlementStatus;

  /**
   * The WeGro loan on the exchange it paid towards; none for a loan made
   * outside the exchange (which has a reference instead) or a return.
   */
  @Column({ type: 'uuid', nullable: true })
  loanId: string | null;

  /** The outside WeGro loan's reference, encrypted; none otherwise. */
  @Column({ type: 'text', nullable: true })
  loanRefEnc: string | null;

  @Column({ type: 'char', length: 66, nullable: true })
  loanRefHash: string | null;

  /** Owed, in poisha. */
  @Column({ type: 'bigint', transformer: bigintTransformer, nullable: true })
  amountOwed: bigint | null;

  /** The price per kg on the table, then the one it was settled at, in poisha. */
  @Column({ type: 'bigint', transformer: bigintTransformer, nullable: true })
  pricePerKg: bigint | null;

  /** Kilograms WeGro took, as the ledger worked out. */
  @Column({ type: 'integer', nullable: true })
  quantityTaken: number | null;

  /** Still owed after the crop taken, in poisha. */
  @Column({ type: 'bigint', transformer: bigintTransformer, nullable: true })
  stillOwed: bigint | null;

  /** The receipt WeGro now holds: the same one when all was taken. */
  @Column({ type: 'char', length: 66, nullable: true })
  takenReceiptId: string | null;

  /** Why the receipt was handed back. */
  @Column({ type: 'text', nullable: true })
  returnReason: string | null;

  /** WeGro's commission rate on the value taken, as the ledger applied it. */
  @Column({ type: 'integer', nullable: true })
  commissionBps: number | null;

  /** WeGro's commission on the value taken, in poisha. */
  @Column({ type: 'bigint', transformer: bigintTransformer, nullable: true })
  commission: bigint | null;

  /** What the crop taken was worth beyond the commission and the loan, in poisha: the seller's. */
  @Column({ type: 'bigint', transformer: bigintTransformer, nullable: true })
  extra: bigint | null;

  /** What the ledger keeps of it (the terms on the table, or the reason). */
  @Column({ type: 'char', length: 66 })
  termsHash: string;

  /** Who in Output started it: the first offer, or the return. */
  @Column({ type: 'uuid' })
  decidedById: string;

  /** Who in Output confirmed it. */
  @Column({ type: 'uuid', nullable: true })
  confirmedById: string | null;

  /** The last offer or answer, as on the ledger: how long it has waited. */
  @Column({ type: 'timestamptz', nullable: true })
  stepAt: Date | null;

  /** When it was settled, returned or turned down, as on the ledger. */
  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  /** What Accounts paid the seller: the extra less Other Costs, in poisha. */
  @Column({ type: 'bigint', transformer: bigintTransformer, nullable: true })
  payoutAmount: bigint | null;

  @Column({ type: 'uuid', nullable: true })
  payoutBankAccountId: string | null;

  /** The transfer's reference, encrypted. */
  @Column({ type: 'text', nullable: true })
  payoutRefEnc: string | null;

  @Column({ type: 'char', length: 66, nullable: true })
  payoutRefHash: string | null;

  /** The payout's fingerprint, as on the ledger. */
  @Column({ type: 'char', length: 66, nullable: true })
  payoutHash: string | null;

  @Column({ type: 'uuid', nullable: true })
  paidOutById: string | null;

  /** When the ledger recorded the payout. */
  @Column({ type: 'timestamptz', nullable: true })
  paidOutAt: Date | null;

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
}
