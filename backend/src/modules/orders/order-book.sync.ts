import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { EventHandlerRegistry } from '../../blockchain/indexer/event-handler.registry';
import { bytes32ToCode, bytes32ToUuidOrNull } from '../../blockchain/utils/ids';
import { bdDate } from '../../common/time/bd-dates';
import { OrderStatus, STOP_REASONS } from './orders.enums';

const EVENTS = [
  'OrderPlaced',
  'OrderCancelled',
  'OrderExpired',
  'OrderStopped',
  'OrderFilled',
  'Traded',
  'MatchingPaused',
  'OpeningPriceSet',
] as const;

/** How each ending leaves an order. */
const ENDINGS: Record<string, OrderStatus> = {
  OrderCancelled: OrderStatus.CANCELLED,
  OrderExpired: OrderStatus.EXPIRED,
  OrderStopped: OrderStatus.STOPPED,
  OrderFilled: OrderStatus.FILLED,
};

/**
 * Keeps orders, trades and each product's prices in step with OrderBook.
 * Every apply is idempotent: an order moves only from the status before
 * it, and a trade changes its orders and prices only when its row is first
 * written (the ledger's trade number is unique), so an event applied twice
 * changes nothing the second time.
 */
@Injectable()
export class OrderBookSync implements OnModuleInit {
  constructor(private readonly handlers: EventHandlerRegistry) {}

  onModuleInit(): void {
    for (const name of EVENTS) {
      this.handlers.on('OrderBook', name, (e, m) => this.apply(e, m));
    }
    // Replaying the ledger from the start places every order again and
    // trades it as it traded.
    this.handlers.onReset(async (m) => {
      await m.query('DELETE FROM "trades"');
      await m.query('DELETE FROM "product_markets"');
      await m.query(
        `UPDATE "orders" SET "status" = 'submitted', "remaining" = "quantity", "locked" = 0,
                "stop_reason" = NULL, "needs_matching" = false, "placed_at" = NULL, "closed_at" = NULL
          WHERE "status" <> 'submitted'`,
      );
    });
  }

  async apply(event: ChainEvent, m: EntityManager): Promise<void> {
    const a = event.args;
    const when = event.blockTime ?? new Date();
    switch (event.eventName) {
      case 'OrderPlaced':
        // Its money (bid) or kilograms (ask) are held from now on.
        await m.query(
          `UPDATE "orders" SET "status" = 'open', "locked" = $2, "placed_at" = $3,
                  "tx_hash" = COALESCE("tx_hash", $4)
            WHERE "id" = $1 AND "status" = 'submitted'`,
          [orderId(a.orderId), String(a.locked), when, event.txHash],
        );
        return;

      case 'Traded':
        return this.trade(event, m);

      case 'MatchingPaused':
        await m.query(
          `UPDATE "orders" SET "needs_matching" = true WHERE "id" = $1 AND "status" = 'open'`,
          [orderId(a.orderId)],
        );
        return;

      case 'OpeningPriceSet':
        // Until it first trades, the opening price is the last price.
        await m.query(
          `INSERT INTO "product_markets" ("product_code", "opening_price", "last_price")
           VALUES ($1, $2, $2)
           ON CONFLICT ("product_code") DO UPDATE
             SET "opening_price" = EXCLUDED."opening_price",
                 "last_price" = CASE WHEN "product_markets"."traded"
                                     THEN "product_markets"."last_price"
                                     ELSE EXCLUDED."last_price" END,
                 "updated_at" = now()`,
          [bytes32ToCode(String(a.productId)), String(a.price)],
        );
        return;

      default: {
        // An ending: filled, cancelled, ended at its end date, or stopped.
        // What was left is released.
        const filled = event.eventName === 'OrderFilled';
        await m.query(
          `UPDATE "orders" SET "status" = $2, "remaining" = $3, "locked" = 0,
                  "stop_reason" = $4, "needs_matching" = false, "closed_at" = $5
            WHERE "id" = $1 AND "status" = 'open'`,
          [
            orderId(a.orderId),
            ENDINGS[event.eventName],
            filled ? 0 : Number(a.remaining),
            event.eventName === 'OrderStopped'
              ? STOP_REASONS[Number(a.reason)]
              : null,
            when,
          ],
        );
      }
    }
  }

  /**
   * One trade: its row, the kilograms off both orders, the money the bid
   * paid out of what it held (its total and the buyer's fee, as far as the
   * bid's money goes: the ledger takes any more from available money), and
   * the product's last price, carried to the previous close on a new day.
   */
  private async trade(event: ChainEvent, m: EntityManager): Promise<void> {
    const a = event.args;
    const when = event.blockTime ?? new Date();
    const product = bytes32ToCode(String(a.productId));
    const bid = orderId(a.bidId);
    const ask = orderId(a.askId);
    const inserted: unknown[] = await m.query(
      `INSERT INTO "trades" ("id", "product_code", "bid_id", "ask_id", "buyer_id", "seller_id",
         "receipt_id", "new_receipt_id", "quantity", "price", "total", "buyer_fee", "seller_fee",
         "traded_at", "tx_hash")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT ("id") DO NOTHING
       RETURNING "id"`,
      [
        Number(a.tradeId),
        product,
        bid,
        ask,
        bytes32ToUuidOrNull(a.buyer),
        bytes32ToUuidOrNull(a.seller),
        String(a.receiptId),
        String(a.newReceiptId),
        Number(a.quantity),
        String(a.price),
        String(a.total),
        String(a.buyerFee),
        String(a.sellerFee),
        when,
        event.txHash,
      ],
    );
    if (inserted.length !== 1) return;
    const cost = BigInt(String(a.total)) + BigInt(String(a.buyerFee));
    await m.query(
      `UPDATE "orders"
          SET "remaining" = "remaining" - $2,
              "locked" = CASE WHEN "side" = 'bid' THEN "locked" - LEAST("locked", $3::bigint)
                              ELSE "locked" END
        WHERE "id" IN ($1, $4) AND "status" = 'open'`,
      [bid, Number(a.quantity), cost.toString(), ask],
    );
    await m.query(
      `INSERT INTO "product_markets" ("product_code", "last_price", "last_trade_day", "traded")
       VALUES ($1, $2, $3, true)
       ON CONFLICT ("product_code") DO UPDATE
         SET "previous_close" = CASE WHEN "product_markets"."last_trade_day" IS DISTINCT FROM $3::date
                                     THEN "product_markets"."last_price"
                                     ELSE "product_markets"."previous_close" END,
             "last_price" = $2, "last_trade_day" = $3, "traded" = true, "updated_at" = now()`,
      [product, String(a.price), bdDate(when)],
    );
  }
}

function orderId(value: unknown): string | null {
  return bytes32ToUuidOrNull(value);
}
