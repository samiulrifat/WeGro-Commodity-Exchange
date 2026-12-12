import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Quality check first (TODO item 43): an inspector issues a quality
 * certificate (QC) for crop a seller brought, and an operator takes the crop
 * in against it, which issues the receipt at once. The pending intake, and
 * the inspector's confirmation or rejection kept on the receipt, go.
 */
export class QualityChecks1792750000000 implements MigrationInterface {
  name = 'QualityChecks1792750000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "quality_checks" ("id" character(66) NOT NULL, "site_id" uuid NOT NULL, "seller_id" uuid NOT NULL, "product_code" character varying(31) NOT NULL, "produce_code" character varying(31) NOT NULL, "quantity" bigint NOT NULL, "readings" jsonb NOT NULL DEFAULT '[]', "bag_count" integer, "moisture_percent" numeric(4,1), "notes" character varying(1000), "checked_on" date NOT NULL, "valid_until" date NOT NULL, "details_hash" character(66) NOT NULL, "inspector_id" uuid NOT NULL, "status" character varying(12) NOT NULL, "receipt_id" character(66), "issued_at" TIMESTAMP WITH TIME ZONE, "used_at" TIMESTAMP WITH TIME ZONE, "withdrawn_at" TIMESTAMP WITH TIME ZONE, "withdrawal_reason" character varying(500), "chain_event_block" bigint NOT NULL DEFAULT '-1', "chain_event_log" integer NOT NULL DEFAULT '-1', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_quality_checks_quantity" CHECK ("quantity" > 0 AND "quantity" % 100 = 0), CONSTRAINT "ck_quality_checks_status" CHECK ("status" IN ('submitted', 'issued', 'used', 'withdrawn')), CONSTRAINT "PK_f9d52a9f227cd4f72dc1eef4367" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_quality_checks_receipt" ON "quality_checks"  ("receipt_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_quality_checks_seller" ON "quality_checks"  ("seller_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_quality_checks_site_status" ON "quality_checks"  ("site_id", "status") `,
    );
    // Intakes no longer wait for an inspector, and none are turned down.
    await queryRunner.query(
      `DELETE FROM "lot_units" WHERE "receipt_id" IN (SELECT "id" FROM "warehouse_receipts" WHERE "status" IN ('pending', 'rejected'))`,
    );
    await queryRunner.query(
      `DELETE FROM "warehouse_receipts" WHERE "status" IN ('pending', 'rejected')`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP CONSTRAINT "ck_warehouse_receipts_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD CONSTRAINT "ck_warehouse_receipts_status" CHECK ("status" IN ('submitted', 'issued', 'collected', 'sold_out'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "decided_by_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "decided_at"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "rejection_reason"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "quality_check_id" character(66)`,
    );
    await queryRunner.query(
      `ALTER TABLE "quality_checks" ADD CONSTRAINT "FK_e6623e723e7bb6dc392152290fa" FOREIGN KEY ("site_id") REFERENCES "warehouse_sites"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "quality_checks" ADD CONSTRAINT "FK_9f1b35805740dd5bbdda29bcdf4" FOREIGN KEY ("seller_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "quality_checks" ADD CONSTRAINT "FK_036a97ba8cf7b6e4cd800357776" FOREIGN KEY ("inspector_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "quality_checks" DROP CONSTRAINT "FK_036a97ba8cf7b6e4cd800357776"`,
    );
    await queryRunner.query(
      `ALTER TABLE "quality_checks" DROP CONSTRAINT "FK_9f1b35805740dd5bbdda29bcdf4"`,
    );
    await queryRunner.query(
      `ALTER TABLE "quality_checks" DROP CONSTRAINT "FK_e6623e723e7bb6dc392152290fa"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP COLUMN "quality_check_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "rejection_reason" character varying(500)`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "decided_at" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD "decided_by_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP CONSTRAINT "ck_warehouse_receipts_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD CONSTRAINT "ck_warehouse_receipts_status" CHECK ("status" IN ('submitted', 'pending', 'rejected', 'issued', 'collected', 'sold_out'))`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."ix_quality_checks_site_status"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_quality_checks_seller"`);
    await queryRunner.query(`DROP INDEX "public"."uq_quality_checks_receipt"`);
    await queryRunner.query(`DROP TABLE "quality_checks"`);
  }
}
