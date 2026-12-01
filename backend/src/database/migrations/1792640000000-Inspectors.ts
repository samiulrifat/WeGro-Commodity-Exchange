import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Quality inspectors' sites (TODO item 13): which sites each inspector
 * covers, kept from the ledger's InspectorAssigned.
 */
export class Inspectors1792640000000 implements MigrationInterface {
  name = 'Inspectors1792640000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "warehouse_inspectors" ("inspector_id" uuid NOT NULL, "site_id" uuid NOT NULL, "assigned" boolean NOT NULL, "chain_event_block" bigint NOT NULL DEFAULT '-1', "chain_event_log" integer NOT NULL DEFAULT '-1', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_17c6f56b11209629d40d1adf03c" PRIMARY KEY ("inspector_id", "site_id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_warehouse_inspectors_site" ON "warehouse_inspectors"  ("site_id") WHERE "assigned"`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "ix_warehouse_inspectors_site"`);
    await queryRunner.query(`DROP TABLE "warehouse_inspectors"`);
  }
}
