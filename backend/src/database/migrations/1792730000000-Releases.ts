import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Collection (TODO item 31): a holder's requests to collect a receipt's
 * kilograms, as the ledger holds them, with who collects and the gate code
 * kept encrypted. At most one open request per receipt. A receipt
 * collected in full now ends at 0 kg, like one sold out.
 */
export class Releases1792730000000 implements MigrationInterface {
  name = 'Releases1792730000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP CONSTRAINT "ck_warehouse_receipts_quantity"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD CONSTRAINT "ck_warehouse_receipts_quantity" CHECK ("quantity" >= 0 AND "quantity" <= "original_quantity" AND ("quantity" > 0 OR "status" IN ('sold_out', 'collected')))`,
    );
    await queryRunner.query(
      `CREATE TABLE "releases" ("id" uuid NOT NULL, "receipt_id" character(66) NOT NULL, "site_id" uuid NOT NULL, "holder_id" uuid NOT NULL, "quantity" integer NOT NULL, "handed_over" integer, "collector_name_enc" text, "collector_phone_enc" text, "collector_hash" character(66) NOT NULL, "code_enc" text NOT NULL, "code_tries" integer NOT NULL DEFAULT '0', "code_sent_at" TIMESTAMP WITH TIME ZONE NOT NULL, "handover_notes" text, "handover_hash" character(66), "operator_id" uuid, "handed_over_at" TIMESTAMP WITH TIME ZONE, "dispute_reason" text, "disputed_by_id" uuid, "disputed_at" TIMESTAMP WITH TIME ZONE, "resolution_reason" text, "resolved_by_id" uuid, "status" character varying(12) NOT NULL DEFAULT 'submitted', "requested_at" TIMESTAMP WITH TIME ZONE, "closed_at" TIMESTAMP WITH TIME ZONE, "tx_hash" character(66), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_releases_collector" CHECK (("collector_name_enc" IS NULL) = ("collector_phone_enc" IS NULL)), CONSTRAINT "ck_releases_quantity" CHECK ("quantity" > 0 AND ("handed_over" IS NULL OR "handed_over" BETWEEN 0 AND "quantity")), CONSTRAINT "ck_releases_status" CHECK ("status" IN ('submitted', 'requested', 'handed_over', 'disputed', 'closed', 'cancelled')), CONSTRAINT "PK_6b6fc2599a5a281dd44a7d64016" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "ux_releases_open" ON "releases"  ("receipt_id") WHERE "status" IN ('submitted', 'requested', 'handed_over', 'disputed')`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_releases_receipt" ON "releases"  ("receipt_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_releases_disputed" ON "releases"  ("disputed_at") WHERE "status" = 'disputed'`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_releases_site" ON "releases"  ("site_id", "created_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_releases_holder" ON "releases"  ("holder_id", "created_at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "releases" ADD CONSTRAINT "FK_ad33c42bf37df12e5a4d6a26abe" FOREIGN KEY ("site_id") REFERENCES "warehouse_sites"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "releases" ADD CONSTRAINT "FK_7aa08717226fe142d692fea1f7b" FOREIGN KEY ("holder_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "releases" DROP CONSTRAINT "FK_7aa08717226fe142d692fea1f7b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "releases" DROP CONSTRAINT "FK_ad33c42bf37df12e5a4d6a26abe"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_releases_holder"`);
    await queryRunner.query(`DROP INDEX "public"."ix_releases_site"`);
    await queryRunner.query(`DROP INDEX "public"."ix_releases_disputed"`);
    await queryRunner.query(`DROP INDEX "public"."ix_releases_receipt"`);
    await queryRunner.query(`DROP INDEX "public"."ux_releases_open"`);
    await queryRunner.query(`DROP TABLE "releases"`);
    // Before releases, a collected receipt kept its kilograms on it.
    await queryRunner.query(
      `UPDATE "warehouse_receipts" SET "quantity" = "original_quantity" WHERE "status" = 'collected' AND "quantity" = 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP CONSTRAINT "ck_warehouse_receipts_quantity"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD CONSTRAINT "ck_warehouse_receipts_quantity" CHECK ("quantity" >= 0 AND "quantity" <= "original_quantity" AND ("quantity" > 0 OR "status" = 'sold_out'))`,
    );
  }
}
