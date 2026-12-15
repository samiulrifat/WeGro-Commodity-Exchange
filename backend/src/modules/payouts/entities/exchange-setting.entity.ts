import {
  Check,
  Column,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * The exchange's settings as the ledger holds them, in one row: WeGro's
 * commission rate on trades paid from now on (CommissionRateSet).
 */
@Entity('exchange_settings')
@Check('ck_exchange_settings_one', '"id" = 1')
@Check('ck_exchange_settings_commission', '"commission_bps" BETWEEN 0 AND 1000')
export class ExchangeSetting {
  @PrimaryColumn({ type: 'smallint', default: 1 })
  id: number;

  /** Basis points: 100 is 1%. */
  @Column({ type: 'smallint', default: 100 })
  commissionBps: number;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
