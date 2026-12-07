import type { ReleaseDto, ReleasesListApiArg } from '@/api/generated/releases';
import { useTranslation } from 'react-i18next';
import { useFormat } from '@/i18n/use-format';
import { latinDigits } from '@/lib/format';
import { receiptNumber } from './receipt-utils';

export type ReleaseStatus = ReleaseDto['status'];

type Tone = 'success' | 'neutral' | 'warning' | 'danger';

export const RELEASE_TONE: Record<ReleaseStatus, Tone> = {
  submitted: 'neutral',
  requested: 'warning',
  handed_over: 'warning',
  disputed: 'danger',
  closed: 'success',
  cancelled: 'neutral',
};

/** Crop leaves the warehouse in whole units of this many kilograms. */
export const UNIT_KG = 100;

/** The list's tabs: what still needs someone first. */
export const RELEASE_TABS = [
  'open',
  'disputed',
  'closed',
  'cancelled',
  'all',
] as const;
export type ReleaseTab = (typeof RELEASE_TABS)[number];

export interface ReleaseListSearch {
  /** Absent: the open ones. */
  tab?: Exclude<ReleaseTab, 'open'>;
  q?: string;
  page?: number;
}

const TABS = new Set<string>(RELEASE_TABS.filter((x) => x !== 'open'));

export function parseReleaseSearch(
  raw: Record<string, unknown>,
): ReleaseListSearch {
  const out: ReleaseListSearch = {};
  if (typeof raw.tab === 'string' && TABS.has(raw.tab))
    out.tab = raw.tab as ReleaseListSearch['tab'];
  if (typeof raw.q === 'string' && raw.q.trim() && raw.q.length <= 100)
    out.q = raw.q.trim();
  const page = Number(raw.page);
  if (Number.isInteger(page) && page > 1) out.page = page;
  return out;
}

/** The list's status filter for a tab. */
export const tabStatus = (
  tab: ReleaseTab,
): ReleasesListApiArg['status'] | undefined =>
  tab === 'all' ? undefined : tab;

/**
 * Kilograms typed in either script: a whole number of units, from `min`
 * up to `max`; null when it is not one.
 */
export function unitsKg(text: string, max: number, min = UNIT_KG) {
  const t = latinDigits(text).replace(/[,\s]/g, '');
  if (!/^\d+$/.test(t)) return null;
  const kg = Number(t);
  return kg % UNIT_KG === 0 && kg >= min && kg <= max ? kg : null;
}

/** A collection's crop in the reader's language: the product, else the receipt. */
export function useReleaseWords() {
  const { t, i18n } = useTranslation();
  const fmt = useFormat();
  const kg = (n: number) => t('collect.kg', { quantity: fmt.number(n) });
  const what = (r: ReleaseDto) =>
    r.product
      ? i18n.resolvedLanguage === 'bn'
        ? r.product.nameBn
        : r.product.name
      : receiptNumber(r.receipt.id);
  return { kg, what };
}
