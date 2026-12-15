import { MigrationInterface, QueryRunner } from 'typeorm';

export class TradeProofs1797308582736 implements MigrationInterface {
  name = 'TradeProofs1797308582736';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "trade_proofs" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "trade_id" integer NOT NULL, "buyer_id" uuid NOT NULL, "payment_account_id" uuid NOT NULL, "amount" bigint NOT NULL, "transferred_on" date NOT NULL, "method" character varying(12) NOT NULL, "bank_name" character varying(100), "branch_name" character varying(100), "district_name" character varying(100), "routing_number" character(9), "reference_enc" text, "note" character varying(500), "status" character varying(10) NOT NULL, "verified_ref_enc" text, "verified_ref_hash" character(66), "decided_by_id" uuid, "decided_at" TIMESTAMP WITH TIME ZONE, "rejection_reason" character varying(300), "refund_ref_enc" text, "refund_ref_hash" character(66), "refunded_by_id" uuid, "refunded_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "ck_trade_proofs_method" CHECK ("method" IN ('bank_deposit', 'cash', 'cheque')), CONSTRAINT "ck_trade_proofs_status" CHECK ("status" IN ('pending', 'accepted', 'rejected')), CONSTRAINT "ck_trade_proofs_routing" CHECK ("routing_number" IS NULL OR "routing_number" ~ '^[0-9]{9}$'), CONSTRAINT "ck_trade_proofs_amount" CHECK ("amount" > 0), CONSTRAINT "PK_2bfae00bd058dba5e208e1aecba" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_trade_proofs_refund_ref" ON "trade_proofs"  ("refund_ref_hash") WHERE "refund_ref_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_trade_proofs_verified_ref" ON "trade_proofs"  ("verified_ref_hash") WHERE "verified_ref_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trade_proofs_pending" ON "trade_proofs"  ("created_at") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trade_proofs_trade" ON "trade_proofs"  ("trade_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trade_proofs_refund" ON "trade_proofs"  ("trade_id") WHERE "status" = 'accepted' AND "refunded_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "trade_proof_files" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "proof_id" uuid NOT NULL, "mime_type" character varying(40) NOT NULL, "size_bytes" integer NOT NULL, "sha256" character(64) NOT NULL, "storage_path" character varying(200) NOT NULL, CONSTRAINT "PK_a9226f53ad8a0c924991915d79d" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_trade_proof_files_proof" ON "trade_proof_files"  ("proof_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" ADD "paused_remaining" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "trade_proof_files" ADD CONSTRAINT "FK_4461c0045b23294d81422d4141c" FOREIGN KEY ("proof_id") REFERENCES "trade_proofs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "trade_proof_files" DROP CONSTRAINT "FK_4461c0045b23294d81422d4141c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "trades" DROP COLUMN "paused_remaining"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_trade_proof_files_proof"`);
    await queryRunner.query(`DROP TABLE "trade_proof_files"`);
    await queryRunner.query(`DROP INDEX "public"."ix_trade_proofs_refund"`);
    await queryRunner.query(`DROP INDEX "public"."ix_trade_proofs_trade"`);
    await queryRunner.query(`DROP INDEX "public"."ix_trade_proofs_pending"`);
    await queryRunner.query(
      `DROP INDEX "public"."uq_trade_proofs_verified_ref"`,
    );
    await queryRunner.query(`DROP INDEX "public"."uq_trade_proofs_refund_ref"`);
    await queryRunner.query(`DROP TABLE "trade_proofs"`);
  }
}
