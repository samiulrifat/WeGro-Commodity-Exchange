import type { SettlementStatus } from '@/api/generated/loan-settlements';

/** Receipts waiting for Accounts, then what was done with them. */
export const SETTLEMENT_TABS = ['to-settle', 'settled', 'returned'] as const;

/** How a status shows: settled, on its way, or handed back. */
export function settlementTone(
  s: SettlementStatus,
): 'success' | 'neutral' | 'warning' {
  switch (s) {
    case 'settled':
      return 'success';
    case 'submitted':
      return 'warning';
    default:
      return 'neutral';
  }
}

/**
 * The kilograms WeGro takes for `owed` at `price` (both in poisha): the
 * whole units of `unit` kg (the receipt's own size) it needs, rounded up,
 * at most all of `kg`; what is still owed after. The ledger works it out
 * the same way.
 */
export function portion(owed: bigint, price: bigint, kg: number, unit: number) {
  const unitValue = price * BigInt(unit);
  const taken = Number((owed + unitValue - 1n) / unitValue) * unit;
  if (taken < kg) return { taken, stillOwed: 0n };
  const worth = BigInt(kg) * price;
  return { taken: kg, stillOwed: worth < owed ? owed - worth : 0n };
}
