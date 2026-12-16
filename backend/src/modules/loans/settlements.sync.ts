import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { EventHandlerRegistry } from '../../blockchain/indexer/event-handler.registry';
import { bytes32ToUuidOrNull } from '../../blockchain/utils/ids';
import { LoanSettlement } from './entities/loan-settlement.entity';
import { SettlementStatus } from './loans.enums';

/**
 * Keeps Loan Settlements in step with LoanBook, guarded by the event's
 * (block, log) position. A settlement takes what the ledger worked out (the
 * kilograms taken, what is still owed, the receipt WeGro holds); the
 * receipts' side arrives as WarehouseReceipt events.
 */
@Injectable()
export class SettlementsSync implements OnModuleInit {
  constructor(private readonly handlers: EventHandlerRegistry) {}

  onModuleInit(): void {
    for (const name of ['LoanSettled', 'SettlementReturned']) {
      this.handlers.on('LoanBook', name, (e, m) => this.apply(e, m));
    }
    // Replayed from the start, every settlement is made again.
    this.handlers.onReset(async (m) => {
      await m.query(
        `UPDATE "loan_settlements" SET "status" = 'submitted', "decided_at" = NULL,
                "chain_event_block" = -1, "chain_event_log" = -1`,
      );
    });
  }

  async apply(event: ChainEvent, m: EntityManager): Promise<void> {
    const id = bytes32ToUuidOrNull(event.args.settlementId);
    if (!id) return;
    const a = event.args;
    const settled = event.eventName === 'LoanSettled';
    await m
      .createQueryBuilder()
      .update(LoanSettlement)
      .set({
        status: settled ? SettlementStatus.SETTLED : SettlementStatus.RETURNED,
        ...(settled && {
          quantityTaken: Number(a.quantityTaken),
          amountOwed: BigInt(String(a.owed)),
          pricePerKg: BigInt(String(a.pricePerKg)),
          stillOwed: BigInt(String(a.stillOwed)),
          takenReceiptId: String(a.takenReceiptId).toLowerCase(),
        }),
        decidedAt: event.blockTime ?? new Date(),
        chainEventBlock: event.blockNumber,
        chainEventLog: event.logIndex,
      })
      .where('id = :id', { id })
      .andWhere('(chain_event_block, chain_event_log) < (:b, :l)', {
        b: event.blockNumber,
        l: event.logIndex,
      })
      .execute();
  }
}
