import type { ContractName } from '../../../blockchain/contracts.registry';

/** How a record's id appears in event arguments. */
export type IdKind = 'uuid' | 'bytes32' | 'code' | 'number';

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
      // Where a lender's staff member works.
      { contract: 'LoanBook', keys: ['staffId'] },
    ],
  },
  /** WeGro or a partner bank, by its lender id. */
  lender: {
    kind: 'uuid',
    sources: [{ contract: 'LoanBook', keys: ['lenderId'] }],
  },
  /** A seller's loan application, and the loan once approved, by its id. */
  loan: {
    kind: 'uuid',
    sources: [{ contract: 'LoanBook', keys: ['loanId'] }],
  },
  /** A WeGro loan settled with a seller's crop, or the receipt handed back. */
  settlement: {
    kind: 'uuid',
    sources: [{ contract: 'LoanBook', keys: ['settlementId'] }],
  },
  /** An order on the book, by its id: its own events, and the trades it made. */
  order: {
    kind: 'uuid',
    sources: [{ contract: 'OrderBook', keys: ['orderId', 'bidId', 'askId'] }],
  },
  /** A trade, by the ledger's trade number: made, then paid or left unpaid. */
  trade: {
    kind: 'number',
    sources: [{ contract: 'OrderBook', keys: ['tradeId'] }],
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
      // Loans against it, and loans settled with its crop.
      { contract: 'LoanBook', keys: ['receiptId', 'takenReceiptId'] },
    ],
  },
} as const satisfies Record<string, HistoryType>;

export type HistoryTypeName = keyof typeof HISTORY_TYPES;
export const HISTORY_TYPE_NAMES = Object.keys(
  HISTORY_TYPES,
) as HistoryTypeName[];
