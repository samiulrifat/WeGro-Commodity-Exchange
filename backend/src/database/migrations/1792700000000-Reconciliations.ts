import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The daily reconciliation (TODO item 23): what each balance account
 * held, compared with the cash ledger, matched or not.
 */
export class Reconciliations1792700000000 implements MigrationInterface {
  name = 'Reconciliations1792700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "reconciliations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "day" date NOT NULL, "bank_total" bigint NOT NULL, "ledger_total" bigint NOT NULL, "pending_pay_ins" bigint NOT NULL, "unconfirmed_payouts" bigint NOT NULL, "difference" bigint NOT NULL, "status" character varying(10) NOT NULL, "note" character varying(500), "recorded_by_id" uuid NOT NULL, "recorded_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_reconciliations_status" CHECK ("status" IN ('matched', 'mismatch')), CONSTRAINT "PK_110f3839ca29e2fd8ff4aaec7b8" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_reconciliations_day" ON "reconciliations"  ("day") `,
    );
    await queryRunner.query(
      `CREATE TABLE "reconciliation_lines" ("reconciliation_id" uuid NOT NULL, "payment_account_id" uuid NOT NULL, "balance" bigint NOT NULL, CONSTRAINT "PK_fc7943bd868234933463101170c" PRIMARY KEY ("reconciliation_id", "payment_account_id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "reconciliation_lines" ADD CONSTRAINT "FK_12251ffeeecf64e48c157eed13f" FOREIGN KEY ("reconciliation_id") REFERENCES "reconciliations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "reconciliation_lines" DROP CONSTRAINT "FK_12251ffeeecf64e48c157eed13f"`,
    );
    await queryRunner.query(`DROP TABLE "reconciliation_lines"`);
    await queryRunner.query(`DROP INDEX "ix_reconciliations_day"`);
    await queryRunner.query(`DROP TABLE "reconciliations"`);
  }
}
