import { isAddress } from 'ethers';
import { bytes32ToCode, bytes32ToUuid } from '../../../blockchain/utils/ids';
import { poishaToTaka } from '../../../blockchain/utils/money';
import { ROLE_BY_CHAIN_ID, STATUS_BY_CHAIN } from '../../users/roles';
import { PURPOSE_ORDER } from '../../warehouse/warehouse.enums';

/** A plain-language line for each ledger event. */
const TITLES: Readonly<Record<string, string>> = {
  // AccessRegistry
  ParticipantRegistered: 'Participant registered',
  ParticipantSelfRegistered: 'Signed up themselves',
  ParticipantExtraRole: 'Chose a further role',
  ParticipantStatusChanged: 'Participant status changed',
  ParticipantDetailsUpdated: 'Participant details updated',
  ParticipantAccountChanged: 'Participant key replaced',
  RoleGranted: 'Role granted',
  RoleRevoked: 'Role revoked',
  RoleAdminChanged: 'Role administrator changed',
  LinkedContractSet: 'Linked contract changed',
  LenderDeskSet: 'Lender desk linked',
  // WarehouseReceipt
  SiteRegistered: 'Warehouse site registered',
  SiteUpdated: 'Warehouse site details changed',
  SiteClosedSet: 'Warehouse site closed or reopened',
  OperatorAssigned: 'Warehouse operator assigned',
  InspectorAssigned: 'Quality inspector assigned or taken off',
  QualityCheckIssued: 'Quality certificate issued by the inspector',
  QualityCheckWithdrawn: 'Quality certificate withdrawn by the inspector',
  QualityCheckUsed: 'Crop taken in against the quality certificate',
  ProductRegistrySet: 'Product registry linked',
  ReceiptIssued: 'Warehouse receipt issued',
  ReceiptTransferred: 'Receipt transferred',
  ExpiryExtended: 'Storage term extended after re-check',
  RecheckRecorded: 'Re-check recorded, awaiting inspection',
  RecheckRejected: 'Re-check rejected by the inspector',
  PartTransferred: 'Part of the receipt moved to a new holder',
  PurposeChosen: 'Holder chose what the crop is for',
  UnitsLocked: 'Kilograms held for a sell order',
  UnitsUnlocked: 'Kilograms released from a sell order',
  ReleaseRequested: 'Collection asked for: kilograms set aside',
  HandoverRecorded: 'Hand-over recorded by the operator',
  ReleaseDisputed: 'Collection disputed, awaiting an admin',
  ReleaseClosed: 'Collected: kilograms left the receipt',
  ReleaseCancelled: 'Collection cancelled: kilograms free again',
  // ProductRegistry
  ProductRegistered: 'Product registered',
  ProductTermsSet: 'Product terms set',
  // OrderBook
  OrderPlaced: 'Order placed',
  OrderCancelled: 'Order cancelled: what was left released',
  OrderExpired: 'Order ended at its end date: what was left released',
  OpeningPriceSet: 'Opening price set',
  OrderFilled: 'Order filled: anything not needed released',
  OrderStopped: 'Order stopped: what was left released',
  Traded: 'Trade made: waiting for the buyer’s payment',
  TradePaid: 'Payment confirmed by Accounts: the crop is the buyer’s',
  TradeExpired: 'Unpaid by the deadline: the crop went back to the seller',
  TradeClockPaused: 'Payment clock paused while a payment is reviewed',
  TradeClockResumed: 'Payment clock restarted',
  MatchingPaused: 'Matching paused at the limit, to carry on',
  MaxMatchesSet: 'Matches per transaction changed',
  SellerPaid: 'Seller paid out by Accounts',
  CommissionRateSet: 'Commission rate changed',
  CommissionRatesSet: 'Loan book linked to the commission rate',
  // LoanBook
  LenderAdded: 'Lender added',
  LenderUpdated: 'Lender details changed',
  LenderActiveSet: 'Lender taken off or back on for new loans',
  LenderStaffSet: 'Staff member placed at a lender',
  LoanApplied: 'Seller applied for a loan: the receipt is held for it',
  LoanWithdrawn: 'Seller withdrew the application: the receipt is free',
  LoanDeclined: 'Lender declined the application: the receipt is free',
  LoanApproved: 'Lender approved the loan',
  LoanRecorded: 'Operations recorded the application and sent it to CRM',
  LoanRecommended: 'CRM recommended the loan’s terms',
  LoanTermsAccepted: 'Seller accepted the lower amount',
  LoanSentBack: 'Accounts sent the terms back to CRM',
  LoanDisbursed: 'Accounts paid the loan out: it runs',
  LoanRepaid: 'Lender marked the loan repaid: the crop is For Sale again',
  LoanDefaulted: 'Not repaid by the due date: the lender took the receipt',
  SettlementOffered: 'Output offered terms to settle a loan with crop',
  SettlementCountered: 'Seller asked a higher price',
  SettlementAgreed: 'Settlement terms agreed',
  SettlementRejected: 'Seller turned the terms down: the receipt is theirs again',
  LoanSettled: 'Output confirmed: WeGro took crop to settle a loan',
  SettlementCommission: 'WeGro’s commission on the crop taken, and what was over',
  SettlementReturned: 'Loan Settlement receipt returned to the seller',
  SettlementPaidOut: 'Accounts paid the seller what was over from a settlement',
};

