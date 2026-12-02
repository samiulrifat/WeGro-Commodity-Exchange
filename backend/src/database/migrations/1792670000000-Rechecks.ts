import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Re-checks with two people (TODO item 18): a re-check an operator records
 * waits for an inspector of the site (pending), who confirms it (the term
 * is extended: recorded) or rejects it with a reason. Each records a
 * reading for the product's quality limits.
 */
export class Rechecks1792670000000 implements MigrationInterface {
  name = 'Rechecks1792670000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" DROP CONSTRAINT "ck_receipt_rechecks_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" ADD CONSTRAINT "ck_receipt_rechecks_status" CHECK ("status" IN ('submitted', 'pending', 'recorded', 'rejected'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" ADD "readings" jsonb NOT NULL DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" ADD "decided_by_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" ADD "decided_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" ADD "rejection_reason" character varying(500)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" DROP CONSTRAINT "ck_receipt_rechecks_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" ADD CONSTRAINT "ck_receipt_rechecks_status" CHECK ("status" IN ('submitted', 'recorded'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" DROP COLUMN "rejection_reason"`,
    );
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" DROP COLUMN "decided_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" DROP COLUMN "decided_by_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" DROP COLUMN "readings"`,
    );
  }
}
