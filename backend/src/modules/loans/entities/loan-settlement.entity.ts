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
 * Accounts settling a seller's WeGro loan (made outside the exchange) with
 * the crop of their Loan Settlement receipt, or handing the receipt back to
 * a seller who owes WeGro nothing. The ledger works out the whole units
 * WeGro takes and keeps the settlement, with the loan's reference only as a
 * keyed hash.
 */
@Entity('loan_settlements')
@Index('ix_loan_settlements_receipt', ['receiptId'])
@Index('ix_loan_settlements_taken', ['takenReceiptId'])
@Index('ix_loan_settlements_seller', ['sellerId', 'status'])
@Index('ix_loan_settlements_status', ['status', 'createdAt'])
@Index('ix_loan_settlements_loan', ['loanId'])
// One on its way to the ledger per receipt at a time.
@Index('uq_loan_settlements_sending', ['receiptId'], {
  unique: true,
  where: `"status" = 'submitted'`,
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

  /** The price per kg it was settled at, in poisha. */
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

  /** What the ledger keeps of it (the settlement's terms, or the reason). */
  @Column({ type: 'char', length: 66 })
  termsHash: string;

  /** Who in Accounts did it. */
  @Column({ type: 'uuid' })
  decidedById: string;

  /** When, as on the ledger. */
  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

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
