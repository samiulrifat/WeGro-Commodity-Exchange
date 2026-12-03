import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { EventHandlerRegistry } from '../../blockchain/indexer/event-handler.registry';
import { bytes32ToUuidOrNull } from '../../blockchain/utils/ids';
import { PayInStatus, WithdrawalStatus } from './cash.enums';
import { PayIn } from './entities/pay-in.entity';
import { Withdrawal } from './entities/withdrawal.entity';

const EVENTS = [
  'DepositRecorded',
  'DepositApproved',
  'DepositRejected',
  'WithdrawalRequested',
  'WithdrawalCancelled',
  'WithdrawalRefused',
  'PayoutRecorded',
  'PayoutReturned',
  'PayoutConfirmed',
  'FundsLocked',
  'FundsUnlocked',
  'TradePaid',
  'TradeCredited',
] as const;

/**
 * How the order book's events move a balance: available and locked, each
 * from one of the event's amounts (or not at all).
 */
const ORDER_MOVES: Record<
  string,
  {
    available: [sign: bigint, arg: string];
    locked: [sign: bigint, arg: string];
  }
> = {
  FundsLocked: { available: [-1n, 'amount'], locked: [1n, 'amount'] },
  FundsUnlocked: { available: [1n, 'amount'], locked: [-1n, 'amount'] },
  TradePaid: {
    available: [-1n, 'fromAvailable'],
    locked: [-1n, 'fromLocked'],
  },
  TradeCredited: { available: [1n, 'amount'], locked: [0n, 'amount'] },
};

interface Moved {
  participantId: string;
  amount: bigint;
}

/**
 * Keeps pay-ins, withdrawals and traders' balances in step with CashLedger.
 * Every apply is idempotent: a record moves only from the status before it,
 * and a balance changes only with the move that changes it (the order
 * book's moves, which have no record here, once per place on the ledger),
 * so an event applied twice changes nothing the second time.
 */
@Injectable()
export class CashLedgerSync implements OnModuleInit {
  constructor(private readonly handlers: EventHandlerRegistry) {}

  onModuleInit(): void {
    for (const name of EVENTS) {
      this.handlers.on('CashLedger', name, (e, m) => this.apply(e, m));
    }
    // Replaying the ledger from the start rebuilds the balances: approved
    // pay-ins go back to recorded, and their approvals credit them again
    // (recorded and rejected ones stay: replaying their events changes
    // nothing, and a rejected one's reference may since be recorded again);
    // every withdrawal that reached the ledger is asked for again.
    this.handlers.onReset(async (m) => {
      await m.query('DELETE FROM "cash_balances"');
      await m.query('DELETE FROM "cash_moves"');
      await m.query(
        `UPDATE "pay_ins" SET "status" = 'recorded', "decided_by_id" = NULL, "decided_at" = NULL
          WHERE "status" = 'approved'`,
      );
      await m.query(
        `UPDATE "withdrawals" SET "status" = 'submitted', "decided_by_id" = NULL, "decided_at" = NULL
          WHERE "status" <> 'submitted'`,
      );
    });
  }

  async apply(event: ChainEvent, m: EntityManager): Promise<void> {
    if (event.eventName in ORDER_MOVES) return this.orderMove(event, m);
    if (event.eventName.startsWith('Deposit')) return this.deposit(event, m);
    return this.withdrawal(event, m);
  }

