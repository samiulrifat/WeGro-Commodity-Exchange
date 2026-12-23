import type { EntityManager } from 'typeorm';
import { ExpectedBasis } from '../warehouse/warehouse.enums';

/** Days of paid trades the average price is taken over. */
export const AVERAGE_DAYS = 7;

/** Basis points in a whole. */
export const BPS = 10_000n;

/** A share of `amount` in basis points, to the nearest poisha (half up). */
export function shareOf(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps) + BPS / 2n) / BPS;
}

/** `a × b ÷ c` to the nearest poisha (half up). */
const scaled = (a: bigint, b: bigint, c: bigint) => (a * b + c / 2n) / c;

/**
 * Works out a receipt's Expected Payable as it is put up for sale, at
 * `when`: its kg at the product's average price of trades paid in the
 * AVERAGE_DAYS before, weighted by kg; with none, its last close; before any
 * trade, its reference price. Kept with the commission rate then. Every
 * figure comes from what the ledger already put in the database by then, so
 * replaying the ledger gives the same result.
 */
export async function workOutExpected(
  m: EntityManager,
  receiptId: string,
  when: Date,
): Promise<void> {
  const [row]: Array<{
    quantity: string;
    unit_size: number;
    paid_total: string | null;
    paid_kg: string | null;
    traded: boolean | null;
    last_price: string | null;
    opening_price: string | null;
    commission_bps: number;
  }> = await m.query(
    `SELECT r."quantity", p."price_unit_size" AS unit_size,
            a.paid_total, a.paid_kg, pm."traded", pm."last_price", pm."opening_price",
            -- WeGro selling its own crop takes no commission from itself.
            CASE WHEN r."owner_id" = '00000000-0000-4000-8000-000000000001' THEN 0
                 ELSE (SELECT "commission_bps" FROM "exchange_settings" WHERE "id" = 1) END AS commission_bps
       FROM "warehouse_receipts" r
       JOIN "products" p ON p."code" = r."product_code"
       LEFT JOIN "product_markets" pm ON pm."product_code" = r."product_code"
       CROSS JOIN LATERAL (
         SELECT SUM(t."total")::text AS paid_total, SUM(t."quantity")::text AS paid_kg
           FROM "trades" t
          WHERE t."product_code" = r."product_code" AND t."status" = 'paid'
            AND t."paid_at" > $2::timestamptz - make_interval(days => $3) AND t."paid_at" <= $2) a
      WHERE r."id" = $1`,
    [receiptId, when, AVERAGE_DAYS],
  );
  if (!row) return;
  const kg = BigInt(row.quantity);
  const unit = BigInt(row.unit_size);
  let value: bigint | null = null;
  let basis: ExpectedBasis | null = null;
  if (row.paid_kg && BigInt(row.paid_kg) > 0n) {
    value = scaled(kg, BigInt(row.paid_total!), BigInt(row.paid_kg));
    basis = ExpectedBasis.AVERAGE;
  } else if (row.traded && row.last_price) {
    value = scaled(kg, BigInt(row.last_price), unit);
    basis = ExpectedBasis.LAST;
  } else if (row.opening_price) {
    value = scaled(kg, BigInt(row.opening_price), unit);
    basis = ExpectedBasis.REFERENCE;
  }
  await m.query(
    `UPDATE "warehouse_receipts"
        SET "expected_payable" = $2, "expected_basis" = $3,
            "expected_commission_bps" = $4, "expected_at" = $5
      WHERE "id" = $1`,
    [
      receiptId,
      value?.toString() ?? null,
      basis,
      value === null ? null : row.commission_bps,
      value === null ? null : when,
    ],
  );
}
