import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import {
  bigintTransformer,
  numericBigintTransformer,
} from '../../../database/transformers';
import { SettlementStep as Step } from '../loans.enums';

/**
 * One offer or answer in agreeing a Loan Settlement, as the ledger
 * recorded it: Output's terms, the seller's higher price, either side
 * accepting, or the seller turning them down.
 */
@Entity('settlement_steps')
@Index('ix_settlement_steps_settlement', ['settlementId', 'at'])
@Index('uq_settlement_steps_event', ['chainEventBlock', 'chainEventLog'], {
  unique: true,
})
export class SettlementStepRow {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  settlementId: string;

  @Column({ type: 'varchar', length: 10 })
  step: Step;

  /** Who: someone in Output (or the super admin), or the seller. */
  @Column({ type: 'uuid', nullable: true })
  byId: string | null;

  /** The price a kg it named, in poisha. */
  @Column({ type: 'bigint', transformer: bigintTransformer, nullable: true })
  pricePerKg: bigint | null;

  /** An offer's amount owed, in poisha. */
  @Column({ type: 'bigint', transformer: bigintTransformer, nullable: true })
  amountOwed: bigint | null;

  /** An offer's WeGro loan on the exchange, if any. */
  @Column({ type: 'uuid', nullable: true })
  loanId: string | null;

  @Column({ type: 'timestamptz' })
  at: Date;

  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  chainEventBlock: number;

  @Column({ type: 'integer' })
  chainEventLog: number;
}
