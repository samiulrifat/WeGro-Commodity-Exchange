import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { bigintTransformer } from '../../../database/transformers';
import { ReconciliationLine } from './reconciliation-line.entity';

/**
 * Accounts' check of the exchange's balance accounts against the cash
 * ledger, at the moment it was recorded (normally the day's close), in
 * poisha. The bank should hold everyone's balances (the ledger's total),
 * plus pay-ins recorded but not yet approved (already in the bank), less
 * payouts paid but not yet confirmed (already gone). What is left over is
 * the difference: zero when matched.
 */
@Entity('reconciliations')
@Index('ix_reconciliations_day', ['day'])
@Check('ck_reconciliations_status', `"status" IN ('matched', 'mismatch')`)
export class Reconciliation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** The day in Bangladesh it was recorded. */
  @Column({ type: 'date' })
  day: string;

  /** The balance accounts' closing balances added up. */
  @Column({ type: 'bigint', transformer: bigintTransformer })
  bankTotal: bigint;

  /** CashLedger.total() when recorded: every trader's balance added up. */
  @Column({ type: 'bigint', transformer: bigintTransformer })
  ledgerTotal: bigint;

  @Column({ type: 'bigint', transformer: bigintTransformer })
  pendingPayIns: bigint;

  @Column({ type: 'bigint', transformer: bigintTransformer })
  unconfirmedPayouts: bigint;

  /** bankTotal − (ledgerTotal + pendingPayIns − unconfirmedPayouts). */
  @Column({ type: 'bigint', transformer: bigintTransformer })
  difference: bigint;

  @Column({ type: 'varchar', length: 10 })
  status: 'matched' | 'mismatch';

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ type: 'uuid' })
  recordedById: string;

  @CreateDateColumn({ type: 'timestamptz' })
  recordedAt: Date;

  @OneToMany(() => ReconciliationLine, (l) => l.reconciliation)
  lines?: ReconciliationLine[];
}
