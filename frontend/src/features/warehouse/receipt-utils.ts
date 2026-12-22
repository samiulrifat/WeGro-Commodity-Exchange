import type { QualityMeasure } from '@/api/generated/codes';
import type { ReceiptDto, ReceiptPurpose } from '@/api/generated/warehouse';
import { MEASURE_UNIT } from '@/features/products/product-utils';
import { latinDigits, todayBd } from '@/lib/format';

export type ReceiptStatus = ReceiptDto['status'];

/** A re-check is due from this many days before the last valid day. */
export const EXPIRING_DAYS = 14;

/** Receipts whose goods are still at the site. */
export const HELD: readonly ReceiptStatus[] = ['issued'];

/** The number printed on a receipt: its ledger id's first eight characters. */
export const receiptNumber = (id: string) =>
  `WR-${id.slice(2, 10).toUpperCase()}`;

/** A day (YYYY-MM-DD) `days` after today in Bangladesh. */
export function dayAfter(days: number, today = todayBd()): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whether the goods are still held and the last valid day is within two weeks. */
export function expiringSoon(
  r: Pick<ReceiptDto, 'status' | 'expiresOn' | 'expired'>,
  today = todayBd(),
): boolean {
  return (
    !r.expired &&
    HELD.includes(r.status) &&
    r.expiresOn <= dayAfter(EXPIRING_DAYS, today)
  );
}

/** Whole days from today to the last valid day (0 on the day itself). */
export function daysLeft(expiresOn: string, today = todayBd()): number {
  return Math.round(
    (Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) /
      86_400_000,
  );
}

export type ReceiptTab =
  | 'all'
  | 'to-choose'
  | 'recheck'
  | 'issued'
  | 'expiring'
  | 'collected'
  | 'sold_out';
const TABS = new Set<string>([
  'to-choose',
  'recheck',
  'issued',
  'expiring',
  'collected',
  'sold_out',
]);

export interface ReceiptListSearch {
  tab?: Exclude<ReceiptTab, 'all'>;
  q?: string;
  page?: number;
}

export interface SiteListSearch {
  q?: string;
  state?: 'open' | 'closed';
}

const text = (raw: unknown) =>
  typeof raw === 'string' && raw.trim() && raw.length <= 100
    ? raw.trim()
    : undefined;

export function parseReceiptSearch(
  raw: Record<string, unknown>,
): ReceiptListSearch {
  const out: ReceiptListSearch = {};
  if (typeof raw.tab === 'string' && TABS.has(raw.tab))
    out.tab = raw.tab as ReceiptListSearch['tab'];
  const q = text(raw.q);
  if (q) out.q = q;
  const page = Number(raw.page);
  if (Number.isInteger(page) && page > 1) out.page = page;
  return out;
}

export function parseSiteSearch(raw: Record<string, unknown>): SiteListSearch {
  const out: SiteListSearch = {};
  const q = text(raw.q);
  if (q) out.q = q;
  if (raw.state === 'open' || raw.state === 'closed') out.state = raw.state;
  return out;
}

