export enum NotificationCategory {
  /** A deadline is near or has passed. */
  REMINDER = 'reminder',
  /** Something waits for the recipient to act. */
  ACTION = 'action',
  /** What happened to something of the recipient's. */
  OUTCOME = 'outcome',
}

/**
 * The values a notification's text is built from, flat, so the app can put
 * them into its own wording in the reader's language.
 */
export type NotificationParams = Record<
  string,
  string | number | boolean | null
>;

/**
 * What a notification is about: the app words it from this and its params
 * in the reader's language. One kind per meaning.
 */
export enum NotificationKind {
  PARTICIPANT_REGISTERED = 'participant.registered',
  PARTICIPANT_VERIFIED = 'participant.verified',
  PARTICIPANT_REJECTED = 'participant.rejected',
  /** A verified person's role was taken away (they left, were dismissed...). */
  PARTICIPANT_ACCESS_REVOKED = 'participant.access-revoked',
  /** To the seller: their crop passed, take the QC to the warehouse. */
  QC_ISSUED = 'qc.issued',
  /** To the site's operators: crop with a QC to take in. */
  QC_AWAITING_INTAKE = 'qc.awaiting-intake',
  /** To the seller and the site's operators. */
  QC_WITHDRAWN = 'qc.withdrawn',
  /** To the inspector who issued it: the crop was taken in. */
  QC_USED = 'qc.used',
  RECEIPT_ISSUED = 'receipt.issued',
  /** To the new holder of part of a receipt. */
  RECEIPT_RECEIVED = 'receipt.received',
  RECEIPT_EXPIRING = 'receipt.expiring',
  RECEIPT_EXTENDED = 'receipt.extended',
  /** To the site's inspectors: a re-check to confirm. */
  RECHECK_AWAITING_INSPECTION = 'recheck.awaiting-inspection',
  /** To the operator who recorded it. */
  RECHECK_CONFIRMED = 'recheck.confirmed',
  /** To the operator who recorded it and the receipt's holder. */
  RECHECK_REJECTED = 'recheck.rejected',
  /** Kept for notices sent before collections had two sides. */
  RECEIPT_COLLECTED = 'receipt.collected',
  /** To the site's operators: crop to hand over at the gate. */
  RELEASE_REQUESTED = 'release.requested',
  /** To the site's operators: the holder took the request back. */
  RELEASE_CANCELLED = 'release.cancelled',
  /** To admins, to settle; and to the other side of the hand-over. */
  RELEASE_DISPUTED = 'release.disputed',
  /** To the holder: kilograms collected at the gate left the receipt. */
  RELEASE_CLOSED = 'release.closed',
  /** To the holder and the site: an admin settled a dispute (0 kg: cancelled), with the reason. */
  RELEASE_SETTLED = 'release.settled',
  /** To a warehouse operator placed at a site. */
  SITE_ASSIGNED = 'site.assigned',
  /** To a quality inspector given a site to cover, or taken off one. */
  SITE_INSPECTION_ASSIGNED = 'site.inspection-assigned',
  SITE_INSPECTION_ENDED = 'site.inspection-ended',
  /** To Accounts: a pay-in to check against the bank statement. */
  PAY_IN_SUBMITTED = 'pay-in.submitted',
  /** No longer sent (a recorded pay-in is credited at once); kept for old ones. */
  PAY_IN_RECORDED = 'pay-in.recorded',
  /** To the trader: their balance went up. */
  PAY_IN_APPROVED = 'pay-in.approved',
  /** To the trader, with the reason. */
  PAY_IN_REJECTED = 'pay-in.rejected',
  /** To Accounts: a withdrawal to pay. */
  WITHDRAWAL_REQUESTED = 'withdrawal.requested',
  /** To Accounts: a withdrawal the trader took back before it was paid. */
  WITHDRAWAL_CANCELLED = 'withdrawal.cancelled',
  /** No longer sent (a paid withdrawal is done at once); kept for old ones. */
  WITHDRAWAL_PAID = 'withdrawal.paid',
  /** No longer sent (a payout can no longer be sent back); kept for old ones. */
  WITHDRAWAL_RETURNED = 'withdrawal.returned',
  /** To the trader: the money was sent to their bank account. */
  WITHDRAWAL_CONFIRMED = 'withdrawal.confirmed',
  /** To the trader, with the reason: the amount is available again. */
  WITHDRAWAL_REFUSED = 'withdrawal.refused',
  /** To the super admin and admins: the bank and the cash ledger differ. */
  RECONCILIATION_MISMATCH = 'reconciliation.mismatch',
  /** To an order's owner: part of it traded, the rest still waits. */
  ORDER_PART_FILLED = 'order.part-filled',
  /** To an order's owner: all of it traded. */
  ORDER_FILLED = 'order.filled',
  /** To an order's owner: it reached its end with some left; that is released. */
  ORDER_EXPIRED = 'order.expired',
  /** To an order's owner: the ledger stopped it (fees short, or not verified). */
  ORDER_STOPPED = 'order.stopped',
  /** To auditors: a market surveillance rule raised an alert to review. */
  SURVEILLANCE_ALERT = 'surveillance.alert',
  BANK_ACCOUNT_SUBMITTED = 'bank-account.submitted',
  BANK_ACCOUNT_VERIFIED = 'bank-account.verified',
  BANK_ACCOUNT_REJECTED = 'bank-account.rejected',
  DETAILS_CHANGE_REQUESTED = 'details.change-requested',
  DETAILS_CHANGE_APPROVED = 'details.change-approved',
  DETAILS_CHANGE_REJECTED = 'details.change-rejected',
  SYSTEM_NODE_UNREACHABLE = 'system.node-unreachable',
  SYSTEM_INDEXER_BEHIND = 'system.indexer-behind',
  SYSTEM_INDEXER_FAILING = 'system.indexer-failing',
  SYSTEM_RESOLVED = 'system.resolved',
}
