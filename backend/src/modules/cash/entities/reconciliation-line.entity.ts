import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { bigintTransformer } from '../../../database/transformers';
import { Reconciliation } from './reconciliation.entity';

/** One balance account's closing balance in a reconciliation, in poisha. */
@Entity('reconciliation_lines')
export class ReconciliationLine {
  @PrimaryColumn({ type: 'uuid' })
  reconciliationId: string;

  @ManyToOne(() => Reconciliation, (r) => r.lines, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'reconciliation_id' })
  reconciliation?: Reconciliation;

  @PrimaryColumn({ type: 'uuid' })
  paymentAccountId: string;

  @Column({ type: 'bigint', transformer: bigintTransformer })
  balance: bigint;
}
