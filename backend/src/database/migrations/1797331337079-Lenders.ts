import { MigrationInterface, QueryRunner } from 'typeorm';

export class Lenders1797331337079 implements MigrationInterface {
  name = 'Lenders1797331337079';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "lenders" ("id" uuid NOT NULL, "kind" character varying(10) NOT NULL, "bank_code" smallint, "name" character varying(100) NOT NULL, "name_bn" character varying(100) NOT NULL, "active" boolean NOT NULL DEFAULT true, "details_hash" character(66) NOT NULL, "on_ledger" boolean NOT NULL DEFAULT false, "added_by_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_lenders_kind" CHECK (("kind" = 'wegro' AND "bank_code" IS NULL) OR ("kind" = 'bank' AND "bank_code" IS NOT NULL)), CONSTRAINT "PK_dec2ebd30bfaed645ddcb20229f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_lenders_bank" ON "lenders"  ("bank_code") WHERE "bank_code" IS NOT NULL`,
    );
    // WeGro lends from the start (LoanBook adds it at deployment).
    await queryRunner.query(
      `INSERT INTO "lenders" ("id", "kind", "name", "name_bn", "details_hash", "on_ledger") VALUES ('00000000-0000-4000-8000-000000000001', 'wegro', 'WeGro', 'WeGro', '0x82eb10a532247af4381cca01fa36a53a724e2589343e3934516246b6a06bc05f', true)`,
    );
    await queryRunner.query(`ALTER TABLE "users" ADD "lender_id" uuid`);
    await queryRunner.query(
      `CREATE INDEX "ix_users_lender" ON "users"  ("lender_id") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."ix_users_lender"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "lender_id"`);
    await queryRunner.query(`DROP INDEX "public"."uq_lenders_bank"`);
    await queryRunner.query(`DROP TABLE "lenders"`);
  }
}