/** The lot register's site, search, product and page, kept in the address. */
export interface LotListSearch {
  siteId?: string;
  q?: string;
  productCode?: string;
  page?: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRODUCT_CODE = /^[A-Z0-9_-]{1,31}$/;

export function parseLotSearch(raw: Record<string, unknown>): LotListSearch {
  const out: LotListSearch = {};
  if (typeof raw.siteId === 'string' && UUID.test(raw.siteId))
    out.siteId = raw.siteId;
  const q = text(raw.q);
  if (q) out.q = q;
  if (typeof raw.productCode === 'string' && PRODUCT_CODE.test(raw.productCode))
    out.productCode = raw.productCode;
  const page = Number(raw.page);
  if (Number.isInteger(page) && page > 1) out.page = page;
  return out;
}

/** A ledger receipt id as the address takes it: 0x and 64 hex characters. */
export const isReceiptId = (id: string) => /^0x[0-9a-f]{64}$/i.test(id);

/** Whole numbers typed in either script; null when empty, NaN when not a number. */
export function wholeNumber(text: string): number | null {
  const t = latinDigits(text).replace(/[,\s]/g, '');
  if (t === '') return null;
  return /^\d+$/.test(t) ? Number(t) : Number.NaN;
}

/**
 * A quality reading as the server keeps it: a number with at most
 * `decimals` places, from 0 to `max`; null when empty, undefined when not
 * such a number.
 */
export function reading(
  text: string,
  decimals: number,
  max: number,
): string | null | undefined {
  const t = latinDigits(text).trim();
  if (t === '') return null;
  const pattern =
    decimals > 0 ? new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`) : /^\d+$/;
  return pattern.test(t) && Number(t) <= max ? t : undefined;
}

/**
 * Whether readings meet every one of a product's limits: each limited
 * measure is read, and at most its limit.
 */
export function meetsLimits(
  limits: ReadonlyArray<{ measure: string; max: string }>,
  readings: Readonly<Record<string, string | null | undefined>>,
): boolean {
  return limits.every((l) => {
    const v = readings[l.measure];
    return typeof v === 'string' && Number(v) <= Number(l.max);
  });
}

/**
 * The kg an inspector may set one warehouse unit to hold at a QC; each
 * receipt then moves in whole units of its own size.
 */
export const MIN_UNIT_KG = 10;
export const MAX_UNIT_KG = 200;
/** A lot is ten units, each a fixed floor space. */
export const UNITS_PER_LOT = 10;

/** Units of a lot as people read them: "1–3, 7, 9–10". */
export function unitRanges(
  units: readonly number[],
  num: (n: number) => string = String,
): string {
  const sorted = [...units].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]!;
    let end = start;
    while (sorted[i + 1] === end + 1) end = sorted[++i]!;
    parts.push(end === start ? num(start) : `${num(start)}–${num(end)}`);
  }
  return parts.join(', ');
}

/** Moisture as the server keeps it: 0 to 100, one decimal place; null when empty. */
export function moisture(text: string): string | null | undefined {
  const t = latinDigits(text).trim();
  if (t === '') return null;
  return /^\d{1,3}(\.\d)?$/.test(t) && Number(t) <= 100 ? t : undefined;
}

export interface Limit {
  measure: QualityMeasure;
  max: string;
}

/** Readings as typed, by measure. */
export type ReadingTexts = Partial<Record<QualityMeasure, string>>;

/**
 * Each limit's reading as the server will keep it (null when empty,
 * undefined when not a number it takes), the limits it is over, and
 * whether every one is read and within its limit.
 */
export function readingsOf(limits: readonly Limit[], texts: ReadingTexts) {
  const read = Object.fromEntries(
    limits.map((l) => {
      const u = MEASURE_UNIT[l.measure];
      return [
        l.measure,
        reading(
          texts[l.measure] ?? '',
          u.decimals,
          u.unit === '%' ? 100 : 1000,
        ),
      ];
    }),
  ) as Partial<Record<QualityMeasure, string | null | undefined>>;
  const over = limits.filter((l) => {
    const v = read[l.measure];
    return typeof v === 'string' && Number(v) > Number(l.max);
  });
  const ok =
    over.length === 0 &&
    limits.every((l) => typeof read[l.measure] === 'string');
  const values = limits.map((l) => ({
    measure: l.measure,
    value: read[l.measure] ?? '',
  }));
  return { read, over, ok, values };
}

export type Choice = Exclude<ReceiptPurpose, 'not_chosen'>;

/**
 * What a holder may choose next, as the ledger allows: a new receipt any of
 * the three, For Sale a loan, New Loan back to For Sale. Loan choices are a
 * seller's only; Loan Settlement stays until Accounts settles it.
 */
export function nextChoices(
  from: ReceiptPurpose,
  seller: boolean,
): readonly Choice[] {
  const loans: Choice[] = seller ? ['new_loan', 'loan_settlement'] : [];
  if (from === 'not_chosen') return ['for_sale', ...loans];
  if (from === 'for_sale') return loans;
  if (from === 'new_loan') return ['for_sale'];
  return [];
}
