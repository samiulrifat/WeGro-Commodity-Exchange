import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Item 54: the inspector decides at the QC how many kg of the crop one
 * warehouse unit holds (10 to 200); the weight is whole units of it, and the
 * receipt and its parts keep it. Storage Bay goes: the lot register shows
 * where crop sits. Rows from before held 100 kg a unit.
 */
export class UnitSizes1797917000176 implements MigrationInterface {
  name = 'UnitSizes1797917000176';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "quality_checks" ADD "unit_kg" integer NOT NULL DEFAULT 100`,
    );
    await queryRunner.query(
      `ALTER TABLE "quality_checks" ALTER COLUMN "unit_kg" DROP DEFAULT`,
    );
    await queryRunner.query(
      `ALTER TABLE "quality_checks" DROP CONSTRAINT "ck_quality_checks_quantity"`,
    );
    await queryRunner.query(
      `ALTER TABLE "quality_checks" ADD CONSTRAINT "ck_quality_checks_quantity" CHECK ("quantity" > 0 AND "unit_kg" BETWEEN 10 AND 200 AND "quantity" % "unit_kg" = 0)`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "unit_kg" integer NOT NULL DEFAULT 100`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ALTER COLUMN "unit_kg" DROP DEFAULT`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD CONSTRAINT "ck_warehouse_receipts_units" CHECK ("unit_kg" BETWEEN 10 AND 200 AND "quantity" % "unit_kg" = 0)`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "storage_bay"`,
    );
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" DROP COLUMN "storage_bay"`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "receipt_rechecks" ADD "storage_bay" character varying(40)`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "storage_bay" character varying(40)`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP CONSTRAINT "ck_warehouse_receipts_units"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "unit_kg"`,
    );
    await queryRunner.query(
      `ALTER TABLE "quality_checks" DROP CONSTRAINT "ck_quality_checks_quantity"`,
    );
    await queryRunner.query(
      `ALTER TABLE "quality_checks" ADD CONSTRAINT "ck_quality_checks_quantity" CHECK ("quantity" > 0 AND "quantity" % 100 = 0)`,
    );
    await queryRunner.query(
      `ALTER TABLE "quality_checks" DROP COLUMN "unit_kg"`,
    );
  }
}
