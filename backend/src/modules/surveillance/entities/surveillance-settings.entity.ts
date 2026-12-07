import {
  Check,
  Column,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { numericBigintTransformer } from '../../../database/transformers';

/**
 * The market-wide thresholds of the four surveillance rules, each rule on
 * or off; admins set them. One row. Percentages in basis points (500 = 5%).
 */
@Entity('surveillance_settings')
@Check('ck_surveillance_settings_one', `"id" = 1`)
export class SurveillanceSettings {
  @PrimaryColumn({ type: 'smallint', default: 1 })
  id: number;

  /** A trade more than `priceFarBps` from the average of the last `priceFarHours`. */
  @Column({ type: 'boolean', default: true })
  priceFarEnabled: boolean;

  @Column({ type: 'int', default: 500 })
  priceFarBps: number;

  @Column({ type: 'int', default: 24 })
  priceFarHours: number;

  /** The same two accounts trading `pairTrades` times within `pairDays`. */
  @Column({ type: 'boolean', default: true })
  pairEnabled: boolean;

  @Column({ type: 'int', default: 5 })
  pairTrades: number;

  @Column({ type: 'int', default: 7 })
  pairDays: number;

  /** A move of more than `moveBps` within `moveMinutes`. */
  @Column({ type: 'boolean', default: true })
  moveEnabled: boolean;

  @Column({ type: 'int', default: 500 })
  moveBps: number;

  @Column({ type: 'int', default: 60 })
  moveMinutes: number;

  /** One account over `holdingBps` of a product's kg, once there are `holdingMinKg`. */
  @Column({ type: 'boolean', default: true })
  holdingEnabled: boolean;

  @Column({ type: 'int', default: 5000 })
  holdingBps: number;

  @Column({
    type: 'bigint',
    default: 5000,
    transformer: numericBigintTransformer,
  })
  holdingMinKg: number;

  @Column({ type: 'uuid', nullable: true })
  updatedById: string | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
