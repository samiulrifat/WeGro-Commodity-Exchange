import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { bytes32ToUuidOrNull, uuidToBytes32 } from '../../blockchain/utils/ids';
import { takaToPoisha } from '../../blockchain/utils/money';
import { Paginated } from '../../common/dto/pagination.dto';
import type { AuthUser } from '../auth/auth-user';
import {
  type StatementEntryDto,
  StatementKind,
  type StatementQueryDto,
} from './dto/cash.dto';
import { signedTaka } from './reconciliation.service';

interface Row {
  event_name: string;
  block_time: Date;
  tx_hash: string;
  args: Record<string, unknown>;
}

/**
 * How each ledger event moves a balance: available and locked, each a sign
 * times one of the event's amounts.
 */
const MOVES: Record<
  string,
  {
    kind: StatementKind;
    record: StatementEntryDto['recordType'];
    available: [sign: bigint, arg: string];
    locked: [sign: bigint, arg: string];
  }
> = {
  DepositApproved: {
    kind: StatementKind.PAY_IN,
    record: 'pay-in',
    available: [1n, 'amount'],
    locked: [0n, 'amount'],
  },
  WithdrawalRequested: {
    kind: StatementKind.WITHDRAWAL_REQUESTED,
    record: 'withdrawal',
    available: [-1n, 'amount'],
    locked: [1n, 'amount'],
  },
  WithdrawalCancelled: {
    kind: StatementKind.WITHDRAWAL_CANCELLED,
    record: 'withdrawal',
    available: [1n, 'amount'],
    locked: [-1n, 'amount'],
  },
  WithdrawalRefused: {
    kind: StatementKind.WITHDRAWAL_REFUSED,
    record: 'withdrawal',
    available: [1n, 'amount'],
    locked: [-1n, 'amount'],
  },
  PayoutConfirmed: {
    kind: StatementKind.PAYOUT_CONFIRMED,
    record: 'withdrawal',
    available: [0n, 'amount'],
    locked: [-1n, 'amount'],
  },
  FundsLocked: {
    kind: StatementKind.ORDER_HELD,
    record: 'order',
    available: [-1n, 'amount'],
    locked: [1n, 'amount'],
  },
  FundsUnlocked: {
    kind: StatementKind.ORDER_RELEASED,
    record: 'order',
    available: [1n, 'amount'],
    locked: [-1n, 'amount'],
  },
  TradePaid: {
    kind: StatementKind.TRADE_PAID,
    record: 'trade',
    available: [-1n, 'fromAvailable'],
    locked: [-1n, 'fromLocked'],
  },
  TradeCredited: {
    kind: StatementKind.TRADE_CREDITED,
    record: 'trade',
    available: [1n, 'amount'],
    locked: [0n, 'amount'],
  },
};

/**
 * A trader's statement, read from the ledger's own events (as indexed), so
 * it shows what the ledger did: pay-ins, withdrawals, money held for buy
 * orders and released from them, and trades paid for and credited. Running balances come from replaying them in
 * order; a trader's events are few enough to replay at each read.
 */
@Injectable()
export class StatementService {
  constructor(private readonly dataSource: DataSource) {}

  async statement(
    actor: AuthUser,
    q: StatementQueryDto,
  ): Promise<Paginated<StatementEntryDto>> {
    const rows = await this.dataSource.query<Row[]>(
      `SELECT event_name, block_time, tx_hash, args FROM chain_event
        WHERE contract = 'CashLedger' AND event_name = ANY($2)
          AND args @> $1::jsonb
        ORDER BY block_number, log_index`,
      [
        JSON.stringify({ participantId: uuidToBytes32(actor.id) }),
        Object.keys(MOVES),
      ],
    );
    // A refusal names no amount: it is what was asked for.
    const asked = new Map<string, bigint>();
    let available = 0n;
    let locked = 0n;
    const entries: Array<{ poisha: bigint; entry: StatementEntryDto }> = [];
    for (const r of rows) {
      const move = MOVES[r.event_name]!;
      const key = recordKey(r.args);
      const valueOf = (arg: string): bigint => {
        const value = r.args[arg];
        return typeof value === 'string' || typeof value === 'number'
          ? BigInt(value)
          : (asked.get(key) ?? 0n);
      };
      const availableBy = move.available[0] * valueOf(move.available[1]);
      const lockedBy = move.locked[0] * valueOf(move.locked[1]);
      // A trade's payment is all it took, held and available alike.
      const amount =
        r.event_name === 'TradePaid'
          ? -(availableBy + lockedBy)
          : valueOf('amount');
      if (r.event_name === 'WithdrawalRequested') asked.set(key, amount);
      available += availableBy;
      locked += lockedBy;
      entries.push({
        poisha: amount,
        entry: {
          kind: move.kind,
          at: r.block_time,
          recordType: move.record,
          recordId: recordIdOf(move.record, key),
          amount: signedTaka(amount),
          available: signedTaka(availableBy),
          locked: signedTaka(lockedBy),
          availableAfter: signedTaka(available),
          lockedAfter: signedTaka(locked),
          txHash: r.tx_hash.trim(),
        },
      });
    }
    const wanted = amountOf(q.q);
    const shown = entries
      .reverse()
      .filter((e) => wanted === undefined || e.poisha === wanted)
      .map((e) => e.entry);
    return new Paginated(
      shown.slice(q.skip, q.skip + q.limit),
      shown.length,
      q,
    );
  }
}

/** The ledger id of the record an event moves. */
function recordKey(args: Record<string, unknown>): string {
  const id = args.depositId ?? args.withdrawalId ?? args.ref;
  return typeof id === 'string' ? id : '';
}

/** A record's id as the API knows it: a uuid, or a trade's number. */
function recordIdOf(
  record: StatementEntryDto['recordType'],
  key: string,
): string {
  if (record === 'trade') return BigInt(key).toString();
  return bytes32ToUuidOrNull(key) ?? key;
}

/**
 * The amount searched for, in poisha: undefined when nothing is asked,
 * null when what is asked is no amount (nothing matches).
 */
export function amountOf(q: string | undefined): bigint | null | undefined {
  const text = q?.trim().replace(/[,৳\s]/g, '');
  if (!text) return undefined;
  try {
    return takaToPoisha(text);
  } catch {
    return null;
  }
}

/**
 * A list's search: the trader it names, or an amount it holds (a number
 * may be either: a short one is an amount, a mobile number is a person).
 * Null when it can be neither.
 */
export function personOrAmount(
  who: { sql: string; params: Record<string, unknown> } | null,
  q: string,
  columns: readonly string[],
): { sql: string; params: Record<string, unknown> } | null {
  const amount = amountOf(q);
  const parts = [
    ...(who ? [who.sql] : []),
    ...(amount != null ? columns.map((c) => `${c} = :searchAmount`) : []),
  ];
  if (parts.length === 0) return null;
  return {
    sql: `(${parts.join(' OR ')})`,
    params: {
      ...who?.params,
      ...(amount != null && { searchAmount: amount.toString() }),
    },
  };
}
