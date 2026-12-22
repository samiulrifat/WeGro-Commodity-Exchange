import { Check, Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../database/base.entity';
import { numericBigintTransformer } from '../../../database/transformers';
import { StorageType } from '../warehouse.enums';

/**
 * A warehouse site. Its details are fingerprinted on the ledger when
 * registered and again whenever they change; a closed site keeps its receipts.
 * Its size is its number of lots, each of 10 units (a unit is a fixed floor
 * space; how many kg it holds depends on the crop, set at each QC).
 */
@Entity('warehouse_sites')
@Index('uq_warehouse_sites_name', { synchronize: false })
@Check('ck_warehouse_sites_status', `"status" IN ('submitted', 'registered')`)
@Check(
  'ck_warehouse_sites_type',
  `"storage_type" IN ('warehouse', 'cold_storage')`,
)
@Check(
  'ck_warehouse_sites_capacity',
  `"capacity_kg" IS NULL OR "capacity_kg" > 0`,
)
@Check('ck_warehouse_sites_lots', `"lot_count" > 0`)
export class WarehouseSite extends BaseEntity {
  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column({ type: 'varchar', length: 20 })
  districtCode: string;

  @Column({ type: 'varchar', length: 300 })
  address: string;

  @Column({ type: 'varchar', length: 16 })
  storageType: StorageType;

  @Column({
    type: 'bigint',
    nullable: true,
    transformer: numericBigintTransformer,
  })
  capacityKg: number | null;

  /** Lots of 10 units each; the nominal capacity is this × 1,000 kg. */
  @Column({ type: 'int' })
  lotCount: number;

  @Column({ type: 'char', length: 66 })
  detailsHash: string;

  @Column({ type: 'varchar', length: 10 })
  status: 'submitted' | 'registered';

  @Column({ type: 'uuid' })
  createdById: string;

  /** Mirrors the ledger's siteClosed: no new goods or operators. */
  @Column({ type: 'boolean', default: false })
  closed: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;
}
