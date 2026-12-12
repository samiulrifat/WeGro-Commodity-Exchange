import type {
  QualityCheckDto,
  QualityChecksListApiArg,
} from '@/api/generated/warehouse';

export type QcStatus = QualityCheckDto['status'];

type Tone = 'success' | 'neutral' | 'warning' | 'danger';

export const QC_TONE: Record<QcStatus, Tone> = {
  submitted: 'neutral',
  issued: 'warning',
  used: 'success',
  withdrawn: 'neutral',
};

/** The number printed on a QC: its ledger id's first eight characters. */
export const qcNumber = (id: string) => `QC-${id.slice(2, 10).toUpperCase()}`;

/** The list's tabs: the open ones first, as they wait for the warehouse. */
export const QC_TABS = ['issued', 'used', 'withdrawn', 'all'] as const;
export type QcTab = (typeof QC_TABS)[number];

export interface QcListSearch {
  /** Absent: the open (issued) ones. */
  tab?: Exclude<QcTab, 'issued'>;
  q?: string;
  page?: number;
}

const TABS = new Set<string>(QC_TABS.filter((x) => x !== 'issued'));

export function parseQcSearch(raw: Record<string, unknown>): QcListSearch {
  const out: QcListSearch = {};
  if (typeof raw.tab === 'string' && TABS.has(raw.tab))
    out.tab = raw.tab as QcListSearch['tab'];
  if (typeof raw.q === 'string' && raw.q.trim() && raw.q.length <= 100)
    out.q = raw.q.trim();
  const page = Number(raw.page);
  if (Number.isInteger(page) && page > 1) out.page = page;
  return out;
}

/** The list's status filter for a tab. */
export const qcTabStatus = (
  tab: QcTab,
): QualityChecksListApiArg['status'] | undefined =>
  tab === 'all' ? undefined : tab;
