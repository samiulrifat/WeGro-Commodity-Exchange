import {
  Column,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { numericBigintTransformer } from '../../../database/transformers';

/**
 * A quality inspector's assignment to a site (from the ledger's
 * InspectorAssigned). An inspector may cover several sites and a site have
 * several inspectors; taking one off keeps the row, not assigned.
 */
@Entity('warehouse_inspectors')
@Index('ix_warehouse_inspectors_site', ['siteId'], {
  where: '"assigned"',
})
export class WarehouseInspector {
  @PrimaryColumn({ type: 'uuid' })
  inspectorId: string;

  @PrimaryColumn({ type: 'uuid' })
  siteId: string;

  @Column({ type: 'boolean' })
  assigned: boolean;

  @Column({
    type: 'bigint',
    default: -1,
    transformer: numericBigintTransformer,
  })
  chainEventBlock: number;

  @Column({ type: 'int', default: -1 })
  chainEventLog: number;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
