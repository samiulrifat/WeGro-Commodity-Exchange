import type { QueueDto, QueueItemDto } from '@/api/generated/dashboard';

/** Every queue a dashboard may list, in the backend's order. */
export const QUEUE_KEYS = [
  'participants.pending',
  'trade-proofs.pending',
  'trade-proofs.refund-due',
  'payouts.to-pay',
  'loans.to-record',
  'loans.to-recommend',
  'loans.to-disburse',
  'settlements.to-offer',
  'settlements.to-answer',
  'settlements.to-confirm',
  'settlement-payouts.to-pay',
  'bank-accounts.pending',
  'sites.no-inspector',
  'releases.disputed',
  'surveillance.open',
  // A buyer's or seller's own.
  'my-trades.to-pay',
  'my-collections.at-gate',
  'my-receipts.to-choose',
  'my-receipts.ending',
  'my-loans.due',
  'my-qcs.to-bring',
  // At an operator's site.
  'site-qcs.to-take-in',
  'site-collections.to-hand-over',
  'site-receipts.to-recheck',
  'site-rechecks.with-inspector',
  // At an inspector's sites.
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
  'trade-proofs.pending': { to: '/payments/buyer-payments' },
  'trade-proofs.refund-due': {
    to: '/payments/buyer-payments',
    search: { tab: 'refund-due' },
  },
  'payouts.to-pay': { to: '/payments/seller-payouts' },
  'loans.to-record': { to: '/loans' },
  'loans.to-recommend': { to: '/loans' },
  'loans.to-disburse': { to: '/loans' },
  'settlements.to-offer': { to: '/loans/settlements' },
  'settlements.to-answer': {
    to: '/loans/settlements',
    search: { tab: 'open' },
  },
  'settlements.to-confirm': {
    to: '/loans/settlements',
    search: { tab: 'open' },
  },
  'settlement-payouts.to-pay': { to: '/payments/settlement-payouts' },
  'my-loans.due': { to: '/loans', search: { tab: 'active' } },
  'my-trades.to-pay': { to: '/exchange/trades', search: { tab: 'awaiting' } },
  'participants.pending': { to: '/people/pending' },
  'bank-accounts.pending': { to: '/people/bank-details' },
  'sites.no-inspector': { to: '/warehouse/sites' },
  'releases.disputed': {
    to: '/warehouse/collections',
    search: { tab: 'disputed' },
  },
  'surveillance.open': { to: '/surveillance' },
  'my-collections.at-gate': { to: '/warehouse/collections' },
  'my-receipts.to-choose': { to: '/warehouse', search: { tab: 'to-choose' } },
  'my-receipts.ending': { to: '/warehouse', search: { tab: 'expiring' } },
  'my-qcs.to-bring': { to: '/warehouse/quality-checks' },
  'site-qcs.to-take-in': { to: '/warehouse/quality-checks' },
  'site-collections.to-hand-over': { to: '/warehouse/collections' },
  'site-receipts.to-recheck': { to: '/warehouse', search: { tab: 'expiring' } },
  'site-rechecks.with-inspector': {
    to: '/warehouse',
    search: { tab: 'recheck' },
  },
  'site-rechecks.to-confirm': { to: '/warehouse', search: { tab: 'recheck' } },
};

/** The page of one waiting item, where it is acted on. */
export function itemPath(key: QueueKey, item: QueueItemDto): string | null {
  switch (key) {
    case 'my-trades.to-pay':
      return `/exchange/trades/${item.id}`;
    // A proof is worked on its trade's page.
    case 'trade-proofs.pending':
    case 'trade-proofs.refund-due':
    // A payout is made on its trade's page.
    case 'payouts.to-pay':
      return `/exchange/trades/${String(item.params.tradeId)}`;
    case 'loans.to-record':
    case 'loans.to-recommend':
    case 'loans.to-disburse':
    case 'my-loans.due':
      return `/loans/${item.id}`;
    case 'participants.pending':
    case 'bank-accounts.pending':
      return item.person ? `/people/${item.person.id}` : null;
    case 'sites.no-inspector':
      return '/warehouse/sites';
    case 'releases.disputed':
      return `/warehouse/collections/${item.id}`;
    case 'surveillance.open':
      return `/surveillance/${item.id}`;
    case 'my-collections.at-gate':
    case 'site-collections.to-hand-over':
      return `/warehouse/collections/${item.id}`;
    case 'my-qcs.to-bring':
    case 'site-qcs.to-take-in':
      return `/warehouse/quality-checks/${item.id}`;
    // What is over from a settlement is paid on the payouts page.
    case 'settlement-payouts.to-pay':
      return '/payments/settlement-payouts';
    // A receipt to settle is settled on its own page.
    case 'settlements.to-offer':
    case 'settlements.to-answer':
    case 'settlements.to-confirm':
    case 'my-receipts.to-choose':
    case 'my-receipts.ending':
    case 'site-receipts.to-recheck':
    case 'site-rechecks.with-inspector':
    case 'site-rechecks.to-confirm':
      return `/warehouse/receipts/${item.id}`;
  }
}
