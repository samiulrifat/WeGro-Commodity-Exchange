import { workOutExpected } from '../payouts/expected-payable';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { In, IsNull, Not, type EntityManager } from 'typeorm';
import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { EventHandlerRegistry } from '../../blockchain/indexer/event-handler.registry';
import { bytes32ToUuidOrNull, ZERO_BYTES32 } from '../../blockchain/utils/ids';
import { bdLastDay } from '../../common/time/bd-dates';
import { QcStatus, QualityCheck } from './entities/quality-check.entity';
import { ReceiptRecheck } from './entities/receipt-recheck.entity';
import { WarehouseInspector } from './entities/warehouse-inspector.entity';
import { WarehouseOperator } from './entities/warehouse-operator.entity';
import { WarehouseReceipt } from './entities/warehouse-receipt.entity';
import { WarehouseSite } from './entities/warehouse-site.entity';
import {
  PURPOSE_ORDER,
  ReceiptPurpose,
  ReceiptStatus,
} from './warehouse.enums';

const EVENTS = [
  'SiteRegistered',
  'SiteClosedSet',
  'OperatorAssigned',
  'InspectorAssigned',
  'QualityCheckIssued',
  'QualityCheckWithdrawn',
  'QualityCheckUsed',
  'ReceiptIssued',
  'ReceiptTransferred',
  'ExpiryExtended',
  'RecheckRecorded',
  'RecheckRejected',
  'PartTransferred',
  'PurposeChosen',
] as const;

/**
 * Keeps sites, operators, inspectors, quality certificates and receipts in
 * step with WarehouseReceipt. Every apply is idempotent: per-receipt, per-operator and
 * per-assignment changes are guarded by
 * the event's (block, log) position, and a split moves quantity only when it
 * creates the buyer's receipt (unique id), so it cannot happen twice.
 */
@Injectable()
export class WarehouseLedgerSync implements OnModuleInit {
  private readonly logger = new Logger(WarehouseLedgerSync.name);

  constructor(private readonly handlers: EventHandlerRegistry) {}

  onModuleInit(): void {
    for (const name of EVENTS) {
      this.handlers.on('WarehouseReceipt', name, (e, m) => this.apply(e, m));
    }
    this.handlers.onReset(async (m) => {
      await m.delete(WarehouseReceipt, { parentId: Not(IsNull()) });
      // The lot register is rebuilt in ledger order: each intake takes its
      // units again as it is replayed, then splits and collections
      // (releases) move or free them, as they did the first time.
      await m.query('DELETE FROM "lot_units"');
      await m.query(
        `UPDATE "warehouse_receipts"
            SET "status" = 'submitted', "quantity" = "original_quantity",
                "purpose" = 'not_chosen', "collected_at" = NULL,
                "chain_event_block" = -1, "chain_event_log" = -1`,
      );
      await m.query(
        `UPDATE "quality_checks"
            SET "status" = 'submitted', "receipt_id" = NULL, "issued_at" = NULL,
                "used_at" = NULL, "withdrawn_at" = NULL,
                "chain_event_block" = -1, "chain_event_log" = -1`,
      );
      await m
        .createQueryBuilder()
        .update(ReceiptRecheck)
        .set({ status: 'submitted', decidedById: null, decidedAt: null })
        .execute();
      await m
        .createQueryBuilder()
        .update(WarehouseSite)
        .set({ status: 'submitted', closed: false, closedAt: null })
        .execute();
      await m
        .createQueryBuilder()
        .update(WarehouseOperator)
        .set({ siteId: null, chainEventBlock: -1, chainEventLog: -1 })
        .execute();
      await m
        .createQueryBuilder()
        .update(WarehouseInspector)
        .set({ assigned: false, chainEventBlock: -1, chainEventLog: -1 })
        .execute();
    });
  }

