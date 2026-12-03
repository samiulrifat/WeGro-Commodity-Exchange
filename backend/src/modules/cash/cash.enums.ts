/**
 * Where a pay-in stands: sent by the trader; recorded against the bank
 * statement by one Accounts person (on the ledger, waiting); approved by a
 * second (credited); or rejected, before recording or after.
 */
export enum PayInStatus {
  SUBMITTED = 'submitted',
  RECORDED = 'recorded',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

/**
 * Where a withdrawal stands: sent; asked for on the ledger (the amount
 * locked); paid by one Accounts person, waiting for a second; confirmed
 * (the money left); refused by Accounts or cancelled by the trader before
 * payment (unlocked).
 */
export enum WithdrawalStatus {
  SUBMITTED = 'submitted',
  REQUESTED = 'requested',
  PAID = 'paid',
  CONFIRMED = 'confirmed',
  REFUSED = 'refused',
  CANCELLED = 'cancelled',
}
