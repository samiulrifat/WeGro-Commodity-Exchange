import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** The thresholds as they were set, by whom and when: the settings' history. */
export type SettingsValues = {
  priceFarEnabled: boolean;
  priceFarPercent: string;
  priceFarHours: number;
  pairEnabled: boolean;
  pairTrades: number;
  pairDays: number;
  moveEnabled: boolean;
  movePercent: string;
  moveMinutes: number;
  holdingEnabled: boolean;
  holdingPercent: string;
  holdingMinKg: number;
};

/** One change of the surveillance thresholds: what they were and what they became. */
@Entity('surveillance_settings_changes')
export class SurveillanceSettingsChange {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' })
  id: string;

  @Column({ type: 'uuid' })
  changedById: string;

  @CreateDateColumn({ type: 'timestamptz' })
  changedAt: Date;

  @Column({ type: 'jsonb' })
  before: SettingsValues;

  @Column({ type: 'jsonb' })
  after: SettingsValues;
}
