/**
 * Mirrors WarehouseReceipt.Status, with the intake before it: `submitted` =
 * sent, not yet on the ledger; `pending` = recorded on the ledger, waiting
 * for an inspector; `rejected` = an inspector turned it down (no receipt).
 */
export enum ReceiptStatus {
  SUBMITTED = 'submitted',
  PENDING = 'pending',
  REJECTED = 'rejected',
  ISSUED = 'issued',
  LISTED = 'listed',
  SOLD = 'sold',
  COLLECTED = 'collected',
  SOLD_OUT = 'sold_out',
}

export enum StorageType {
  WAREHOUSE = 'warehouse',
  COLD_STORAGE = 'cold_storage',
}

/** Receipts are bytes32 on the ledger: 0x + 64 hex. */
export const RECEIPT_ID = /^0x[0-9a-f]{64}$/;