/** Expiries run by the platform's own jobs: shown as done by the system. */
export const SYSTEM_EVENTS: ReadonlySet<string> = new Set([
  'OrderExpired',
  'TradeExpired',
]);

/** Amounts in poisha, shown as taka. */
const MONEY = new Set([
  'price',
  'total',
  'amount',
  'owed',
  'pricePerKg',
  'stillOwed',
]);
/** Ledger seconds, shown as ISO times. */
const TIMES = new Set(['expiresAt', 'newExpiresAt', 'dueAt']);
/** Short readable codes kept as bytes32. */
const CODES = new Set(['produceCode']);
/** Participant ids: their names are looked up. */
export const PARTY_KEYS: ReadonlySet<string> = new Set([
  'participantId',
  'operatorId',
  'inspectorId',
  'owner',
  'buyer',
  'seller',
  'from',
  'to',
  'approvedBy',
  'confirmedBy',
  'issuedBy',
  'extendedBy',
  'holder',
  'raisedBy',
  'by',
  'setBy',
  'pausedBy',
  'resumedBy',
  'borrower',
]);

/** OrderBook's enums, in the contract's order. */
const ORDER_BOOK_NAMES: Record<string, readonly string[]> = {
  side: ['bid', 'ask'],
  reason: ['owner_not_verified'],
};

const ZERO = `0x${'0'.repeat(64)}`;
const BYTES32 = /^0x[0-9a-f]{64}$/i;
const UUID_SHAPED = /^0x0{32}[0-9a-f]{32}$/i;

export const hasTitle = (eventName: string) => eventName in TITLES;

export const titleOf = (eventName: string) =>
  TITLES[eventName] ?? eventName.replace(/([a-z])([A-Z])/g, '$1 $2');

/**
 * An event's arguments made readable: money in taka, times as ISO, codes as
 * text, statuses by name, uuid-shaped ids as uuids. Hashes and
 * everything else stay as on the ledger.
 */
export function readableArgs(
  contract: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => [
      key,
      readable(contract, key, value),
    ]),
  );
}

function readable(contract: string, key: string, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => readable(contract, key, v));
  if (typeof value !== 'string') return value;
  if (MONEY.has(key) && /^\d+$/.test(value)) return poishaToTaka(BigInt(value));
  if (TIMES.has(key) && /^\d+$/.test(value)) {
    return value === '0' ? null : new Date(Number(value) * 1000).toISOString();
  }
  if (
    contract === 'AccessRegistry' &&
    (key === 'newStatus' || key === 'previousStatus')
  ) {
    return STATUS_BY_CHAIN[Number(value)] ?? 'none';
  }
  if (contract === 'WarehouseReceipt' && key === 'purpose') {
    return PURPOSE_ORDER[Number(value)] ?? value;
  }
  if (contract === 'OrderBook' && key in ORDER_BOOK_NAMES) {
    return ORDER_BOOK_NAMES[key][Number(value)] ?? value;
  }
  if (key === 'role') return ROLE_BY_CHAIN_ID.get(value) ?? value;
  if (!BYTES32.test(value)) return value;
  if (value === ZERO) return null;
  if (CODES.has(key)) return safe(() => bytes32ToCode(value)) ?? value;
  if (UUID_SHAPED.test(value)) return safe(() => bytes32ToUuid(value)) ?? value;
  // Short readable codes stay codes; anything else is a hash.
  return (
    safe(() => {
      const code = bytes32ToCode(value);
      return /^[A-Z0-9_-]+$/.test(code) ? code : null;
    }) ?? value
  );
}

/** Addresses in the arguments (actors), for resolving to participants. */
export function addressesIn(args: Record<string, unknown>): string[] {
  return Object.values(args).filter(
    (v): v is string => typeof v === 'string' && isAddress(v),
  );
}

function safe<T>(f: () => T): T | null {
  try {
    return f();
  } catch {
    return null;
  }
}
