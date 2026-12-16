import type { AuditActivityApiArg } from '@/api/generated/audit';

/** Kinds of record with a ledger history (each can be checked too), as the API names them. */
export type HistoryType = NonNullable<AuditActivityApiArg['type']>;

export const HISTORY_TYPES = [
  'participant',
  'warehouse-site',
  'quality-check',
  'receipt',
  'order',
  'trade',
  'product',
  'release',
  'lender',
  'loan',
  'settlement',
] as const satisfies readonly HistoryType[];

const KNOWN = new Set<string>(HISTORY_TYPES);
export const isHistoryType = (v: unknown): v is HistoryType =>
  typeof v === 'string' && KNOWN.has(v);

/** How a write request ended, as the request log has it. */
export const OUTCOMES = ['ok', 'failed', 'aborted'] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** Who may check records against the ledger (as the API allows). */
export const VERIFIERS = new Set(['super_admin', 'admin', 'auditor']);
/** Who may start a sweep of every record. */
export const SWEEPERS = new Set(['super_admin', 'auditor']);

/** A record's own page, where there is one. */
export function recordPage(type: string, id: string): string | null {
  switch (type) {
    case 'participant':
      return `/people/${id}`;
    case 'warehouse-site':
      return '/warehouse/sites';
    case 'quality-check':
      return `/warehouse/quality-checks/${id}`;
    case 'receipt':
      return `/warehouse/receipts/${id}`;
    case 'order':
      return `/exchange/orders/${id}`;
    case 'trade':
      return `/exchange/trades/${id}`;
    case 'product':
      return `/catalog/products/${id}`;
    case 'release':
      return `/warehouse/collections/${id}`;
    case 'lender':
      return `/people/lenders/${id}`;
    case 'loan':
      return `/loans/${id}`;
    case 'settlement':
      return `/loans/settlements/${id}`;
    default:
      return null;
  }
}

/** A record's id as people read it: the start of a long id, a code whole. */
export function shortId(type: string, id: string): string {
  if (type === 'product' || type === 'trade') return id;
  if (type === 'receipt' || type === 'quality-check')
    return `${id.slice(0, 10)}…`;
  return id.slice(0, 8);
}

/** "SlotsReserved" -> "Slots Reserved": for a name the app has no words for. */
export const humanize = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());
