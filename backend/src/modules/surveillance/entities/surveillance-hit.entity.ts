import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { AlertRule } from '../surveillance.enums';
import type { AlertFigures } from './surveillance-alert.entity';
import { SurveillanceAlert } from './surveillance-alert.entity';

/**
 * A trade that set an alert off, with its figures. A trade counts once per
 * rule, so checking it again (after a restart) changes nothing. The trade
 * is referred to by its ledger number, not a foreign key: a rebuild of the
 * index replaces the trades and leaves these be.
 */
@Entity('surveillance_hits')
@Index('ux_surveillance_hits_trade', ['rule', 'tradeId'], { unique: true })
@Index('ix_surveillance_hits_alert', ['alertId', 'tradeId'])
@Index('ix_surveillance_hits_buyer', ['buyerId'])
@Index('ix_surveillance_hits_seller', ['sellerId'])
export class SurveillanceHit {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' })
  id: string;

  @Column({ type: 'uuid' })
  alertId: string;

  @ManyToOne(() => SurveillanceAlert, (a) => a.trades, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'alert_id' })
  alert?: SurveillanceAlert;

  @Column({ type: 'varchar', length: 20 })
  rule: AlertRule;

  @Column({ type: 'int' })
  tradeId: number;

  /** The trade's product (a pair's trades may be of several). */
  @Column({ type: 'varchar', length: 31 })
  productCode: string;

  @Column({ type: 'uuid' })
  buyerId: string;

  @Column({ type: 'uuid' })
  sellerId: string;

  @Column({ type: 'timestamptz' })
  tradedAt: Date;

  @Column({ type: 'jsonb' })
  figures: AlertFigures;
}
