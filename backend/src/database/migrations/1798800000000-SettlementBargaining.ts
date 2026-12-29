import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Loan Settlement agreed step by step: Output offers terms, the seller
 * answers, Output confirms. Each offer and answer kept; the commission and
 * what is over, with its payout by Accounts and their Other Costs.
 */
export class SettlementBargaining1798800000000 implements MigrationInterface {
  name = 'SettlementBargaining1798800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "uq_loan_settlements_sending"`,
    );
    await queryRunner.query(
      `CREATE TABLE "settlement_costs" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "settlement_id" uuid NOT NULL, "description" character varying(200) NOT NULL, "amount" bigint NOT NULL, "added_by_id" uuid NOT NULL, CONSTRAINT "ck_settlement_costs_amount" CHECK ("amount" > 0), CONSTRAINT "PK_5096277e6c09526e4b61e2abcbc" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_settlement_costs_settlement" ON "settlement_costs"  ("settlement_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "settlement_steps" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "settlement_id" uuid NOT NULL, "step" character varying(10) NOT NULL, "by_id" uuid, "price_per_kg" bigint, "amount_owed" bigint, "loan_id" uuid, "at" TIMESTAMP WITH TIME ZONE NOT NULL, "chain_event_block" bigint NOT NULL, "chain_event_log" integer NOT NULL, CONSTRAINT "PK_e5a21cfe9fdbd744213a87f3ade" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_settlement_steps_event" ON "settlement_steps"  ("chain_event_block", "chain_event_log") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_settlement_steps_settlement" ON "settlement_steps"  ("settlement_id", "at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "commission_bps" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "commission" bigint`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "extra" bigint`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "confirmed_by_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "step_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "payout_amount" bigint`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "payout_bank_account_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "payout_ref_enc" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "payout_ref_hash" character(66)`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "payout_hash" character(66)`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "paid_out_by_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "paid_out_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_loan_settlements_payout_ref" ON "loan_settlements"  ("payout_ref_hash") WHERE "payout_ref_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_loan_settlements_to_pay_out" ON "loan_settlements"  ("decided_at") WHERE "status" = 'settled' AND "extra" > 0 AND "paid_out_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_loan_settlements_open" ON "loan_settlements"  ("receipt_id") WHERE "status" IN ('submitted', 'offered', 'countered', 'agreed')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "uq_loan_settlements_open"`);
    await queryRunner.query(
      `DROP INDEX "ix_loan_settlements_to_pay_out"`,
    );
    await queryRunner.query(
      `DROP INDEX "uq_loan_settlements_payout_ref"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "paid_out_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "paid_out_by_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "payout_hash"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "payout_ref_hash"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "payout_ref_enc"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "payout_bank_account_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "payout_amount"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "step_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "confirmed_by_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "extra"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "commission"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "commission_bps"`,
    );
    await queryRunner.query(
      `DROP INDEX "ix_settlement_steps_settlement"`,
    );
    await queryRunner.query(`DROP INDEX "uq_settlement_steps_event"`);
    await queryRunner.query(`DROP TABLE "settlement_steps"`);
    await queryRunner.query(
      `DROP INDEX "ix_settlement_costs_settlement"`,
    );
    await queryRunner.query(`DROP TABLE "settlement_costs"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_loan_settlements_sending" ON "loan_settlements" USING btree ("receipt_id") WHERE ((status)::text = 'submitted'::text)`,
    );
  }
}
