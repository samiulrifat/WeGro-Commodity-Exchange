import { Entity, PrimaryColumn } from 'typeorm';

/**
 * A CashLedger event already applied to the balances (orders' locks and
 * trades), by its place on the ledger, so applying it again changes nothing.
 * Pay-ins and withdrawals need none: their own status guards them.
 */
@Entity('cash_moves')
export class CashMove {
  @PrimaryColumn({ type: 'int' })
  blockNumber: number;

  @PrimaryColumn({ type: 'int' })
  logIndex: number;
}
