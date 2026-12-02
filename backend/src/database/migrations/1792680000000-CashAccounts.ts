import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cash accounts (TODO items 20 and 21): traders' pay-ins with their proof
 * files, recorded by one Accounts person and approved by another; each
 * trader's balance as the cash ledger holds it; and payment accounts marked
 * as holding traders' balances.
 */
export class CashAccounts1792680000000 implements MigrationInterface {
  name = 'CashAccounts1792680000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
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
      `ALTER TABLE "payment_accounts" ADD "holds_balances" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "pay_in_files" ADD CONSTRAINT "FK_21a4e0ae7580f1aa609bb65aab4" FOREIGN KEY ("pay_in_id") REFERENCES "pay_ins"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "pay_in_files" DROP CONSTRAINT "FK_21a4e0ae7580f1aa609bb65aab4"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payment_accounts" DROP COLUMN "holds_balances"`,
    );
    await queryRunner.query(`DROP INDEX "ix_pay_in_files_pay_in"`);
    await queryRunner.query(`DROP TABLE "pay_in_files"`);
    await queryRunner.query(`DROP INDEX "ix_pay_ins_participant"`);
    await queryRunner.query(`DROP INDEX "ix_pay_ins_open"`);
    await queryRunner.query(`DROP INDEX "uq_pay_ins_statement_ref"`);
    await queryRunner.query(`DROP TABLE "pay_ins"`);
    await queryRunner.query(`DROP TABLE "cash_balances"`);
  }
}
