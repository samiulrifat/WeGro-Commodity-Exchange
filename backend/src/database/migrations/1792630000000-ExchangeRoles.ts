import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The exchange's roles (TODO item 12): no field officers, so no farmer's
 * officer on a user and no farmer on a listing; sign-up offers buyer and
 * seller only.
 */
export class ExchangeRoles1792630000000 implements MigrationInterface {
  name = 'ExchangeRoles1792630000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "FK_89a84275246117bef695c49c0ec"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_users_field_officer"`);
    await queryRunner.query(
      `ALTER TABLE "listings" DROP CONSTRAINT "ck_listings_external"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "field_officer_id"`,
    );
    await queryRunner.query(`ALTER TABLE "listings" DROP COLUMN "farmer_id"`);
    // Investor is no longer a role anyone may hold beside another.
    await queryRunner.query(
      `UPDATE "users" SET "extra_roles" = array_remove("extra_roles", 'investor')`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "ck_users_extra_roles"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "ck_users_extra_roles" CHECK ("extra_roles" <@ ARRAY['buyer', 'seller']::text[])`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "ck_users_extra_roles"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "ck_users_extra_roles" CHECK ("extra_roles" <@ ARRAY['investor', 'buyer', 'seller']::text[])`,
    );
    await queryRunner.query(`ALTER TABLE "listings" ADD "farmer_id" uuid`);
    await queryRunner.query(`ALTER TABLE "users" ADD "field_officer_id" uuid`);
    await queryRunner.query(
      `ALTER TABLE "listings" ADD CONSTRAINT "ck_listings_external" CHECK ((("receipt_id" IS NULL) = ("farmer_id" IS NULL)))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_users_field_officer" ON "users" USING btree ("field_officer_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "FK_89a84275246117bef695c49c0ec" FOREIGN KEY ("field_officer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }
}
