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
import {
  bigintTransformer,
  numericBigintTransformer,
} from '../../../database/transformers';
import { Product } from '../../products/entities/product.entity';
import { User } from '../../users/entities/user.entity';
import { OrderSide, OrderStatus, StopReason } from '../orders.enums';

/**
 * An order in the book (OrderBook), as the ledger holds it: a bid to buy or
 * an ask to sell a product's kilograms at a limit price, until its end.
 * Saved as `submitted` before it is sent; the ledger's events move it on.
 */
@Entity('orders')
@Check('ck_orders_side', `"side" IN ('bid', 'ask')`)
@Check(
  'ck_orders_status',
  `"status" IN ('submitted', 'open', 'filled', 'cancelled', 'expired', 'stopped')`,
)
@Check(
  'ck_orders_amounts',
  `"quantity" > 0 AND "remaining" >= 0 AND "remaining" <= "quantity" AND "price" > 0 AND "locked" >= 0`,
)
@Check(
  'ck_orders_ask',
  `("side" = 'ask') = ("receipt_id" IS NOT NULL AND "min_quantity" > 0)`,
)
@Index('ix_orders_owner', ['participantId', 'createdAt'])
@Index('ix_orders_book', ['productCode', 'side', 'price'], {
  where: `"status" = 'open'`,
})
@Index('ix_orders_due', ['expiresAt'], { where: `"status" = 'open'` })
@Index('ix_orders_paused', ['createdAt'], {
  where: `"status" = 'open' AND "needs_matching"`,
})
export class Order {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ type: 'varchar', length: 31 })
  productCode: string;

  @ManyToOne(() => Product, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_code' })
  product?: Product;

  /** Whose order. Never shown to anyone on the other side of a trade. */
  @Column({ type: 'uuid' })
  participantId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'participant_id' })
  participant?: User;

  @Column({ type: 'varchar', length: 3 })
  side: OrderSide;

  /** An ask's receipt, whose kilograms it holds. */
  @Column({ type: 'char', length: 66, nullable: true })
  receiptId: string | null;

  /** Poisha per the product's price unit. */
  @Column({ type: 'bigint', transformer: bigintTransformer })
  price: bigint;

  /** Kilograms. */
  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  quantity: number;

  /** Kilograms not yet traded. */
  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  remaining: number;

  /** An ask's least kilograms to any one buyer; 0 for a bid. */
  @Column({ type: 'bigint', transformer: numericBigintTransformer, default: 0 })
  minQuantity: number;

  /** A bid's money still held, fee included, in poisha; 0 for an ask. */
  @Column({ type: 'bigint', transformer: bigintTransformer, default: 0 })
  locked: bigint;

  /** Ends at the end of the day its owner chose (Dhaka time). */
  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'varchar', length: 10, default: OrderStatus.SUBMITTED })
  status: OrderStatus;

  @Column({ type: 'varchar', length: 20, nullable: true })
  stopReason: StopReason | null;

  /** Matching paused at the per-transaction limit: carry on with it. */
  @Column({ type: 'boolean', default: false })
  needsMatching: boolean;

  /** When the ledger took it. */
  @Column({ type: 'timestamptz', nullable: true })
  placedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @Column({ type: 'char', length: 66, nullable: true })
  txHash: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
