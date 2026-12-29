import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A WeGro loan application goes through office staff in turn: Operations
 * records it, CRM recommends its terms, the seller accepts a lower amount,
 * Accounts disburses it or sends it back. Each step's person and time.
 */
export class LoanSteps1798700000000 implements MigrationInterface {
  name = 'LoanSteps1798700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "loans"
         ADD "recorded_by_id" uuid,
         ADD "recorded_at" TIMESTAMP WITH TIME ZONE,
         ADD "record_note" character varying(500),
         ADD "recommended_by_id" uuid,
         ADD "recommended_at" TIMESTAMP WITH TIME ZONE,
         ADD "accepted_at" TIMESTAMP WITH TIME ZONE,
         ADD "sent_back_reason" character varying(500),
         ADD "sent_back_by_id" uuid,
         ADD "sent_back_at" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "loans"
         DROP COLUMN "sent_back_at",
         DROP COLUMN "sent_back_by_id",
         DROP COLUMN "sent_back_reason",
         DROP COLUMN "accepted_at",
         DROP COLUMN "recommended_at",
         DROP COLUMN "recommended_by_id",
         DROP COLUMN "record_note",
         DROP COLUMN "recorded_at",
         DROP COLUMN "recorded_by_id"`,
    );
  }
}
