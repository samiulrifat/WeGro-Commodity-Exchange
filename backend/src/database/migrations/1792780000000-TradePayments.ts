import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Trades wait for payment (TODO item 46): a match holds the crop on the
 * seller's receipt until Accounts confirms the buyer paid WeGro, within
 * 5 days; unpaid past that, it goes back to the seller. Trades made before
 * were settled at once, so they count as paid when they were made.
 */
export class TradePayments1792780000000 implements MigrationInterface {
  name = 'TradePayments1792780000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "status" character varying(16) DEFAULT 'paid'`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ALTER COLUMN "status" SET DEFAULT 'awaiting_payment'`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "due_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "paid_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `UPDATE "trades" SET "due_at" = "traded_at", "paid_at" = "traded_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ALTER COLUMN "due_at" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "expired_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(`ALTER TABLE "trades" ADD "payment_ref_enc" text`);
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "payment_ref_hash" character(66)`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "paid_confirmed_by_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ALTER COLUMN "new_receipt_id" DROP NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_trades_payment_ref" ON "trades" ("payment_ref_hash") WHERE "payment_ref_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trades_paid" ON "trades" ("product_code", "paid_at") WHERE "status" = 'paid'`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trades_due" ON "trades" ("due_at") WHERE "status" = 'awaiting_payment'`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ADD CONSTRAINT "ck_trades_status" CHECK ("status" IS NULL OR "status" IN ('awaiting_payment', 'paid', 'expired'))`,
    );
  }

  /** Going back keeps only the trades that were paid. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "trades" DROP CONSTRAINT "ck_trades_status"`,
    );
    await queryRunner.query(`DROP INDEX "ix_trades_due"`);
    await queryRunner.query(`DROP INDEX "ix_trades_paid"`);
    await queryRunner.query(`DROP INDEX "uq_trades_payment_ref"`);
    await queryRunner.query(`DELETE FROM "trades" WHERE "status" <> 'paid'`);
    await queryRunner.query(
      `ALTER TABLE "trades" ALTER COLUMN "new_receipt_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" DROP COLUMN "paid_confirmed_by_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" DROP COLUMN "payment_ref_hash"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" DROP COLUMN "payment_ref_enc"`,
    );
    await queryRunner.query(`ALTER TABLE "trades" DROP COLUMN "expired_at"`);
    await queryRunner.query(`ALTER TABLE "trades" DROP COLUMN "paid_at"`);
    await queryRunner.query(`ALTER TABLE "trades" DROP COLUMN "due_at"`);
    await queryRunner.query(`ALTER TABLE "trades" DROP COLUMN "status"`);
  }
}
