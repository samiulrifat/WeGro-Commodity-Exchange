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
  'TradePaid',
  'TradeExpired',
  'TradeClockPaused',
  'TradeClockResumed',
  'SellerPaid',
  'CommissionRateSet',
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
 * Every apply is idempotent: an order or trade moves only from the status
 * before it, and a trade changes its orders only when its row is first
 * written (the ledger's trade number is unique), and its product's prices
 * only when it moves to paid, so an event applied twice changes nothing the
 * second time.
 */
@Injectable()
export class OrderBookSync implements OnModuleInit {
  constructor(private readonly handlers: EventHandlerRegistry) {}

  onModuleInit(): void {
    for (const name of EVENTS) {
      this.handlers.on('OrderBook', name, (e, m) => this.apply(e, m));
    }
    // Replaying the ledger from the start places every order again and
    // trades it as it traded. Trades are kept, their status cleared: what
    // only the database holds (the encrypted payment reference) survives,
    // and the ledger's events set everything else again.
    this.handlers.onReset(async (m) => {
      await m.query('UPDATE "trades" SET "status" = NULL');
      await m.query('DELETE FROM "product_markets"');
      // The ledger's starting rate; each change is replayed.
      await m.query(
        'UPDATE "exchange_settings" SET "commission_bps" = 100 WHERE "id" = 1',
      );
      await m.query(
        `UPDATE "orders" SET "status" = 'submitted', "remaining" = "quantity",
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
        // In the book from now on; an ask's kilograms are held.
        await m.query(
          `UPDATE "orders" SET "status" = 'open', "placed_at" = $2,
                  "tx_hash" = COALESCE("tx_hash", $3)
            WHERE "id" = $1 AND "status" = 'submitted'`,
          [orderId(a.orderId), when, event.txHash],
        );
        return;

      case 'Traded':
        return this.trade(event, m);

      case 'TradePaid':
        return this.paid(event, m);

      case 'TradeExpired':
        // Unpaid: the kilograms went back to the seller.
        await m.query(
          `UPDATE "trades" SET "status" = 'expired', "expired_at" = $2
            WHERE "id" = $1 AND "status" = 'awaiting_payment'`,
          [Number(a.tradeId), when],
        );
        return;

      case 'TradeClockPaused':
        // A payment is under review: the time left is kept, the clock stopped.
        await m.query(
          `UPDATE "trades" SET "paused_remaining" = $2
            WHERE "id" = $1 AND "status" = 'awaiting_payment'`,
          [Number(a.tradeId), Number(a.remaining)],
        );
        return;

      case 'TradeClockResumed':
        // Nothing left under review: the deadline moves on by the time it stood.
        await m.query(
          `UPDATE "trades" SET "paused_remaining" = NULL, "due_at" = $2
            WHERE "id" = $1 AND "status" = 'awaiting_payment'`,
          [Number(a.tradeId), new Date(Number(a.dueAt) * 1000)],
        );
        return;

      case 'SellerPaid':
        // Accounts paid the seller: the payout's fingerprint, once.
        await m.query(
          `UPDATE "trades"
              SET "payout_hash" = $2, "paid_out_at" = COALESCE("paid_out_at", $3),
                  "paid_out_by_id" = COALESCE("paid_out_by_id", $4),
                  "payout_ref_hash" = COALESCE("payout_ref_hash", $5)
            WHERE "id" = $1 AND "payout_hash" IS NULL`,
          [
            Number(a.tradeId),
            String(a.payoutHash),
            when,
            bytes32ToUuidOrNull(a.paidBy),
            String(a.refHash),
          ],
        );
        return;

      case 'CommissionRateSet':
        // For trades paid from now on.
        await m.query(
          'UPDATE "exchange_settings" SET "commission_bps" = $1, "updated_at" = now() WHERE "id" = 1',
          [Number(a.commissionBps)],
        );
        return;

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
          `UPDATE "orders" SET "status" = $2, "remaining" = $3,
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
   * One trade, waiting for the buyer's payment: its row, and the kilograms
   * off both orders.
   */
  private async trade(event: ChainEvent, m: EntityManager): Promise<void> {
    const a = event.args;
    const when = event.blockTime ?? new Date();
    const bid = orderId(a.bidId);
    const ask = orderId(a.askId);
    const inserted: unknown[] = await m.query(
      `INSERT INTO "trades" ("id", "product_code", "bid_id", "ask_id", "buyer_id", "seller_id",
         "receipt_id", "quantity", "price", "total", "status", "due_at",
         "traded_at", "tx_hash")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'awaiting_payment', $11, $12, $13)
       ON CONFLICT ("id") DO UPDATE
         SET "product_code" = EXCLUDED."product_code", "bid_id" = EXCLUDED."bid_id",
             "ask_id" = EXCLUDED."ask_id", "buyer_id" = EXCLUDED."buyer_id",
             "seller_id" = EXCLUDED."seller_id", "receipt_id" = EXCLUDED."receipt_id",
             "quantity" = EXCLUDED."quantity", "price" = EXCLUDED."price",
             "total" = EXCLUDED."total", "status" = 'awaiting_payment',
             "due_at" = EXCLUDED."due_at", "traded_at" = EXCLUDED."traded_at",
             "tx_hash" = EXCLUDED."tx_hash", "new_receipt_id" = NULL,
             "paid_at" = NULL, "expired_at" = NULL, "paused_remaining" = NULL
         WHERE "trades"."status" IS NULL
       RETURNING "id"`,
      [
        Number(a.tradeId),
        bytes32ToCode(String(a.productId)),
        bid,
        ask,
        bytes32ToUuidOrNull(a.buyer),
        bytes32ToUuidOrNull(a.seller),
        String(a.receiptId),
        Number(a.quantity),
        String(a.price),
        String(a.total),
        new Date(Number(a.dueAt) * 1000),
        when,
        event.txHash,
      ],
    );
    if (inserted.length !== 1) return;
    await m.query(
      `UPDATE "orders" SET "remaining" = "remaining" - $2
        WHERE "id" IN ($1, $3) AND "status" = 'open'`,
      [bid, Number(a.quantity), ask],
    );
  }

  /**
   * Accounts confirmed the buyer's payment: the buyer's new receipt, and
   * the trade's price as the product's last, carried to the previous close
   * on a new day.
   */
  private async paid(event: ChainEvent, m: EntityManager): Promise<void> {
    const a = event.args;
    const when = event.blockTime ?? new Date();
    const [[trade]]: [Array<{ product_code: string; price: string }>, number] =
      await m.query(
        `UPDATE "trades" SET "status" = 'paid', "paid_at" = $2, "new_receipt_id" = $3,
                "paused_remaining" = NULL, "commission_bps" = $6,
                "payment_ref_hash" = COALESCE("payment_ref_hash", $4),
                "paid_confirmed_by_id" = COALESCE("paid_confirmed_by_id", $5)
          WHERE "id" = $1 AND "status" = 'awaiting_payment'
          RETURNING "product_code", "price"`,
        [
          Number(a.tradeId),
          when,
          String(a.newReceiptId),
          String(a.paymentRefHash),
          bytes32ToUuidOrNull(a.confirmedBy),
          Number(a.commissionBps),
        ],
      );
    if (!trade) return;
    const product = trade.product_code;
    await m.query(
      `INSERT INTO "product_markets" ("product_code", "last_price", "last_trade_day", "traded")
       VALUES ($1, $2, $3, true)
       ON CONFLICT ("product_code") DO UPDATE
         SET "previous_close" = CASE WHEN "product_markets"."last_trade_day" IS DISTINCT FROM $3::date
                                     THEN "product_markets"."last_price"
                                     ELSE "product_markets"."previous_close" END,
             "last_price" = $2, "last_trade_day" = $3, "traded" = true, "updated_at" = now()`,
      [product, trade.price, bdDate(when)],
    );
  }
}

function orderId(value: unknown): string | null {
  return bytes32ToUuidOrNull(value);
}
