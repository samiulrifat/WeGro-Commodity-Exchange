import {
  addDays,
  type HistoryProduct,
  isFriday,
  JUMP_BPS,
  JUMP_DAYS_BEFORE_END,
  planHistory,
  TRADING_MINUTES,
  within,
} from './history-plan';

const PRODUCTS: HistoryProduct[] = [
  {
    code: 'MAIZE',
    open: 3000n,
    tick: 10n,
    limitBps: 1000,
    swingBps: 120,
    driftBps: 4,
    busiest: 3,
  },
  {
    code: 'WHEAT',
    open: 4500n,
    tick: 5n,
    limitBps: 750,
    swingBps: 100,
    driftBps: -2,
    busiest: 2,
  },
];
const FIRST = '2026-09-08';

describe('the market past, planned', () => {
  const plan = planHistory(FIRST, 90, PRODUCTS);

  it('is the same every time, in time order', () => {
    expect(planHistory(FIRST, 90, PRODUCTS)).toEqual(plan);
    const order = plan.map((t) => t.day * 10_000 + t.minute);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(plan.length).toBeGreaterThan(100);
  });

  it('trades in whole 100 kg units, in trading hours, never on a Friday', () => {
    for (const t of plan) {
      expect(t.quantity % 100).toBe(0);
      expect(t.quantity).toBeGreaterThanOrEqual(100);
      expect(t.minute).toBeGreaterThanOrEqual(0);
      expect(t.minute).toBeLessThan(TRADING_MINUTES);
      expect(isFriday(addDays(FIRST, t.day))).toBe(false);
      expect(t.day).toBeLessThan(90);
    }
  });

  it('keeps every price on the tick and inside the day’s limit around the previous day’s last price', () => {
    for (const p of PRODUCTS) {
      const mine = plan.filter((t) => t.productCode === p.code);
      let reference = p.open;
      let day = -1;
      let lastOfDay = p.open;
      for (const t of mine) {
        if (t.day !== day) {
          reference = lastOfDay;
          day = t.day;
        }
        expect(t.price % p.tick).toBe(0n);
        const most = (reference * BigInt(p.limitBps)) / 10_000n;
        expect(t.price - reference).toBeLessThanOrEqual(most);
        expect(reference - t.price).toBeLessThanOrEqual(most);
        lastOfDay = t.price;
      }
    }
  });

  it('has maize jump within an hour eight days before the end', () => {
    const day = 90 - JUMP_DAYS_BEFORE_END;
    const jump = plan.filter((t) => t.day === day && t.productCode === 'MAIZE');
    expect(jump.map((t) => t.minute)).toEqual([60, 90]);
    const rise = Number(
      ((jump[1]!.price - jump[0]!.price) * 10_000n) / jump[0]!.price,
    );
    expect(rise).toBeGreaterThan(JUMP_BPS - 50);
  });
});

describe('a price within the limit', () => {
  const p = { tick: 10n, limitBps: 1000 };

  it('stops half a percent short of the limit either way, on the tick toward the reference', () => {
    expect(within(3000n, 5000, p)).toBe(3280n);
    expect(within(3000n, -5000, p)).toBe(2720n);
    expect(within(3000n, 33, p)).toBe(3000n);
    expect(within(3000n, -33, p)).toBe(3000n);
    expect(within(3000n, -100, p)).toBe(2970n);
  });

  it('never goes to nothing', () => {
    expect(within(5n, -900, p)).toBe(10n);
  });
});

describe('days', () => {
  it('counts on from a date and knows Fridays', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(isFriday('2026-12-11')).toBe(true);
    expect(isFriday('2026-12-12')).toBe(false);
  });
});
