import type { OrdersHistoryApiArg } from '@/api/generated/orders';

export type PriceRange = NonNullable<OrdersHistoryApiArg['range']>;

/** The history's range buttons, shortest first; 3 months to start. */
export const PRICE_RANGES: readonly PriceRange[] = ['1m', '3m', '1y', 'all'];
export const FIRST_RANGE: PriceRange = '3m';

/** The public pages refresh their prices this often. */
export const REFRESH_MS = 30_000;

/** A round step near `span / parts`: 1, 2, 2.5 or 5 times a power of ten. */
export function niceStep(span: number, parts = 3): number {
  const raw = span / parts;
  const power = 10 ** Math.floor(Math.log10(raw));
  // Within a hair counts: 0.6 / 3 is 0.20000000000000004 in floating point.
  const m = [1, 2, 2.5, 5, 10].find((x) => x * power >= raw * (1 - 1e-9))!;
  return m * power;
}

/**
 * The price axis for these prices: round ticks from just below the lowest
 * to just above the highest. A single price gets a band 5% either side,
 * so its line sits in the middle rather than on the edge.
 */
export function priceAxis(prices: readonly number[]): {
  lo: number;
  hi: number;
  ticks: number[];
} {
  let lo = Math.min(...prices);
  let hi = Math.max(...prices);
  if (!(hi > lo)) {
    const pad = Math.max(0.01, Math.abs(lo) * 0.05);
    lo -= pad;
    hi += pad;
  }
  const step = niceStep(hi - lo);
  const first = Math.floor(lo / step + 1e-9) * step;
  const last = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  // Rounded so 0.1 + 0.2 never shows as 0.30000000000000004.
  for (let v = first; v <= last + step / 2; v += step)
    ticks.push(Math.round(v * 100) / 100);
  return { lo: ticks[0]!, hi: ticks.at(-1)!, ticks };
}

/**
 * Which days get a date under the chart: the latest, then every `every`
 * back, so labels `width` apart never touch in bands `band` wide.
 */
export function labelEvery(band: number, width: number): number {
  return Math.max(1, Math.ceil(width / band));
}
