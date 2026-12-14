import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cash accounts removed (TODO item 45): no pay-ins, withdrawals, balances
 * or daily reconciliation, and the order book holds no money and charges
 * no fee. Buyers pay WeGro for each trade instead (items 46 to 48).
 * Payment accounts and participants' bank details stay. Going back brings
 * the tables back empty.
 */
export class CashRemoved1792770000000 implements MigrationInterface {
  name = 'CashRemoved1792770000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "reconciliation_lines"`);
    await queryRunner.query(`DROP TABLE "reconciliations"`);
    await queryRunner.query(`DROP TABLE "withdrawals"`);
    await queryRunner.query(`DROP TABLE "pay_in_files"`);
    await queryRunner.query(`DROP TABLE "pay_ins"`);
    await queryRunner.query(`DROP TABLE "cash_balances"`);
    await queryRunner.query(`DROP TABLE "cash_moves"`);
    await queryRunner.query(
      `ALTER TABLE "orders" DROP CONSTRAINT "ck_orders_amounts"`,
    );
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "locked"`);
    await queryRunner.query(
      `ALTER TABLE "orders" ADD CONSTRAINT "ck_orders_amounts" CHECK ("quantity" > 0 AND "remaining" >= 0 AND "remaining" <= "quantity" AND "price" > 0)`,
    );
    await queryRunner.query(`ALTER TABLE "trades" DROP COLUMN "buyer_fee"`);
    await queryRunner.query(`ALTER TABLE "trades" DROP COLUMN "seller_fee"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "seller_fee" bigint NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "buyer_fee" bigint NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ALTER COLUMN "seller_fee" DROP DEFAULT`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ALTER COLUMN "buyer_fee" DROP DEFAULT`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" DROP CONSTRAINT "ck_orders_amounts"`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "locked" bigint NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD CONSTRAINT "ck_orders_amounts" CHECK ("quantity" > 0 AND "remaining" >= 0 AND "remaining" <= "quantity" AND "price" > 0 AND "locked" >= 0)`,
    );
    await queryRunner.query(
      `CREATE TABLE "cash_balances" ("participant_id" uuid NOT NULL, "available" bigint NOT NULL DEFAULT '0', "locked" bigint NOT NULL DEFAULT '0', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_cash_balances_amounts" CHECK ("available" >= 0 AND "locked" >= 0), CONSTRAINT "PK_0b32a6b60fe5395823a9f7fae47" PRIMARY KEY ("participant_id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "pay_ins" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "participant_id" uuid NOT NULL, "payment_account_id" uuid NOT NULL, "amount" bigint NOT NULL, "transferred_on" date NOT NULL, "method" character varying(12) NOT NULL, "bank_name" character varying(100), "branch_name" character varying(100), "district_name" character varying(100), "routing_number" character(9), "reference_enc" text, "note" character varying(500), "status" character varying(10) NOT NULL, "credited_amount" bigint, "statement_ref_enc" text, "statement_ref_hash" character(66), "recorded_by_id" uuid, "recorded_at" TIMESTAMP WITH TIME ZONE, "decided_by_id" uuid, "decided_at" TIMESTAMP WITH TIME ZONE, "rejection_reason" character varying(300), CONSTRAINT "ck_pay_ins_method" CHECK ("method" IN ('bank_deposit', 'cash', 'cheque')), CONSTRAINT "ck_pay_ins_status" CHECK ("status" IN ('submitted', 'recorded', 'approved', 'rejected')), CONSTRAINT "ck_pay_ins_credited" CHECK ("credited_amount" IS NULL OR "credited_amount" > 0), CONSTRAINT "ck_pay_ins_amount" CHECK ("amount" > 0), CONSTRAINT "PK_ca3f6b3638fe2a629a9c1dafc96" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_pay_ins_statement_ref" ON "pay_ins"  ("statement_ref_hash") WHERE "statement_ref_hash" IS NOT NULL AND "status" <> 'rejected'`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_pay_ins_open" ON "pay_ins"  ("created_at") WHERE "status" IN ('submitted', 'recorded')`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_pay_ins_participant" ON "pay_ins"  ("participant_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "pay_in_files" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "pay_in_id" uuid NOT NULL, "mime_type" character varying(40) NOT NULL, "size_bytes" integer NOT NULL, "sha256" character(64) NOT NULL, "storage_path" character varying(200) NOT NULL, CONSTRAINT "PK_53a71b3c9aa1e10fdd006abb9f7" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_pay_in_files_pay_in" ON "pay_in_files"  ("pay_in_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "pay_in_files" ADD CONSTRAINT "FK_21a4e0ae7580f1aa609bb65aab4" FOREIGN KEY ("pay_in_id") REFERENCES "pay_ins"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `CREATE TABLE "withdrawals" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "participant_id" uuid NOT NULL, "amount" bigint NOT NULL, "holder_name" character varying(100) NOT NULL, "bank_name" character varying(100) NOT NULL, "branch_name" character varying(100) NOT NULL, "district_name" character varying(100), "routing_number" character(9) NOT NULL, "account_number_enc" text NOT NULL, "status" character varying(10) NOT NULL, "payout_ref_enc" text, "payout_ref_hash" character(66), "paid_by_id" uuid, "paid_at" TIMESTAMP WITH TIME ZONE, "decided_by_id" uuid, "decided_at" TIMESTAMP WITH TIME ZONE, "refusal_reason" character varying(300), "return_reason" character varying(300), CONSTRAINT "ck_withdrawals_status" CHECK ("status" IN ('submitted', 'requested', 'paid', 'confirmed', 'refused', 'cancelled')), CONSTRAINT "ck_withdrawals_amount" CHECK ("amount" > 0), CONSTRAINT "PK_9871ec481baa7755f8bd8b7c7e9" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_withdrawals_payout_ref" ON "withdrawals"  ("payout_ref_hash") WHERE "payout_ref_hash" IS NOT NULL AND "status" IN ('paid', 'confirmed')`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_withdrawals_open" ON "withdrawals"  ("created_at") WHERE "status" IN ('requested', 'paid')`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_withdrawals_participant" ON "withdrawals"  ("participant_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "reconciliations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "day" date NOT NULL, "bank_total" bigint NOT NULL, "ledger_total" bigint NOT NULL, "pending_pay_ins" bigint NOT NULL, "unconfirmed_payouts" bigint NOT NULL, "difference" bigint NOT NULL, "status" character varying(10) NOT NULL, "note" character varying(500), "recorded_by_id" uuid NOT NULL, "recorded_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_reconciliations_status" CHECK ("status" IN ('matched', 'mismatch')), CONSTRAINT "PK_110f3839ca29e2fd8ff4aaec7b8" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_reconciliations_day" ON "reconciliations"  ("day") `,
    );
    await queryRunner.query(
      `CREATE TABLE "reconciliation_lines" ("reconciliation_id" uuid NOT NULL, "payment_account_id" uuid NOT NULL, "balance" bigint NOT NULL, CONSTRAINT "PK_fc7943bd868234933463101170c" PRIMARY KEY ("reconciliation_id", "payment_account_id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "reconciliation_lines" ADD CONSTRAINT "FK_12251ffeeecf64e48c157eed13f" FOREIGN KEY ("reconciliation_id") REFERENCES "reconciliations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `CREATE TABLE "cash_moves" ("block_number" integer NOT NULL, "log_index" integer NOT NULL, CONSTRAINT "PK_78ff67160c3670b1dd96bef8ff6" PRIMARY KEY ("block_number", "log_index"))`,
    );
  }
}
