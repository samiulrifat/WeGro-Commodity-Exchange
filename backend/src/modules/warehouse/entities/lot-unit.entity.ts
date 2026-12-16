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

/** Kilograms in one unit; ten units make a 1-tonne lot. */
export const UNIT_KG = 100;
export const UNITS_PER_LOT = 10;
/** Every lot, and so every product's lot size: 1 tonne. */
export const LOT_KG = UNIT_KG * UNITS_PER_LOT;

/**
 * One filled unit of a warehouse's lot register: 100 kg of one receipt's
 * crop (so one owner, one product) in unit `unit` of lot `lot` at the site.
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
