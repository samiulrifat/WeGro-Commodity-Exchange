import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { EventHandlerRegistry } from '../../blockchain/indexer/event-handler.registry';
import { bytes32ToUuidOrNull } from '../../blockchain/utils/ids';
import { UNIT_KG } from '../warehouse/entities/lot-unit.entity';

const EVENTS = [
  'ReleaseRequested',
  'HandoverRecorded',
  'ReleaseDisputed',
  'ReleaseClosed',
  'ReleaseCancelled',
] as const;

/**
 * Keeps releases in step with WarehouseReceipt, and the receipts they
 * close kilograms of. Every apply is idempotent: a release moves only from
 * the status before it, and a receipt shrinks only for an event after the
 * last one it recorded, so an event applied twice changes nothing the
 * second time.
 */
@Injectable()
export class ReleaseLedgerSync implements OnModuleInit {
  constructor(private readonly handlers: EventHandlerRegistry) {}

  onModuleInit(): void {
    for (const name of EVENTS) {
      this.handlers.on('WarehouseReceipt', name, (e, m) => this.apply(e, m));
    }
    // Replaying the ledger asks for, hands over and closes each again (the
    // receipts are put back as issued by the warehouse's own reset).
    this.handlers.onReset(async (m) => {
      await m.query(
        `UPDATE "releases" SET "status" = 'submitted', "handed_over" = NULL, "operator_id" = NULL,
                "handed_over_at" = NULL, "disputed_at" = NULL, "requested_at" = NULL, "closed_at" = NULL
          WHERE "status" <> 'submitted'`,
      );
    });
  }

  async apply(event: ChainEvent, m: EntityManager): Promise<void> {
    const a = event.args;
    const id = bytes32ToUuidOrNull(a.releaseId);
    const when = event.blockTime ?? new Date();
    switch (event.eventName) {
      case 'ReleaseRequested':
        // Its kilograms are set aside from now on.
        await m.query(
          `UPDATE "releases" SET "status" = 'requested', "requested_at" = $2,
                  "tx_hash" = COALESCE("tx_hash", $3)
            WHERE "id" = $1 AND "status" = 'submitted'`,
          [id, when, event.txHash],
        );
        return;

      case 'HandoverRecorded':
        await m.query(
          `UPDATE "releases" SET "status" = 'handed_over', "handed_over" = $2,
                  "operator_id" = $3, "handed_over_at" = $4
            WHERE "id" = $1 AND "status" = 'requested'`,
          [id, Number(a.quantity), bytes32ToUuidOrNull(a.operatorId), when],
        );
        return;

      case 'ReleaseDisputed':
        await m.query(
          `UPDATE "releases" SET "status" = 'disputed', "disputed_at" = $2
            WHERE "id" = $1 AND "status" IN ('requested', 'handed_over')`,
          [id, when],
        );
        return;

      case 'ReleaseCancelled':
        await m.query(
          `UPDATE "releases" SET "status" = 'cancelled', "closed_at" = $2
            WHERE "id" = $1 AND "status" IN ('requested', 'disputed')`,
          [id, when],
        );
        return;

      case 'ReleaseClosed':
        await m.query(
          `UPDATE "releases" SET "status" = 'closed', "handed_over" = $2, "closed_at" = $3
            WHERE "id" = $1 AND "status" IN ('handed_over', 'disputed')`,
          [id, Number(a.quantity), when],
        );
        return this.collected(m, event);
    }
  }

  /**
   * The kilograms left the warehouse: the receipt shrinks (collected at 0)
   * and its last units in the lot register are free.
   */
  private async collected(m: EntityManager, event: ChainEvent): Promise<void> {
    const receiptId = String(event.args.receiptId);
    const quantity = Number(event.args.quantity);
    const when = event.blockTime ?? new Date();
    const [updated]: [unknown[], number] = await m.query(
      `UPDATE "warehouse_receipts"
          SET "quantity" = "quantity" - $2,
              "status" = CASE WHEN "quantity" - $2 = 0 THEN 'collected' ELSE "status" END,
              "collected_at" = CASE WHEN "quantity" - $2 = 0 THEN $5 ELSE "collected_at" END,
              "chain_event_block" = $3, "chain_event_log" = $4
        WHERE "id" = $1 AND ("chain_event_block", "chain_event_log") < ($3, $4)
        RETURNING "id"`,
      [receiptId, quantity, event.blockNumber, event.logIndex, when],
    );
    if (updated.length !== 1) return;
    await m.query(
      `DELETE FROM "lot_units"
        WHERE ("site_id", "lot", "unit") IN (
          SELECT "site_id", "lot", "unit" FROM "lot_units" WHERE "receipt_id" = $1
           ORDER BY "lot" DESC, "unit" DESC LIMIT $2)`,
      [receiptId, Math.floor(quantity / UNIT_KG)],
    );
  }
}
