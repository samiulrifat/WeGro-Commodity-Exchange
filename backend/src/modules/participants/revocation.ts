/** Why a verified person's access was revoked; kept off-chain with a note. */
export enum RevocationReason {
  /** Staff who left of their own accord. */
  RESIGNED = 'resigned',
  /** Staff let go. */
  DISMISSED = 'dismissed',
  /** A contract or engagement came to its end (staff or business). */
  CONTRACT_ENDED = 'contract_ended',
  /** A participant who no longer works with WeGro. */
  LEFT_PLATFORM = 'left_platform',
  /** Broke the platform's terms. */
  TERMS_BREACH = 'terms_breach',
  /** Anything else: the note says what. */
  OTHER = 'other',
}

/**
 * Things a person still has open, shown before their access is revoked so
 * nothing is left stuck. None of it blocks the revoking.
 */
export enum OpenWorkKind {
  /** Bank details they entered for payees, waiting for verification. */
  BANK_DETAILS_ENTERED = 'bank_details_entered',
  /** Receipts (a seller's) whose goods are still stored, unsold. */
  RECEIPTS_HELD = 'receipts_held',
  /** Offers or deals (a buyer's) not finished. */
  OFFERS_OPEN = 'offers_open',
  /** The warehouse site they (an operator) run. */
  SITE_ASSIGNED = 'site_assigned',
  /** Warehouse sites they (a quality inspector) cover. */
  SITES_INSPECTED = 'sites_inspected',
}
