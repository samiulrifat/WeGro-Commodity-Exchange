/** Where a release (a holder's request to collect crop) stands. */
export enum ReleaseStatus {
  /** Saved, not yet on the ledger. */
  SUBMITTED = 'submitted',
  /** On the ledger: its kilograms are set aside, waiting for the operator. */
  REQUESTED = 'requested',
  /** The operator recorded the hand-over; the holder's confirmation closes it. */
  HANDED_OVER = 'handed_over',
  /** Waiting for an admin. */
  DISPUTED = 'disputed',
  /** The kilograms left the receipt. */
  CLOSED = 'closed',
  /** Taken back, or settled with nothing handed over. */
  CANCELLED = 'cancelled',
}

/** Still open: its kilograms are set aside. */
export const OPEN_RELEASE: readonly ReleaseStatus[] = [
  ReleaseStatus.REQUESTED,
  ReleaseStatus.HANDED_OVER,
  ReleaseStatus.DISPUTED,
];

/** WarehouseReceipt.ReleaseStatus, by its number on the ledger. */
export const CHAIN_RELEASE_STATUS = [
  'none',
  ReleaseStatus.REQUESTED,
  ReleaseStatus.HANDED_OVER,
  ReleaseStatus.DISPUTED,
  ReleaseStatus.CLOSED,
  ReleaseStatus.CANCELLED,
] as const;
