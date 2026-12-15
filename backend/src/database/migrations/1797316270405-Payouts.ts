import { MigrationInterface, QueryRunner } from 'typeorm';

export class Payouts1797316270405 implements MigrationInterface {
  name = 'Payouts1797316270405';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "exchange_settings" ("id" smallint NOT NULL DEFAULT '1', "commission_bps" smallint NOT NULL DEFAULT '100', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_exchange_settings_commission" CHECK ("commission_bps" BETWEEN 0 AND 1000), CONSTRAINT "ck_exchange_settings_one" CHECK ("id" = 1), CONSTRAINT "PK_48f5730ce6881caf75f279d0a5d" PRIMARY KEY ("id"))`,
    );
    // The ledger starts at 1%.
    await queryRunner.query(
      `INSERT INTO "exchange_settings" ("id", "commission_bps") VALUES (1, 100)`,
    );
    await queryRunner.query(
      `CREATE TABLE "trade_costs" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "trade_id" integer NOT NULL, "description" character varying(200) NOT NULL, "amount" bigint NOT NULL, "added_by_id" uuid NOT NULL, CONSTRAINT "ck_trade_costs_amount" CHECK ("amount" > 0), CONSTRAINT "PK_35d0867bfb95c4c392464889834" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trade_costs_trade" ON "trade_costs"  ("trade_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "commission_bps" smallint`,
    );
    await queryRunner.query(`ALTER TABLE "trades" ADD "payout_amount" bigint`);
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "payout_bank_account_id" uuid`,
    );
    await queryRunner.query(`ALTER TABLE "trades" ADD "payout_ref_enc" text`);
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "payout_ref_hash" character(66)`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "payout_hash" character(66)`,
    );
    await queryRunner.query(`ALTER TABLE "trades" ADD "paid_out_by_id" uuid`);
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "paid_out_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "expected_payable" bigint`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "expected_basis" character varying(10)`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "expected_commission_bps" smallint`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "expected_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_trades_payout_ref" ON "trades"  ("payout_ref_hash") WHERE "payout_ref_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trades_to_pay_out" ON "trades"  ("paid_at") WHERE "status" = 'paid' AND "paid_out_at" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ADD CONSTRAINT "ck_trades_commission" CHECK ("commission_bps" IS NULL OR "commission_bps" BETWEEN 0 AND 1000)`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD CONSTRAINT "ck_warehouse_receipts_expected_basis" CHECK ("expected_basis" IS NULL OR "expected_basis" IN ('average', 'last', 'reference'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP CONSTRAINT "ck_warehouse_receipts_expected_basis"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" DROP CONSTRAINT "ck_trades_commission"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_trades_to_pay_out"`);
    await queryRunner.query(`DROP INDEX "public"."uq_trades_payout_ref"`);
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "expected_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "expected_commission_bps"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "expected_basis"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "expected_payable"`,
    );
    await queryRunner.query(`ALTER TABLE "trades" DROP COLUMN "paid_out_at"`);
    await queryRunner.query(
      `ALTER TABLE "trades" DROP COLUMN "paid_out_by_id"`,
    );
    await queryRunner.query(`ALTER TABLE "trades" DROP COLUMN "payout_hash"`);
    await queryRunner.query(
      `ALTER TABLE "trades" DROP COLUMN "payout_ref_hash"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" DROP COLUMN "payout_ref_enc"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" DROP COLUMN "payout_bank_account_id"`,
    );
    await queryRunner.query(`ALTER TABLE "trades" DROP COLUMN "payout_amount"`);
    await queryRunner.query(
      `ALTER TABLE "trades" DROP COLUMN "commission_bps"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_trade_costs_trade"`);
    await queryRunner.query(`DROP TABLE "trade_costs"`);
    await queryRunner.query(`DROP TABLE "exchange_settings"`);
  }
}
