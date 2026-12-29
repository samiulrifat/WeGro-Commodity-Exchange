import { Check, Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../database/base.entity';
import { bigintTransformer } from '../../../database/transformers';

/**
 * One of a settlement's Other Costs, added by Accounts before the seller is
 * paid what is over: it comes off their Final Payable. Removed only while
 * the seller is still to be paid.
 */
@Entity('settlement_costs')
@Index('ix_settlement_costs_settlement', ['settlementId'])
@Check('ck_settlement_costs_amount', '"amount" > 0')
export class SettlementCost extends BaseEntity {
  @Column({ type: 'uuid' })
  settlementId: string;

  @Column({ type: 'varchar', length: 200 })
  description: string;

  /** Poisha. */
  @Column({ type: 'bigint', transformer: bigintTransformer })
  amount: bigint;

  @Column({ type: 'uuid' })
  addedById: string;
}
