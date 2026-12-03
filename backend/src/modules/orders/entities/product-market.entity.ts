import {
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { bigintTransformer } from '../../../database/transformers';
import { Product } from '../../products/entities/product.entity';

/**
 * A product's prices the daily limit is measured from, as the ledger keeps
 * them (OrderBook's Market): the opening price an admin set, then the last
 * trade's price, and the last price before the day of the last trade.
 */
@Entity('product_markets')
export class ProductMarket {
  @PrimaryColumn({ type: 'varchar', length: 31 })
  productCode: string;

  @OneToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_code' })
  product?: Product;

  @Column({ type: 'bigint', transformer: bigintTransformer, nullable: true })
  openingPrice: bigint | null;

  /** The last trade's price; before any, the opening price. */
  @Column({ type: 'bigint', transformer: bigintTransformer, nullable: true })
  lastPrice: bigint | null;

  /** The last price before `lastTradeDay`. */
  @Column({ type: 'bigint', transformer: bigintTransformer, nullable: true })
  previousClose: bigint | null;

  /** The day (Dhaka time) of the last trade. */
  @Column({ type: 'date', nullable: true })
  lastTradeDay: string | null;

  @Column({ type: 'boolean', default: false })
  traded: boolean;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
