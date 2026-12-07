import type { SurveillanceSettings } from './entities/surveillance-settings.entity';
import { AlertRule, HoldingMeasure, PriceBasis } from './surveillance.enums';
import {
  averagePrice,
  bpsPercent,
  type CheckedTrade,
  holdings,
  pairOf,
  pairTrading,
  percentOf,
  priceFar,
  priceMove,
} from './surveillance.rules';

/** The agreed starting thresholds. */
const DEFAULTS = {
  id: 1,
  priceFarEnabled: true,
  priceFarBps: 500,
  priceFarHours: 24,
  pairEnabled: true,
  pairTrades: 5,
  pairDays: 7,
  moveEnabled: true,
  moveBps: 500,
  moveMinutes: 60,
  holdingEnabled: true,
  holdingBps: 5000,
  holdingMinKg: 5000,
  updatedById: null,
  updatedAt: new Date(0),
} satisfies SurveillanceSettings;

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

/** A tonne of MAIZE at ৳ `taka`, bought by B from A. */
function trade(taka: number, over: Partial<CheckedTrade> = {}): CheckedTrade {
  return {
    id: 7,
    productCode: 'MAIZE',
    buyerId: B,
    sellerId: A,
    price: BigInt(Math.round(taka * 100)),
    quantity: 1000,
    tradedAt: new Date('2026-12-07T06:00:00Z'),
    ...over,
  };
}

