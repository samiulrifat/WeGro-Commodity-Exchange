import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

/** WeGro's id as a lender, as LoanBook fixes it (LoanBook.WEGRO). */
export const WEGRO_LENDER_ID = '00000000-0000-4000-8000-000000000001';

export enum LenderKind {
  /** WeGro itself: Accounts acts for it. */
  WEGRO = 'wegro',
  /** A partner bank the super admin added, with its own staff. */
  BANK = 'bank',
}

/**
 * Who lends against warehouse receipts: WeGro, and partner banks picked
 * from the bank list (one lender per bank). The id is also the lender's
 * ledger account, which can hold crop it takes. The names live here; the
 * ledger keeps their fingerprint and whether the bank takes applications.
 */
@Entity('lenders')
@Index('uq_lenders_bank', ['bankCode'], {
  unique: true,
  where: '"bank_code" IS NOT NULL',
})
@Check(
  'ck_lenders_kind',
  `("kind" = 'wegro' AND "bank_code" IS NULL) OR ("kind" = 'bank' AND "bank_code" IS NOT NULL)`,
)
export class Lender {
  /** Chosen here (WeGro's is fixed), and the lender's ledger id. */
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ type: 'varchar', length: 10 })
  kind: LenderKind;

  /** The bank's clearing code in the bank list. */
  @Column({ type: 'smallint', nullable: true })
  bankCode: number | null;

  /** As the bank list names it, when it was added. */
  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column({ type: 'varchar', length: 100 })
  nameBn: string;

  /** Takes new loan applications (as on the ledger). */
  @Column({ type: 'boolean', default: true })
  active: boolean;

  /** Fingerprint of bank, name and Bengali name, as sent to the ledger. */
  @Column({ type: 'char', length: 66 })
  detailsHash: string;

  /** Confirmed by LoanBook's LenderAdded. */
  @Column({ type: 'boolean', default: false })
  onLedger: boolean;

  @Column({ type: 'uuid', nullable: true })
  addedById: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
