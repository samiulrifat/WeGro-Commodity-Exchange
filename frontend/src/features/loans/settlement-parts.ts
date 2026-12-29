import type { SettlementStatus } from '@/api/generated/loan-settlements';

/**
 * Receipts waiting for Output's first offer, settlements being agreed, then
 * what was done with them.
 */
export const SETTLEMENT_TABS = [
  'to-offer',
  'open',
  'settled',
  'returned',
] as const;

/** How a status shows: settled, being agreed, or handed back. */
export function settlementTone(
  s: SettlementStatus,
): 'success' | 'neutral' | 'warning' {
  switch (s) {
    case 'settled':
      return 'success';
    case 'returned':
    case 'rejected':
      return 'neutral';
    default:
      return 'warning';
  }
}

/** Half up, as the ledger rounds WeGro's share: (amount × bps + 5000) ÷ 10000. */
const shareOf = (amount: bigint, bps: number) =>
  (amount * BigInt(bps) + 5000n) / 10_000n;

/**
 * What WeGro takes for `owed` at `price` (both in poisha) with its
 * commission at `bps`: the whole units of `unit` kg (the receipt's own
 * size) whose worth, less the commission, covers what is owed, rounded up,
 * at most all of `kg`. Then the commission, what is still owed, and what is
 * over for the seller. The ledger works it out the same way.
 */
export function portion(
  owed: bigint,
  price: bigint,
  kg: number,
  unit: number,
  bps = 0,
) {
  const unitNet = price * BigInt(unit) * BigInt(10_000 - bps);
  const units = (owed * 10_000n + unitNet - 1n) / unitNet;
  const taken = Math.min(Number(units) * unit, kg);
  const worth = BigInt(taken) * price;
  const commission = shareOf(worth, bps);
  const net = worth - commission;
  return {
    taken,
    worth,
    commission,
    stillOwed: net < owed ? owed - net : 0n,
    extra: net > owed ? net - owed : 0n,
  };
}
