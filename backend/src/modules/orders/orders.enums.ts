/** Which side of the book: a bid buys, an ask sells. */
export enum OrderSide {
  BID = 'bid',
  ASK = 'ask',
}

/** The ledger's Side enum, in its order. */
export const CHAIN_SIDE: Record<OrderSide, number> = {
  [OrderSide.BID]: 0,
  [OrderSide.ASK]: 1,
};

/**
 * An order's state. `submitted` is ours alone: saved before the ledger took
 * it, never shown; the rest mirror the ledger.
 */
export enum OrderStatus {
  SUBMITTED = 'submitted',
  OPEN = 'open',
  FILLED = 'filled',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
  STOPPED = 'stopped',
}

/** Why the order book stopped an order (the ledger's StopReason, in order). */
export enum StopReason {
  OWNER_NOT_VERIFIED = 'owner_not_verified',
}

export const STOP_REASONS: readonly StopReason[] = [
  StopReason.OWNER_NOT_VERIFIED,
];

/**
 * A trade's payment, as the ledger keeps it: the buyer pays WeGro within the
 * payment period; once Accounts confirms it, the crop is theirs. Unpaid past
 * the deadline, it goes back to the seller.
 */
export enum TradeStatus {
  AWAITING_PAYMENT = 'awaiting_payment',
  PAID = 'paid',
  EXPIRED = 'expired',
}

/** Days a buyer has to pay for a trade (the ledger's PAYMENT_PERIOD). */
export const PAYMENT_DAYS = 5;

/** Orders come in whole warehouse units. */
export const ORDER_UNIT_KG = 100;
/** The furthest ahead an order may end: today and the 29 days after. */
export const ORDER_MAX_DAYS = 29;

/** How far back a product's daily price history goes. */
export enum PriceRange {
  ONE_MONTH = '1m',
  THREE_MONTHS = '3m',
  ONE_YEAR = '1y',
  ALL = 'all',
}

/** Days each range covers, today included; ALL has no start. */
export const RANGE_DAYS: Record<PriceRange, number | null> = {
  [PriceRange.ONE_MONTH]: 30,
  [PriceRange.THREE_MONTHS]: 90,
  [PriceRange.ONE_YEAR]: 365,
  [PriceRange.ALL]: null,
};
