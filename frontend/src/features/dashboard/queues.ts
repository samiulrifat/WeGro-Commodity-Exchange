import type { QueueDto, QueueItemDto } from '@/api/generated/dashboard';

/** Every queue a dashboard may list, in the backend's order. */
export const QUEUE_KEYS = [
  'participants.pending',
  'bank-accounts.pending',
  'sites.no-inspector',
  'releases.disputed',
  'surveillance.open',
  'pay-ins.to-record',
  'withdrawals.to-pay',
  // A buyer's or seller's own.
  'my-collections.at-gate',
  'my-receipts.ending',
  // At an operator's site.
  'site-collections.to-hand-over',
  'site-receipts.to-recheck',
  'site-intakes.with-inspector',
  'site-rechecks.with-inspector',
  // At an inspector's sites.
  'site-intakes.to-confirm',
  'site-rechecks.to-confirm',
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
  'withdrawals.to-pay': { to: '/cash/withdrawals' },
  'my-collections.at-gate': { to: '/warehouse/collections' },
  'my-receipts.ending': { to: '/warehouse', search: { tab: 'expiring' } },
  'site-collections.to-hand-over': { to: '/warehouse/collections' },
  'site-receipts.to-recheck': { to: '/warehouse', search: { tab: 'expiring' } },
  'site-intakes.with-inspector': {
    to: '/warehouse',
    search: { tab: 'pending' },
  },
  'site-rechecks.with-inspector': {
    to: '/warehouse',
    search: { tab: 'recheck' },
  },
  'site-intakes.to-confirm': { to: '/warehouse', search: { tab: 'pending' } },
  'site-rechecks.to-confirm': { to: '/warehouse', search: { tab: 'recheck' } },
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
      return `/cash/pay-ins/${item.id}`;
    case 'withdrawals.to-pay':
      return `/cash/withdrawals/${item.id}`;
    case 'my-collections.at-gate':
    case 'site-collections.to-hand-over':
      return `/warehouse/collections/${item.id}`;
    case 'my-receipts.ending':
    case 'site-receipts.to-recheck':
    case 'site-intakes.with-inspector':
    case 'site-rechecks.with-inspector':
    case 'site-intakes.to-confirm':
    case 'site-rechecks.to-confirm':
      return `/warehouse/receipts/${item.id}`;
  }
}
