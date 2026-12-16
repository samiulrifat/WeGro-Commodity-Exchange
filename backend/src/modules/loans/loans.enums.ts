/** Where an application or loan stands; LoanBook.LoanStatus with a step before the ledger. */
export enum LoanStatus {
  /** Sent to the ledger, not yet confirmed. */
  SUBMITTED = 'submitted',
  /** Waiting for the lender to decide; the seller may withdraw it. */
  APPLIED = 'applied',
  WITHDRAWN = 'withdrawn',
  DECLINED = 'declined',
  /** Approved: the money is lent and the receipt held for it. */
  ACTIVE = 'active',
  /** The lender marked it repaid: the receipt is For Sale again. */
  REPAID = 'repaid',
  /** Not repaid by its due date: the lender took the whole receipt. */
  DEFAULTED = 'defaulted',
}

/** Still holding its receipt. */
export const OPEN_LOAN: readonly LoanStatus[] = [
  LoanStatus.SUBMITTED,
  LoanStatus.APPLIED,
  LoanStatus.ACTIVE,
];

/** Which loans a list shows. */
export const LOAN_TABS = ['waiting', 'active', 'closed'] as const;
export type LoanTab = (typeof LOAN_TABS)[number];

export const TAB_STATUSES: Record<LoanTab, readonly LoanStatus[]> = {
  waiting: [LoanStatus.SUBMITTED, LoanStatus.APPLIED],
  active: [LoanStatus.ACTIVE],
  closed: [
    LoanStatus.WITHDRAWN,
    LoanStatus.DECLINED,
    LoanStatus.REPAID,
    LoanStatus.DEFAULTED,
  ],
};

/** Where a Loan Settlement stands; LoanBook.SettlementStatus with a step before the ledger. */
export enum SettlementStatus {
  /** Sent to the ledger, not yet confirmed. */
  SUBMITTED = 'submitted',
  /** WeGro took the crop the loan needed. */
  SETTLED = 'settled',
  /** The seller owes WeGro nothing: the receipt went back to them. */
  RETURNED = 'returned',
}

/** Which settlements a list shows: receipts waiting, then what was done. */
export const SETTLEMENT_TABS = ['to-settle', 'settled', 'returned'] as const;
export type SettlementTab = (typeof SETTLEMENT_TABS)[number];
