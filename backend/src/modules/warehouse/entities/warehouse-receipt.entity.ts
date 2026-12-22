import {
  Check,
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
import type { QualityMeasure } from '../../products/product.enums';
import {
  type ExpectedBasis,
  ReceiptPurpose,
  ReceiptStatus,
} from '../warehouse.enums';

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
 * operator takes crop in against an inspector's quality certificate (QC),
 * which issues the receipt at once: the QC's product, weight and readings,
 * and the lots the crop went into (fingerprinted as detailsHash). Receipts
 * split off to buyers by a trade (parentId set) copy their parent's record.
 * Status, owner, quantity and expiry mirror the ledger.
 */
@Entity('warehouse_receipts')
@Index('ix_warehouse_receipts_site_status', ['siteId', 'status'])
@Index('ix_warehouse_receipts_owner', ['ownerId'])
@Index('ix_warehouse_receipts_parent', ['parentId'])
@Check(
  'ck_warehouse_receipts_status',
  `"status" IN ('submitted', 'issued', 'collected', 'sold_out')`,
)
@Check(
  'ck_warehouse_receipts_units',
  `"unit_kg" BETWEEN 10 AND 200 AND "quantity" % "unit_kg" = 0`,
)
@Check(
  'ck_warehouse_receipts_quantity',
  `"quantity" >= 0 AND "quantity" <= "original_quantity" AND ("quantity" > 0 OR "status" IN ('sold_out', 'collected'))`,
)
@Check(
  'ck_warehouse_receipts_purpose',
  `"purpose" IN ('not_chosen', 'for_sale', 'new_loan', 'loan_settlement')`,
)
@Check(
  'ck_warehouse_receipts_expected_basis',
  `"expected_basis" IS NULL OR "expected_basis" IN ('average', 'last', 'reference')`,
)
@Index('ix_warehouse_receipts_expiring', ['expiresOn'], {
  where: `"status" = 'issued'`,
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

  /** Still held under this receipt, in kg: whole units of `unitKg`. */
  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  quantity: number;

  /**
   * Kg one warehouse unit of this crop holds, as the inspector decided at
   * the QC; its parts keep it. All of it is sold, collected and settled in
   * whole units of it, and each unit of the lot register holds this much.
   */
  @Column({ type: 'int' })
  unitKg: number;

  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  originalQuantity: number;

  @Column({ type: 'varchar', length: 20 })
  status: ReceiptStatus;

  @Column({ type: 'char', length: 66, nullable: true })
  parentId: string | null;

  /** What the holder keeps the crop for, as on the ledger; a part bought starts for sale. */
  @Column({ type: 'varchar', length: 16, default: ReceiptPurpose.NOT_CHOSEN })
  purpose: ReceiptPurpose;

  /**
   * What the crop was expected to fetch when it was put up for sale (poisha):
   * its kg at the product's 7-day average price of paid trades, else the
   * last close, else the reference price.
   */
  @Column({
    type: 'bigint',
    transformer: bigintTransformer,
    nullable: true,
  })
  expectedPayable: bigint | null;

  /** Which price it was worked out from: 'average', 'last' or 'reference'. */
  @Column({ type: 'varchar', length: 10, nullable: true })
  expectedBasis: ExpectedBasis | null;

  /** The commission rate then, to show it with the commission off. */
  @Column({ type: 'smallint', nullable: true })
  expectedCommissionBps: number | null;

  @Column({ type: 'timestamptz', nullable: true })
  expectedAt: Date | null;

  /** The QC it was taken in against; a part sold off carries its parent's. */
  @Column({ type: 'char', length: 66, nullable: true })
  qualityCheckId: string | null;

  // --- Intake record (as fingerprinted) ---

  @Column({ type: 'int', nullable: true })
  bagCount: number | null;

  /** One decimal place, e.g. "13.5". */
  @Column({ type: 'numeric', precision: 4, scale: 1, nullable: true })
  moisturePercent: string | null;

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
