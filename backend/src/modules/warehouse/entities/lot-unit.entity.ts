import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { WarehouseReceipt } from './warehouse-receipt.entity';

/** A lot is ten units, each a fixed floor space. */
export const UNITS_PER_LOT = 10;
/**
 * Every product's lot size (a fixed field), and a site's nominal capacity
 * per lot: 1 tonne. What really fits depends on each crop's unit size.
 */
export const LOT_KG = 1_000;
/** The kg a unit may be set to hold at a QC. */
export const MIN_UNIT_KG = 10;
export const MAX_UNIT_KG = 200;

/**
 * One filled unit of a warehouse's lot register: one receipt's crop (so one
 * owner, one product; its receipt's `unitKg` kg) in unit `unit` of lot `lot`
 * at the site.
 * Free units have no row; a receipt's units are filled when the operator
 * takes its crop in against a QC.
 */
@Entity('lot_units')
@Index('ix_lot_units_receipt', ['receiptId'])
@Check('ck_lot_units_place', `"lot" > 0 AND "unit" BETWEEN 1 AND 10`)
export class LotUnit {
  @PrimaryColumn({ type: 'uuid' })
  siteId: string;

  @PrimaryColumn({ type: 'int' })
  lot: number;

  @PrimaryColumn({ type: 'int' })
  unit: number;

  @Column({ type: 'char', length: 66 })
  receiptId: string;

  @ManyToOne(() => WarehouseReceipt, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'receipt_id' })
  receipt?: WarehouseReceipt;

  @Column({ type: 'varchar', length: 31 })
  productCode: string;
}
