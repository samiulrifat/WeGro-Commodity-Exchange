import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Market surveillance (TODO items 35 and 36): the thresholds and their
 * history, the alerts and the trades that set them off, and how far the
 * trade rules have got. The one row of settings starts at the agreed
 * values; the cursor starts before the first trade.
 */
export class Surveillance1792740000000 implements MigrationInterface {
  name = 'Surveillance1792740000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "surveillance_hits" ("id" BIGSERIAL NOT NULL, "alert_id" uuid NOT NULL, "rule" character varying(20) NOT NULL, "trade_id" integer NOT NULL, "product_code" character varying(31) NOT NULL, "buyer_id" uuid NOT NULL, "seller_id" uuid NOT NULL, "traded_at" TIMESTAMP WITH TIME ZONE NOT NULL, "figures" jsonb NOT NULL, CONSTRAINT "PK_afdcf82e72c2ee4b1c6e3f949b3" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_surveillance_hits_seller" ON "surveillance_hits"  ("seller_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_surveillance_hits_buyer" ON "surveillance_hits"  ("buyer_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_surveillance_hits_alert" ON "surveillance_hits"  ("alert_id", "trade_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "ux_surveillance_hits_trade" ON "surveillance_hits"  ("rule", "trade_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "surveillance_alerts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "rule" character varying(20) NOT NULL, "subject_key" character varying(200) NOT NULL, "status" character varying(10) NOT NULL DEFAULT 'open', "product_code" character varying(31), "account_id" uuid, "other_account_id" uuid, "figures" jsonb NOT NULL, "hits" integer NOT NULL DEFAULT '1', "raised_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "last_seen_at" TIMESTAMP WITH TIME ZONE NOT NULL, "ended_at" TIMESTAMP WITH TIME ZONE, "outcome" character varying(10), "note" character varying(1000), "closed_by_id" uuid, "closed_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "ck_surveillance_alerts_status" CHECK ("status" IN ('open', 'closed') AND ("status" = 'open') = ("closed_at" IS NULL)), CONSTRAINT "PK_a6b951bec2cad163ee1cf4065b9" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_surveillance_alerts_status" ON "surveillance_alerts"  ("status", "last_seen_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_surveillance_alerts_subject" ON "surveillance_alerts"  ("subject_key", "raised_at") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "ux_surveillance_alerts_open" ON "surveillance_alerts"  ("rule", "subject_key") WHERE "status" = 'open'`,
    );
    await queryRunner.query(
      `CREATE TABLE "surveillance_cursor" ("id" smallint NOT NULL DEFAULT '1', "last_trade_id" integer NOT NULL DEFAULT '0', CONSTRAINT "ck_surveillance_cursor_one" CHECK ("id" = 1), CONSTRAINT "PK_50624769d788279e48efa5b9868" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "surveillance_settings_changes" ("id" BIGSERIAL NOT NULL, "changed_by_id" uuid NOT NULL, "changed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "before" jsonb NOT NULL, "after" jsonb NOT NULL, CONSTRAINT "PK_ca50c2399c08c697362ff29d5a4" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "surveillance_settings" ("id" smallint NOT NULL DEFAULT '1', "price_far_enabled" boolean NOT NULL DEFAULT true, "price_far_bps" integer NOT NULL DEFAULT '500', "price_far_hours" integer NOT NULL DEFAULT '24', "pair_enabled" boolean NOT NULL DEFAULT true, "pair_trades" integer NOT NULL DEFAULT '5', "pair_days" integer NOT NULL DEFAULT '7', "move_enabled" boolean NOT NULL DEFAULT true, "move_bps" integer NOT NULL DEFAULT '500', "move_minutes" integer NOT NULL DEFAULT '60', "holding_enabled" boolean NOT NULL DEFAULT true, "holding_bps" integer NOT NULL DEFAULT '5000', "holding_min_kg" bigint NOT NULL DEFAULT '5000', "updated_by_id" uuid, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_surveillance_settings_one" CHECK ("id" = 1), CONSTRAINT "PK_e21c5983245703107777b70301a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `INSERT INTO "surveillance_settings" ("id") VALUES (1)`,
    );
    await queryRunner.query(
      `INSERT INTO "surveillance_cursor" ("id") VALUES (1)`,
    );
    await queryRunner.query(
      `ALTER TABLE "surveillance_hits" ADD CONSTRAINT "FK_cf412a55f9a4e6944669fb7802d" FOREIGN KEY ("alert_id") REFERENCES "surveillance_alerts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "surveillance_hits" DROP CONSTRAINT "FK_cf412a55f9a4e6944669fb7802d"`,
    );
    await queryRunner.query(`DROP TABLE "surveillance_settings"`);
    await queryRunner.query(`DROP TABLE "surveillance_settings_changes"`);
    await queryRunner.query(`DROP TABLE "surveillance_cursor"`);
    await queryRunner.query(
      `DROP INDEX "public"."ux_surveillance_alerts_open"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."ix_surveillance_alerts_subject"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."ix_surveillance_alerts_status"`,
    );
    await queryRunner.query(`DROP TABLE "surveillance_alerts"`);
    await queryRunner.query(`DROP INDEX "public"."ux_surveillance_hits_trade"`);
    await queryRunner.query(`DROP INDEX "public"."ix_surveillance_hits_alert"`);
    await queryRunner.query(`DROP INDEX "public"."ix_surveillance_hits_buyer"`);
    await queryRunner.query(
      `DROP INDEX "public"."ix_surveillance_hits_seller"`,
    );
    await queryRunner.query(`DROP TABLE "surveillance_hits"`);
  }
}