  async apply(event: ChainEvent, m: EntityManager): Promise<void> {
    const a = event.args;
    const when = event.blockTime ?? new Date();
    switch (event.eventName) {
      case 'SiteRegistered': {
        const id = bytes32ToUuidOrNull(a.siteId);
        if (id)
          await m.update(
            WarehouseSite,
            { id, status: 'submitted' },
            { status: 'registered' },
          );
        return;
      }

      case 'SiteClosedSet': {
        const id = bytes32ToUuidOrNull(a.siteId);
        const closed = Boolean(a.closed);
        if (id) {
          await m.update(
            WarehouseSite,
            { id },
            { closed, closedAt: closed ? when : null },
          );
        }
        return;
      }

      case 'OperatorAssigned': {
        const operatorId = bytes32ToUuidOrNull(a.operatorId);
        if (!operatorId) return;
        const siteId =
          a.siteId === ZERO_BYTES32 ? null : bytes32ToUuidOrNull(a.siteId);
        await m.query(
          `INSERT INTO "warehouse_operators" ("operator_id", "site_id", "chain_event_block", "chain_event_log", "updated_at")
           SELECT $1, $2::uuid, $3, $4, now()
            WHERE EXISTS (SELECT 1 FROM "users" WHERE "id" = $1)
              AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM "warehouse_sites" WHERE "id" = $2::uuid))
           ON CONFLICT ("operator_id") DO UPDATE
             SET "site_id" = EXCLUDED."site_id",
                 "chain_event_block" = EXCLUDED."chain_event_block",
                 "chain_event_log" = EXCLUDED."chain_event_log",
                 "updated_at" = now()
           WHERE ("warehouse_operators"."chain_event_block", "warehouse_operators"."chain_event_log")
              <= (EXCLUDED."chain_event_block", EXCLUDED."chain_event_log")`,
          [operatorId, siteId, event.blockNumber, event.logIndex],
        );
        return;
      }

      case 'InspectorAssigned': {
        const inspectorId = bytes32ToUuidOrNull(a.inspectorId);
        const siteId = bytes32ToUuidOrNull(a.siteId);
        if (!inspectorId || !siteId) return;
        await m.query(
          `INSERT INTO "warehouse_inspectors" ("inspector_id", "site_id", "assigned", "chain_event_block", "chain_event_log", "updated_at")
           SELECT $1, $2, $3, $4, $5, now()
            WHERE EXISTS (SELECT 1 FROM "users" WHERE "id" = $1)
              AND EXISTS (SELECT 1 FROM "warehouse_sites" WHERE "id" = $2)
           ON CONFLICT ("inspector_id", "site_id") DO UPDATE
             SET "assigned" = EXCLUDED."assigned",
                 "chain_event_block" = EXCLUDED."chain_event_block",
                 "chain_event_log" = EXCLUDED."chain_event_log",
                 "updated_at" = now()
           WHERE ("warehouse_inspectors"."chain_event_block", "warehouse_inspectors"."chain_event_log")
              <= (EXCLUDED."chain_event_block", EXCLUDED."chain_event_log")`,
          [
            inspectorId,
            siteId,
            Boolean(a.assigned),
            event.blockNumber,
            event.logIndex,
          ],
        );
        return;
      }

      case 'QualityCheckIssued': {
        const id = String(a.qcId);
        const row = await m.findOne(QualityCheck, {
          where: { id },
          select: { id: true, detailsHash: true },
        });
        if (row && row.detailsHash !== a.detailsHash) {
          this.logger.error(
            `Ledger fingerprint of QC ${id} differs from the database`,
          );
        }
        return this.patchQc(m, event, id, {
          status: QcStatus.ISSUED,
          issuedAt: when,
        });
      }

      case 'QualityCheckWithdrawn':
        return this.patchQc(m, event, String(a.qcId), {
          status: QcStatus.WITHDRAWN,
          withdrawnAt: when,
        });

      case 'QualityCheckUsed':
        // ReceiptIssued, in the same transaction, issues the receipt.
        return this.patchQc(m, event, String(a.qcId), {
          status: QcStatus.USED,
          receiptId: String(a.receiptId),
          usedAt: when,
        });

      case 'ReceiptIssued': {
        const row = await m.findOne(WarehouseReceipt, {
          where: { id: String(a.receiptId) },
          select: { id: true, detailsHash: true, status: true },
        });
        if (!row) return;
        if (row.detailsHash !== a.detailsHash) {
          this.logger.error(
            `Ledger intake fingerprint of receipt ${row.id} differs from the database`,
          );
        }
        // Its units, as placed at intake: already there when taken in here,
        // taken again when the ledger is replayed from the start. Only
        // the first time: a later pass must not undo moves since.
        if (row.status === ReceiptStatus.SUBMITTED)
          await m.query(
            `INSERT INTO "lot_units" ("site_id", "lot", "unit", "receipt_id", "product_code")
           SELECT r."site_id", (p->>'lot')::int, u::int, r."id", r."product_code"
             FROM "warehouse_receipts" r,
                  jsonb_array_elements(r."placements") p,
                  jsonb_array_elements_text(p->'units') u
            WHERE r."id" = $1
           ON CONFLICT DO NOTHING`,
            [row.id],
          );
        await this.patch(m, event, {
          status: ReceiptStatus.ISSUED,
          ...owner(a.owner),
          quantity: Number(a.quantity),
          expiresOn: bdLastDay(Number(a.expiresAt)),
          issuedById: bytes32ToUuidOrNull(a.issuedBy),
          issuedAt: when,
        });
        return;
      }

      case 'ReceiptTransferred':
        // Sent with each split: the buyer's receipt, already theirs.
        await this.patch(m, event, owner(a.to));
        return;

      case 'RecheckRecorded':
        await m.update(
          ReceiptRecheck,
          { recheckHash: String(a.recheckHash), status: 'submitted' },
          { status: 'pending' },
        );
        return;

      case 'RecheckRejected':
        // The one waiting for the receipt: the ledger keeps one at a time.
        await m.update(
          ReceiptRecheck,
          { receiptId: String(a.receiptId), status: 'pending' },
          {
            status: 'rejected',
            decidedById: bytes32ToUuidOrNull(a.inspectorId),
            decidedAt: when,
          },
        );
        return;

      case 'ExpiryExtended':
        await m.update(
          ReceiptRecheck,
          {
            recheckHash: String(a.recheckHash),
            status: In(['submitted', 'pending']),
          },
          {
            status: 'recorded',
            decidedById: bytes32ToUuidOrNull(a.extendedBy),
            decidedAt: when,
          },
        );
        await this.patch(m, event, {
          expiresOn: bdLastDay(Number(a.newExpiresAt)),
        });
        return;

      case 'PartTransferred':
        // A receipt of its own for its new holder, to trade again or collect.
        return this.split(m, event, a.to);

      case 'PurposeChosen': {
        const purpose =
          PURPOSE_ORDER[Number(a.purpose)] ?? ReceiptPurpose.NOT_CHOSEN;
        // Put up for sale: what it is expected to fetch, worked out now.
        // Held for a loan instead, it no longer has one.
        const forSale = purpose === ReceiptPurpose.FOR_SALE;
        const changed = await this.patch(m, event, {
          purpose,
          ...(!forSale && {
            expectedPayable: null,
            expectedBasis: null,
            expectedCommissionBps: null,
            expectedAt: null,
          }),
        });
        if (changed && forSale) {
          await workOutExpected(m, String(a.receiptId), when);
        }
        return;
      }
    }
  }

