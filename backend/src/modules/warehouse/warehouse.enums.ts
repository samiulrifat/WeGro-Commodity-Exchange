/**
 * Mirrors WarehouseReceipt.Status, with the intake before it: `submitted` =
 * sent, not yet on the ledger.
 */
export enum ReceiptStatus {
  SUBMITTED = 'submitted',
  ISSUED = 'issued',
  COLLECTED = 'collected',
  SOLD_OUT = 'sold_out',
}

/**
 * Mirrors WarehouseReceipt.Purpose, in its order: what the holder keeps the
 * crop for. Only crop for sale is sold or collected.
 */
export enum ReceiptPurpose {
  NOT_CHOSEN = 'not_chosen',
  FOR_SALE = 'for_sale',
  NEW_LOAN = 'new_loan',
  LOAN_SETTLEMENT = 'loan_settlement',
}

/** The ledger's numbers for each purpose (its enum order). */
export const PURPOSE_ORDER: readonly ReceiptPurpose[] = [
  ReceiptPurpose.NOT_CHOSEN,
  ReceiptPurpose.FOR_SALE,
  ReceiptPurpose.NEW_LOAN,
  ReceiptPurpose.LOAN_SETTLEMENT,
];

export enum StorageType {
  WAREHOUSE = 'warehouse',
  COLD_STORAGE = 'cold_storage',
}

/** Receipts are bytes32 on the ledger: 0x + 64 hex. */
export const RECEIPT_ID = /^0x[0-9a-f]{64}$/;

/** The price an Expected Payable was worked out from. */
export enum ExpectedBasis {
  /** The product's 7-day average price of paid trades, weighted by kg */
  AVERAGE = 'average',
  /** The product's last close */
  LAST = 'last',
  /** Its reference (opening) price, before any trade */
  REFERENCE = 'reference',
}
