import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { EventHandlerRegistry } from '../../blockchain/indexer/event-handler.registry';
import { bytes32ToUuidOrNull } from '../../blockchain/utils/ids';
import { WEGRO_LENDER_ID } from './entities/lender.entity';

const EVENTS = [
  'LenderAdded',
  'LenderUpdated',
  'LenderActiveSet',
  'LenderStaffSet',
] as const;

/**
 * Keeps lenders, and where lender staff work, in step with LoanBook. A bank
 * is confirmed once LenderAdded is seen; its fingerprint and whether it
 * takes applications follow the ledger. Each apply sets values, so applying
 * an event twice changes nothing.
 */
@Injectable()
export class LendersSync implements OnModuleInit {
  constructor(private readonly handlers: EventHandlerRegistry) {}

  onModuleInit(): void {
    for (const name of EVENTS) {
      this.handlers.on('LoanBook', name, (e, m) => this.apply(e, m));
    }
    // Replayed from the start, every bank is added and staff placed again;
    // WeGro is on the ledger from its deployment.
    this.handlers.onReset(async (m) => {
      await m.query(
        `UPDATE "lenders" SET "on_ledger" = false, "active" = true WHERE "id" <> $1`,
        [WEGRO_LENDER_ID],
      );
      await m.query(
        'UPDATE "users" SET "lender_id" = NULL WHERE "lender_id" IS NOT NULL',
      );
    });
  }

  async apply(event: ChainEvent, m: EntityManager): Promise<void> {
    const a = event.args;
    switch (event.eventName) {
      case 'LenderAdded':
        await m.query(
          `UPDATE "lenders" SET "on_ledger" = true, "details_hash" = $2, "active" = true
            WHERE "id" = $1 AND NOT "on_ledger"`,
          [bytes32ToUuidOrNull(a.lenderId), String(a.detailsHash)],
        );
        return;
      case 'LenderUpdated':
        await m.query(
          'UPDATE "lenders" SET "details_hash" = $2 WHERE "id" = $1',
          [bytes32ToUuidOrNull(a.lenderId), String(a.detailsHash)],
        );
        return;
      case 'LenderActiveSet':
        await m.query('UPDATE "lenders" SET "active" = $2 WHERE "id" = $1', [
          bytes32ToUuidOrNull(a.lenderId),
          Boolean(a.active),
        ]);
        return;
      case 'LenderStaffSet':
        await m.query('UPDATE "users" SET "lender_id" = $2 WHERE "id" = $1', [
          bytes32ToUuidOrNull(a.staffId),
          bytes32ToUuidOrNull(a.lenderId),
        ]);
        return;
    }
  }
}
