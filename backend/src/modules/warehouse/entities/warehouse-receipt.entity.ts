import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';
import { numericBigintTransformer } from '../../../database/transformers';
import type { QualityMeasure } from '../../products/product.enums';
import { ReceiptStatus } from '../warehouse.enums';

/** One quality measure as found at intake, in canonical text. */
export interface QualityReading {
  measure: QualityMeasure;
  value: string;
}

/** Where the crop went at intake: a lot of the site's register and its units used. */
export interface LotPlacement {
  lot: number;
  units: number[];
}

/**
 * A warehouse receipt, keyed by its ledger id, from the intake on. An
 * operator records the intake of a standard product (readings against its
 * quality limits, the lots it went into: fingerprinted as detailsHash); an
 * inspector of the site confirms it, which issues the receipt, or rejects it.
 * Receipts split off to buyers by a sale (parentId set) copy their parent's
 * record. Status, owner, quantity and expiry mirror the ledger.
 */
@Entity('warehouse_receipts')
@Index('ix_warehouse_receipts_site_status', ['siteId', 'status'])
@Index('ix_warehouse_receipts_owner', ['ownerId'])
@Index('ix_warehouse_receipts_parent', ['parentId'])
@Check(
  'ck_warehouse_receipts_status',
  `"status" IN ('submitted', 'pending', 'rejected', 'issued', 'listed', 'sold', 'collected', 'sold_out')`,
)
@Check(
  'ck_warehouse_receipts_quantity',
  `"quantity" >= 0 AND "quantity" <= "original_quantity" AND ("quantity" > 0 OR "status" = 'sold_out')`,
)
@Index('ix_warehouse_receipts_expiring', ['expiresOn'], {
  where: `"status" IN ('issued', 'listed')`,
})
export class WarehouseReceipt {
  @PrimaryColumn({ type: 'char', length: 66 })
  id: string;

  @Column({ type: 'uuid' })
  siteId: string;

  /** The participant who owns it: the depositing seller, or a buyer of a part. */
  @Column({ type: 'uuid' })
  ownerId: string;

  @Column({ type: 'varchar', length: 31 })
  produceCode: string;

  /** The standard product taken in; null only on receipts from before products. */
  @Column({ type: 'varchar', length: 31, nullable: true })
  productCode: string | null;

  /** A reading for each of the product's quality limits, in their order. */
  @Column({ type: 'jsonb', default: () => `'[]'` })
  readings: QualityReading[];

  /** The lots the crop was put in at intake, as recorded then. */
  @Column({ type: 'jsonb', default: () => `'[]'` })
  placements: LotPlacement[];

  /** Still held under this receipt (whole units of the produce). */
  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  quantity: number;

  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  originalQuantity: number;

  @Column({ type: 'varchar', length: 20 })
  status: ReceiptStatus;

  @Column({ type: 'char', length: 66, nullable: true })
  parentId: string | null;

  // --- Intake record (as fingerprinted) ---

  @Column({ type: 'int', nullable: true })
  bagCount: number | null;

  /** One decimal place, e.g. "13.5". */
  @Column({ type: 'numeric', precision: 4, scale: 1, nullable: true })
  moisturePercent: string | null;

  @Column({ type: 'varchar', length: 40, nullable: true })
  storageBay: string | null;

  @Column({ type: 'date' })
  intakeDate: string;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  notes: string | null;

  @Column({ type: 'char', length: 66 })
  detailsHash: string;

  /** Last day the receipt is valid (Bangladesh calendar). */
  @Column({ type: 'date' })
  expiresOn: string;

  @Column({ type: 'uuid', nullable: true })
  issuedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  issuedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  collectedAt: Date | null;

  /** The inspector who confirmed or rejected the intake, and when. */
  @Column({ type: 'uuid', nullable: true })
  decidedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  /** Why the inspector rejected it; its fingerprint is on the ledger. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  rejectionReason: string | null;

  @Column({
    type: 'bigint',
    default: -1,
    transformer: numericBigintTransformer,
  })
  chainEventBlock: number;

  @Column({ type: 'int', default: -1 })
  chainEventLog: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
