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
  /** To an order's owner: part of it traded, the rest still waits. */
  ORDER_PART_FILLED = 'order.part-filled',
  /** To an order's owner: all of it traded. */
  ORDER_FILLED = 'order.filled',
  /** To an order's owner: it reached its end with some left; that is released. */
  ORDER_EXPIRED = 'order.expired',
  /** To an order's owner: the ledger stopped it (owner no longer verified). */
  ORDER_STOPPED = 'order.stopped',
  /** To the buyer: a trade waits for their payment, with its deadline. */
  TRADE_TO_PAY = 'trade.to-pay',
  /** To buyer and seller: Accounts confirmed the payment; the crop is the buyer's. */
  TRADE_PAID = 'trade.paid',
  /** To buyer and seller: unpaid past its deadline, the crop went back to the seller. */
  TRADE_EXPIRED = 'trade.expired',
  /** To Accounts: a buyer sent proof of a payment for a trade. */
  TRADE_PROOF_SUBMITTED = 'trade-proof.submitted',
  /** To the buyer: Accounts accepted their payment against the statement. */
  TRADE_PROOF_ACCEPTED = 'trade-proof.accepted',
  /** To the buyer: Accounts did not accept their proof, with the reason. */
  TRADE_PROOF_REJECTED = 'trade-proof.rejected',
  /** To the buyer: money accepted for a trade that lapsed was paid back. */
  TRADE_PROOF_REFUNDED = 'trade-proof.refunded',
  /** To the seller: Accounts paid their Final Payable for a trade. */
  PAYOUT_PAID = 'payout.paid',
  /** To the seller: Accounts added an Other Cost to a trade's payout. */
  PAYOUT_COST_ADDED = 'payout.cost-added',
  /** To the lender's side: a seller applied for a loan against a receipt. */
  LOAN_APPLIED = 'loan.applied',
  /** To the lender's side: the seller withdrew their application. */
  LOAN_WITHDRAWN = 'loan.withdrawn',
  /** To the seller (and the lender's side): the application was declined, with the reason. */
  LOAN_DECLINED = 'loan.declined',
  /** To the seller (and the lender's side): the loan was approved. */
  LOAN_APPROVED = 'loan.approved',
  /** To CRM: Operations recorded a WeGro application, for its terms. */
  LOAN_RECORDED = 'loan.recorded',
  /** To the seller: CRM recommended less than asked, to accept or withdraw. */
  LOAN_RECOMMENDED = 'loan.recommended',
  /** To Accounts: a WeGro loan's terms are agreed, to disburse. */
  LOAN_TERMS_AGREED = 'loan.terms-agreed',
  /** To CRM: Accounts sent a WeGro loan's terms back, with the reason. */
  LOAN_SENT_BACK = 'loan.sent-back',
  /** To the seller (and those who handled it): WeGro paid the loan out. */
  LOAN_DISBURSED = 'loan.disbursed',
  /** To the seller (and the lender's side): the loan was marked repaid; the crop is For Sale again. */
  LOAN_REPAID = 'loan.repaid',
  /** To the seller (and the lender's side): the lender took the receipt on default. */
  LOAN_DEFAULTED = 'loan.defaulted',
  /** To the seller: WeGro took crop to settle their loan, and what is still owed. */
  LOAN_SETTLED = 'loan.settled',
  /** To the seller: their Loan Settlement receipt was returned to them, with the reason. */
  SETTLEMENT_RETURNED = 'loan.settlement-returned',
  /** To the seller: Output offered terms for their Loan Settlement receipt. */
  SETTLEMENT_OFFERED = 'loan.settlement-offered',
  /** To Output: the seller asked a higher price. */
  SETTLEMENT_COUNTERED = 'loan.settlement-countered',
  /** To the other side: the terms were accepted; Output confirms them. */
  SETTLEMENT_AGREED = 'loan.settlement-agreed',
  /** To Output: the seller turned the terms down and has the receipt back. */
  SETTLEMENT_REJECTED = 'loan.settlement-rejected',
  /** To the seller: a cost comes off what is over from their settlement. */
  SETTLEMENT_COST_ADDED = 'loan.settlement-cost-added',
  /** To the seller: WeGro paid them what was over from their settlement. */
  SETTLEMENT_PAID_OUT = 'loan.settlement-paid-out',
  /** To Accounts and admins: the super admin changed WeGro's commission rate. */
  COMMISSION_RATE_SET = 'commission.rate-set',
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
  /** To the super admin and admins: a proof file no longer matches the one sent. */
  SYSTEM_TRADE_PROOF_FILE_ALTERED = 'system.trade-proof-file-altered',
}
