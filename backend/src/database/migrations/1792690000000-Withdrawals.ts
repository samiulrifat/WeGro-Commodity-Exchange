import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Taking money out (TODO item 22): traders' withdrawals to the bank
 * account they had verified when they asked, each paid by one Accounts
 * person and confirmed by another.
 */
export class Withdrawals1792690000000 implements MigrationInterface {
  name = 'Withdrawals1792690000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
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
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "ix_withdrawals_participant"`);
    await queryRunner.query(`DROP INDEX "ix_withdrawals_open"`);
    await queryRunner.query(`DROP INDEX "uq_withdrawals_payout_ref"`);
    await queryRunner.query(`DROP TABLE "withdrawals"`);
  }
}
