import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Standard products and their terms' versions on the ledger (TODO items 14
 * and 15). A product's name is unique whatever its case.
 */
export class Products1792650000000 implements MigrationInterface {
  name = 'Products1792650000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "products" ("code" character varying(31) NOT NULL, "name" character varying(80) NOT NULL, "name_bn" character varying(80) NOT NULL, "produce_code" character varying(31) NOT NULL, "variety" character varying(80), "variety_bn" character varying(80), "quality_limits" jsonb NOT NULL DEFAULT '[]', "lot_size" bigint NOT NULL, "price_unit_code" character varying(31) NOT NULL, "price_unit_size" bigint NOT NULL, "tick_poisha" bigint NOT NULL, "price_limit_bps" integer NOT NULL, "site_id" uuid NOT NULL, "status" character varying(10) NOT NULL DEFAULT 'active', "sort_order" integer NOT NULL DEFAULT '0', "details_hash" character(66) NOT NULL, "chain_state" character varying(10) NOT NULL DEFAULT 'submitted', "version" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_products_terms" CHECK ("lot_size" > 0 AND "price_unit_size" > 0 AND "lot_size" % "price_unit_size" = 0 AND "tick_poisha" > 0 AND "price_limit_bps" BETWEEN 1 AND 10000), CONSTRAINT "ck_products_chain_state" CHECK ("chain_state" IN ('submitted', 'registered')), CONSTRAINT "ck_products_status" CHECK ("status" IN ('active', 'paused')), CONSTRAINT "ck_products_code" CHECK ("code" ~ '^[A-Z0-9_-]{1,31}$'), CONSTRAINT "PK_7cfc24d6c24f0ec91294003d6b8" PRIMARY KEY ("code"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_products_site" ON "products"  ("site_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_products_produce" ON "products"  ("produce_code") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_products_name" ON "products" (lower("name"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "product_versions" ("product_code" character varying(31) NOT NULL, "version" integer NOT NULL, "lot_size" bigint NOT NULL, "price_unit_size" bigint NOT NULL, "tick_poisha" bigint NOT NULL, "price_limit_bps" integer NOT NULL, "active" boolean NOT NULL, "details_hash" character(66) NOT NULL, "set_at" TIMESTAMP WITH TIME ZONE NOT NULL, "chain_event_block" bigint NOT NULL, "chain_event_log" integer NOT NULL, CONSTRAINT "PK_073f30ace5e972c83b8a5ed4852" PRIMARY KEY ("product_code", "version"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "products" ADD CONSTRAINT "FK_88bf4c4d34e0732ed21c4ba6204" FOREIGN KEY ("produce_code") REFERENCES "produce_types"("code") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "products" ADD CONSTRAINT "FK_d75c66ff38cfe287301b8558afe" FOREIGN KEY ("price_unit_code") REFERENCES "units"("code") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "products" ADD CONSTRAINT "FK_9e603c5d77b790d4ca647a71842" FOREIGN KEY ("site_id") REFERENCES "warehouse_sites"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "product_versions" ADD CONSTRAINT "FK_0dac6e11687fd727f4d19625aeb" FOREIGN KEY ("product_code") REFERENCES "products"("code") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "product_versions" DROP CONSTRAINT "FK_0dac6e11687fd727f4d19625aeb"`,
    );
    await queryRunner.query(
      `ALTER TABLE "products" DROP CONSTRAINT "FK_9e603c5d77b790d4ca647a71842"`,
    );
    await queryRunner.query(
      `ALTER TABLE "products" DROP CONSTRAINT "FK_d75c66ff38cfe287301b8558afe"`,
    );
    await queryRunner.query(
      `ALTER TABLE "products" DROP CONSTRAINT "FK_88bf4c4d34e0732ed21c4ba6204"`,
    );
    await queryRunner.query(`DROP TABLE "product_versions"`);
    await queryRunner.query(`DROP INDEX "uq_products_name"`);
    await queryRunner.query(`DROP INDEX "ix_products_produce"`);
    await queryRunner.query(`DROP INDEX "ix_products_site"`);
    await queryRunner.query(`DROP TABLE "products"`);
  }
}
