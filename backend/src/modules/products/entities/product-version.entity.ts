import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { numericBigintTransformer } from '../../../database/transformers';
import { Product } from './product.entity';

/**
 * One version of a product's terms, as the ledger recorded it
 * (ProductTermsSet). Never changed once written: an order placed under a
 * version keeps those terms.
 */
@Entity('product_versions')
export class ProductVersion {
  @PrimaryColumn({ type: 'varchar', length: 31 })
  productCode: string;

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_code' })
  product?: Product;

  @PrimaryColumn({ type: 'int' })
  version: number;

  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  lotSize: number;

  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  priceUnitSize: number;

  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  tickPoisha: number;

  @Column({ type: 'int' })
  priceLimitBps: number;

  @Column({ type: 'boolean' })
  active: boolean;

  @Column({ type: 'char', length: 66 })
  detailsHash: string;

  /** When the ledger set it. */
  @Column({ type: 'timestamptz' })
  setAt: Date;

  @Column({
    type: 'bigint',
    transformer: numericBigintTransformer,
  })
  chainEventBlock: number;

  @Column({ type: 'int' })
  chainEventLog: number;
}
