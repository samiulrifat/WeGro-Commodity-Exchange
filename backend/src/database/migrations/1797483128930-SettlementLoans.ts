import { MigrationInterface, QueryRunner } from 'typeorm';

export class SettlementLoans1797483128930 implements MigrationInterface {
  name = 'SettlementLoans1797483128930';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" ADD "loan_id" uuid`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_loan_settlements_loan" ON "loan_settlements"  ("loan_id") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."ix_loan_settlements_loan"`);
    await queryRunner.query(
      `ALTER TABLE "loan_settlements" DROP COLUMN "loan_id"`,
    );
  }
}
