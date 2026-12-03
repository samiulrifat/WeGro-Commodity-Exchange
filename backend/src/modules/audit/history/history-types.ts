import type { ContractName } from '../../../blockchain/contracts.registry';

/** How a record's id appears in event arguments. */
export type IdKind = 'uuid' | 'number' | 'bytes32' | 'code';

interface Source {
  contract: ContractName;
  /** Argument names that hold the id. */
  keys: string[];
}

export interface HistoryType {
  kind: IdKind;
  sources: Source[];
}

/**
 * Every ledger record with a history, and where its id appears in events.
 * A receipt's history spans the warehouse and the marketplace.
 */
export const HISTORY_TYPES = {
  participant: {
    kind: 'uuid',
    sources: [
      { contract: 'AccessRegistry', keys: ['participantId'] },
      // Their money: pay-ins and withdrawals.
      { contract: 'CashLedger', keys: ['participantId'] },
    ],
  },
  /** Money a trader asked to take out, by its id (CashLedger's withdrawalId). */
  withdrawal: {
    kind: 'uuid',
    sources: [{ contract: 'CashLedger', keys: ['withdrawalId'] }],
  },
  /** Money a trader paid in, by its id (CashLedger's depositId). */
  'pay-in': {
    kind: 'uuid',
    sources: [{ contract: 'CashLedger', keys: ['depositId'] }],
  },
  'warehouse-site': {
    kind: 'uuid',
    sources: [
      { contract: 'WarehouseReceipt', keys: ['siteId'] },
      { contract: 'ProductRegistry', keys: ['siteId'] },
    ],
  },
  /** A standard product, by its catalog code (a bytes32 string on the ledger). */
  product: {
    kind: 'code',
    sources: [
      { contract: 'ProductRegistry', keys: ['productId'] },
      // Intakes of the product.
      { contract: 'WarehouseReceipt', keys: ['productId'] },
    ],
  },
  receipt: {
    kind: 'bytes32',
    sources: [
      {
        contract: 'WarehouseReceipt',
        keys: ['receiptId', 'parentId', 'childId'],
      },
      { contract: 'TradeLedger', keys: ['receiptId', 'receiptPartId'] },
    ],
  },
  listing: {
    kind: 'number',
    sources: [{ contract: 'TradeLedger', keys: ['listingId'] }],
  },
  offer: {
    kind: 'number',
    sources: [{ contract: 'TradeLedger', keys: ['offerId'] }],
  },
  'buyer-request': {
    kind: 'number',
    sources: [{ contract: 'TradeLedger', keys: ['requestId'] }],
  },
} as const satisfies Record<string, HistoryType>;

export type HistoryTypeName = keyof typeof HISTORY_TYPES;
export const HISTORY_TYPE_NAMES = Object.keys(
  HISTORY_TYPES,
) as HistoryTypeName[];