  /**
   * A part split off a receipt for `holder`: the new receipt (copying its
   * parent's intake record), the parent's quantity, and the units in the lot
   * register that now hold the new receipt's crop (the parent's last ones).
   * Done once, when the new receipt is made (its id is unique).
   */
  private async split(
    m: EntityManager,
    event: ChainEvent,
    holderArg: unknown,
  ): Promise<void> {
    const a = event.args;
    const holder = bytes32ToUuidOrNull(holderArg);
    if (!holder) return;
    const quantity = Number(a.quantity);
    const when = event.blockTime ?? new Date();
    const inserted: unknown[] = await m.query(
      `INSERT INTO "warehouse_receipts" (
         "id", "site_id", "owner_id",
         "produce_code", "product_code", "readings", "quantity", "original_quantity", "unit_kg", "status", "purpose", "parent_id", "quality_check_id",
         "bag_count", "moisture_percent", "intake_date", "notes", "details_hash",
         "expires_on", "issued_by_id", "issued_at", "chain_event_block", "chain_event_log")
       SELECT $2, p."site_id", $3,
              p."produce_code", p."product_code", p."readings", $4, $4, p."unit_kg", 'issued', 'for_sale', p."id", p."quality_check_id",
              NULL, p."moisture_percent", p."intake_date", p."notes", p."details_hash",
              p."expires_on", p."issued_by_id", $5, $6, $7
         FROM "warehouse_receipts" p
        WHERE p."id" = $1
          AND (EXISTS (SELECT 1 FROM "users" WHERE "id" = $3)
               -- A lender's own account: WeGro taking crop to settle a loan.
               OR EXISTS (SELECT 1 FROM "lenders" WHERE "id" = $3))
       ON CONFLICT ("id") DO NOTHING
       RETURNING "id"`,
      [
        String(a.parentId),
        String(a.childId),
        holder,
        quantity,
        when,
        event.blockNumber,
        event.logIndex,
      ],
    );
    if (inserted.length !== 1) return;
    // A part bought starts for sale: what it is expected to fetch.
    await workOutExpected(m, String(a.childId), when);
    // The parent also records this event's position (only ever moving
    // forward), so an older event replayed later cannot undo the split.
    await m.query(
      `UPDATE "warehouse_receipts"
          SET "quantity" = "quantity" - $2,
              "status" = CASE WHEN "quantity" - $2 = 0 THEN 'sold_out' ELSE "status" END,
              "chain_event_block" = CASE WHEN ("chain_event_block", "chain_event_log") < ($3, $4)
                                         THEN $3 ELSE "chain_event_block" END,
              "chain_event_log" = CASE WHEN ("chain_event_block", "chain_event_log") < ($3, $4)
                                       THEN $4 ELSE "chain_event_log" END
        WHERE "id" = $1`,
      [String(a.parentId), quantity, event.blockNumber, event.logIndex],
    );
    // Parts move in whole units of the receipt: the parent's last ones move.
    await m.query(
      `UPDATE "lot_units" SET "receipt_id" = $2
        WHERE ("site_id", "lot", "unit") IN (
          SELECT "site_id", "lot", "unit" FROM "lot_units" WHERE "receipt_id" = $1
           ORDER BY "lot" DESC, "unit" DESC
           LIMIT (SELECT $3::bigint / "unit_kg" FROM "warehouse_receipts" WHERE "id" = $2))`,
      [String(a.parentId), String(a.childId), quantity],
    );
  }

