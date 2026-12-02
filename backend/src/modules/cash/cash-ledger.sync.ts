import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { EventHandlerRegistry } from '../../blockchain/indexer/event-handler.registry';
import { bytes32ToUuidOrNull } from '../../blockchain/utils/ids';
import { PayInStatus } from './cash.enums';
import { PayIn } from './entities/pay-in.entity';

const EVENTS = [
  'DepositRecorded',
  'DepositApproved',
  'DepositRejected',
] as const;

/**
 * Keeps pay-ins and traders' balances in step with CashLedger. Every apply
 * is idempotent: a pay-in moves only from the status before it, and a
 * balance changes only with the move that credits it, so an event applied
 * twice changes nothing the second time.
 */
@Injectable()
export class CashLedgerSync implements OnModuleInit {
  constructor(private readonly handlers: EventHandlerRegistry) {}

  onModuleInit(): void {
    for (const name of EVENTS) {
      this.handlers.on('CashLedger', name, (e, m) => this.apply(e, m));
    }
    // Replaying the ledger from the start rebuilds the balances: approved
    // pay-ins go back to recorded, and their approvals credit them again.
    // (Recorded and rejected ones stay: replaying their events changes
    // nothing, and a rejected one's reference may since be recorded again.)
    this.handlers.onReset(async (m) => {
      await m.query('DELETE FROM "cash_balances"');
      await m.query(
        `UPDATE "pay_ins" SET "status" = 'recorded', "decided_by_id" = NULL, "decided_at" = NULL
          WHERE "status" = 'approved'`,
      );
    });
  }

  async apply(event: ChainEvent, m: EntityManager): Promise<void> {
    const a = event.args;
    const id = bytes32ToUuidOrNull(String(a.depositId));
    if (!id) return;
    const when = event.blockTime ?? new Date();
    switch (event.eventName) {
      case 'DepositRecorded':
        await m.query(
          `UPDATE "pay_ins" SET "status" = 'recorded' WHERE "id" = $1 AND "status" = 'submitted'`,
          [id],
        );
        return;

      case 'DepositApproved': {
        const moved = await m
          .createQueryBuilder()
          .update(PayIn)
          .set({
            status: PayInStatus.APPROVED,
            decidedById: bytes32ToUuidOrNull(String(a.approvedBy)),
            decidedAt: when,
          })
          .where('id = :id AND status = :was', {
            id,
            was: PayInStatus.RECORDED,
          })
          .execute();
        const participant = bytes32ToUuidOrNull(String(a.participantId));
        if (moved.affected !== 1 || !participant) return;
        await m.query(
          `INSERT INTO "cash_balances" ("participant_id", "available", "locked")
           VALUES ($1, $2, 0)
           ON CONFLICT ("participant_id") DO UPDATE
             SET "available" = "cash_balances"."available" + EXCLUDED."available",
                 "updated_at" = now()`,
          [participant, String(a.amount)],
        );
        return;
      }

      case 'DepositRejected':
        await m.query(
          `UPDATE "pay_ins" SET "status" = 'rejected', "decided_by_id" = $2, "decided_at" = $3
            WHERE "id" = $1 AND "status" = 'recorded'`,
          [id, bytes32ToUuidOrNull(String(a.rejectedBy)), when],
        );
        return;
    }
  }
}
