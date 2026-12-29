import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { EventHandlerRegistry } from '../../blockchain/indexer/event-handler.registry';
import { bytes32ToUuidOrNull } from '../../blockchain/utils/ids';
import { Loan } from './entities/loan.entity';
import { LoanStatus } from './loans.enums';

type Stamp =
  | 'decidedAt'
  | 'closedAt'
  | 'recordedAt'
  | 'recommendedAt'
  | 'acceptedAt'
  | 'sentBackAt';

/**
 * Each LoanBook loan event, the status it leaves, the times it records and
 * those it clears (terms sent back are agreed again).
 */
const MOVES: Record<
  string,
  {
    status: LoanStatus | ((e: ChainEvent) => LoanStatus);
    at?: Stamp[];
    clear?: Stamp[];
  }
> = {
  LoanApplied: { status: LoanStatus.APPLIED },
  LoanWithdrawn: { status: LoanStatus.WITHDRAWN, at: ['closedAt'] },
  LoanDeclined: { status: LoanStatus.DECLINED, at: ['decidedAt'] },
  LoanApproved: { status: LoanStatus.ACTIVE, at: ['decidedAt'] },
  LoanRecorded: { status: LoanStatus.RECORDED, at: ['recordedAt'] },
  // All that was asked is agreed at once; less waits for the seller.
  LoanRecommended: {
    status: (e) => (e.args.full ? LoanStatus.ACCEPTED : LoanStatus.RECOMMENDED),
    at: ['recommendedAt'],
  },
  LoanTermsAccepted: { status: LoanStatus.ACCEPTED, at: ['acceptedAt'] },
  LoanSentBack: {
    status: LoanStatus.RECORDED,
    at: ['sentBackAt'],
    clear: ['recommendedAt', 'acceptedAt'],
  },
  LoanDisbursed: { status: LoanStatus.ACTIVE, at: ['decidedAt'] },
  LoanRepaid: { status: LoanStatus.REPAID, at: ['closedAt'] },
  LoanDefaulted: { status: LoanStatus.DEFAULTED, at: ['closedAt'] },
};

/**
 * Keeps loans in step with LoanBook: each event moves its loan on, guarded
 * by the event's (block, log) position, so applying one twice, or an older
 * one after a newer, changes nothing. Who decided is kept by the service;
 * the receipt's side (back to For Sale, or the lender's) arrives as
 * WarehouseReceipt events.
 */
@Injectable()
export class LoansSync implements OnModuleInit {
  constructor(private readonly handlers: EventHandlerRegistry) {}

  onModuleInit(): void {
    for (const name of Object.keys(MOVES)) {
      this.handlers.on('LoanBook', name, (e, m) => this.apply(e, m));
    }
    // Replayed from the start, every loan is applied for and decided again.
    this.handlers.onReset(async (m) => {
      await m.query(
        `UPDATE "loans" SET "status" = 'submitted', "decided_at" = NULL, "closed_at" = NULL,
                "recorded_at" = NULL, "recommended_at" = NULL, "accepted_at" = NULL, "sent_back_at" = NULL,
                "chain_event_block" = -1, "chain_event_log" = -1`,
      );
    });
  }

  async apply(event: ChainEvent, m: EntityManager): Promise<void> {
    const move = MOVES[event.eventName];
    const id = bytes32ToUuidOrNull(event.args.loanId);
    if (!move || !id) return;
    const when = event.blockTime ?? new Date();
    const status =
      typeof move.status === 'function' ? move.status(event) : move.status;
    // Agreed at once: the time it was recommended.
    const stamps = [
      ...(move.at ?? []),
      ...(status === LoanStatus.ACCEPTED &&
      event.eventName === 'LoanRecommended'
        ? (['acceptedAt'] as const)
        : []),
    ];
    await m
      .createQueryBuilder()
      .update(Loan)
      .set({
        status,
        ...Object.fromEntries(stamps.map((k) => [k, when])),
        ...Object.fromEntries((move.clear ?? []).map((k) => [k, null])),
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
