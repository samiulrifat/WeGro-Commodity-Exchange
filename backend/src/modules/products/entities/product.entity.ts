import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { numericBigintTransformer } from '../../../database/transformers';
import { ProduceType } from '../../catalog/entities/produce-type.entity';
import { Unit } from '../../catalog/entities/unit.entity';
import { WarehouseSite } from '../../warehouse/entities/warehouse-site.entity';
import { type QualityLimit, ProductStatus } from '../product.enums';

/**
 * A standard product: a crop of one quality at one warehouse site, and the
 * terms it trades under. The code, crop, variety, quality limits and site
 * never change (a different one is a different product); the terms do, each
 * change a new version on the ledger (ProductRegistry).
 */
@Entity('products')
@Check('ck_products_code', `"code" ~ '^[A-Z0-9_-]{1,31}$'`)
@Check('ck_products_status', `"status" IN ('active', 'paused')`)
@Check(
  'ck_products_chain_state',
  `"chain_state" IN ('submitted', 'registered')`,
)
@Check(
  'ck_products_terms',
  `"lot_size" > 0 AND "price_unit_size" > 0 AND "lot_size" % "price_unit_size" = 0 AND "tick_poisha" > 0 AND "price_limit_bps" BETWEEN 1 AND 10000`,
)
@Index('uq_products_name', { synchronize: false })
@Index('ix_products_produce', ['produceCode'])
@Index('ix_products_site', ['siteId'])
export class Product {
  @PrimaryColumn({ type: 'varchar', length: 31 })
  code: string;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ type: 'varchar', length: 80 })
  nameBn: string;

  @Column({ type: 'varchar', length: 31 })
  produceCode: string;

  @ManyToOne(() => ProduceType, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'produce_code' })
  produce?: ProduceType;

  @Column({ type: 'varchar', length: 80, nullable: true })
  variety: string | null;

  @Column({ type: 'varchar', length: 80, nullable: true })
  varietyBn: string | null;

  /** Each measure's most, in canonical text; fingerprinted as stored. */
  @Column({ type: 'jsonb', default: () => `'[]'` })
  qualityLimits: QualityLimit[];

  /** Crop units in one lot; orders are in whole lots. */
  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  lotSize: number;

  /** The unit prices are quoted in, and how many crop units it is. */
  @Column({ type: 'varchar', length: 31 })
  priceUnitCode: string;

  @ManyToOne(() => Unit, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'price_unit_code' })
  priceUnit?: Unit;

  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  priceUnitSize: number;

  /** Smallest price step, in poisha. */
  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  tickPoisha: number;

  /** Daily price limit in basis points of the previous close (1000 = 10%). */
  @Column({ type: 'int' })
  priceLimitBps: number;

  @Column({ type: 'uuid' })
  siteId: string;

  @ManyToOne(() => WarehouseSite, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'site_id' })
  site?: WarehouseSite;

  @Column({ type: 'varchar', length: 10, default: ProductStatus.ACTIVE })
  status: ProductStatus;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  @Column({ type: 'char', length: 66 })
  detailsHash: string;

  @Column({ type: 'varchar', length: 10, default: 'submitted' })
  chainState: 'submitted' | 'registered';

  /** The ledger's latest version of the terms; 0 until registered. */
  @Column({ type: 'int', default: 0 })
  version: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
