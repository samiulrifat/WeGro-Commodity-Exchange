import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import {
  bigintTransformer,
  numericBigintTransformer,
} from '../../../database/transformers';
import { Product } from '../../products/entities/product.entity';

/**
 * One trade, as the ledger settled it (Traded): a bid met an ask at the
 * waiting order's price. Buyer and seller are kept for the office; each
 * trader only ever sees their own side.
 */
@Entity('trades')
@Index('ix_trades_product', ['productCode', 'tradedAt'])
@Index('ix_trades_buyer', ['buyerId', 'tradedAt'])
@Index('ix_trades_seller', ['sellerId', 'tradedAt'])
@Index('ix_trades_bid', ['bidId'])
@Index('ix_trades_ask', ['askId'])
export class Trade {
  /** The ledger's trade number. */
  @PrimaryColumn({ type: 'int' })
  id: number;

  @Column({ type: 'varchar', length: 31 })
  productCode: string;

  @ManyToOne(() => Product, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_code' })
  product?: Product;

  @Column({ type: 'uuid' })
  bidId: string;

  @Column({ type: 'uuid' })
  askId: string;

  @Column({ type: 'uuid' })
  buyerId: string;

  @Column({ type: 'uuid' })
  sellerId: string;

  /** The seller's receipt the kilograms came from. */
  @Column({ type: 'char', length: 66 })
  receiptId: string;

  /** The buyer's new receipt for them. */
  @Column({ type: 'char', length: 66 })
  newReceiptId: string;

  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  quantity: number;

  @Column({ type: 'bigint', transformer: bigintTransformer })
  price: bigint;

  @Column({ type: 'bigint', transformer: bigintTransformer })
  total: bigint;

  @Column({ type: 'bigint', transformer: bigintTransformer })
  buyerFee: bigint;

  @Column({ type: 'bigint', transformer: bigintTransformer })
  sellerFee: bigint;

  @Column({ type: 'timestamptz' })
  tradedAt: Date;

  @Column({ type: 'char', length: 66 })
  txHash: string;
}
