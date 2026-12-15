import {
  Check,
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
import { TradeStatus } from '../orders.enums';

/**
 * One trade, as the ledger made it (Traded): a bid met an ask at the
 * waiting order's price. It waits for the buyer's payment, its kilograms
 * held on the seller's receipt; once Accounts confirms the payment
 * (TradePaid) the buyer gets a receipt of their own, and the price counts.
 * Buyer and seller are kept for the office; each trader only ever sees
 * their own side.
 */
@Entity('trades')
@Check(
  'ck_trades_status',
  `"status" IS NULL OR "status" IN ('awaiting_payment', 'paid', 'expired')`,
)
@Index('ix_trades_product', ['productCode', 'tradedAt'])
@Index('ix_trades_buyer', ['buyerId', 'tradedAt'])
@Index('ix_trades_seller', ['sellerId', 'tradedAt'])
@Index('ix_trades_bid', ['bidId'])
@Index('ix_trades_ask', ['askId'])
@Index('ix_trades_due', ['dueAt'], { where: `"status" = 'awaiting_payment'` })
@Index('ix_trades_paid', ['productCode', 'paidAt'], {
  where: `"status" = 'paid'`,
})
@Index('ix_trades_to_pay_out', ['paidAt'], {
  where: `"status" = 'paid' AND "paid_out_at" IS NULL`,
})
@Index('uq_trades_payout_ref', ['payoutRefHash'], {
  unique: true,
  where: '"payout_ref_hash" IS NOT NULL',
})
@Check(
  'ck_trades_commission',
  '"commission_bps" IS NULL OR "commission_bps" BETWEEN 0 AND 1000',
)
@Index('uq_trades_payment_ref', ['paymentRefHash'], {
  unique: true,
  where: '"payment_ref_hash" IS NOT NULL',
})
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

  /** The buyer's new receipt for them, once paid. */
  @Column({ type: 'char', length: 66, nullable: true })
  newReceiptId: string | null;

  /** Null only while the ledger is replayed: its events set it again. */
  @Column({
    type: 'varchar',
    length: 16,
    nullable: true,
    default: TradeStatus.AWAITING_PAYMENT,
  })
  status: TradeStatus | null;

  /** The buyer pays before this; it moves on after the clock is paused. */
  @Column({ type: 'timestamptz' })
  dueAt: Date;

  /**
   * Seconds of the payment period left when the clock stopped for a proof
   * under review; null while it runs. On resume the deadline moves on.
   */
  @Column({ type: 'int', nullable: true })
  pausedRemaining: number | null;

  /** When Accounts confirmed the payment: the price counts from then. */
  @Column({ type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  /** When it went back to the seller, unpaid. */
  @Column({ type: 'timestamptz', nullable: true })
  expiredAt: Date | null;

  /** The bank reference Accounts confirmed, encrypted. */
  @Column({ type: 'text', nullable: true })
  paymentRefEnc: string | null;

  /** Its keyed fingerprint, as on the ledger: each is used once. */
  @Column({ type: 'char', length: 66, nullable: true })
  paymentRefHash: string | null;

  /** Who confirmed the payment. */
  @Column({ type: 'uuid', nullable: true })
  paidConfirmedById: string | null;

  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  quantity: number;

  @Column({ type: 'bigint', transformer: bigintTransformer })
  price: bigint;

  @Column({ type: 'bigint', transformer: bigintTransformer })
  total: bigint;

  @Column({ type: 'timestamptz' })
  tradedAt: Date;

  @Column({ type: 'char', length: 66 })
  txHash: string;

  // --- The seller's payout ---

  /** WeGro's commission rate the trade was realized at, as the ledger kept it (basis points). */
  @Column({ type: 'smallint', nullable: true })
  commissionBps: number | null;

  /** The Final Payable paid to the seller (poisha); on the ledger only in the payout fingerprint. */
  @Column({
    type: 'bigint',
    transformer: bigintTransformer,
    nullable: true,
  })
  payoutAmount: bigint | null;

  /** The seller's verified bank account it went to. */
  @Column({ type: 'uuid', nullable: true })
  payoutBankAccountId: string | null;

  /** The transfer's reference, encrypted; used once. */
  @Column({ type: 'text', nullable: true })
  payoutRefEnc: string | null;

  @Column({ type: 'char', length: 66, nullable: true })
  payoutRefHash: string | null;

  /** The payout's fingerprint, as on the ledger (SellerPaid). */
  @Column({ type: 'char', length: 66, nullable: true })
  payoutHash: string | null;

  @Column({ type: 'uuid', nullable: true })
  paidOutById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  paidOutAt: Date | null;
}
