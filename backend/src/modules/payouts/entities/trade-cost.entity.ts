import { Check, Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../database/base.entity';
import { bigintTransformer } from '../../../database/transformers';

/**
 * One of a paid trade's Other Costs, added by Accounts before the seller
 * is paid (transport, handling and the like): it comes off the seller's
 * Final Payable. Removed only while the seller is still to be paid.
 */
@Entity('trade_costs')
@Index('ix_trade_costs_trade', ['tradeId'])
@Check('ck_trade_costs_amount', '"amount" > 0')
export class TradeCost extends BaseEntity {
  @Column({ type: 'int' })
  tradeId: number;

  @Column({ type: 'varchar', length: 200 })
  description: string;

  /** Poisha. */
  @Column({ type: 'bigint', transformer: bigintTransformer })
  amount: bigint;

  @Column({ type: 'uuid' })
  addedById: string;
}
