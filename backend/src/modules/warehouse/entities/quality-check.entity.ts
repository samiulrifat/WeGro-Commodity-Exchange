import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { numericBigintTransformer } from '../../../database/transformers';
import { User } from '../../users/entities/user.entity';
import { WarehouseSite } from './warehouse-site.entity';
import type { QualityReading } from './warehouse-receipt.entity';

/**
 * Where a QC stands: sent, not yet on the ledger; issued, waiting for the
 * operator's intake; used (taken in under `receiptId`); withdrawn by an
 * inspector before it was used.
 */
export enum QcStatus {
  SUBMITTED = 'submitted',
  ISSUED = 'issued',
  USED = 'used',
  WITHDRAWN = 'withdrawn',
}

/**
 * A quality certificate, keyed by its ledger id. An inspector of the site
 * checked the crop a verified seller brought, weighed it, and found it meets
 * a standard product of the site (a reading for each of its limits:
 * fingerprinted as detailsHash). The seller presents it to an operator of
 * the same site, who takes the crop in against it. Status mirrors the ledger.
 */
@Entity('quality_checks')
@Index('ix_quality_checks_site_status', ['siteId', 'status'])
@Index('ix_quality_checks_seller', ['sellerId'])
@Index('uq_quality_checks_receipt', ['receiptId'], { unique: true })
@Check(
  'ck_quality_checks_status',
  `"status" IN ('submitted', 'issued', 'used', 'withdrawn')`,
)
@Check(
  'ck_quality_checks_quantity',
  `"quantity" > 0 AND "unit_kg" BETWEEN 10 AND 200 AND "quantity" % "unit_kg" = 0`,
)
export class QualityCheck {
  @PrimaryColumn({ type: 'char', length: 66 })
  id: string;

  @Column({ type: 'uuid' })
  siteId: string;

  @ManyToOne(() => WarehouseSite, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'site_id' })
  site?: WarehouseSite;

  /** The verified seller who brought the crop. */
  @Column({ type: 'uuid' })
  sellerId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'seller_id' })
  seller?: User;

  @Column({ type: 'varchar', length: 31 })
  productCode: string;

  @Column({ type: 'varchar', length: 31 })
  produceCode: string;

  /** Weighed by the inspector, in kg: whole units of `unitKg`. */
  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  quantity: number;

  /**
   * Kg of this crop one warehouse unit (a fixed floor space) holds, as the
   * inspector decided: 10 to 200, so the weight is whole units of it.
   */
  @Column({ type: 'int' })
  unitKg: number;

  /** A reading for each of the product's quality limits, in their order. */
  @Column({ type: 'jsonb', default: () => `'[]'` })
  readings: QualityReading[];

  @Column({ type: 'int', nullable: true })
  bagCount: number | null;

  /** One decimal place, e.g. "13.5". */
  @Column({ type: 'numeric', precision: 4, scale: 1, nullable: true })
  moisturePercent: string | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  notes: string | null;

  /** Day of the check (Bangladesh calendar). */
  @Column({ type: 'date' })
  checkedOn: string;

  /** Last day the operator can take it in (Bangladesh calendar). */
  @Column({ type: 'date' })
  validUntil: string;

  @Column({ type: 'char', length: 66 })
  detailsHash: string;

  @Column({ type: 'uuid' })
  inspectorId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'inspector_id' })
  inspector?: User;

  @Column({ type: 'varchar', length: 12 })
  status: QcStatus;

  /** The receipt it was taken in under, once used. */
  @Column({ type: 'char', length: 66, nullable: true })
  receiptId: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  issuedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  usedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  withdrawnAt: Date | null;

  /** Why an inspector withdrew it; its fingerprint is on the ledger. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  withdrawalReason: string | null;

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
