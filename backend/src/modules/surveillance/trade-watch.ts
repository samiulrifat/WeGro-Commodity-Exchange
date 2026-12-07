import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager, MoreThan } from 'typeorm';
import { Trade } from '../orders/entities/trade.entity';
import { AlertWriter } from './alert-writer';
import { SurveillanceCursor } from './entities/surveillance-cursor.entity';
import type { SurveillanceSettings } from './entities/surveillance-settings.entity';
import { SurveillanceSettingsService } from './surveillance-settings.service';
import { AlertRule, AlertStatus, PriceBasis } from './surveillance.enums';
import {
  averagePrice,
  type CheckedTrade,
  type Finding,
  pairOf,
  pairTrading,
  priceFar,
  priceMove,
} from './surveillance.rules';

/** Trades checked in one go; the rest wait for the next run. */
export const TRADES_PER_RUN = 200;

const HOUR = 3_600_000;
const MINUTE = 60_000;
const DAY = 86_400_000;

/**
 * Checks each new trade against the three trade rules, in ledger order,
 * from where the last check stopped. Each trade's alerts and the cursor
 * move together, so a trade is checked once however the runs go.
 */
@Injectable()
export class TradeWatch {
  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: SurveillanceSettingsService,
    private readonly alerts: AlertWriter,
  ) {}

  /** Returns how many trades were checked. */
  async run(limit = TRADES_PER_RUN): Promise<number> {
    const s = await this.settings.current();
    const cursor = await this.dataSource
      .getRepository(SurveillanceCursor)
      .findOneByOrFail({ id: 1 });
    const trades = await this.dataSource.getRepository(Trade).find({
      where: { id: MoreThan(cursor.lastTradeId) },
      order: { id: 'ASC' },
      take: limit,
    });
    const raised: string[] = [];
    for (const t of trades) {
      await this.dataSource.transaction(async (m) => {
        for (const f of await this.check(m, t, s)) {
          const id = await this.alerts.trade(m, f, t);
          if (id) raised.push(id);
        }
        await m.update(SurveillanceCursor, { id: 1 }, { lastTradeId: t.id });
      });
    }
    await this.alerts.tell(raised);
    return trades.length;
  }

  /** What the rules that are on make of one trade. */
  async check(
    m: EntityManager,
    t: CheckedTrade,
    s: SurveillanceSettings,
  ): Promise<Finding[]> {
    const found = [
      s.priceFarEnabled
        ? priceFar(t, await this.reference(m, t, s.priceFarHours), s)
        : null,
      s.moveEnabled
        ? priceMove(t, await this.window(m, t, s.moveMinutes), s)
        : null,
      s.pairEnabled
        ? pairTrading(t, await this.between(m, t, s.pairDays), s)
        : null,
    ];
    return found.filter((f): f is Finding => f !== null);
  }

  /**
   * What the trade is compared with: the average by kg of the product's
   * trades in the hours before it; with none, the last trade's price; with
   * no trade before it at all, the opening price.
   */
  private async reference(
    m: EntityManager,
    t: CheckedTrade,
    hours: number,
  ): Promise<{ price: bigint; basis: PriceBasis } | null> {
    const [avg] = await m.query<
      Array<{ value: string | null; kg: string | null }>
    >(
      `SELECT SUM("price" * "quantity")::text AS "value", SUM("quantity")::text AS "kg"
         FROM "trades"
        WHERE "product_code" = $1 AND "id" < $2 AND "traded_at" >= $3`,
      [t.productCode, t.id, new Date(t.tradedAt.getTime() - hours * HOUR)],
    );
    if (avg?.kg && BigInt(avg.kg) > 0n) {
      return {
        price: averagePrice(BigInt(avg.value!), BigInt(avg.kg)),
        basis: PriceBasis.AVERAGE,
      };
    }
    const [last] = await m.query<Array<{ price: string }>>(
      `SELECT "price"::text AS "price" FROM "trades"
        WHERE "product_code" = $1 AND "id" < $2 ORDER BY "id" DESC LIMIT 1`,
      [t.productCode, t.id],
    );
    if (last) return { price: BigInt(last.price), basis: PriceBasis.LAST };
    const [opening] = await m.query<Array<{ price: string | null }>>(
      `SELECT "opening_price"::text AS "price" FROM "product_markets" WHERE "product_code" = $1`,
      [t.productCode],
    );
    return opening?.price
      ? { price: BigInt(opening.price), basis: PriceBasis.OPENING }
      : null;
  }

  /** The lowest and highest prices the product traded at in the minutes before. */
  private async window(
    m: EntityManager,
    t: CheckedTrade,
    minutes: number,
  ): Promise<{ low: bigint; high: bigint } | null> {
    const [w] = await m.query<
      Array<{ low: string | null; high: string | null }>
    >(
      `SELECT MIN("price")::text AS "low", MAX("price")::text AS "high"
         FROM "trades"
        WHERE "product_code" = $1 AND "id" < $2 AND "traded_at" >= $3`,
      [t.productCode, t.id, new Date(t.tradedAt.getTime() - minutes * MINUTE)],
    );
    return w?.low ? { low: BigInt(w.low), high: BigInt(w.high!) } : null;
  }

  /**
   * Trades between the two in the days up to this one, either way round,
   * leaving out those an auditor already reviewed in a closed alert.
   */
  private async between(
    m: EntityManager,
    t: CheckedTrade,
    days: number,
  ): Promise<{ trades: number; quantity: number }> {
    const [a, b] = pairOf(t);
    const [row] = await m.query<
      Array<{ trades: string; quantity: string | null }>
    >(
      `SELECT COUNT(*)::text AS "trades", SUM("quantity")::text AS "quantity"
         FROM "trades"
        WHERE (("buyer_id" = $1 AND "seller_id" = $2) OR ("buyer_id" = $2 AND "seller_id" = $1))
          AND "id" <= $3 AND "traded_at" >= $4
          AND "id" > COALESCE((
            SELECT MAX(h."trade_id") FROM "surveillance_hits" h
              JOIN "surveillance_alerts" x ON x."id" = h."alert_id"
             WHERE x."rule" = $5 AND x."subject_key" = $6 AND x."status" = $7), 0)`,
      [
        a,
        b,
        t.id,
        new Date(t.tradedAt.getTime() - days * DAY),
        AlertRule.PAIR_TRADING,
        `pair:${a}:${b}`,
        AlertStatus.CLOSED,
      ],
    );
    return {
      trades: Number(row?.trades ?? 0),
      quantity: Number(row?.quantity ?? 0),
    };
  }
}
