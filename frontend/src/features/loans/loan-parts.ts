import type { LoanDto, LoanStatus } from '@/api/generated/loans';
import { latinDigits } from '@/lib/format';

/** Waiting for the lender, running, then closed one way or another. */
export const LOAN_TABS = ['waiting', 'active', 'closed'] as const;

/** Still holding its receipt. */
export const OPEN_LOAN: readonly LoanStatus[] = [
  'submitted',
  'applied',
  'recorded',
  'recommended',
  'accepted',
  'active',
];

/** Before the money: the seller may still withdraw. */
export const WITHDRAWABLE: readonly LoanStatus[] = [
  'applied',
  'recorded',
  'recommended',
  'accepted',
];

/** How a status shows: done well, waiting, or ended badly. */
export function statusTone(
  s: LoanStatus,
): 'success' | 'neutral' | 'warning' | 'danger' {
  switch (s) {
    case 'active':
    case 'repaid':
      return 'success';
    case 'submitted':
    case 'applied':
    case 'recorded':
    case 'recommended':
    case 'accepted':
      return 'warning';
    case 'declined':
    case 'defaulted':
      return 'danger';
    default:
      return 'neutral';
  }
}

/** The day after `date` (YYYY-MM-DD): when a default may first be claimed. */
export function dayAfter(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** Whole months typed (Bengali digits too), 1 to 60; null otherwise. */
export function typedMonths(text: string): number | null {
  const t = latinDigits(text).trim();
  if (!/^\d{1,2}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 60 ? n : null;
}

/** A yearly rate typed: 0 to 100, at most two places; null otherwise. */
export function typedRate(text: string): string | null {
  const t = latinDigits(text).trim().replace(/%$/, '');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  return Number(t) <= 100 ? t : null;
}

/** The loan's lender in the language shown. */
export const lenderOf = (l: Pick<LoanDto, 'lender'>, lang: string) =>
  lang === 'bn' ? l.lender.nameBn : l.lender.name;