  /** A QC's guarded update: never overwrites a newer ledger event. */
  private async patchQc(
    m: EntityManager,
    event: ChainEvent,
    id: string,
    values: Partial<QualityCheck>,
  ): Promise<void> {
    await m
      .createQueryBuilder()
      .update(QualityCheck)
      .set({
        ...values,
        chainEventBlock: event.blockNumber,
        chainEventLog: event.logIndex,
      })
      .where('id = :id', { id })
      .andWhere('(chain_event_block, chain_event_log) <= (:b, :l)', {
        b: event.blockNumber,
        l: event.logIndex,
      })
      .execute();
  }

  /** One guarded primary-key update: never overwrites a newer ledger event. */
  /** A receipt's guarded update: whether it applied (never over a newer event). */
  private async patch(
    m: EntityManager,
    event: ChainEvent,
    values: Partial<WarehouseReceipt>,
  ): Promise<boolean> {
    const result = await m
      .createQueryBuilder()
      .update(WarehouseReceipt)
      .set({
        ...values,
        chainEventBlock: event.blockNumber,
        chainEventLog: event.logIndex,
      })
      .where('id = :id', { id: String(event.args.receiptId) })
      .andWhere('(chain_event_block, chain_event_log) <= (:b, :l)', {
        b: event.blockNumber,
        l: event.logIndex,
      })
      .execute();
    return (result.affected ?? 0) > 0;
  }
}

/** Ledger owner id -> the owner column, when it names a participant. */
function owner(
  ledgerOwner: unknown,
): Partial<Pick<WarehouseReceipt, 'ownerId'>> {
  const id = bytes32ToUuidOrNull(String(ledgerOwner));
  return id ? { ownerId: id } : {};
}
