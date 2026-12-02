import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Deposits with two people (TODO item 16): a receipt row starts as an
 * intake an operator recorded (pending) for a standard product, with its
 * quality readings and the warehouse units it took, until an inspector
 * confirms or rejects it. A site's size becomes its number of 1-tonne lots
 * (existing sites: their capacity, rounded up, or 10), and the register of
 * filled 100 kg units.
 */
export class IntakeAndLots1792660000000 implements MigrationInterface {
  name = 'IntakeAndLots1792660000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "lot_units" ("site_id" uuid NOT NULL, "lot" integer NOT NULL, "unit" integer NOT NULL, "receipt_id" character(66) NOT NULL, "product_code" character varying(31) NOT NULL, CONSTRAINT "ck_lot_units_place" CHECK ("lot" > 0 AND "unit" BETWEEN 1 AND 10), CONSTRAINT "PK_25dccdf49d1a75bf11672b26e5f" PRIMARY KEY ("site_id", "lot", "unit"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_lot_units_receipt" ON "lot_units"  ("receipt_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_sites" ADD "lot_count" integer`,
    );
    await queryRunner.query(
      `UPDATE "warehouse_sites" SET "lot_count" = GREATEST(1, CEIL(COALESCE("capacity_kg", 10000) / 1000.0))`,
    );
    await queryRunner.query(
      `UPDATE "warehouse_sites" SET "capacity_kg" = "lot_count" * 1000`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_sites" ALTER COLUMN "lot_count" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "product_code" character varying(31)`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "readings" jsonb NOT NULL DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "placements" jsonb NOT NULL DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "decided_by_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "decided_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "rejection_reason" character varying(500)`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP CONSTRAINT "ck_warehouse_receipts_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD CONSTRAINT "ck_warehouse_receipts_status" CHECK ("status" IN ('submitted', 'pending', 'rejected', 'issued', 'listed', 'sold', 'collected', 'sold_out'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_sites" ADD CONSTRAINT "ck_warehouse_sites_lots" CHECK ("lot_count" > 0)`,
    );
    await queryRunner.query(
      `ALTER TABLE "lot_units" ADD CONSTRAINT "FK_d60fd5ca1c29ca3483ae3140671" FOREIGN KEY ("receipt_id") REFERENCES "warehouse_receipts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "lot_units" DROP CONSTRAINT "FK_d60fd5ca1c29ca3483ae3140671"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_sites" DROP CONSTRAINT "ck_warehouse_sites_lots"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP CONSTRAINT "ck_warehouse_receipts_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD CONSTRAINT "ck_warehouse_receipts_status" CHECK ("status" IN ('submitted', 'issued', 'listed', 'sold', 'collected', 'sold_out'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "rejection_reason"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "decided_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "decided_by_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "placements"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "readings"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "product_code"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_sites" DROP COLUMN "lot_count"`,
    );
    await queryRunner.query(`DROP INDEX "ix_lot_units_receipt"`);
    await queryRunner.query(`DROP TABLE "lot_units"`);
  }
}
