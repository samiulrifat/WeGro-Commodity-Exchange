import type { ProductMarket } from './entities/product-market.entity';
import type { CatalogService } from '../catalog/catalog.service';
import { dayPrices, type Limits, MarketService } from './market.service';

const limits = (reference: bigint): Limits => ({
  reference,
  low: reference - 100n,
  high: reference + 100n,
});
const market = (lastPrice: bigint | null) => ({ lastPrice }) as ProductMarket;

describe('dayPrices', () => {
  it('has nothing to show before a price is set', () => {
    expect(dayPrices(null, null, undefined)).toEqual({
      change: null,
      changePercent: null,
      high: null,
      low: null,
      volume: 0,
      trades: 0,
    });
    expect(dayPrices(null, market(null), undefined).change).toBeNull();
  });

  it('measures the change from the previous close, signed', () => {
    expect(dayPrices(limits(3000n), market(3000n), undefined)).toMatchObject({
      change: '0.00',
      changePercent: '0.00',
    });
    expect(dayPrices(limits(3000n), market(2950n), undefined)).toMatchObject({
      change: '-0.50',
      changePercent: '-1.67',
    });
    expect(dayPrices(limits(3000n), market(3090n), undefined)).toMatchObject({
      change: '0.90',
      changePercent: '3.00',
    });
  });

  it('shows a change too small to see as none, not as -0.00', () => {
    expect(
      dayPrices(limits(1_000_000n), market(999_999n), undefined),
    ).toMatchObject({ change: '-0.01', changePercent: '0.00' });
  });

  it('gives no percentage of a previous close of 0', () => {
    expect(dayPrices(limits(0n), market(100n), undefined)).toMatchObject({
      change: '1.00',
      changePercent: null,
    });
  });

  it("adds today's trades", () => {
    expect(
      dayPrices(limits(3000n), market(2990n), {
        high: '3010',
        low: '2980',
        volume: '1200',
        trades: '4',
      }),
    ).toEqual({
      change: '-0.10',
      changePercent: '-0.33',
      high: '30.10',
      low: '29.80',
      volume: 1200,
      trades: 4,
    });
  });
});

describe('MarketService.unitOf', () => {
  const units = new Map([['KG', { symbol: 'kg', symbolBn: 'কেজি' }]]);
  const catalog = {
    units: { get: (code: string) => units.get(code) },
  } as unknown as CatalogService;
  // Only the catalog is used here.
  const Service = MarketService as unknown as new (
    ...deps: unknown[]
  ) => MarketService;
  const market = new Service(null, null, null, null, null, null, null, catalog);

  it('gives the unit’s symbols in both languages', () => {
    expect(market.unitOf({ priceUnitCode: 'KG', priceUnitSize: 40 })).toEqual({
      priceUnit: 'KG',
      priceUnitSymbol: 'kg',
      priceUnitSymbolBn: 'কেজি',
      priceUnitSize: 40,
    });
  });

  it('falls back on the code for a unit the catalog no longer has', () => {
    expect(
      market.unitOf({ priceUnitCode: 'MAUND', priceUnitSize: 1 }),
    ).toMatchObject({
      priceUnitSymbol: 'MAUND',
      priceUnitSymbolBn: 'MAUND',
    });
  });
});
