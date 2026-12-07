import { poishaToTaka } from '../../blockchain/utils/money';
import type { AlertFigures } from './entities/surveillance-alert.entity';
import type { SurveillanceSettings } from './entities/surveillance-settings.entity';
import { AlertRule, HoldingMeasure, PriceBasis } from './surveillance.enums';

/**
 * The four rules as plain sums, each explainable in one sentence. The
 * watchers fetch the numbers; these decide whether they are worth a look.
 * Prices are in poisha; a threshold is passed only when it is exceeded.
 */

/** What a rule found: enough to raise or add to an alert. */
export interface Finding {
  rule: AlertRule;
  subjectKey: string;
  productCode: string | null;
  accountId: string | null;
  otherAccountId: string | null;
  figures: AlertFigures;
}

/** The trade being checked, as the rules need it. */
export interface CheckedTrade {
  id: number;
  productCode: string;
  buyerId: string;
  sellerId: string;
  price: bigint;
  quantity: number;
  tradedAt: Date;
}

/** `part` as a percentage of `whole`, to two places, rounded down: "6.66". */
export function percentOf(part: bigint, whole: bigint): string {
  return poishaToTaka((part * 10_000n) / whole);
}

/** Basis points as a percentage: 500 -> "5.00". */
export const bpsPercent = (bps: number): string => poishaToTaka(BigInt(bps));

/** Whether `part` is more than `bps` of `whole`. */
const over = (part: bigint, whole: bigint, bps: number): boolean =>
  part * 10_000n > BigInt(bps) * whole;

/**
 * A trade far from the recent price: more than the threshold away from
 * what it is compared with (the window's average, else the last price,
 * else the opening price).
 */
export function priceFar(
  t: CheckedTrade,
  reference: { price: bigint; basis: PriceBasis } | null,
  s: SurveillanceSettings,
): Finding | null {
  if (!reference || reference.price <= 0n) return null;
  const gap =
    t.price > reference.price
      ? t.price - reference.price
      : reference.price - t.price;
  if (!over(gap, reference.price, s.priceFarBps)) return null;
  return {
    rule: AlertRule.PRICE_FAR,
    subjectKey: `product:${t.productCode}`,
    productCode: t.productCode,
    accountId: null,
    otherAccountId: null,
    figures: {
      price: poishaToTaka(t.price),
      reference: poishaToTaka(reference.price),
      basis: reference.basis,
      percent: percentOf(gap, reference.price),
      limit: bpsPercent(s.priceFarBps),
      hours: s.priceFarHours,
      quantity: t.quantity,
    },
  };
}

/**
 * A sudden move: the trade's price more than the threshold above the
 * lowest, or below the highest, price traded in the minutes before it.
 * When both, the bigger move.
 */
export function priceMove(
  t: CheckedTrade,
  window: { low: bigint; high: bigint } | null,
  s: SurveillanceSettings,
): Finding | null {
  if (!window || window.low <= 0n) return null;
  const rise = t.price > window.low ? t.price - window.low : 0n;
  const fall = window.high > t.price ? window.high - t.price : 0n;
  // rise / low against fall / high, without dividing.
  const up = rise * window.high >= fall * window.low;
  const [moved, from] = up ? [rise, window.low] : [fall, window.high];
  if (!over(moved, from, s.moveBps)) return null;
  return {
    rule: AlertRule.PRICE_MOVE,
    subjectKey: `product:${t.productCode}`,
    productCode: t.productCode,
    accountId: null,
    otherAccountId: null,
    figures: {
      price: poishaToTaka(t.price),
      reference: poishaToTaka(from),
      direction: up ? 'up' : 'down',
      percent: percentOf(moved, from),
      limit: bpsPercent(s.moveBps),
      minutes: s.moveMinutes,
      quantity: t.quantity,
    },
  };
}

/** The pair a trade is between, in a fixed order whoever bought. */
export function pairOf(t: CheckedTrade): [string, string] {
  return t.buyerId < t.sellerId
    ? [t.buyerId, t.sellerId]
    : [t.sellerId, t.buyerId];
}

/**
 * Two accounts that keep trading with each other: at least the threshold
 * of trades between them, either way round, within the days before this
 * one (counted afresh after an auditor closed the last alert on them).
 */
export function pairTrading(
  t: CheckedTrade,
  between: { trades: number; quantity: number },
  s: SurveillanceSettings,
): Finding | null {
  if (between.trades < s.pairTrades) return null;
  const [a, b] = pairOf(t);
  return {
    rule: AlertRule.PAIR_TRADING,
    subjectKey: `pair:${a}:${b}`,
    productCode: null,
    accountId: a,
    otherAccountId: b,
    figures: {
      trades: between.trades,
      limitTrades: s.pairTrades,
      days: s.pairDays,
      quantity: between.quantity,
    },
  };
}

/** One account's kg of a product in one measure. */
export interface Holding {
  measure: HoldingMeasure;
  productCode: string;
  accountId: string;
  held: number;
}

/**
 * One account holding most of a product: more than the threshold of all
 * its kg in receipts, bids or asks, once there are enough kg there for it
 * to matter.
 */
export function holdings(
  rows: readonly Holding[],
  s: SurveillanceSettings,
): Finding[] {
  const totals = new Map<string, number>();
  const key = (h: Holding) => `${h.measure}:${h.productCode}`;
  for (const h of rows) totals.set(key(h), (totals.get(key(h)) ?? 0) + h.held);
  return rows.flatMap((h) => {
    const total = totals.get(key(h))!;
    if (
      total === 0 ||
      total < s.holdingMinKg ||
      !over(BigInt(h.held), BigInt(total), s.holdingBps)
    ) {
      return [];
    }
    return [
      {
        rule: AlertRule.HOLDING,
        subjectKey: `holding:${h.measure}:${h.productCode}:${h.accountId}`,
        productCode: h.productCode,
        accountId: h.accountId,
        otherAccountId: null,
        figures: {
          measure: h.measure,
          held: h.held,
          total,
          percent: percentOf(BigInt(h.held), BigInt(total)),
          limit: bpsPercent(s.holdingBps),
        },
      },
    ];
  });
}

/** The average price by kg, to the nearest poisha (half up). */
export function averagePrice(value: bigint, kg: bigint): bigint {
  return (value * 2n + kg) / (kg * 2n);
}
