import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { EventHandlerRegistry } from '../../blockchain/indexer/event-handler.registry';
import {
  bytes32ToUuidOrNull,
  SUPER_ADMIN_ID,
  ZERO_BYTES32,
} from '../../blockchain/utils/ids';
import { LoanSettlement } from './entities/loan-settlement.entity';
import { SettlementStepRow } from './entities/settlement-step.entity';
import { SettlementStatus, SettlementStep } from './loans.enums';

const EVENTS = [
  'SettlementOffered',
  'SettlementCountered',
  'SettlementAgreed',
  'SettlementRejected',
  'LoanSettled',
  'SettlementCommission',
  'SettlementReturned',
  'SettlementPaidOut',
] as const;

/** The step each offer or answer records. */
const STEP: Partial<Record<string, SettlementStep>> = {
  SettlementOffered: SettlementStep.OFFERED,
  SettlementCountered: SettlementStep.COUNTERED,
  SettlementAgreed: SettlementStep.AGREED,
  SettlementRejected: SettlementStep.REJECTED,
};

const poisha = (v: unknown) => BigInt(String(v));

/**
 * Keeps Loan Settlements in step with LoanBook, guarded by the event's
 * (block, log) position: each offer and answer (kept as the settlement's
 * history), what the ledger worked out on confirming (the kilograms taken,
 * the commission, what is still owed or over, the receipt WeGro holds) and
 * the payout of what is over. The receipts' side arrives as
 * WarehouseReceipt events.
 */
@Injectable()
export class SettlementsSync implements OnModuleInit {
  constructor(private readonly handlers: EventHandlerRegistry) {}

  onModuleInit(): void {
    for (const name of EVENTS) {
      this.handlers.on('LoanBook', name, (e, m) => this.apply(e, m));
    }
    // Replayed from the start, every settlement is agreed again.
    this.handlers.onReset(async (m) => {
      await m.query(`DELETE FROM "settlement_steps"`);
      await m.query(
        `UPDATE "loan_settlements" SET "status" = 'submitted', "decided_at" = NULL,
                "step_at" = NULL, "payout_hash" = NULL, "paid_out_at" = NULL,
                "chain_event_block" = -1, "chain_event_log" = -1`,
      );
    });
  }

  async apply(event: ChainEvent, m: EntityManager): Promise<void> {
    const id = bytes32ToUuidOrNull(event.args.settlementId);
    if (!id) return;
    const a = event.args;
    const at = event.blockTime ?? new Date();
    const set = this.changes(event.eventName, a, at);
    const updated = await m
      .createQueryBuilder()
      .update(LoanSettlement)
      .set({
        ...set,
        chainEventBlock: event.blockNumber,
        chainEventLog: event.logIndex,
      })
      .where('id = :id', { id })
      .andWhere('(chain_event_block, chain_event_log) < (:b, :l)', {
        b: event.blockNumber,
        l: event.logIndex,
      })
      .execute();
    const step = STEP[event.eventName];
    if (!step || !updated.affected) return;
    await m
      .createQueryBuilder()
      .insert()
      .into(SettlementStepRow)
      .values({
        settlementId: id,
        step,
        byId: await this.person(m, a.by),
        pricePerKg: a.pricePerKg === undefined ? null : poisha(a.pricePerKg),
        amountOwed: a.owed === undefined ? null : poisha(a.owed),
        loanId: a.loanId === undefined ? null : loanOf(a.loanId),
        at,
        chainEventBlock: event.blockNumber,
        chainEventLog: event.logIndex,
      })
      .orIgnore()
      .execute();
  }

  private changes(
    name: string,
    a: ChainEvent['args'],
    at: Date,
  ): Partial<LoanSettlement> {
    switch (name) {
      case 'SettlementOffered':
        return {
          status: SettlementStatus.OFFERED,
          loanId: loanOf(a.loanId),
          amountOwed: poisha(a.owed),
          pricePerKg: poisha(a.pricePerKg),
          termsHash: String(a.termsHash).toLowerCase(),
          stepAt: at,
        };
      case 'SettlementCountered':
        return {
          status: SettlementStatus.COUNTERED,
          pricePerKg: poisha(a.pricePerKg),
          termsHash: String(a.termsHash).toLowerCase(),
          stepAt: at,
        };
      case 'SettlementAgreed':
        return { status: SettlementStatus.AGREED, stepAt: at };
      case 'SettlementRejected':
        return {
          status: SettlementStatus.REJECTED,
          stepAt: at,
          decidedAt: at,
        };
      case 'LoanSettled':
        return {
          status: SettlementStatus.SETTLED,
          quantityTaken: Number(a.quantityTaken),
          amountOwed: poisha(a.owed),
          pricePerKg: poisha(a.pricePerKg),
          stillOwed: poisha(a.stillOwed),
          takenReceiptId: String(a.takenReceiptId).toLowerCase(),
          decidedAt: at,
        };
      case 'SettlementCommission':
        return {
          commissionBps: Number(a.commissionBps),
          commission: poisha(a.commission),
          extra: poisha(a.extra),
        };
      case 'SettlementPaidOut':
        return {
          payoutHash: String(a.payoutHash).toLowerCase(),
          paidOutAt: at,
        };
      default:
        return { status: SettlementStatus.RETURNED, decidedAt: at };
    }
  }

  /** Who acted: a participant, or the super admin (not one on the ledger). */
  private async person(m: EntityManager, by: unknown): Promise<string | null> {
    if (String(by).toLowerCase() !== SUPER_ADMIN_ID) {
      return bytes32ToUuidOrNull(by);
    }
    const rows: Array<{ id: string }> = await m.query(
      `SELECT "id" FROM "users" WHERE "role" = 'super_admin' ORDER BY "created_at" LIMIT 1`,
    );
    return rows[0]?.id ?? null;
  }
}

/** The WeGro loan on the exchange it pays; none for zero. */
function loanOf(value: unknown): string | null {
  return String(value) === ZERO_BYTES32 ? null : bytes32ToUuidOrNull(value);
}