  /**
   * Money held for a bid or released from it, paid for a trade or credited
   * for one: applied once, the first time its place on the ledger is seen.
   */
  private async orderMove(event: ChainEvent, m: EntityManager): Promise<void> {
    const a = event.args;
    const participant = bytes32ToUuidOrNull(a.participantId);
    if (!participant) return;
    const first: unknown[] = await m.query(
      `INSERT INTO "cash_moves" ("block_number", "log_index") VALUES ($1, $2)
       ON CONFLICT DO NOTHING RETURNING "block_number"`,
      [event.blockNumber, event.logIndex],
    );
    if (first.length !== 1) return;
    const move = ORDER_MOVES[event.eventName]!;
    const by = ([sign, arg]: [bigint, string]) =>
      String(sign * BigInt(String(a[arg])));
    // Updated where it exists; written only for a first credit (a check on
    // the row an insert would add runs before any conflict is seen).
    await m.query(
      `WITH moved AS (
         UPDATE "cash_balances"
            SET "available" = "available" + $2, "locked" = "locked" + $3, "updated_at" = now()
          WHERE "participant_id" = $1
         RETURNING 1)
       INSERT INTO "cash_balances" ("participant_id", "available", "locked")
       SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM moved)
       ON CONFLICT ("participant_id") DO UPDATE
         SET "available" = "cash_balances"."available" + EXCLUDED."available",
             "locked" = "cash_balances"."locked" + EXCLUDED."locked",
             "updated_at" = now()`,
      [participant, by(move.available), by(move.locked)],
    );
  }

  /** A pay-in moved on the ledger, and the balance with it. */
  private async deposit(event: ChainEvent, m: EntityManager): Promise<void> {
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

  /** A withdrawal moved on the ledger, and the balance with it. */
  private async withdrawal(event: ChainEvent, m: EntityManager): Promise<void> {
    const a = event.args;
    const id = bytes32ToUuidOrNull(String(a.withdrawalId));
    if (!id) return;
    const when = event.blockTime ?? new Date();
    /** The withdrawal moves from `from` to `to`, if it was at `from`. */
    const move = async (
      from: WithdrawalStatus,
      to: WithdrawalStatus,
      set: Partial<Withdrawal> = {},
    ): Promise<Moved | null> => {
      const moved = await m
        .createQueryBuilder()
        .update(Withdrawal)
        .set({ status: to, ...set })
        .where('id = :id AND status = :from', { id, from })
        .returning(['participantId', 'amount'])
        .execute();
      const row = (
        moved.raw as Array<{ participant_id: string; amount: string }>
      )[0];
      return moved.affected === 1 && row
        ? { participantId: row.participant_id, amount: BigInt(row.amount) }
        : null;
    };
    /** Its amount moves between available and locked (or leaves). */
    const shift = async (
      w: Moved | null,
      available: bigint,
      locked: bigint,
    ): Promise<void> => {
      if (!w) return;
      await m.query(
        `UPDATE "cash_balances"
            SET "available" = "available" + $2, "locked" = "locked" + $3, "updated_at" = now()
          WHERE "participant_id" = $1`,
        [
          w.participantId,
          String(available * w.amount),
          String(locked * w.amount),
        ],
      );
    };
    const decided = (by: unknown) => ({
      decidedById: bytes32ToUuidOrNull(String(by)),
      decidedAt: when,
    });
    switch (event.eventName) {
      case 'WithdrawalRequested':
        return shift(
          await move(WithdrawalStatus.SUBMITTED, WithdrawalStatus.REQUESTED),
          -1n,
          1n,
        );
      case 'WithdrawalCancelled':
        return shift(
          await move(
            WithdrawalStatus.REQUESTED,
            WithdrawalStatus.CANCELLED,
            decided(a.participantId),
          ),
          1n,
          -1n,
        );
      case 'WithdrawalRefused':
        return shift(
          await move(
            WithdrawalStatus.REQUESTED,
            WithdrawalStatus.REFUSED,
            decided(a.refusedBy),
          ),
          1n,
          -1n,
        );
      case 'PayoutRecorded':
        await move(WithdrawalStatus.REQUESTED, WithdrawalStatus.PAID);
        return;
      case 'PayoutReturned':
        await move(WithdrawalStatus.PAID, WithdrawalStatus.REQUESTED);
        return;
      case 'PayoutConfirmed':
        return shift(
          await move(
            WithdrawalStatus.PAID,
            WithdrawalStatus.CONFIRMED,
            decided(a.confirmedBy),
          ),
          0n,
          -1n,
        );
    }
  }
}
