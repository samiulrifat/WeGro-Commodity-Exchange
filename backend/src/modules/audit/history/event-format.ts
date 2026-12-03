import { isAddress } from 'ethers';
import { bytes32ToCode, bytes32ToUuid } from '../../../blockchain/utils/ids';
import { poishaToTaka } from '../../../blockchain/utils/money';
import { ROLE_BY_CHAIN_ID, STATUS_BY_CHAIN } from '../../users/roles';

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
  // WarehouseReceipt
  SiteRegistered: 'Warehouse site registered',
  SiteUpdated: 'Warehouse site details changed',
  SiteClosedSet: 'Warehouse site closed or reopened',
  OperatorAssigned: 'Warehouse operator assigned',
  InspectorAssigned: 'Quality inspector assigned or taken off',
  IntakeRecorded: 'Intake recorded, awaiting inspection',
  IntakeConfirmed: 'Intake confirmed by the inspector',
  IntakeRejected: 'Intake rejected by the inspector',
  ProductRegistrySet: 'Product registry linked',
  ReceiptIssued: 'Warehouse receipt issued',
  ReceiptTransferred: 'Receipt transferred',
  ExpiryExtended: 'Storage term extended after re-check',
  RecheckRecorded: 'Re-check recorded, awaiting inspection',
  RecheckRejected: 'Re-check rejected by the inspector',
  ReceiptListed: 'Receipt listing changed',
  ReceiptSplit: 'Receipt split for a buyer',
  PartTransferred: 'Part of the receipt moved to a new holder',
  ReceiptCollected: 'Goods collected from the warehouse',
  UnitsLocked: 'Kilograms held for a sell order',
  UnitsUnlocked: 'Kilograms released from a sell order',
  // ProductRegistry
  ProductRegistered: 'Product registered',
  ProductTermsSet: 'Product terms set',
  // CashLedger
  DepositRecorded: 'Pay-in recorded, awaiting a second Accounts person',
  DepositApproved: 'Pay-in approved: balance credited',
  DepositRejected: 'Pay-in rejected',
  WithdrawalRequested: 'Withdrawal asked for: amount locked',
  WithdrawalCancelled: 'Withdrawal cancelled by the trader',
  WithdrawalRefused: 'Withdrawal refused by Accounts',
  PayoutRecorded: 'Payout recorded, awaiting a second Accounts person',
  PayoutReturned: 'Payout sent back to be paid again',
  PayoutConfirmed: 'Payout confirmed: money left the balance',
  FundsLocked: 'Money held for a buy order',
  FundsUnlocked: 'Money released from a buy order',
  TradePaid: 'Paid for a trade',
  TradeCredited: 'Credited for a trade',
  FeesEarned: 'Trading fees earned',
  // OrderBook
  OrderPlaced: 'Order placed',
  OrderCancelled: 'Order cancelled: what was left released',
  OrderExpired: 'Order ended at its end date: what was left released',
  OpeningPriceSet: 'Opening price set',
  OrderFilled: 'Order filled: anything not needed released',
  OrderStopped: 'Order stopped: what was left released',
  Traded: 'Trade made',
  MatchingPaused: 'Matching paused at the limit, to carry on',
  MaxMatchesSet: 'Matches per transaction changed',
  // TradeLedger
  ListingCreated: 'Listed for sale',
  ExternalListingCreated: 'Listed by an outside seller',
  ListingApproved: 'Listing approved',
  ListingRejected: 'Listing turned down',
  SellerPaid: 'Seller paid',
  FeeSlabsSet: 'Platform fees changed',
  ListingCancelled: 'Listing cancelled',
  ListingSoldOut: 'Listing sold out',
  OfferMade: 'Offer made',
  OfferWithdrawn: 'Offer withdrawn',
  OfferRejected: 'Offer rejected',
  OfferApproved: 'Offer approved: deal made',
  DealCancelled: 'Deal cancelled',
  DealExpired: 'Deal expired unpaid',
  DealPaused: 'Payment proof received; deal clock stopped',
  DealResumed: 'Deal clock running again',
  DealTtlUpdated: 'Deal payment time limit changed',
  BuyerPaymentConfirmed: 'Buyer payment confirmed',
  DeliveryConfirmed: 'Delivery confirmed',
  DealDelivered: 'Deal delivered',
  RequestPosted: 'Buyer request posted',
  RequestCancelled: 'Buyer request cancelled',
};

/** Expiries run by the platform's own jobs: shown as done by the system. */
export const SYSTEM_EVENTS: ReadonlySet<string> = new Set(['DealExpired']);

/** Amounts in poisha, shown as taka. */
const MONEY = new Set([
  'amount',
  'price',
  'locked',
  'refund',
  'total',
  'buyerFee',
  'sellerFee',
  'fromLocked',
  'fromAvailable',
  'unitPrice',
  'askingUnitPrice',
  'maxUnitPrice',
]);
/** Ledger seconds, shown as ISO times. */
const TIMES = new Set([
  'expiresAt',
  'paymentDueAt',
  'newExpiresAt',
  'validUntil',
]);
/** Short readable codes kept as bytes32. */
const CODES = new Set(['produceCode']);
/** Participant ids: their names are looked up. */
export const PARTY_KEYS: ReadonlySet<string> = new Set([
  'participantId',
  'buyerId',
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
  'collectedBy',
  'setBy',
]);

/** OrderBook's enums, in the contract's order. */
const ORDER_BOOK_NAMES: Record<string, readonly string[]> = {
  side: ['bid', 'ask'],
  reason: ['short_of_money', 'owner_not_verified'],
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