describe('surveillance rules', () => {
  it('words shares as percentages to two places, rounded down', () => {
    expect(percentOf(2n, 3n)).toBe('66.66');
    expect(percentOf(330n, 3000n)).toBe('11.00');
    expect(bpsPercent(500)).toBe('5.00');
    expect(bpsPercent(5)).toBe('0.05');
  });

  it('averages by kg to the nearest poisha, half up', () => {
    // ৳30 × 1000 kg and ৳31 × 1000 kg: ৳30.50.
    expect(averagePrice(3000n * 1000n + 3100n * 1000n, 2000n)).toBe(3050n);
    // 1001 / 2 = 500.5 → 501; 1000 / 3 = 333.3 → 333.
    expect(averagePrice(1001n, 2n)).toBe(501n);
    expect(averagePrice(1000n, 3n)).toBe(333n);
  });

  describe('a trade far from the recent price', () => {
    const avg = (taka: number) => ({
      price: BigInt(taka * 100),
      basis: PriceBasis.AVERAGE,
    });

    it('flags one more than the threshold from the average, either way', () => {
      expect(priceFar(trade(31.6), avg(30), DEFAULTS)).toEqual({
        rule: AlertRule.PRICE_FAR,
        subjectKey: 'product:MAIZE',
        productCode: 'MAIZE',
        accountId: null,
        otherAccountId: null,
        figures: {
          price: '31.60',
          reference: '30.00',
          basis: 'average',
          percent: '5.33',
          limit: '5.00',
          hours: 24,
          quantity: 1000,
        },
      });
      expect(priceFar(trade(28.4), avg(30), DEFAULTS)?.figures).toMatchObject({
        price: '28.40',
        percent: '5.33',
      });
    });

    it('leaves one at or within the threshold, or with nothing to compare', () => {
      // Exactly 5%: not more than it.
      expect(priceFar(trade(31.5), avg(30), DEFAULTS)).toBeNull();
      expect(priceFar(trade(28.5), avg(30), DEFAULTS)).toBeNull();
      expect(priceFar(trade(30), avg(30), DEFAULTS)).toBeNull();
      expect(priceFar(trade(40), null, DEFAULTS)).toBeNull();
      expect(
        priceFar(trade(40), { price: 0n, basis: PriceBasis.OPENING }, DEFAULTS),
      ).toBeNull();
    });

    it('says what it compared with', () => {
      expect(
        priceFar(
          trade(36),
          { price: 3000n, basis: PriceBasis.OPENING },
          DEFAULTS,
        )?.figures,
      ).toMatchObject({ basis: 'opening', percent: '20.00' });
    });
  });

  describe('a sudden move', () => {
    const w = (low: number, high: number) => ({
      low: BigInt(low * 100),
      high: BigInt(high * 100),
    });

    it('flags a rise from the window’s low or a fall from its high', () => {
      expect(priceMove(trade(32), w(30, 31), DEFAULTS)).toEqual({
        rule: AlertRule.PRICE_MOVE,
        subjectKey: 'product:MAIZE',
        productCode: 'MAIZE',
        accountId: null,
        otherAccountId: null,
        figures: {
          price: '32.00',
          reference: '30.00',
          direction: 'up',
          percent: '6.66',
          limit: '5.00',
          minutes: 60,
          quantity: 1000,
        },
      });
      expect(priceMove(trade(28), w(29, 30), DEFAULTS)?.figures).toMatchObject({
        reference: '30.00',
        direction: 'down',
        percent: '6.66',
      });
    });

    it('takes the bigger move when the window went both ways', () => {
      // From ৳28 up to ৳30 is 7.14%; from ৳33 down to ৳30 is 9.09%.
      expect(priceMove(trade(30), w(28, 33), DEFAULTS)?.figures).toMatchObject({
        direction: 'down',
        reference: '33.00',
        percent: '9.09',
      });
      expect(priceMove(trade(30), w(28, 31), DEFAULTS)?.figures).toMatchObject({
        direction: 'up',
        reference: '28.00',
        percent: '7.14',
      });
    });

    it('leaves small moves, and a trade with none before it', () => {
      expect(priceMove(trade(31.5), w(30, 30), DEFAULTS)).toBeNull();
      expect(priceMove(trade(30), w(30, 30), DEFAULTS)).toBeNull();
      expect(priceMove(trade(30), null, DEFAULTS)).toBeNull();
      expect(priceMove(trade(30), { low: 0n, high: 0n }, DEFAULTS)).toBeNull();
    });
  });

  describe('two accounts that keep trading', () => {
    it('names the pair the same whoever bought', () => {
      expect(pairOf(trade(30))).toEqual([A, B]);
      expect(pairOf(trade(30, { buyerId: A, sellerId: B }))).toEqual([A, B]);
    });

    it('flags them from the threshold’s number of trades', () => {
      expect(
        pairTrading(trade(30), { trades: 4, quantity: 4000 }, DEFAULTS),
      ).toBeNull();
      expect(
        pairTrading(trade(30), { trades: 5, quantity: 5000 }, DEFAULTS),
      ).toEqual({
        rule: AlertRule.PAIR_TRADING,
        subjectKey: `pair:${A}:${B}`,
        productCode: null,
        accountId: A,
        otherAccountId: B,
        figures: { trades: 5, limitTrades: 5, days: 7, quantity: 5000 },
      });
    });
  });

  describe('one account holding most of a product', () => {
    const h = (
      accountId: string,
      held: number,
      measure = HoldingMeasure.RECEIPTS,
      productCode = 'MAIZE',
    ) => ({ measure, productCode, accountId, held });

    it('flags an account over the threshold of a measure with enough kg', () => {
      const found = holdings(
        [
          h(A, 6000),
          h(B, 4000),
          // Bids are measured apart: B holds all of them.
          h(B, 5000, HoldingMeasure.BIDS),
        ],
        DEFAULTS,
      );
      expect(found).toEqual([
        {
          rule: AlertRule.HOLDING,
          subjectKey: `holding:receipts:MAIZE:${A}`,
          productCode: 'MAIZE',
          accountId: A,
          otherAccountId: null,
          figures: {
            measure: 'receipts',
            held: 6000,
            total: 10000,
            percent: '60.00',
            limit: '50.00',
          },
        },
        expect.objectContaining({
          subjectKey: `holding:bids:MAIZE:${B}`,
          figures: expect.objectContaining({ percent: '100.00' }) as unknown,
        }),
      ]);
    });

    it('leaves exactly half, a small market, and an empty one', () => {
      expect(holdings([h(A, 5000), h(B, 5000)], DEFAULTS)).toEqual([]);
      // 4,900 kg in all: under the 5,000 kg it takes to matter.
      expect(holdings([h(A, 4900)], DEFAULTS)).toEqual([]);
      expect(holdings([h(A, 0)], { ...DEFAULTS, holdingMinKg: 0 })).toEqual([]);
      // Each product is its own market.
      expect(
        holdings(
          [h(A, 3000), h(A, 3000, HoldingMeasure.RECEIPTS, 'RICE')],
          DEFAULTS,
        ),
      ).toEqual([]);
    });
  });
});
