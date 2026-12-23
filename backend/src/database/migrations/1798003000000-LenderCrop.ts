import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A lender sells the crop it holds (WeGro's from a loan settlement, a
 * bank's from a default), so an order's owner is no longer always a person:
 * the orders lose their tie to the users, and so do collections, which
 * record who asked for the lender.
 */
export class LenderCrop1798003000000 implements MigrationInterface {
  name = 'LenderCrop1798003000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "orders" DROP CONSTRAINT "FK_803ceb0ba7e6c88d1d97becf134"`,
    );
    await queryRunner.query(
      `ALTER TABLE "releases" DROP CONSTRAINT "FK_7aa08717226fe142d692fea1f7b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "releases" ADD "requested_by_id" uuid`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "releases" DROP COLUMN "requested_by_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "releases" ADD CONSTRAINT "FK_7aa08717226fe142d692fea1f7b" FOREIGN KEY ("holder_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD CONSTRAINT "FK_803ceb0ba7e6c88d1d97becf134" FOREIGN KEY ("participant_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }
}
