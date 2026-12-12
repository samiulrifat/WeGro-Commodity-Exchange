import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Seller's choice (TODO item 44): once a receipt is issued its holder says
 * what the crop is for: For Sale, a New Loan against it, or settling a
 * WeGro loan with it. Only crop for sale can be sold or collected.
 */
export class ReceiptPurpose1792760000000 implements MigrationInterface {
  name = 'ReceiptPurpose1792760000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "purpose" character varying(16) NOT NULL DEFAULT 'not_chosen'`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD CONSTRAINT "ck_warehouse_receipts_purpose" CHECK ("purpose" IN ('not_chosen', 'for_sale', 'new_loan', 'loan_settlement'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP CONSTRAINT "ck_warehouse_receipts_purpose"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "purpose"`,
    );
  }
}
