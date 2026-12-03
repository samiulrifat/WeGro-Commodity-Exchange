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
  /** To the site's inspectors (to check it) and the depositor (it waits). */
  INTAKE_AWAITING_INSPECTION = 'intake.awaiting-inspection',
  INTAKE_RECORDED = 'intake.recorded',
  /** To the operator who recorded it. */
  INTAKE_CONFIRMED = 'intake.confirmed',
  /** To the operator who recorded it and the depositor. */
  INTAKE_REJECTED = 'intake.rejected',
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
  RECEIPT_COLLECTED = 'receipt.collected',
  /** To a warehouse operator placed at a site. */
  SITE_ASSIGNED = 'site.assigned',
  /** To a quality inspector given a site to cover, or taken off one. */
  SITE_INSPECTION_ASSIGNED = 'site.inspection-assigned',
  SITE_INSPECTION_ENDED = 'site.inspection-ended',
  /** To Accounts: a pay-in to check against the bank statement. */
  PAY_IN_SUBMITTED = 'pay-in.submitted',
  /** To Accounts other than who recorded it: a pay-in to approve. */
  PAY_IN_RECORDED = 'pay-in.recorded',
  /** To the trader: their balance went up. */
  PAY_IN_APPROVED = 'pay-in.approved',
  /** To the trader, with the reason. */
  PAY_IN_REJECTED = 'pay-in.rejected',
  /** To Accounts: a withdrawal to pay. */
  WITHDRAWAL_REQUESTED = 'withdrawal.requested',
  /** To Accounts: a withdrawal the trader took back before it was paid. */
  WITHDRAWAL_CANCELLED = 'withdrawal.cancelled',
  /** To Accounts other than who paid it: a payout to confirm. */
  WITHDRAWAL_PAID = 'withdrawal.paid',
  /** To the one who paid it: sent back, with the reason, to be paid again. */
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
  OFFER_MADE = 'offer.made',
  OFFER_APPROVED = 'offer.approved',
  OFFER_REJECTED = 'offer.rejected',
  /** To whoever decides the offer: the buyer took it back. */
  OFFER_WITHDRAWN = 'offer.withdrawn',
  DEAL_AWAITING_PAYMENT = 'deal.awaiting-payment',
  DEAL_PAYMENT_DUE = 'deal.payment-due',
  DEAL_CANCELLED = 'deal.cancelled',
  DEAL_EXPIRED = 'deal.expired',
  DEAL_PAID = 'deal.paid',
  /** A buyer sent a payment proof: Accounts to review. */
  DEAL_PROOF_SUBMITTED = 'deal-proof.submitted',
  DEAL_PROOF_ACCEPTED = 'deal-proof.accepted',
  DEAL_PROOF_REJECTED = 'deal-proof.rejected',
  /** Money for a deal that ended unpaid was paid back. */
  DEAL_PROOF_REFUNDED = 'deal-proof.refunded',
  /** To the seller of a receipt: the buyer's payment is confirmed (the site hands over). */
  DEAL_BUYER_PAID = 'deal.buyer-paid',
  DEAL_DELIVER = 'deal.deliver',
  /** To admins: a paid deal with no warehouse between the two sides. */
  DEAL_ARRANGE_HANDOVER = 'deal.arrange-handover',
  DEAL_DELIVERED = 'deal.delivered',
  /** To admins: a side confirmed a quantity other than the deal's. */
  DELIVERY_MISMATCH = 'delivery.mismatch',
  /** To admins: a buyer posted what they want to buy. */
  REQUEST_POSTED = 'request.posted',
  /** To a buyer: a listing that can fill their open request has opened. */
  REQUEST_LISTING_ADDED = 'request.listing-added',
  LISTING_AWAITING_APPROVAL = 'listing.awaiting-approval',
  LISTING_APPROVED = 'listing.approved',
  LISTING_REJECTED = 'listing.rejected',
  SELLER_PAYOUT_DUE = 'seller.payout-due',
  SELLER_PAID = 'seller.paid',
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
  /** A stored deal payment proof file no longer matches its hash: not served. */
  SYSTEM_DEAL_PROOF_FILE_ALTERED = 'system.deal-proof-file-altered',
}
