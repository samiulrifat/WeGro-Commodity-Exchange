/** What a surveillance alert was raised for: one rule each. */
export enum AlertRule {
  /** A trade far from the product's recent average price. */
  PRICE_FAR = 'price-far',
  /** Two accounts that keep trading with each other. */
  PAIR_TRADING = 'pair-trading',
  /** A product's price moved a lot within a short time. */
  PRICE_MOVE = 'price-move',
  /** One account holding most of a product's receipts, bids or asks. */
  HOLDING = 'holding',
}

export enum AlertStatus {
  /** Waiting for an auditor to review it. */
  OPEN = 'open',
  /** Reviewed: closed with an outcome and a note. */
  CLOSED = 'closed',
}

/** What the auditor found when closing an alert. */
export enum AlertOutcome {
  /** Looked into: nothing wrong. */
  NO_ISSUE = 'no-issue',
  /** Passed on to be acted on. */
  REFERRED = 'referred',
}

/** What a holding alert measures: a product's kg in receipts, or one side of its book. */
export enum HoldingMeasure {
  RECEIPTS = 'receipts',
  BIDS = 'bids',
  ASKS = 'asks',
}

/** What a price-far trade was compared with. */
export enum PriceBasis {
  /** The average price, by kg, of the product's trades in the window. */
  AVERAGE = 'average',
  /** No trade in the window: the last trade's price before it. */
  LAST = 'last',
  /** No trade at all before it: the opening price an admin set. */
  OPENING = 'opening',
}
