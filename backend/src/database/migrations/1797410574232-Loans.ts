import { MigrationInterface, QueryRunner } from 'typeorm';

export class Loans1797410574232 implements MigrationInterface {
  name = 'Loans1797410574232';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "loans" ("id" uuid NOT NULL, "receipt_id" character(66) NOT NULL, "borrower_id" uuid NOT NULL, "lender_id" uuid NOT NULL, "amount_asked" bigint NOT NULL, "term_months" smallint NOT NULL, "note" character varying(500), "details_hash" character(66) NOT NULL, "status" character varying(12) NOT NULL DEFAULT 'submitted', "decided_by_id" uuid, "decided_at" TIMESTAMP WITH TIME ZONE, "decline_reason" character varying(500), "amount" bigint, "rate_bps" integer, "due_on" date, "terms_hash" character(66), "payment_ref_enc" text, "payment_ref_hash" character(66), "closed_by_id" uuid, "closed_at" TIMESTAMP WITH TIME ZONE, "chain_event_block" bigint NOT NULL DEFAULT '-1', "chain_event_log" integer NOT NULL DEFAULT '-1', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_loans_term" CHECK ("term_months" BETWEEN 1 AND 60), CONSTRAINT "PK_5c6942c1e13e4de135c5203ee61" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_loans_payment_ref" ON "loans"  ("payment_ref_hash") WHERE "payment_ref_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_loans_borrower" ON "loans"  ("borrower_id", "status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_loans_lender" ON "loans"  ("lender_id", "status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_loans_receipt" ON "loans"  ("receipt_id") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."ix_loans_receipt"`);
    await queryRunner.query(`DROP INDEX "public"."ix_loans_lender"`);
    await queryRunner.query(`DROP INDEX "public"."ix_loans_borrower"`);
    await queryRunner.query(`DROP INDEX "public"."uq_loans_payment_ref"`);
    await queryRunner.query(`DROP TABLE "loans"`);
  }
}
