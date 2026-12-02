import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { QualityReading } from './warehouse-receipt.entity';

/** Where a re-check stands: sent; waiting for an inspector; confirmed (the term extended); turned down. */
export type RecheckStatus = 'submitted' | 'pending' | 'recorded' | 'rejected';

/**
 * A quality re-check an operator recorded to extend a receipt's term,
 * fingerprinted as the ledger's recheckHash. An inspector of the site
 * confirms it (the term is extended: `recorded`) or rejects it.
 */
@Entity('receipt_rechecks')
@Index('ix_receipt_rechecks_receipt', ['receiptId'])
@Index('uq_receipt_rechecks_hash', ['recheckHash'], { unique: true })
@Check(
  'ck_receipt_rechecks_status',
  `"status" IN ('submitted', 'pending', 'recorded', 'rejected')`,
)
export class ReceiptRecheck {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'char', length: 66 })
  receiptId: string;

  @Column({ type: 'date' })
  checkedOn: string;

  @Column({ type: 'date' })
  newExpiresOn: string;

  /** A reading for each of the product's quality limits, in their order. */
  @Column({ type: 'jsonb', default: () => `'[]'` })
  readings: QualityReading[];

  @Column({ type: 'int', nullable: true })
  bagCount: number | null;

  @Column({ type: 'numeric', precision: 4, scale: 1, nullable: true })
  moisturePercent: string | null;

  @Column({ type: 'varchar', length: 40, nullable: true })
  storageBay: string | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  notes: string | null;

  @Column({ type: 'char', length: 66 })
  recheckHash: string;

  @Column({ type: 'varchar', length: 10 })
  status: RecheckStatus;

  @Column({ type: 'uuid' })
  checkedById: string;

  /** The inspector who confirmed or rejected it, and when. */
  @Column({ type: 'uuid', nullable: true })
  decidedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  /** Why the inspector rejected it; its fingerprint is on the ledger. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  rejectionReason: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
