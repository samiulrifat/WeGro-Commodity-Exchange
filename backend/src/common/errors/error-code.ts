/**
 * Every reason the API gives for refusing a request: the `code` of an error
 * response (and of each entry in `details.problems`). The app words each one
 * in the reader's language from the code and `details`; `message` stays the
 * English wording, shown here with its values in braces.
 *
 * Errors the ledger itself raises keep the contract's error name as their
 * code instead (see LedgerErrorCode in contract-errors.ts). A test checks that
 * every error the backend throws carries one of these, and every one is used.
 */
export enum ErrorCode {
  /** Only a verified person's access can be revoked */
  ACCESS_NOT_ACTIVE = 'ACCESS_NOT_ACTIVE',
  /** Your access to WeGro has been revoked */
  ACCESS_REVOKED = 'ACCESS_REVOKED',
  /** Too many failed sign-in attempts. Try again in {minutes} minutes. */
  ACCOUNT_LOCKED = 'ACCOUNT_LOCKED',
  /** Your account is not verified */
  ACCOUNT_NOT_VERIFIED = 'ACCOUNT_NOT_VERIFIED',
  /** This account was not approved */
  ACCOUNT_REJECTED = 'ACCOUNT_REJECTED',
  /** Already rejected */
  ALREADY_REJECTED = 'ALREADY_REJECTED',
  /** Already verified */
  ALREADY_VERIFIED = 'ALREADY_VERIFIED',
  /** Auditors have read-only access */
  AUDITOR_READ_ONLY = 'AUDITOR_READ_ONLY',
  /** Phone number, email or password is incorrect */
  BAD_CREDENTIALS = 'BAD_CREDENTIALS',
  /** No branch has routing number {routingNumber} */
  BANK_BRANCH_NOT_FOUND = 'BANK_BRANCH_NOT_FOUND',
  /** These details are already verified */
  BANK_DETAILS_ALREADY_VERIFIED = 'BANK_DETAILS_ALREADY_VERIFIED',
  /** {entry}: district {districtCode} is {name} here but {expected} elsewhere */
  BANK_LIST_DISTRICT_MISMATCH = 'BANK_LIST_DISTRICT_MISMATCH',
  /** {entry}: district {districtCode} is not in the districts file */
  BANK_LIST_DISTRICT_UNKNOWN = 'BANK_LIST_DISTRICT_UNKNOWN',
  /** {file}: {value} appears more than once */
  BANK_LIST_DUPLICATE = 'BANK_LIST_DUPLICATE',
  /** The bank list has no branches */
  BANK_LIST_EMPTY = 'BANK_LIST_EMPTY',
  /** {file}, {entry}: {field} is missing or wrong */
  BANK_LIST_ENTRY_INVALID = 'BANK_LIST_ENTRY_INVALID',
  /** Send the branches file as the "branches" field */
  BANK_LIST_FILE_MISSING = 'BANK_LIST_FILE_MISSING',
  /** The bank list has problems; nothing was changed */
  BANK_LIST_INVALID = 'BANK_LIST_INVALID',
  /** ... and {count} more */
  BANK_LIST_MORE_PROBLEMS = 'BANK_LIST_MORE_PROBLEMS',
  /** {file} must be JSON with a "{key}" list */
  BANK_LIST_UNREADABLE = 'BANK_LIST_UNREADABLE',
  /** An entry with this code already exists */
  CATALOG_CODE_EXISTS = 'CATALOG_CODE_EXISTS',
  /** The entry {code} is no longer in use */
  CATALOG_CODE_RETIRED = 'CATALOG_CODE_RETIRED',
  /** Unknown code {code} */
  CATALOG_CODE_UNKNOWN = 'CATALOG_CODE_UNKNOWN',
  /** No entry {code} */
  CATALOG_ENTRY_NOT_FOUND = 'CATALOG_ENTRY_NOT_FOUND',
  /** An entry with this name already exists */
  CATALOG_NAME_EXISTS = 'CATALOG_NAME_EXISTS',
  /** A referenced code does not exist */
  CATALOG_REFERENCE_UNKNOWN = 'CATALOG_REFERENCE_UNKNOWN',
  /** This changed meanwhile; try again */
  CHANGED_MEANWHILE = 'CHANGED_MEANWHILE',
  /** Details change not found */
  CHANGE_NOT_FOUND = 'CHANGE_NOT_FOUND',
  /** This details change is {status} */
  CHANGE_NOT_PENDING = 'CHANGE_NOT_PENDING',
  /** Someone else must review your own details change */
  CHANGE_OWN_REQUEST = 'CHANGE_OWN_REQUEST',
  /** checkedOn cannot be in the future */
  CHECK_IN_FUTURE = 'CHECK_IN_FUTURE',
  /** This code has expired (or had too many wrong tries). Ask for a new one. */
  CODE_EXPIRED = 'CODE_EXPIRED',
  /** Too many codes for this number or address. Try again in {minutes} minutes. */
  CODE_TOO_MANY = 'CODE_TOO_MANY',
  /** Wait {seconds} seconds before asking for another code */
  CODE_WAIT = 'CODE_WAIT',
  /** That code is not right. {attemptsLeft} tries left. */
  CODE_WRONG = 'CODE_WRONG',
  /** Not possible in the current state */
  CONFLICT = 'CONFLICT',
  /** Remove phone numbers, email addresses and links: WeGro arranges every handover */
  CONTACT_DETAILS_NOT_ALLOWED = 'CONTACT_DETAILS_NOT_ALLOWED',
  /** Standard products are only for crops counted in kg */
  CROP_NOT_IN_KG = 'CROP_NOT_IN_KG',
  /** Database unavailable */
  DATABASE_UNAVAILABLE = 'DATABASE_UNAVAILABLE',
  /** {unpaidDeals} approved deal(s) are waiting for payment */
  DEALS_PENDING = 'DEALS_PENDING',
  /** This deal is already being confirmed */
  DEAL_CONFIRMING = 'DEAL_CONFIRMING',
  /** This deal has payment proofs: review them instead */
  DEAL_PROOFS_TO_REVIEW = 'DEAL_PROOFS_TO_REVIEW',
  /** This payment is already refunded */
  DEAL_PROOF_ALREADY_REFUNDED = 'DEAL_PROOF_ALREADY_REFUNDED',
  /** Only money accepted for a deal that ended unpaid is refunded */
  DEAL_PROOF_NOT_REFUNDABLE = 'DEAL_PROOF_NOT_REFUNDABLE',
  /** The {side} has already confirmed this delivery */
  DELIVERY_ALREADY_CONFIRMED = 'DELIVERY_ALREADY_CONFIRMED',
  /** Only the buyer or the handler confirms delivery */
  DELIVERY_CONFIRM_NOT_ALLOWED = 'DELIVERY_CONFIRM_NOT_ALLOWED',
  /** No photo for this delivery */
  DELIVERY_HAS_NO_PHOTO = 'DELIVERY_HAS_NO_PHOTO',
  /** Stored details do not match the ledger; cannot verify */
  DETAILS_MISMATCH = 'DETAILS_MISMATCH',
  /** Nothing in these details is different from the current ones */
  DETAILS_UNCHANGED = 'DETAILS_UNCHANGED',
  /** This email address is already in use */
  EMAIL_ALREADY_REGISTERED = 'EMAIL_ALREADY_REGISTERED',
  /** There is no email address on this account */
  EMAIL_NOT_SET = 'EMAIL_NOT_SET',
  /** This is already your email address */
  EMAIL_UNCHANGED = 'EMAIL_UNCHANGED',
  /** Only {available} still available */
  EXCEEDS_AVAILABLE = 'EXCEEDS_AVAILABLE',
  /** expiresOn cannot be before intakeDate */
  EXPIRES_BEFORE_INTAKE = 'EXPIRES_BEFORE_INTAKE',
  /** The expiry date cannot be in the past */
  EXPIRY_IN_PAST = 'EXPIRY_IN_PAST',
  /** Fee slabs must have rising caps, a fee each, and no cap on the last */
  FEE_SLABS_INVALID = 'FEE_SLABS_INVALID',
  /** Not allowed */
  FORBIDDEN = 'FORBIDDEN',
  /** The ID check failed */
  ID_CHECK_FAILED = 'ID_CHECK_FAILED',
  /** The ID check flagged this person; review the flags and confirm with acknowledgeFlags */
  ID_CHECK_FLAGS_NOT_ACKNOWLEDGED = 'ID_CHECK_FLAGS_NOT_ACKNOWLEDGED',
  /** Only a verified quality inspector can be assigned to a site */
  INSPECTOR_INVALID = 'INSPECTOR_INVALID',
  /** The amount must be above zero and at most {available}, what is available */
  INSUFFICIENT_BALANCE = 'INSUFFICIENT_BALANCE',
  /** intakeDate cannot be in the future */
  INTAKE_IN_FUTURE = 'INTAKE_IN_FUTURE',
  /** Only an intake waiting for an inspector can be confirmed or rejected */
  INTAKE_NOT_PENDING = 'INTAKE_NOT_PENDING',
  /** Some details are not valid */
  INVALID_DETAILS = 'INVALID_DETAILS',
  /** Some values are missing or not valid (see details.fields) */
  INVALID_INPUT = 'INVALID_INPUT',
  /** The request could not be read */
  INVALID_REQUEST = 'INVALID_REQUEST',
  /** No job named {job} */
  JOB_NOT_FOUND = 'JOB_NOT_FOUND',
  /** {job} is running; try again when it finishes */
  JOB_RUNNING = 'JOB_RUNNING',
  /** A key replacement is already in progress */
  KEY_REPLACEMENT_PENDING = 'KEY_REPLACEMENT_PENDING',
  /** Blockchain transaction failed */
  LEDGER_FAILED = 'LEDGER_FAILED',
  /** The ledger record does not match this person */
  LEDGER_MISMATCH = 'LEDGER_MISMATCH',
  /** Blockchain node unavailable */
  LEDGER_UNAVAILABLE = 'LEDGER_UNAVAILABLE',
  /** Only the seller side or an admin can cancel this listing */
  LISTING_CANCEL_NOT_ALLOWED = 'LISTING_CANCEL_NOT_ALLOWED',
  /** Listing not found */
  LISTING_NOT_FOUND = 'LISTING_NOT_FOUND',
  /** This listing is {status} */
  LISTING_WRONG_STATUS = 'LISTING_WRONG_STATUS',
  /** Lot {highest} still holds crop: the site needs at least {highest} lots */
  LOTS_IN_USE = 'LOTS_IN_USE',
  /** A lot must be a whole number of price units */
  LOT_NOT_WHOLE_PRICE_UNITS = 'LOT_NOT_WHOLE_PRICE_UNITS',
  /** Every lot is {lotSize} kg */
  LOT_SIZE_FIXED = 'LOT_SIZE_FIXED',
  /** {key}: above the maximum {max} */
  MEASUREMENT_ABOVE_MAX = 'MEASUREMENT_ABOVE_MAX',
  /** {key}: below the minimum {min} */
  MEASUREMENT_BELOW_MIN = 'MEASUREMENT_BELOW_MIN',
  /** {key}: must be a number with at most {decimals} decimal places */
  MEASUREMENT_NOT_A_NUMBER = 'MEASUREMENT_NOT_A_NUMBER',
  /** {key}: required */
  MEASUREMENT_REQUIRED = 'MEASUREMENT_REQUIRED',
  /** {key}: not a measurement of this record type */
  MEASUREMENT_UNKNOWN = 'MEASUREMENT_UNKNOWN',
  /** newExpiresOn must be later than the current expiry */
  NEW_EXPIRY_NOT_LATER = 'NEW_EXPIRY_NOT_LATER',
  /** A person with this NID is already registered */
  NID_ALREADY_REGISTERED = 'NID_ALREADY_REGISTERED',
  /** Notification not found */
  NOTIFICATION_NOT_FOUND = 'NOTIFICATION_NOT_FOUND',
  /** Pay into one of the exchange’s balance accounts */
  NOT_A_BALANCE_ACCOUNT = 'NOT_A_BALANCE_ACCOUNT',
  /** Only buyers and sellers have bank details here */
  NOT_A_PAYEE = 'NOT_A_PAYEE',
  /** Only a verified buyer or seller holds money here */
  NOT_A_TRADER = 'NOT_A_TRADER',
  /** Not found */
  NOT_FOUND = 'NOT_FOUND',
  /** Only an operator of the issuing site can do this */
  NOT_ISSUING_SITE_OPERATOR = 'NOT_ISSUING_SITE_OPERATOR',
  /** Only the receipt owner's side can list it */
  NOT_RECEIPT_OWNER = 'NOT_RECEIPT_OWNER',
  /** You do not inspect at the site of this receipt */
  NOT_SITE_INSPECTOR = 'NOT_SITE_INSPECTOR',
  /** You are not assigned to a warehouse site */
  NOT_SITE_OPERATOR = 'NOT_SITE_OPERATOR',
  /** Fresh produce is sold directly, not stored */
  NOT_STORABLE = 'NOT_STORABLE',
  /** No demo account for role {role} yet */
  NO_DEMO_ACCOUNT = 'NO_DEMO_ACCOUNT',
  /** No details waiting */
  NO_DETAILS_WAITING = 'NO_DETAILS_WAITING',
  /** No fingerprint stored */
  NO_FINGERPRINT = 'NO_FINGERPRINT',
  /** No re-check of this receipt waits for an inspector */
  NO_RECHECK_PENDING = 'NO_RECHECK_PENDING',
  /** Add your bank account, and have it verified, to take money out */
  NO_VERIFIED_BANK_ACCOUNT = 'NO_VERIFIED_BANK_ACCOUNT',
  /** Offers are decided by WeGro's admins, or by the seller on their own listing */
  OFFER_DECIDE_NOT_ALLOWED = 'OFFER_DECIDE_NOT_ALLOWED',
  /** Offer not found */
  OFFER_NOT_FOUND = 'OFFER_NOT_FOUND',
  /** This offer is {status} */
  OFFER_WRONG_STATUS = 'OFFER_WRONG_STATUS',
  /** This product has traded: its daily limit now follows its trades */
  OPENING_PRICE_LOCKED = 'OPENING_PRICE_LOCKED',
  /** This bid holds {needed} with the fee; {available} is available */
  ORDER_BALANCE_SHORT = 'ORDER_BALANCE_SHORT',
  /** This would meet your own order at {price}; change the price or cancel that order */
  ORDER_CROSSES_OWN = 'ORDER_CROSSES_OWN',
  /** The order must end between {earliest} and {latest} */
  ORDER_END_INVALID = 'ORDER_END_INVALID',
  /** The least to one buyer must be at most the {quantity} kg offered */
  ORDER_MINIMUM_INVALID = 'ORDER_MINIMUM_INVALID',
  /** Only a verified buyer can bid */
  ORDER_NOT_A_BUYER = 'ORDER_NOT_A_BUYER',
  /** Order not found */
  ORDER_NOT_FOUND = 'ORDER_NOT_FOUND',
  /** This order is {status} */
  ORDER_NOT_OPEN = 'ORDER_NOT_OPEN',
  /** This product takes orders once an admin sets its opening price */
  ORDER_NO_OPENING_PRICE = 'ORDER_NO_OPENING_PRICE',
  /** The price must be a whole number of steps of {tick} */
  ORDER_PRICE_OFF_TICK = 'ORDER_PRICE_OFF_TICK',
  /** Today the price must be from {low} to {high} */
  ORDER_PRICE_OUTSIDE_LIMIT = 'ORDER_PRICE_OUTSIDE_LIMIT',
  /** This product takes no orders now */
  ORDER_PRODUCT_PAUSED = 'ORDER_PRODUCT_PAUSED',
  /** Only {free} kg of this receipt is free to sell */
  ORDER_RECEIPT_SHORT = 'ORDER_RECEIPT_SHORT',
  OWN_LISTING = 'OWN_LISTING',
  /** Only admins manage participants */
  PARTICIPANTS_MANAGED_BY_ADMINS = 'PARTICIPANTS_MANAGED_BY_ADMINS',
  /** Participant not found */
  PARTICIPANT_NOT_FOUND = 'PARTICIPANT_NOT_FOUND',
  /** The registration is not confirmed on the ledger yet */
  PARTICIPANT_UNCONFIRMED = 'PARTICIPANT_UNCONFIRMED',
  /** Change your temporary password first */
  PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED',
  /** New password must differ from the current one */
  PASSWORD_UNCHANGED = 'PASSWORD_UNCHANGED',
  /** This account is already listed */
  PAYMENT_ACCOUNT_EXISTS = 'PAYMENT_ACCOUNT_EXISTS',
  /** Payment account not found */
  PAYMENT_ACCOUNT_NOT_FOUND = 'PAYMENT_ACCOUNT_NOT_FOUND',
  /** The payment deadline for this deal has passed */
  PAYMENT_OVERDUE = 'PAYMENT_OVERDUE',
  /** This payment reference was already used */
  PAYMENT_REF_ALREADY_USED = 'PAYMENT_REF_ALREADY_USED',
  /** A payment reference must be 1-128 characters */
  PAYMENT_REF_INVALID = 'PAYMENT_REF_INVALID',
  /** Pay-in not found */
  PAY_IN_NOT_FOUND = 'PAY_IN_NOT_FOUND',
  /** This pay-in is {status} */
  PAY_IN_WRONG_STATUS = 'PAY_IN_WRONG_STATUS',
  /** This phone number is already registered */
  PHONE_ALREADY_REGISTERED = 'PHONE_ALREADY_REGISTERED',
  /** Enter a Bangladeshi mobile number */
  PHONE_INVALID = 'PHONE_INVALID',
  /** Confirm the new number with the code sent to it */
  PHONE_NOT_CONFIRMED = 'PHONE_NOT_CONFIRMED',
  /** This is already your number */
  PHONE_UNCHANGED = 'PHONE_UNCHANGED',
  /** The image file is damaged */
  PHOTO_DAMAGED = 'PHOTO_DAMAGED',
  /** Send the photo as the "file" field */
  PHOTO_FIELD_MISSING = 'PHOTO_FIELD_MISSING',
  /** The photo file is missing */
  PHOTO_FILE_MISSING = 'PHOTO_FILE_MISSING',
  /** Photo not found */
  PHOTO_NOT_FOUND = 'PHOTO_NOT_FOUND',
  /** The photo must be one you uploaded */
  PHOTO_NOT_YOURS = 'PHOTO_NOT_YOURS',
  /** A photo must be 1 byte to {maxMb} MB */
  PHOTO_SIZE = 'PHOTO_SIZE',
  /** Photos must be JPEG, PNG or WebP */
  PHOTO_TYPE = 'PHOTO_TYPE',
  /** Prices must be per a unit of the same kind as the crop */
  PRICE_UNIT_KIND_MISMATCH = 'PRICE_UNIT_KIND_MISMATCH',
  /** Product {product} is not of crop {produce} */
  PRODUCT_CROP_MISMATCH = 'PRODUCT_CROP_MISMATCH',
  /** Product {product} is not kept at your site */
  PRODUCT_NOT_AT_SITE = 'PRODUCT_NOT_AT_SITE',
  /** Product not found */
  PRODUCT_NOT_FOUND = 'PRODUCT_NOT_FOUND',
  /** This proof is already {status} */
  PROOF_ALREADY_DECIDED = 'PROOF_ALREADY_DECIDED',
  /** The amount must be above zero and at most {remaining}, what is left to pay */
  PROOF_AMOUNT_INVALID = 'PROOF_AMOUNT_INVALID',
  /** Choose the bank the money was paid from */
  PROOF_BANK_REQUIRED = 'PROOF_BANK_REQUIRED',
  /** The transfer date cannot be in the future */
  PROOF_DATE_FUTURE = 'PROOF_DATE_FUTURE',
  /** The file no longer matches the one that was sent, so it is not shown */
  PROOF_FILE_ALTERED = 'PROOF_FILE_ALTERED',
  /** Attach 1 to {max} files */
  PROOF_FILE_COUNT = 'PROOF_FILE_COUNT',
  /** The file is missing */
  PROOF_FILE_MISSING = 'PROOF_FILE_MISSING',
  /** Each file must be 1 byte to {maxMb} MB */
  PROOF_FILE_SIZE = 'PROOF_FILE_SIZE',
  /** Proofs must be photos (JPEG, PNG, WebP) or PDFs */
  PROOF_FILE_TYPE = 'PROOF_FILE_TYPE',
  /** Payment proof not found */
  PROOF_NOT_FOUND = 'PROOF_NOT_FOUND',
  /** A quality measure is limited more than once */
  QUALITY_LIMIT_REPEATED = 'QUALITY_LIMIT_REPEATED',
  /** The quantity must be a multiple of {unit} kg */
  QUANTITY_NOT_WHOLE_UNITS = 'QUANTITY_NOT_WHOLE_UNITS',
  /** A reading of {measure} is needed */
  READING_MISSING = 'READING_MISSING',
  /** Product {product} has no limit for {measure} */
  READING_NOT_LIMITED = 'READING_NOT_LIMITED',
  /** {measure} is {value}, above this product's limit of {max} */
  READING_OVER_LIMIT = 'READING_OVER_LIMIT',
  /** {measure} is read more than once */
  READING_REPEATED = 'READING_REPEATED',
  /** Saved on the ledger, but the database copy could not be updated yet; it will be retried automatically. Do not repeat the action. */
  READ_MODEL_UPDATE_FAILED = 'READ_MODEL_UPDATE_FAILED',
  /** This receipt has expired; the site must re-check and extend it first */
  RECEIPT_EXPIRED = 'RECEIPT_EXPIRED',
  /** Receipt not found */
  RECEIPT_NOT_FOUND = 'RECEIPT_NOT_FOUND',
  /** Only an issued receipt can be used for this; this one is {status} */
  RECEIPT_NOT_ISSUED = 'RECEIPT_NOT_ISSUED',
  /** This receipt is {status} */
  RECEIPT_WRONG_STATUS = 'RECEIPT_WRONG_STATUS',
  /** A re-check of this receipt already waits for an inspector */
  RECHECK_PENDING = 'RECHECK_PENDING',
  /** Give one balance for each balance account in use, and only those */
  RECONCILIATION_ACCOUNTS_MISMATCH = 'RECONCILIATION_ACCOUNTS_MISMATCH',
  /** Reconciliation not found */
  RECONCILIATION_NOT_FOUND = 'RECONCILIATION_NOT_FOUND',
  /** Record not found */
  RECORD_NOT_FOUND = 'RECORD_NOT_FOUND',
  /** Your registration is still being confirmed. Try again shortly. */
  REGISTRATION_CONFIRMING = 'REGISTRATION_CONFIRMING',
  /** Only admins register non-staff participants */
  REGISTRATION_NOT_ALLOWED = 'REGISTRATION_NOT_ALLOWED',
  /** Saved, but the ledger has not confirmed the registration yet. It will be confirmed automatically, or use sync. */
  REGISTRATION_UNCONFIRMED = 'REGISTRATION_UNCONFIRMED',
  /** This person is verified: revoke their access instead */
  REJECT_VERIFIED = 'REJECT_VERIFIED',
  /** This request is already cancelled */
  REQUEST_ALREADY_CANCELLED = 'REQUEST_ALREADY_CANCELLED',
  /** Request not found */
  REQUEST_NOT_FOUND = 'REQUEST_NOT_FOUND',
  /** The request or file is too large */
  REQUEST_TOO_LARGE = 'REQUEST_TOO_LARGE',
  /** Write a note saying why when the reason is other */
  REVOCATION_NOTE_REQUIRED = 'REVOCATION_NOTE_REQUIRED',
  /** Your role cannot do this */
  ROLE_NOT_ALLOWED = 'ROLE_NOT_ALLOWED',
  /** A second Accounts person approves what one recorded */
  SAME_ACCOUNTS_PERSON = 'SAME_ACCOUNTS_PERSON',
  /** Details must be verified by someone other than who entered them */
  SAME_PERSON = 'SAME_PERSON',
  /** No verified seller matches: receipts go only to verified sellers */
  SELLER_NOT_FOUND = 'SELLER_NOT_FOUND',
  /** Something went wrong */
  SERVER_ERROR = 'SERVER_ERROR',
  /** A service the platform needs is unavailable */
  SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',
  /** Session is no longer valid */
  SESSION_ENDED = 'SESSION_ENDED',
  /** Session expired. Please sign in again. */
  SESSION_EXPIRED = 'SESSION_EXPIRED',
  /** Sign in required */
  SIGN_IN_REQUIRED = 'SIGN_IN_REQUIRED',
  /** This site is closed: it takes no new goods or operators */
  SITE_CLOSED = 'SITE_CLOSED',
  /** A site with this name already exists */
  SITE_NAME_EXISTS = 'SITE_NAME_EXISTS',
  /** Site not found */
  SITE_NOT_FOUND = 'SITE_NOT_FOUND',
  /** Only the super admin manages staff */
  STAFF_MANAGED_BY_SUPER_ADMIN = 'STAFF_MANAGED_BY_SUPER_ADMIN',
  /** Only the super admin registers staff */
  STAFF_REGISTERED_BY_SUPER_ADMIN = 'STAFF_REGISTERED_BY_SUPER_ADMIN',
  /** Sweep not found */
  SWEEP_NOT_FOUND = 'SWEEP_NOT_FOUND',
  /** A sweep is already running */
  SWEEP_RUNNING = 'SWEEP_RUNNING',
  /** Too many requests; wait a moment */
  TOO_MANY_REQUESTS = 'TOO_MANY_REQUESTS',
  /** Trade not found */
  TRADE_NOT_FOUND = 'TRADE_NOT_FOUND',
  /** Unit {unit} is used by active entries: {entries} */
  UNIT_IN_USE = 'UNIT_IN_USE',
  /** Unknown record type */
  UNKNOWN_RECORD_TYPE = 'UNKNOWN_RECORD_TYPE',
  /** This kind of content is not accepted */
  UNSUPPORTED_MEDIA_TYPE = 'UNSUPPORTED_MEDIA_TYPE',
  /** validUntil cannot be in the past */
  VALID_UNTIL_IN_PAST = 'VALID_UNTIL_IN_PAST',
  /** The site has room for only {freeKg} kg more */
  WAREHOUSE_FULL = 'WAREHOUSE_FULL',
  /** Only a verified warehouse operator can be assigned */
  WAREHOUSE_OPERATOR_INVALID = 'WAREHOUSE_OPERATOR_INVALID',
  /** Withdrawal not found */
  WITHDRAWAL_NOT_FOUND = 'WITHDRAWAL_NOT_FOUND',
  /** This withdrawal is {status} */
  WITHDRAWAL_WRONG_STATUS = 'WITHDRAWAL_WRONG_STATUS',
  /** Current password is incorrect */
  WRONG_CURRENT_PASSWORD = 'WRONG_CURRENT_PASSWORD',
}
