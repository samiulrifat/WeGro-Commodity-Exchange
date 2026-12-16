import { MigrationInterface, QueryRunner } from 'typeorm';

export class LoanSettlements1797435907918 implements MigrationInterface {
  name = 'LoanSettlements1797435907918';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "loan_settlements" ("id" uuid NOT NULL, "receipt_id" character(66) NOT NULL, "seller_id" uuid NOT NULL, "status" character varying(12) NOT NULL DEFAULT 'submitted', "loan_ref_enc" text, "loan_ref_hash" character(66), "amount_owed" bigint, "price_per_kg" bigint, "quantity_taken" integer, "still_owed" bigint, "taken_receipt_id" character(66), "return_reason" text, "terms_hash" character(66) NOT NULL, "decided_by_id" uuid NOT NULL, "decided_at" TIMESTAMP WITH TIME ZONE, "chain_event_block" bigint NOT NULL DEFAULT '-1', "chain_event_log" integer NOT NULL DEFAULT '-1', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_6b09ea0c6458bc47bd1a69e28b4" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_loan_settlements_sending" ON "loan_settlements"  ("receipt_id") WHERE "status" = 'submitted'`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_loan_settlements_status" ON "loan_settlements"  ("status", "created_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_loan_settlements_seller" ON "loan_settlements"  ("seller_id", "status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_loan_settlements_taken" ON "loan_settlements"  ("taken_receipt_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_loan_settlements_receipt" ON "loan_settlements"  ("receipt_id") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."ix_loan_settlements_receipt"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_loan_settlements_taken"`);
    await queryRunner.query(`DROP INDEX "public"."ix_loan_settlements_seller"`);
    await queryRunner.query(`DROP INDEX "public"."ix_loan_settlements_status"`);
    await queryRunner.query(
      `DROP INDEX "public"."uq_loan_settlements_sending"`,
    );
    await queryRunner.query(`DROP TABLE "loan_settlements"`);
  }
}
