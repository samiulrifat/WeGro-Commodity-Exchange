import type { ContractName } from '../../../blockchain/contracts.registry';

/** How a record's id appears in event arguments. */
export type IdKind = 'uuid' | 'bytes32' | 'code';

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
  /** An order on the book, by its id: its own events, and the trades it made. */
  order: {
    kind: 'uuid',
    sources: [{ contract: 'OrderBook', keys: ['orderId', 'bidId', 'askId'] }],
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
      // Its QCs.
      { contract: 'WarehouseReceipt', keys: ['productId'] },
    ],
  },
  /** A holder's request to collect crop, by its id (WarehouseReceipt's releaseId). */
  release: {
    kind: 'uuid',
    sources: [{ contract: 'WarehouseReceipt', keys: ['releaseId'] }],
  },
  /** A quality certificate, by its id (WarehouseReceipt's qcId). */
  'quality-check': {
    kind: 'bytes32',
    sources: [{ contract: 'WarehouseReceipt', keys: ['qcId'] }],
  },
  receipt: {
    kind: 'bytes32',
    sources: [
      {
        contract: 'WarehouseReceipt',
        keys: ['receiptId', 'parentId', 'childId'],
      },
    ],
  },
} as const satisfies Record<string, HistoryType>;

export type HistoryTypeName = keyof typeof HISTORY_TYPES;
export const HISTORY_TYPE_NAMES = Object.keys(
  HISTORY_TYPES,
) as HistoryTypeName[];
