import { Check, Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * How far the trade rules have got: every trade up to `lastTradeId` (the
 * ledger's trade number) has been checked. One row. It stays put when the
 * index is rebuilt, so old trades never raise alerts again.
 */
@Entity('surveillance_cursor')
@Check('ck_surveillance_cursor_one', `"id" = 1`)
export class SurveillanceCursor {
  @PrimaryColumn({ type: 'smallint', default: 1 })
  id: number;

  @Column({ type: 'int', default: 0 })
  lastTradeId: number;
}
