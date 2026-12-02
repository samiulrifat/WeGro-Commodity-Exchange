import {
  Check,
  Column,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { bigintTransformer } from '../../../database/transformers';

/**
 * A trader's balance as the ledger holds it (CashLedger), in poisha:
 * available, and locked (asked to be taken out). Kept in step with the
 * ledger's events; the ledger is the final word.
 */
@Entity('cash_balances')
@Check('ck_cash_balances_amounts', `"available" >= 0 AND "locked" >= 0`)
export class CashBalance {
  @PrimaryColumn({ type: 'uuid' })
  participantId: string;

  @Column({ type: 'bigint', transformer: bigintTransformer, default: 0 })
  available: bigint;

  @Column({ type: 'bigint', transformer: bigintTransformer, default: 0 })
  locked: bigint;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
