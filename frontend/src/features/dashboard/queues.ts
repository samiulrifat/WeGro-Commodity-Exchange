import type { QueueDto, QueueItemDto } from '@/api/generated/dashboard';

/** Every queue the dashboard may list, in the backend's order. */
export const QUEUE_KEYS = [
  'participants.pending',
  'bank-accounts.pending',
  'sites.no-inspector',
  'releases.disputed',
  'surveillance.open',
  'pay-ins.to-record',
  'pay-ins.to-approve',
  'withdrawals.to-pay',
  'withdrawals.to-confirm',
] as const;

export type QueueKey = (typeof QUEUE_KEYS)[number];

const KNOWN = new Set<string>(QUEUE_KEYS);

/** A queue the app knows how to word and link (a newer backend may add more). */
export const isKnownQueue = (q: QueueDto): q is QueueDto & { key: QueueKey } =>
  KNOWN.has(q.key);

/** A page to open: a path and, for a list, the tab to start on. */
export interface Target {
  to: string;
  search?: { tab: string };
}

/** Where each queue's whole list is worked. */
export const QUEUE_LIST: Record<QueueKey, Target> = {
  'participants.pending': { to: '/people/pending' },
  'bank-accounts.pending': { to: '/people/bank-details' },
  'sites.no-inspector': { to: '/warehouse/sites' },
  'releases.disputed': {
    to: '/warehouse/collections',
    search: { tab: 'disputed' },
  },
  'surveillance.open': { to: '/surveillance' },
  'pay-ins.to-record': { to: '/cash' },
  'pay-ins.to-approve': { to: '/cash', search: { tab: 'recorded' } },
  'withdrawals.to-pay': { to: '/cash/withdrawals' },
  'withdrawals.to-confirm': {
    to: '/cash/withdrawals',
    search: { tab: 'paid' },
  },
};

/** The page of one waiting item, where it is acted on. */
export function itemPath(key: QueueKey, item: QueueItemDto): string | null {
  switch (key) {
    case 'participants.pending':
    case 'bank-accounts.pending':
      return item.person ? `/people/${item.person.id}` : null;
    case 'sites.no-inspector':
      return '/warehouse/sites';
    case 'releases.disputed':
      return `/warehouse/collections/${item.id}`;
    case 'surveillance.open':
      return `/surveillance/${item.id}`;
    case 'pay-ins.to-record':
    case 'pay-ins.to-approve':
      return `/cash/pay-ins/${item.id}`;
    case 'withdrawals.to-pay':
    case 'withdrawals.to-confirm':
      return `/cash/withdrawals/${item.id}`;
  }
}
