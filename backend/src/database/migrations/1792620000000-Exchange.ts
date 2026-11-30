import { MigrationInterface, QueryRunner } from 'typeorm';

/** The starting units: code, name, Bengali name, kind, symbol, Bengali symbol. */
const UNITS: [string, string, string, string, string, string][] = [
  ['KG', 'Kilogram', 'কিলোগ্রাম', 'mass', 'kg', 'কেজি'],
  ['GRAM', 'Gram', 'গ্রাম', 'mass', 'g', 'গ্রাম'],
  ['LITRE', 'Litre', 'লিটার', 'volume', 'L', 'লিটার'],
  ['ML', 'Millilitre', 'মিলিলিটার', 'volume', 'ml', 'মি.লি.'],
  ['PIECE', 'Piece', 'পিস', 'count', 'pc', 'পিস'],
];

/** The starting produce, all counted in kilograms: code, name, Bengali name, category, typical months. */
const PRODUCE: [string, string, string, string, number][] = [
  ['PADDY', 'Paddy', 'ধান', 'storable_crop', 4],
  ['MAIZE', 'Maize', 'ভুট্টা', 'storable_crop', 5],
  ['WHEAT', 'Wheat', 'গম', 'storable_crop', 4],
  ['POTATO', 'Potato', 'আলু', 'storable_crop', 3],
  ['LENTIL', 'Lentil', 'মসুর', 'storable_crop', 4],
  ['MUSTARD', 'Mustard', 'সরিষা', 'storable_crop', 3],
  ['ONION', 'Onion', 'পেঁয়াজ', 'spice', 4],
  ['GARLIC', 'Garlic', 'রসুন', 'spice', 5],
  ['GINGER', 'Ginger', 'আদা', 'spice', 9],
  ['TURMERIC', 'Turmeric', 'হলুদ', 'spice', 9],
  ['CHILLI', 'Chilli', 'মরিচ', 'spice', 5],
  ['TOMATO', 'Tomato', 'টমেটো', 'perishable', 4],
  ['BRINJAL', 'Brinjal', 'বেগুন', 'perishable', 5],
  ['CABBAGE', 'Cabbage', 'বাঁধাকপি', 'perishable', 3],
  ['CAULIFLOWER', 'Cauliflower', 'ফুলকপি', 'perishable', 3],
  ['CUCUMBER', 'Cucumber', 'শসা', 'perishable', 3],
  ['PUMPKIN', 'Pumpkin', 'মিষ্টি কুমড়া', 'perishable', 4],
];

/**
 * The exchange's whole schema, from its entities, replacing WeGro's
 * migrations (2026-11-28). The hand-written parts the entities cannot
 * describe come after the generated ones: the key index sequence,
 * case-insensitive name indexes, the event history index, the append-only
 * audit log and the starting catalog.
 */
