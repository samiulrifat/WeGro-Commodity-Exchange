import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import {
  AlertOutcome,
  AlertRule,
  AlertStatus,
  HoldingMeasure,
  PriceBasis,
} from '../surveillance.enums';
import { SurveillanceHit } from './surveillance-hit.entity';

/**
 * The figures an alert (or one of its trades) was raised on, as the app
 * words them: money in taka, percentages to two places, kg as numbers.
 */
export interface AlertFigures {
  /** The trade's price. */
  price?: string;
  /** What it was compared with: the average, last or opening price (price-far), or where the move started (price-move). */
  reference?: string;
  basis?: PriceBasis;
  direction?: 'up' | 'down';
  /** How far it went, or the share held. */
  percent?: string;
  /** The threshold it passed, in percent. */
  limit?: string;
  hours?: number;
  minutes?: number;
  days?: number;
  /** Trades between the two accounts in the window. */
  trades?: number;
  /** The pair threshold. */
  limitTrades?: number;
  /** Kg traded (one trade, or between the pair in the window). */
  quantity?: number;
  /** Kg one account holds (holding). */
  held?: number;
  /** All kg of the product in that measure (holding). */
  total?: number;
  measure?: HoldingMeasure;
}

/**
 * A flag for an auditor to look at; it never blocks anything. One open
 * alert per rule and subject: the same finding again while it is open adds
 * to it instead of raising another.
 */
@Entity('surveillance_alerts')
@Index('ux_surveillance_alerts_open', ['rule', 'subjectKey'], {
  unique: true,
  where: `"status" = 'open'`,
})
@Index('ix_surveillance_alerts_subject', ['subjectKey', 'raisedAt'])
@Index('ix_surveillance_alerts_status', ['status', 'lastSeenAt'])
@Check(
  'ck_surveillance_alerts_status',
  `"status" IN ('open', 'closed') AND ("status" = 'open') = ("closed_at" IS NULL)`,
)
export class SurveillanceAlert {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 20 })
  rule: AlertRule;

  /**
   * What it is about, for finding the open alert to add to: product:CODE,
   * pair:<id>:<id> (in order), or holding:<measure>:CODE:<id>.
   */
  @Column({ type: 'varchar', length: 200 })
  subjectKey: string;

  @Column({ type: 'varchar', length: 10, default: AlertStatus.OPEN })
  status: AlertStatus;

  @Column({ type: 'varchar', length: 31, nullable: true })
  productCode: string | null;

  /** The account it is about (holding), or the first of the pair. */
  @Column({ type: 'uuid', nullable: true })
  accountId: string | null;

  /** The second of the pair. */
  @Column({ type: 'uuid', nullable: true })
  otherAccountId: string | null;

  /** The latest figures. */
  @Column({ type: 'jsonb' })
  figures: AlertFigures;

  /** Trades that set it off (holding: 1). */
  @Column({ type: 'int', default: 1 })
  hits: number;

  @CreateDateColumn({ type: 'timestamptz' })
  raisedAt: Date;

  @Column({ type: 'timestamptz' })
  lastSeenAt: Date;

  /** Holding only: when the account no longer held that much. */
  @Column({ type: 'timestamptz', nullable: true })
  endedAt: Date | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  outcome: AlertOutcome | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  note: string | null;

  @Column({ type: 'uuid', nullable: true })
  closedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @OneToMany(() => SurveillanceHit, (h) => h.alert)
  trades?: SurveillanceHit[];
}
