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