export class Exchange1792620000000 implements MigrationInterface {
  name = 'Exchange1792620000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "chain_event" ("id" BIGSERIAL NOT NULL, "block_number" bigint NOT NULL, "block_hash" character(66) NOT NULL, "block_time" TIMESTAMP WITH TIME ZONE NOT NULL, "tx_hash" character(66) NOT NULL, "tx_from" character(42), "log_index" integer NOT NULL, "contract" character varying(32) NOT NULL, "address" character(42) NOT NULL, "event_name" character varying(64) NOT NULL, "args" jsonb NOT NULL, "indexed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_chain_event_position" UNIQUE ("block_number", "log_index"), CONSTRAINT "PK_bf9ed42a9e16d2f12d0d4cd8b76" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_chain_event_tx_hash" ON "chain_event"  ("tx_hash") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_chain_event_contract_event" ON "chain_event"  ("contract", "event_name") `,
    );
    await queryRunner.query(
      `CREATE TABLE "import_records" ("kind" character varying(20) NOT NULL, "external_id" character varying(100) NOT NULL, "internal_id" character varying(66) NOT NULL, "imported_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_558ce0992b73add0884e5d32bc6" PRIMARY KEY ("kind", "external_id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "indexer_state" ("id" character varying(32) NOT NULL, "last_block" bigint NOT NULL, "last_block_hash" character(66) NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_186a04c706e20d425992635168a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "audit_log" ("id" BIGSERIAL NOT NULL, "at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "actor_id" uuid, "role" character varying(20), "method" character varying(7) NOT NULL, "route" character varying(200) NOT NULL, "params" jsonb NOT NULL DEFAULT '{}', "status_code" smallint NOT NULL, "outcome" character varying(8) NOT NULL, "request_id" character varying(64), "duration_ms" integer NOT NULL, CONSTRAINT "ck_audit_log_outcome" CHECK ("outcome" IN ('ok', 'failed', 'aborted')), CONSTRAINT "PK_07fefa57f7f5ab8fc3f52b3ed0b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_audit_log_route" ON "audit_log"  ("route", "at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_audit_log_actor" ON "audit_log"  ("actor_id", "at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_audit_log_at" ON "audit_log"  ("at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "verification_findings" ("run_id" uuid NOT NULL, "type" character varying(20) NOT NULL, "record_id" character varying(66) NOT NULL, "mismatches" character varying(200) array NOT NULL, CONSTRAINT "PK_d825a066cfc30721f5d8e362bbc" PRIMARY KEY ("run_id", "type", "record_id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "verification_runs" ("id" uuid NOT NULL, "status" character varying(12) NOT NULL, "started_by_id" uuid NOT NULL, "started_at" TIMESTAMP WITH TIME ZONE NOT NULL, "finished_at" TIMESTAMP WITH TIME ZONE, "checked" integer NOT NULL DEFAULT '0', "mismatched" integer NOT NULL DEFAULT '0', "error" character varying(500), CONSTRAINT "ck_verification_runs_status" CHECK ("status" IN ('running', 'done', 'failed', 'interrupted')), CONSTRAINT "PK_b7dbc4e1be46e62a753e8142b87" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_verification_runs_started" ON "verification_runs"  ("started_at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "personal_details" ("user_id" uuid NOT NULL, "full_name_enc" text NOT NULL, "phone_enc" text NOT NULL, "nid_enc" text, "date_of_birth_enc" text, "address_enc" text, "email_enc" text, "district" character varying(20), "nid_index" character(64), "details_hash" character(66), "id_check" jsonb, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_295d80a7843d86e907019017af8" PRIMARY KEY ("user_id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_personal_details_district" ON "personal_details"  ("district") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_personal_details_nid_index" ON "personal_details"  ("nid_index") `,
    );
    await queryRunner.query(
      `CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "role" character varying(20) NOT NULL, "extra_roles" text array NOT NULL DEFAULT '{}', "status" character varying(10) NOT NULL, "chain_state" character varying(10) NOT NULL, "phone_index" character(64) NOT NULL, "email_index" character(64), "password_hash" character varying(200) NOT NULL, "must_change_password" boolean NOT NULL DEFAULT false, "token_version" integer NOT NULL DEFAULT '0', "failed_login_count" integer NOT NULL DEFAULT '0', "locked_until" TIMESTAMP WITH TIME ZONE, "last_login_at" TIMESTAMP WITH TIME ZONE, "key_index" integer NOT NULL, "pending_key_index" integer, "account" character(42) NOT NULL, "registered_by_id" uuid, "field_officer_id" uuid, "status_reason" character varying(300), "access_revoked_at" TIMESTAMP WITH TIME ZONE, "revocation_reason" character varying(20), "access_revoked_by_id" uuid, "status_changed_at" TIMESTAMP WITH TIME ZONE, "registration_tx" character(66), "chain_event_block" bigint NOT NULL DEFAULT '-1', "chain_event_log" integer NOT NULL DEFAULT '-1', "is_demo" boolean NOT NULL DEFAULT false, "language" character varying(2), CONSTRAINT "ck_users_extra_roles" CHECK ("extra_roles" <@ ARRAY['investor', 'buyer', 'seller']::text[]), CONSTRAINT "ck_users_language" CHECK ("language" IN ('en', 'bn')), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_users_phone_index" ON "users"  ("phone_index") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_users_email_index" ON "users"  ("email_index") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_users_key_index" ON "users"  ("key_index") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_users_pending_key_index" ON "users"  ("pending_key_index") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_users_account" ON "users"  ("account") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_users_registered_by" ON "users"  ("registered_by_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_users_field_officer" ON "users"  ("field_officer_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_users_pending" ON "users"  ("created_at") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_users_single_super_admin" ON "users"  ("role") WHERE "role" = 'super_admin'`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_users_role_status" ON "users"  ("role", "status") `,
    );
    await queryRunner.query(
      `CREATE TABLE "refresh_tokens" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "family_id" uuid NOT NULL, "token_hash" character(64) NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "revoked_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_7d8bee0204106019488c4c50ffa" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_refresh_tokens_user" ON "refresh_tokens"  ("user_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_refresh_tokens_family" ON "refresh_tokens"  ("family_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_refresh_tokens_hash" ON "refresh_tokens"  ("token_hash") `,
    );
    await queryRunner.query(
      `CREATE TABLE "verification_codes" ("id" BIGSERIAL NOT NULL, "purpose" character varying(20) NOT NULL, "target_index" character(64) NOT NULL, "user_id" uuid, "sent" boolean NOT NULL, "code_hash" character(64) NOT NULL, "attempts" integer NOT NULL DEFAULT '0', "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "closed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_18741b6b8bf1680dbf5057421d7" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_verification_codes_target" ON "verification_codes"  ("purpose", "target_index", "created_at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "bank_accounts" ("id" uuid NOT NULL, "user_id" uuid NOT NULL, "details_enc" text NOT NULL, "status" character varying(10) NOT NULL, "entered_by_id" uuid NOT NULL, "decided_by_id" uuid, "decided_at" TIMESTAMP WITH TIME ZONE, "rejection_reason" character varying(500), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_bank_accounts_status" CHECK ("status" IN ('pending', 'verified', 'rejected', 'superseded')), CONSTRAINT "PK_c872de764f2038224a013ff25ed" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_bank_accounts_pending" ON "bank_accounts"  ("created_at") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_bank_accounts_verified" ON "bank_accounts"  ("user_id") WHERE "status" = 'verified'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_bank_accounts_pending" ON "bank_accounts"  ("user_id") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_bank_accounts_user" ON "bank_accounts"  ("user_id", "created_at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "bank_list_imports" ("id" SERIAL NOT NULL, "source" character varying(10) NOT NULL, "imported_by_id" uuid, "branches_sha256" character(64) NOT NULL, "districts_sha256" character(64), "bank_count" integer NOT NULL, "district_count" integer NOT NULL, "branch_count" integer NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_ea02ae9bde92b09436038a0d1a8" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "bank_list_banks" ("code" smallint NOT NULL, "name" character varying(100) NOT NULL, CONSTRAINT "PK_a1753d473167b3df206552076c9" PRIMARY KEY ("code"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "bank_list_branches" ("routing_number" character(9) NOT NULL, "bank_code" smallint NOT NULL, "district_code" smallint NOT NULL, "branch_code" smallint NOT NULL, "name" character varying(100) NOT NULL, CONSTRAINT "PK_e381817a180128b079ab8685fdb" PRIMARY KEY ("routing_number"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_bank_list_branches_bank_district" ON "bank_list_branches"  ("bank_code", "district_code", "name") `,
    );
    await queryRunner.query(
      `CREATE TABLE "bank_list_districts" ("code" smallint NOT NULL, "name" character varying(100) NOT NULL, CONSTRAINT "PK_6c3ff98217707d4fbd7c4d6590c" PRIMARY KEY ("code"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "units" ("code" character varying(31) NOT NULL, "name" character varying(80) NOT NULL, "name_bn" character varying(80) NOT NULL, "active" boolean NOT NULL DEFAULT true, "sort_order" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "kind" character varying(10) NOT NULL, "symbol" character varying(12) NOT NULL, "symbol_bn" character varying(12) NOT NULL, CONSTRAINT "ck_units_kind" CHECK ("kind" IN ('mass', 'volume', 'count')), CONSTRAINT "ck_units_code" CHECK ("code" ~ '^[A-Z0-9_-]{1,31}$'), CONSTRAINT "PK_47635c1ab22d02fc3ebae3608b8" PRIMARY KEY ("code"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "produce_types" ("code" character varying(31) NOT NULL, "name" character varying(80) NOT NULL, "name_bn" character varying(80) NOT NULL, "active" boolean NOT NULL DEFAULT true, "sort_order" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "category" character varying(16) NOT NULL, "unit_code" character varying(31) NOT NULL, "typical_duration_months" smallint, "description" character varying(500), "description_bn" character varying(500), CONSTRAINT "ck_produce_types_duration" CHECK ("typical_duration_months" BETWEEN 1 AND 60), CONSTRAINT "ck_produce_types_category" CHECK ("category" IN ('storable_crop', 'spice', 'perishable')), CONSTRAINT "ck_produce_types_code" CHECK ("code" ~ '^[A-Z0-9_-]{1,31}$'), CONSTRAINT "PK_b490003d8f8028e78e122005559" PRIMARY KEY ("code"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_produce_types_category" ON "produce_types"  ("category") `,
    );
    await queryRunner.query(
      `CREATE TABLE "job_runs" ("id" BIGSERIAL NOT NULL, "job" character varying(50) NOT NULL, "trigger" character varying(8) NOT NULL, "triggered_by_id" uuid, "started_at" TIMESTAMP WITH TIME ZONE NOT NULL, "finished_at" TIMESTAMP WITH TIME ZONE NOT NULL, "outcome" character varying(6) NOT NULL, "items" integer NOT NULL, "error" character varying(500), CONSTRAINT "ck_job_runs_trigger" CHECK ("trigger" IN ('schedule', 'manual')), CONSTRAINT "ck_job_runs_outcome" CHECK ("outcome" IN ('ok', 'failed')), CONSTRAINT "PK_4d0012c04fcfc287550b76be7e9" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_job_runs_job" ON "job_runs"  ("job", "id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "notifications" ("id" BIGSERIAL NOT NULL, "user_id" uuid NOT NULL, "category" character varying(8) NOT NULL, "kind" character varying(40) NOT NULL, "title" character varying(200) NOT NULL, "body" character varying(500), "params" jsonb, "subject_type" character varying(30), "subject_id" character varying(66), "dedupe_key" character varying(200) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "read_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "ck_notifications_category" CHECK ("category" IN ('reminder', 'action', 'outcome')), CONSTRAINT "PK_6a72c3c0f683f6462415e653c3a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_notifications_dedupe" ON "notifications"  ("dedupe_key") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_notifications_unread" ON "notifications"  ("user_id") WHERE "read_at" IS NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_notifications_user" ON "notifications"  ("user_id", "id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "detail_change_requests" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "user_id" uuid NOT NULL, "status" character varying(10) NOT NULL, "details_enc" text NOT NULL, "changed_fields" character varying(20) array NOT NULL, "phone_index" character(64) NOT NULL, "nid_index" character(64), "id_check" jsonb, "decided_by_id" uuid, "decided_at" TIMESTAMP WITH TIME ZONE, "reason" character varying(300), "tx_hash" character(66), CONSTRAINT "ck_detail_change_requests_status" CHECK ("status" IN ('pending', 'approved', 'rejected', 'withdrawn')), CONSTRAINT "PK_c1a9d5ea295d22af8cf7c10abd7" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_detail_change_requests_status" ON "detail_change_requests"  ("status", "created_at") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_detail_change_requests_pending" ON "detail_change_requests"  ("user_id") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `CREATE TABLE "payment_accounts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "bank_name" character varying(100) NOT NULL, "branch_name" character varying(100) NOT NULL, "district_name" character varying(100), "routing_number" character(9) NOT NULL, "account_name" character varying(100) NOT NULL, "account_number" character varying(20) NOT NULL, "active" boolean NOT NULL DEFAULT true, "sort_order" smallint NOT NULL DEFAULT '0', "created_by_id" uuid NOT NULL, "updated_by_id" uuid NOT NULL, CONSTRAINT "PK_30d855e954ca88f8d6badbab40e" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_payment_accounts_account" ON "payment_accounts"  ("routing_number", "account_number") `,
    );
    await queryRunner.query(
      `CREATE TABLE "photos" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "sha256" character(64) NOT NULL, "mime_type" character varying(20) NOT NULL, "size_bytes" integer NOT NULL, "storage_path" character varying(200) NOT NULL, "uploaded_by_id" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_photos_size" CHECK ("size_bytes" > 0), CONSTRAINT "ck_photos_type" CHECK ("mime_type" IN ('image/jpeg', 'image/png', 'image/webp')), CONSTRAINT "PK_5220c45b8e32d49d767b9b3d725" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_photos_sha256" ON "photos"  ("sha256") `,
    );
    await queryRunner.query(
      `CREATE TABLE "buyer_requests" ("id" bigint NOT NULL, "buyer_id" uuid NOT NULL, "produce_code" character varying(31) NOT NULL, "quantity" bigint NOT NULL, "max_unit_price" bigint NOT NULL, "valid_until" TIMESTAMP WITH TIME ZONE NOT NULL, "status" character varying(10), "posted_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "ck_buyer_requests_amounts" CHECK ("quantity" > 0 AND "max_unit_price" > 0), CONSTRAINT "ck_buyer_requests_status" CHECK ("status" IS NULL OR "status" IN ('open', 'cancelled')), CONSTRAINT "PK_2ce35a627504947914880113889" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_buyer_requests_buyer" ON "buyer_requests"  ("buyer_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_buyer_requests_status_produce" ON "buyer_requests"  ("status", "produce_code") `,
    );
    await queryRunner.query(
      `CREATE TABLE "deal_proofs" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "offer_id" bigint NOT NULL, "buyer_id" uuid NOT NULL, "amount" bigint NOT NULL, "transferred_on" date NOT NULL, "method" character varying(12) NOT NULL, "bank_name" character varying(100), "branch_name" character varying(100), "district_name" character varying(100), "routing_number" character(9), "reference_enc" text, "note" character varying(500), "status" character varying(10) NOT NULL, "verified_ref_enc" text, "verified_ref_hash" character(66), "decided_by_id" uuid, "decided_at" TIMESTAMP WITH TIME ZONE, "rejection_reason" character varying(300), "refund_ref_enc" text, "refund_ref_hash" character(66), "refunded_by_id" uuid, "refunded_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "ck_deal_proofs_method" CHECK ("method" IN ('bank_deposit', 'cash', 'cheque')), CONSTRAINT "ck_deal_proofs_status" CHECK ("status" IN ('pending', 'accepted', 'rejected')), CONSTRAINT "ck_deal_proofs_routing" CHECK ("routing_number" IS NULL OR "routing_number" ~ '^[0-9]{9}$'), CONSTRAINT "ck_deal_proofs_amount" CHECK ("amount" > 0), CONSTRAINT "PK_7bfd1ea5f503edb3066a7c9b272" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_deal_proofs_refund_ref" ON "deal_proofs"  ("refund_ref_hash") WHERE "refund_ref_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_deal_proofs_verified_ref" ON "deal_proofs"  ("verified_ref_hash") WHERE "verified_ref_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_deal_proofs_pending" ON "deal_proofs"  ("created_at") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_deal_proofs_offer" ON "deal_proofs"  ("offer_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "deal_proof_files" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "proof_id" uuid NOT NULL, "mime_type" character varying(40) NOT NULL, "size_bytes" integer NOT NULL, "sha256" character(64) NOT NULL, "storage_path" character varying(200) NOT NULL, CONSTRAINT "PK_1536bc29d83eb435380ba88d5e7" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_deal_proof_files_proof" ON "deal_proof_files"  ("proof_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "deliveries" ("offer_id" bigint NOT NULL, "side" character varying(8) NOT NULL, "quantity" bigint NOT NULL, "notes" character varying(1000), "photo_id" uuid, "photo_hash" character(66), "quality_hash" character(66) NOT NULL, "confirmed_by_id" uuid, "status" character varying(10) NOT NULL, "recorded_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "ck_deliveries_quantity" CHECK ("quantity" > 0), CONSTRAINT "ck_deliveries_status" CHECK ("status" IN ('submitted', 'recorded')), CONSTRAINT "ck_deliveries_side" CHECK ("side" IN ('buyer', 'handler')), CONSTRAINT "PK_990aed52025958f537f0627b373" PRIMARY KEY ("offer_id", "side"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "listing_details" ("id" uuid NOT NULL, "seller_id" uuid NOT NULL, "produce_code" character varying(31) NOT NULL, "quantity" bigint NOT NULL, "asking_unit_price" bigint NOT NULL, "district_code" character varying(20) NOT NULL, "description" character varying(1000), "photos" jsonb NOT NULL, "details_hash" character(66) NOT NULL, "listing_id" bigint, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_listing_details_amounts" CHECK ("quantity" > 0 AND "asking_unit_price" > 0), CONSTRAINT "PK_5b21b778d249ef6074911513b0c" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_listing_details_seller" ON "listing_details"  ("seller_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_listing_details_listing" ON "listing_details"  ("listing_id") WHERE "listing_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_listing_details_hash" ON "listing_details"  ("details_hash") `,
    );
    await queryRunner.query(
      `CREATE TABLE "listings" ("id" bigint NOT NULL, "farmer_id" uuid, "receipt_id" character(66), "seller_id" uuid NOT NULL, "produce_code" character varying(31) NOT NULL, "quantity" bigint NOT NULL, "available" bigint NOT NULL, "asking_unit_price" bigint NOT NULL, "unpaid_deals" integer NOT NULL DEFAULT '0', "status" character varying(10), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "closed_at" TIMESTAMP WITH TIME ZONE, "details_id" uuid, "decided_at" TIMESTAMP WITH TIME ZONE, "reject_reason" character varying(500), CONSTRAINT "ck_listings_amounts" CHECK ("quantity" > 0 AND "asking_unit_price" > 0 AND "available" BETWEEN 0 AND "quantity" AND "unpaid_deals" >= 0), CONSTRAINT "ck_listings_external" CHECK (("receipt_id" IS NULL) = ("farmer_id" IS NULL)), CONSTRAINT "ck_listings_status" CHECK ("status" IS NULL OR "status" IN ('open', 'cancelled', 'sold_out', 'pending', 'rejected')), CONSTRAINT "PK_520ecac6c99ec90bcf5a603cdcb" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_listings_receipt" ON "listings"  ("receipt_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_listings_seller" ON "listings"  ("seller_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_listings_status_produce" ON "listings"  ("status", "produce_code") `,
    );
    await queryRunner.query(
      `CREATE TABLE "offers" ("id" bigint NOT NULL, "listing_id" bigint NOT NULL, "buyer_id" uuid NOT NULL, "quantity" bigint NOT NULL, "unit_price" bigint NOT NULL, "status" character varying(12), "made_at" TIMESTAMP WITH TIME ZONE NOT NULL, "payment_due_at" TIMESTAMP WITH TIME ZONE, "paused_remaining" integer, "hold_event_block" bigint NOT NULL DEFAULT '-1', "hold_event_log" integer NOT NULL DEFAULT '-1', "decided_at" TIMESTAMP WITH TIME ZONE, "payment_ref_enc" text, "payment_ref_hash" character(66), "paid_confirmed_by_id" uuid, "paid_at" TIMESTAMP WITH TIME ZONE, "receipt_part_id" character(66), "delivered_at" TIMESTAMP WITH TIME ZONE, "buyer_fee" bigint, "seller_fee" bigint, "seller_payout_ref_enc" text, "seller_payout_ref_hash" character(66), "seller_paid_by_id" uuid, "seller_paid_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "ck_offers_fees" CHECK (("buyer_fee" IS NULL OR "buyer_fee" >= 0) AND ("seller_fee" IS NULL OR "seller_fee" >= 0)), CONSTRAINT "ck_offers_amounts" CHECK ("quantity" > 0 AND "unit_price" > 0), CONSTRAINT "ck_offers_status" CHECK ("status" IS NULL OR "status" IN ('pending', 'withdrawn', 'rejected', 'approved', 'cancelled', 'expired', 'paid', 'delivered', 'seller_paid')), CONSTRAINT "PK_4c88e956195bba85977da21b8f4" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_offers_paid" ON "offers"  ("paid_at") WHERE "status" = 'paid'`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_offers_pending" ON "offers"  ("made_at") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_offers_delivered" ON "offers"  ("delivered_at") WHERE "status" = 'delivered'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_offers_seller_payout_ref" ON "offers"  ("seller_payout_ref_hash") WHERE "seller_payout_ref_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_offers_payment_ref" ON "offers"  ("payment_ref_hash") WHERE "payment_ref_hash" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_offers_status_due" ON "offers"  ("status", "payment_due_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_offers_buyer" ON "offers"  ("buyer_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_offers_listing_status" ON "offers"  ("listing_id", "status") `,
    );
    await queryRunner.query(
      `CREATE TABLE "person_name_tokens" ("user_id" uuid NOT NULL, "token_index" character(64) NOT NULL, CONSTRAINT "PK_03d5dccbf505e35e00d6f41cf49" PRIMARY KEY ("user_id", "token_index"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_person_name_tokens_token" ON "person_name_tokens"  ("token_index") `,
    );
    await queryRunner.query(
      `CREATE TABLE "receipt_rechecks" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "receipt_id" character(66) NOT NULL, "checked_on" date NOT NULL, "new_expires_on" date NOT NULL, "bag_count" integer, "moisture_percent" numeric(4,1), "storage_bay" character varying(40), "notes" character varying(1000), "recheck_hash" character(66) NOT NULL, "status" character varying(10) NOT NULL, "checked_by_id" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_receipt_rechecks_status" CHECK ("status" IN ('submitted', 'recorded')), CONSTRAINT "PK_7c2bf64da230fa309e5392fc952" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_receipt_rechecks_hash" ON "receipt_rechecks"  ("recheck_hash") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_receipt_rechecks_receipt" ON "receipt_rechecks"  ("receipt_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "warehouse_operators" ("operator_id" uuid NOT NULL, "site_id" uuid, "chain_event_block" bigint NOT NULL DEFAULT '-1', "chain_event_log" integer NOT NULL DEFAULT '-1', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_b534dfbfcc28d12f284a2a3776c" PRIMARY KEY ("operator_id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_warehouse_operators_site" ON "warehouse_operators"  ("site_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "warehouse_receipts" ("id" character(66) NOT NULL, "site_id" uuid NOT NULL, "owner_id" uuid NOT NULL, "produce_code" character varying(31) NOT NULL, "quantity" bigint NOT NULL, "original_quantity" bigint NOT NULL, "status" character varying(20) NOT NULL, "parent_id" character(66), "bag_count" integer, "moisture_percent" numeric(4,1), "storage_bay" character varying(40), "intake_date" date NOT NULL, "notes" character varying(1000), "details_hash" character(66) NOT NULL, "expires_on" date NOT NULL, "issued_by_id" uuid, "issued_at" TIMESTAMP WITH TIME ZONE, "collected_at" TIMESTAMP WITH TIME ZONE, "chain_event_block" bigint NOT NULL DEFAULT '-1', "chain_event_log" integer NOT NULL DEFAULT '-1', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_warehouse_receipts_quantity" CHECK ("quantity" >= 0 AND "quantity" <= "original_quantity" AND ("quantity" > 0 OR "status" = 'sold_out')), CONSTRAINT "ck_warehouse_receipts_status" CHECK ("status" IN ('submitted', 'issued', 'listed', 'sold', 'collected', 'sold_out')), CONSTRAINT "PK_10bc34b8a5d29a0affe909a57b8" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_warehouse_receipts_expiring" ON "warehouse_receipts"  ("expires_on") WHERE "status" IN ('issued', 'listed')`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_warehouse_receipts_parent" ON "warehouse_receipts"  ("parent_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_warehouse_receipts_owner" ON "warehouse_receipts"  ("owner_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_warehouse_receipts_site_status" ON "warehouse_receipts"  ("site_id", "status") `,
    );
    await queryRunner.query(
      `CREATE TABLE "warehouse_sites" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "name" character varying(100) NOT NULL, "district_code" character varying(20) NOT NULL, "address" character varying(300) NOT NULL, "storage_type" character varying(16) NOT NULL, "capacity_kg" bigint, "details_hash" character(66) NOT NULL, "status" character varying(10) NOT NULL, "created_by_id" uuid NOT NULL, "closed" boolean NOT NULL DEFAULT false, "closed_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "ck_warehouse_sites_capacity" CHECK ("capacity_kg" IS NULL OR "capacity_kg" > 0), CONSTRAINT "ck_warehouse_sites_type" CHECK ("storage_type" IN ('warehouse', 'cold_storage')), CONSTRAINT "ck_warehouse_sites_status" CHECK ("status" IN ('submitted', 'registered')), CONSTRAINT "PK_218fb1737b4034f24d9d7c0ed43" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "personal_details" ADD CONSTRAINT "FK_295d80a7843d86e907019017af8" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "FK_b73184b1c50b1b5065fc171c586" FOREIGN KEY ("registered_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "FK_89a84275246117bef695c49c0ec" FOREIGN KEY ("field_officer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "refresh_tokens" ADD CONSTRAINT "FK_3ddc983c5f7bcf132fd8732c3f4" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_codes" ADD CONSTRAINT "FK_0a53c41a810420ee446082ce6c6" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "produce_types" ADD CONSTRAINT "FK_4959e3854bc485dcc67e0d1b461" FOREIGN KEY ("unit_code") REFERENCES "units"("code") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "detail_change_requests" ADD CONSTRAINT "FK_de2186708e95f72fe7dddbaa70f" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "deal_proof_files" ADD CONSTRAINT "FK_f4355a0f493e66daaac05fec19f" FOREIGN KEY ("proof_id") REFERENCES "deal_proofs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "offers" ADD CONSTRAINT "FK_ff1371fdb408ba33d5d08a61629" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "person_name_tokens" ADD CONSTRAINT "FK_608125408209b3b538e1f0b407f" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    // Hand-written: custodial key indexes for new users. Index 0 is the platform operator.
    await queryRunner.query(
      `CREATE SEQUENCE "signer_key_index_seq" AS integer START 1 MINVALUE 1`,
    );
    // Hand-written: names are unique whatever their case.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_units_name" ON "units" (lower("name"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_produce_types_name" ON "produce_types" (lower("name"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_warehouse_sites_name" ON "warehouse_sites" (lower("name"))`,
    );
    // Hand-written: any record's history by its id in any event argument.
    await queryRunner.query(
      `CREATE INDEX "ix_chain_event_args" ON "chain_event" USING gin ("args" jsonb_path_ops)`,
    );
    // Hand-written: the audit log is append-only, whoever connects.
    await queryRunner.query(
      `CREATE FUNCTION "audit_log_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
             BEGIN
               RAISE EXCEPTION 'audit_log is append-only';
             END $$`,
    );
    await queryRunner.query(
      `CREATE TRIGGER "tr_audit_log_no_change" BEFORE UPDATE OR DELETE ON "audit_log"
               FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"()`,
    );
    await queryRunner.query(
      `CREATE TRIGGER "tr_audit_log_no_truncate" BEFORE TRUNCATE ON "audit_log"
               FOR EACH STATEMENT EXECUTE FUNCTION "audit_log_append_only"()`,
    );
    // The starting catalog.
    for (const [
      i,
      [code, name, nameBn, kind, symbol, symbolBn],
    ] of UNITS.entries()) {
      await queryRunner.query(
        `INSERT INTO "units" ("code", "name", "name_bn", "kind", "symbol", "symbol_bn", "sort_order") VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [code, name, nameBn, kind, symbol, symbolBn, i + 1],
      );
    }
    for (const [
      i,
      [code, name, nameBn, category, months],
    ] of PRODUCE.entries()) {
      await queryRunner.query(
        `INSERT INTO "produce_types" ("code", "name", "name_bn", "category", "unit_code", "typical_duration_months", "sort_order") VALUES ($1, $2, $3, $4, 'KG', $5, $6)`,
        [code, name, nameBn, category, months, i + 1],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TRIGGER "tr_audit_log_no_truncate" ON "audit_log"`,
    );
    await queryRunner.query(
      `DROP TRIGGER "tr_audit_log_no_change" ON "audit_log"`,
    );
    await queryRunner.query(`DROP FUNCTION "audit_log_append_only"()`);
    await queryRunner.query(`DROP INDEX "public"."ix_chain_event_args"`);
    await queryRunner.query(`DROP INDEX "public"."uq_warehouse_sites_name"`);
    await queryRunner.query(`DROP INDEX "public"."uq_produce_types_name"`);
    await queryRunner.query(`DROP INDEX "public"."uq_units_name"`);
    await queryRunner.query(`DROP SEQUENCE "signer_key_index_seq"`);
    await queryRunner.query(
      `ALTER TABLE "person_name_tokens" DROP CONSTRAINT "FK_608125408209b3b538e1f0b407f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "offers" DROP CONSTRAINT "FK_ff1371fdb408ba33d5d08a61629"`,
    );
    await queryRunner.query(
      `ALTER TABLE "deal_proof_files" DROP CONSTRAINT "FK_f4355a0f493e66daaac05fec19f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "detail_change_requests" DROP CONSTRAINT "FK_de2186708e95f72fe7dddbaa70f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "produce_types" DROP CONSTRAINT "FK_4959e3854bc485dcc67e0d1b461"`,
    );
    await queryRunner.query(
      `ALTER TABLE "verification_codes" DROP CONSTRAINT "FK_0a53c41a810420ee446082ce6c6"`,
    );
    await queryRunner.query(
      `ALTER TABLE "refresh_tokens" DROP CONSTRAINT "FK_3ddc983c5f7bcf132fd8732c3f4"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "FK_89a84275246117bef695c49c0ec"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "FK_b73184b1c50b1b5065fc171c586"`,
    );
    await queryRunner.query(
      `ALTER TABLE "personal_details" DROP CONSTRAINT "FK_295d80a7843d86e907019017af8"`,
    );
    await queryRunner.query(`DROP TABLE "warehouse_sites"`);
    await queryRunner.query(
      `DROP INDEX "public"."ix_warehouse_receipts_site_status"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."ix_warehouse_receipts_owner"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."ix_warehouse_receipts_parent"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."ix_warehouse_receipts_expiring"`,
    );
    await queryRunner.query(`DROP TABLE "warehouse_receipts"`);
    await queryRunner.query(
      `DROP INDEX "public"."ix_warehouse_operators_site"`,
    );
    await queryRunner.query(`DROP TABLE "warehouse_operators"`);
    await queryRunner.query(
      `DROP INDEX "public"."ix_receipt_rechecks_receipt"`,
    );
    await queryRunner.query(`DROP INDEX "public"."uq_receipt_rechecks_hash"`);
    await queryRunner.query(`DROP TABLE "receipt_rechecks"`);
    await queryRunner.query(
      `DROP INDEX "public"."ix_person_name_tokens_token"`,
    );
    await queryRunner.query(`DROP TABLE "person_name_tokens"`);
    await queryRunner.query(`DROP INDEX "public"."ix_offers_listing_status"`);
    await queryRunner.query(`DROP INDEX "public"."ix_offers_buyer"`);
    await queryRunner.query(`DROP INDEX "public"."ix_offers_status_due"`);
    await queryRunner.query(`DROP INDEX "public"."uq_offers_payment_ref"`);
    await queryRunner.query(
      `DROP INDEX "public"."uq_offers_seller_payout_ref"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_offers_delivered"`);
    await queryRunner.query(`DROP INDEX "public"."ix_offers_pending"`);
    await queryRunner.query(`DROP INDEX "public"."ix_offers_paid"`);
    await queryRunner.query(`DROP TABLE "offers"`);
    await queryRunner.query(`DROP INDEX "public"."ix_listings_status_produce"`);
    await queryRunner.query(`DROP INDEX "public"."ix_listings_seller"`);
    await queryRunner.query(`DROP INDEX "public"."ix_listings_receipt"`);
    await queryRunner.query(`DROP TABLE "listings"`);
    await queryRunner.query(`DROP INDEX "public"."uq_listing_details_hash"`);
    await queryRunner.query(`DROP INDEX "public"."uq_listing_details_listing"`);
    await queryRunner.query(`DROP INDEX "public"."ix_listing_details_seller"`);
    await queryRunner.query(`DROP TABLE "listing_details"`);
    await queryRunner.query(`DROP TABLE "deliveries"`);
    await queryRunner.query(`DROP INDEX "public"."ix_deal_proof_files_proof"`);
    await queryRunner.query(`DROP TABLE "deal_proof_files"`);
    await queryRunner.query(`DROP INDEX "public"."ix_deal_proofs_offer"`);
    await queryRunner.query(`DROP INDEX "public"."ix_deal_proofs_pending"`);
    await queryRunner.query(
      `DROP INDEX "public"."uq_deal_proofs_verified_ref"`,
    );
    await queryRunner.query(`DROP INDEX "public"."uq_deal_proofs_refund_ref"`);
    await queryRunner.query(`DROP TABLE "deal_proofs"`);
    await queryRunner.query(
      `DROP INDEX "public"."ix_buyer_requests_status_produce"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_buyer_requests_buyer"`);
    await queryRunner.query(`DROP TABLE "buyer_requests"`);
    await queryRunner.query(`DROP INDEX "public"."uq_photos_sha256"`);
    await queryRunner.query(`DROP TABLE "photos"`);
    await queryRunner.query(
      `DROP INDEX "public"."uq_payment_accounts_account"`,
    );
    await queryRunner.query(`DROP TABLE "payment_accounts"`);
    await queryRunner.query(
      `DROP INDEX "public"."uq_detail_change_requests_pending"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."ix_detail_change_requests_status"`,
    );
    await queryRunner.query(`DROP TABLE "detail_change_requests"`);
    await queryRunner.query(`DROP INDEX "public"."ix_notifications_user"`);
    await queryRunner.query(`DROP INDEX "public"."ix_notifications_unread"`);
    await queryRunner.query(`DROP INDEX "public"."uq_notifications_dedupe"`);
    await queryRunner.query(`DROP TABLE "notifications"`);
    await queryRunner.query(`DROP INDEX "public"."ix_job_runs_job"`);
    await queryRunner.query(`DROP TABLE "job_runs"`);
    await queryRunner.query(`DROP INDEX "public"."ix_produce_types_category"`);
    await queryRunner.query(`DROP TABLE "produce_types"`);
    await queryRunner.query(`DROP TABLE "units"`);
    await queryRunner.query(`DROP TABLE "bank_list_districts"`);
    await queryRunner.query(
      `DROP INDEX "public"."ix_bank_list_branches_bank_district"`,
    );
    await queryRunner.query(`DROP TABLE "bank_list_branches"`);
    await queryRunner.query(`DROP TABLE "bank_list_banks"`);
    await queryRunner.query(`DROP TABLE "bank_list_imports"`);
    await queryRunner.query(`DROP INDEX "public"."ix_bank_accounts_user"`);
    await queryRunner.query(`DROP INDEX "public"."uq_bank_accounts_pending"`);
    await queryRunner.query(`DROP INDEX "public"."uq_bank_accounts_verified"`);
    await queryRunner.query(`DROP INDEX "public"."ix_bank_accounts_pending"`);
    await queryRunner.query(`DROP TABLE "bank_accounts"`);
    await queryRunner.query(
      `DROP INDEX "public"."ix_verification_codes_target"`,
    );
    await queryRunner.query(`DROP TABLE "verification_codes"`);
    await queryRunner.query(`DROP INDEX "public"."uq_refresh_tokens_hash"`);
    await queryRunner.query(`DROP INDEX "public"."ix_refresh_tokens_family"`);
    await queryRunner.query(`DROP INDEX "public"."ix_refresh_tokens_user"`);
    await queryRunner.query(`DROP TABLE "refresh_tokens"`);
    await queryRunner.query(`DROP INDEX "public"."ix_users_role_status"`);
    await queryRunner.query(
      `DROP INDEX "public"."uq_users_single_super_admin"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_users_pending"`);
    await queryRunner.query(`DROP INDEX "public"."ix_users_field_officer"`);
    await queryRunner.query(`DROP INDEX "public"."ix_users_registered_by"`);
    await queryRunner.query(`DROP INDEX "public"."uq_users_account"`);
    await queryRunner.query(`DROP INDEX "public"."uq_users_pending_key_index"`);
    await queryRunner.query(`DROP INDEX "public"."uq_users_key_index"`);
    await queryRunner.query(`DROP INDEX "public"."uq_users_email_index"`);
    await queryRunner.query(`DROP INDEX "public"."uq_users_phone_index"`);
    await queryRunner.query(`DROP TABLE "users"`);
    await queryRunner.query(
      `DROP INDEX "public"."uq_personal_details_nid_index"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."ix_personal_details_district"`,
    );
    await queryRunner.query(`DROP TABLE "personal_details"`);
    await queryRunner.query(
      `DROP INDEX "public"."ix_verification_runs_started"`,
    );
    await queryRunner.query(`DROP TABLE "verification_runs"`);
    await queryRunner.query(`DROP TABLE "verification_findings"`);
    await queryRunner.query(`DROP INDEX "public"."ix_audit_log_at"`);
    await queryRunner.query(`DROP INDEX "public"."ix_audit_log_actor"`);
    await queryRunner.query(`DROP INDEX "public"."ix_audit_log_route"`);
    await queryRunner.query(`DROP TABLE "audit_log"`);
    await queryRunner.query(`DROP TABLE "indexer_state"`);
    await queryRunner.query(`DROP TABLE "import_records"`);
    await queryRunner.query(
      `DROP INDEX "public"."ix_chain_event_contract_event"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_chain_event_tx_hash"`);
    await queryRunner.query(`DROP TABLE "chain_event"`);
  }
}
