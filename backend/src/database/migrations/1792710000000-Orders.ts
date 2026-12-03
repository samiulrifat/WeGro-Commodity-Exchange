import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The order book (TODO item 28): orders and trades as the ledger holds
 * them, each product's prices for its daily limit, and the cash ledger
 * events already applied to balances.
 */
export class Orders1792710000000 implements MigrationInterface {
  name = 'Orders1792710000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "cash_moves" ("block_number" integer NOT NULL, "log_index" integer NOT NULL, CONSTRAINT "PK_78ff67160c3670b1dd96bef8ff6" PRIMARY KEY ("block_number", "log_index"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "orders" ("id" uuid NOT NULL, "product_code" character varying(31) NOT NULL, "participant_id" uuid NOT NULL, "side" character varying(3) NOT NULL, "receipt_id" character(66), "price" bigint NOT NULL, "quantity" bigint NOT NULL, "remaining" bigint NOT NULL, "min_quantity" bigint NOT NULL DEFAULT '0', "locked" bigint NOT NULL DEFAULT '0', "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "status" character varying(10) NOT NULL DEFAULT 'submitted', "stop_reason" character varying(20), "needs_matching" boolean NOT NULL DEFAULT false, "placed_at" TIMESTAMP WITH TIME ZONE, "closed_at" TIMESTAMP WITH TIME ZONE, "tx_hash" character(66), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_orders_ask" CHECK (("side" = 'ask') = ("receipt_id" IS NOT NULL AND "min_quantity" > 0)), CONSTRAINT "ck_orders_amounts" CHECK ("quantity" > 0 AND "remaining" >= 0 AND "remaining" <= "quantity" AND "price" > 0 AND "locked" >= 0), CONSTRAINT "ck_orders_status" CHECK ("status" IN ('submitted', 'open', 'filled', 'cancelled', 'expired', 'stopped')), CONSTRAINT "ck_orders_side" CHECK ("side" IN ('bid', 'ask')), CONSTRAINT "PK_710e2d4957aa5878dfe94e4ac2f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_orders_paused" ON "orders"  ("created_at") WHERE "status" = 'open' AND "needs_matching"`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_orders_due" ON "orders"  ("expires_at") WHERE "status" = 'open'`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_orders_book" ON "orders"  ("product_code", "side", "price") WHERE "status" = 'open'`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_orders_owner" ON "orders"  ("participant_id", "created_at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "product_markets" ("product_code" character varying(31) NOT NULL, "opening_price" bigint, "last_price" bigint, "previous_close" bigint, "last_trade_day" date, "traded" boolean NOT NULL DEFAULT false, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_835314371cf1796a93ae2ed8e7b" PRIMARY KEY ("product_code"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "trades" ("id" integer NOT NULL, "product_code" character varying(31) NOT NULL, "bid_id" uuid NOT NULL, "ask_id" uuid NOT NULL, "buyer_id" uuid NOT NULL, "seller_id" uuid NOT NULL, "receipt_id" character(66) NOT NULL, "new_receipt_id" character(66) NOT NULL, "quantity" bigint NOT NULL, "price" bigint NOT NULL, "total" bigint NOT NULL, "buyer_fee" bigint NOT NULL, "seller_fee" bigint NOT NULL, "traded_at" TIMESTAMP WITH TIME ZONE NOT NULL, "tx_hash" character(66) NOT NULL, CONSTRAINT "PK_c6d7c36a837411ba5194dc58595" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trades_ask" ON "trades"  ("ask_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trades_bid" ON "trades"  ("bid_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trades_seller" ON "trades"  ("seller_id", "traded_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trades_buyer" ON "trades"  ("buyer_id", "traded_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trades_product" ON "trades"  ("product_code", "traded_at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD CONSTRAINT "FK_b8f21e2bdc238d3d001bf6e598b" FOREIGN KEY ("product_code") REFERENCES "products"("code") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD CONSTRAINT "FK_803ceb0ba7e6c88d1d97becf134" FOREIGN KEY ("participant_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "product_markets" ADD CONSTRAINT "FK_835314371cf1796a93ae2ed8e7b" FOREIGN KEY ("product_code") REFERENCES "products"("code") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ADD CONSTRAINT "FK_5e05a7b1f2aeb1e9a1987e93609" FOREIGN KEY ("product_code") REFERENCES "products"("code") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "trades" DROP CONSTRAINT "FK_5e05a7b1f2aeb1e9a1987e93609"`,
    );
    await queryRunner.query(
      `ALTER TABLE "product_markets" DROP CONSTRAINT "FK_835314371cf1796a93ae2ed8e7b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" DROP CONSTRAINT "FK_803ceb0ba7e6c88d1d97becf134"`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" DROP CONSTRAINT "FK_b8f21e2bdc238d3d001bf6e598b"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_trades_product"`);
    await queryRunner.query(`DROP INDEX "public"."ix_trades_buyer"`);
    await queryRunner.query(`DROP INDEX "public"."ix_trades_seller"`);
    await queryRunner.query(`DROP INDEX "public"."ix_trades_bid"`);
    await queryRunner.query(`DROP INDEX "public"."ix_trades_ask"`);
    await queryRunner.query(`DROP TABLE "trades"`);
    await queryRunner.query(`DROP TABLE "product_markets"`);
    await queryRunner.query(`DROP INDEX "public"."ix_orders_owner"`);
    await queryRunner.query(`DROP INDEX "public"."ix_orders_book"`);
    await queryRunner.query(`DROP INDEX "public"."ix_orders_due"`);
    await queryRunner.query(`DROP INDEX "public"."ix_orders_paused"`);
    await queryRunner.query(`DROP TABLE "orders"`);
    await queryRunner.query(`DROP TABLE "cash_moves"`);
  }
}
