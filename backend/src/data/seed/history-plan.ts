/**
 * The sample market's past, planned before any of it is entered: for each
 * day, which products trade, at what prices, how much and when. Pure and
 * deterministic (a seeded random), so tests can check it without a chain.
 *
 * Prices wander from the opening price a little each day, never past the
 * day's limit around the previous day's last price, always on the tick.
 * Fridays (the weekend) have no trading. Once, eight days before today,
 * maize jumps within an hour: the kind of move the surveillance rules flag.
 */

export interface HistoryProduct {
  code: string;
  /** Poisha a kg. */
  open: bigint;
  tick: bigint;
  /** The day's limit either side of the previous close, in basis points. */
  limitBps: number;
  /** How far the close usually moves in a day, in basis points. */
  swingBps: number;
  /** A slow trend over the whole period, basis points a day (may be negative). */
  driftBps: number;
  /** Trades on an ordinary day: up to this many. */
  busiest: number;
}

export interface PlannedTrade {
  /** Days after the first day (0 = the first day). */
  day: number;
  /** Minutes after 10:00 Dhaka time. */
  minute: number;
  productCode: string;
  /** Poisha a kg. */
  price: bigint;
  /** Kilograms: whole units of the product's sample unit size. */
  quantity: number;
}

/** Trading hours: 10:00 to 17:00 Dhaka time. */
export const TRADING_MINUTES = 7 * 60;
/** The day of the planned jump, counted back from the end. */
export const JUMP_DAYS_BEFORE_END = 8;
/** The jump: this far above the previous trade, within an hour. */
export const JUMP_BPS = 700;

export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Whether `iso` (YYYY-MM-DD) is a Friday, the weekend in Bangladesh. */
export function isFriday(iso: string): boolean {
  return new Date(`${iso}T00:00:00Z`).getUTCDay() === 5;
}

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/**
 * `price` moved by `bps`, kept inside the limit around `reference` (half a
 * percent short of it, for safety) and put on the tick toward the reference.
 */
export function within(
  reference: bigint,
  bps: number,
  p: Pick<HistoryProduct, 'tick' | 'limitBps'>,
): bigint {
  const most = p.limitBps - 50;
  const clamped = Math.max(-most, Math.min(most, Math.round(bps)));
  const raw = reference + (reference * BigInt(clamped)) / 10_000n;
  // Toward the reference: down when above it, up when below.
  const down = (raw / p.tick) * p.tick;
  const stepped = raw >= reference ? down : down === raw ? raw : down + p.tick;
  return stepped > 0n ? stepped : p.tick;
}

/** The trades of `days` days starting on `first` (YYYY-MM-DD). */
export function planHistory(
  first: string,
  days: number,
  products: readonly HistoryProduct[],
  seed = 20261208,
): PlannedTrade[] {
  const next = seededRandom(seed);
  // A rough bell curve, from -1 to 1 mostly.
  const wobble = () => (next() + next() + next() - 1.5) / 0.87;
  const last = new Map(products.map((p) => [p.code, p.open]));
  const out: PlannedTrade[] = [];
  const jumpDay = days - JUMP_DAYS_BEFORE_END;
  for (let day = 0; day < days; day++) {
    if (isFriday(addDays(first, day))) continue;
    for (const p of products) {
      const reference = last.get(p.code)!;
      const jump = day === jumpDay && p.code === products[0]!.code;
      const count = jump ? 2 : Math.floor(next() * (p.busiest + 1));
      if (!count) continue;
      const closeBps = p.driftBps + wobble() * p.swingBps;
      const minutes = new Set<number>();
      while (minutes.size < count) {
        minutes.add(10 + Math.floor(next() * (TRADING_MINUTES - 20)));
      }
      const times = [...minutes].sort((a, b) => a - b);
      let price = reference;
      times.forEach((minute, i) => {
        if (jump) {
          // The first trade at the last price, the second well above it,
          // half an hour later.
          price = i === 0 ? reference : within(reference, JUMP_BPS, p);
          minute = i === 0 ? 60 : 90;
        } else {
          const along = (closeBps * (i + 1)) / count;
          price = within(reference, along + wobble() * 20, p);
        }
        out.push({
          day,
          minute,
          productCode: p.code,
          price,
          quantity: 100 * (1 + Math.floor(next() * next() * 8)),
        });
      });
      last.set(p.code, price);
    }
  }
  return out.sort((a, b) => a.day - b.day || a.minute - b.minute);
}
