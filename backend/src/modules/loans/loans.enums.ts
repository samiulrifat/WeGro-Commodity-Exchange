/** Where an application or loan stands; LoanBook.LoanStatus with a step before the ledger. */
export enum LoanStatus {
  /** Sent to the ledger, not yet confirmed. */
  SUBMITTED = 'submitted',
  /** Waiting for the lender to decide (for WeGro, for Operations to record it); the seller may withdraw it. */
  APPLIED = 'applied',
  /** WeGro's: Operations recorded it, waiting for CRM's terms. */
  RECORDED = 'recorded',
  /** WeGro's: CRM recommended less than asked, waiting for the seller to accept. */
  RECOMMENDED = 'recommended',
  /** WeGro's: terms agreed, waiting for Accounts to disburse. */
  ACCEPTED = 'accepted',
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
  LoanStatus.RECORDED,
  LoanStatus.RECOMMENDED,
  LoanStatus.ACCEPTED,
  LoanStatus.ACTIVE,
];

/** Not yet lent: the seller may still withdraw. */
export const WITHDRAWABLE: readonly LoanStatus[] = [
  LoanStatus.APPLIED,
  LoanStatus.RECORDED,
  LoanStatus.RECOMMENDED,
  LoanStatus.ACCEPTED,
];

/** Whose step a WeGro application waits for. */
export type LoanStep = 'operations' | 'crm' | 'seller' | 'accounts';

/** Which loans a list shows. */
export const LOAN_TABS = ['waiting', 'active', 'closed'] as const;
export type LoanTab = (typeof LOAN_TABS)[number];

export const TAB_STATUSES: Record<LoanTab, readonly LoanStatus[]> = {
  waiting: [
    LoanStatus.SUBMITTED,
    LoanStatus.APPLIED,
    LoanStatus.RECORDED,
    LoanStatus.RECOMMENDED,
    LoanStatus.ACCEPTED,
  ],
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
  /** Output offered terms; the seller answers. */
  OFFERED = 'offered',
  /** The seller asked a higher price; Output answers. */
  COUNTERED = 'countered',
  /** Both agreed; Output confirms it. */
  AGREED = 'agreed',
  /** WeGro took the crop the loan needed. */
  SETTLED = 'settled',
  /** The seller owes WeGro nothing: Output handed the receipt back. */
  RETURNED = 'returned',
  /** The seller turned the terms down: the receipt is theirs to choose again. */
  REJECTED = 'rejected',
}

/** Still being agreed: one at a time per receipt. */
export const OPEN_SETTLEMENT: readonly SettlementStatus[] = [
  SettlementStatus.SUBMITTED,
  SettlementStatus.OFFERED,
  SettlementStatus.COUNTERED,
  SettlementStatus.AGREED,
];

/** What a settlement's history records: each offer and answer. */
export enum SettlementStep {
  OFFERED = 'offered',
  COUNTERED = 'countered',
  AGREED = 'agreed',
  REJECTED = 'rejected',
}

/** Which settlements a list shows: being agreed, then what was done. */
export const SETTLEMENT_TABS = ['open', 'settled', 'returned'] as const;
export type SettlementTab = (typeof SETTLEMENT_TABS)[number];
