import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The old marketplace retired (TODO item 30): listings, offers, deals,
 * deliveries, deal payment proofs, buyer requests and the photos they
 * carried go; the order book trades instead. A receipt is no longer listed
 * or sold for delivery: one that was listed is simply issued again, and a
 * buyer's part sold for delivery is an issued receipt they hold. Notices,
 * check findings and job runs about the old records go with them, and so do
 * the retired TradeLedger's indexed events.
 *
 * Going back recreates the tables empty, and leaves receipts issued.
 */
export class RetireMarketplace1792720000000 implements MigrationInterface {
  name = 'RetireMarketplace1792720000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of [
      'deal_proof_files',
      'deal_proofs',
      'deliveries',
      'offers',
      'listing_details',
      'listings',
      'buyer_requests',
      'photos',
    ]) {
      await queryRunner.query(`DROP TABLE "${table}"`);
    }
    await queryRunner.query(
      `UPDATE "warehouse_receipts" SET "status" = 'issued' WHERE "status" IN ('listed', 'sold')`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP CONSTRAINT "ck_warehouse_receipts_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD CONSTRAINT "ck_warehouse_receipts_status" CHECK ("status" IN ('submitted', 'pending', 'rejected', 'issued', 'collected', 'sold_out'))`,
    );
    await queryRunner.query(`DROP INDEX "ix_warehouse_receipts_expiring"`);
    await queryRunner.query(
      `CREATE INDEX "ix_warehouse_receipts_expiring" ON "warehouse_receipts" ("expires_on") WHERE "status" = 'issued'`,
    );
    await queryRunner.query(
      `DELETE FROM "notifications" WHERE "kind" IN ('deal-proof.accepted', 'deal-proof.refunded', 'deal-proof.rejected', 'deal-proof.submitted', 'deal.arrange-handover', 'deal.awaiting-payment', 'deal.buyer-paid', 'deal.cancelled', 'deal.deliver', 'deal.delivered', 'deal.expired', 'deal.paid', 'deal.payment-due', 'delivery.mismatch', 'listing.approved', 'listing.awaiting-approval', 'listing.rejected', 'offer.approved', 'offer.made', 'offer.rejected', 'offer.withdrawn', 'request.listing-added', 'request.posted', 'seller.paid', 'seller.payout-due', 'system.deal-proof-file-altered')`,
    );
    await queryRunner.query(
      `DELETE FROM "verification_findings" WHERE "type" IN ('listing', 'offer', 'buyer-request')`,
    );
    await queryRunner.query(
      `DELETE FROM "job_runs" WHERE "job" = 'deal-expiry'`,
    );
    await queryRunner.query(
      `DELETE FROM "chain_event" WHERE "contract" = 'TradeLedger'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "ix_warehouse_receipts_expiring"`);
    await queryRunner.query(
      `CREATE INDEX "ix_warehouse_receipts_expiring" ON "warehouse_receipts" ("expires_on") WHERE "status" IN ('issued', 'listed')`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" DROP CONSTRAINT "ck_warehouse_receipts_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "warehouse_receipts" ADD CONSTRAINT "ck_warehouse_receipts_status" CHECK ("status" IN ('submitted', 'pending', 'rejected', 'issued', 'listed', 'sold', 'collected', 'sold_out'))`,
    );
    await queryRunner.query(
      `CREATE TABLE buyer_requests ( id bigint NOT NULL, buyer_id uuid NOT NULL, produce_code character varying(31) NOT NULL, quantity bigint NOT NULL, max_unit_price bigint NOT NULL, valid_until timestamp with time zone NOT NULL, status character varying(10), posted_at timestamp with time zone NOT NULL, CONSTRAINT ck_buyer_requests_amounts CHECK (((quantity > 0) AND (max_unit_price > 0))), CONSTRAINT ck_buyer_requests_status CHECK (((status IS NULL) OR ((status)::text = ANY ((ARRAY['open'::character varying, 'cancelled'::character varying])::text[])))) )`,
    );
    await queryRunner.query(
      `CREATE TABLE deal_proof_files ( id uuid DEFAULT gen_random_uuid() NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, proof_id uuid NOT NULL, mime_type character varying(40) NOT NULL, size_bytes integer NOT NULL, sha256 character(64) NOT NULL, storage_path character varying(200) NOT NULL )`,
    );
    await queryRunner.query(
      `CREATE TABLE deal_proofs ( id uuid DEFAULT gen_random_uuid() NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, offer_id bigint NOT NULL, buyer_id uuid NOT NULL, amount bigint NOT NULL, transferred_on date NOT NULL, method character varying(12) NOT NULL, bank_name character varying(100), branch_name character varying(100), district_name character varying(100), routing_number character(9), reference_enc text, note character varying(500), status character varying(10) NOT NULL, verified_ref_enc text, verified_ref_hash character(66), decided_by_id uuid, decided_at timestamp with time zone, rejection_reason character varying(300), refund_ref_enc text, refund_ref_hash character(66), refunded_by_id uuid, refunded_at timestamp with time zone, CONSTRAINT ck_deal_proofs_amount CHECK ((amount > 0)), CONSTRAINT ck_deal_proofs_method CHECK (((method)::text = ANY ((ARRAY['bank_deposit'::character varying, 'cash'::character varying, 'cheque'::character varying])::text[]))), CONSTRAINT ck_deal_proofs_routing CHECK (((routing_number IS NULL) OR (routing_number ~ '^[0-9]{9}$'::text))), CONSTRAINT ck_deal_proofs_status CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'accepted'::character varying, 'rejected'::character varying])::text[]))) )`,
    );
    await queryRunner.query(
      `CREATE TABLE deliveries ( offer_id bigint NOT NULL, side character varying(8) NOT NULL, quantity bigint NOT NULL, notes character varying(1000), photo_id uuid, photo_hash character(66), quality_hash character(66) NOT NULL, confirmed_by_id uuid, status character varying(10) NOT NULL, recorded_at timestamp with time zone, CONSTRAINT ck_deliveries_quantity CHECK ((quantity > 0)), CONSTRAINT ck_deliveries_side CHECK (((side)::text = ANY ((ARRAY['buyer'::character varying, 'handler'::character varying])::text[]))), CONSTRAINT ck_deliveries_status CHECK (((status)::text = ANY ((ARRAY['submitted'::character varying, 'recorded'::character varying])::text[]))) )`,
    );
    await queryRunner.query(
      `CREATE TABLE listing_details ( id uuid NOT NULL, seller_id uuid NOT NULL, produce_code character varying(31) NOT NULL, quantity bigint NOT NULL, asking_unit_price bigint NOT NULL, district_code character varying(20) NOT NULL, description character varying(1000), photos jsonb NOT NULL, details_hash character(66) NOT NULL, listing_id bigint, created_at timestamp with time zone DEFAULT now() NOT NULL, CONSTRAINT ck_listing_details_amounts CHECK (((quantity > 0) AND (asking_unit_price > 0))) )`,
    );
    await queryRunner.query(
      `CREATE TABLE listings ( id bigint NOT NULL, receipt_id character(66), seller_id uuid NOT NULL, produce_code character varying(31) NOT NULL, quantity bigint NOT NULL, available bigint NOT NULL, asking_unit_price bigint NOT NULL, unpaid_deals integer DEFAULT 0 NOT NULL, status character varying(10), created_at timestamp with time zone NOT NULL, closed_at timestamp with time zone, details_id uuid, decided_at timestamp with time zone, reject_reason character varying(500), CONSTRAINT ck_listings_amounts CHECK (((quantity > 0) AND (asking_unit_price > 0) AND ((available >= 0) AND (available <= quantity)) AND (unpaid_deals >= 0))), CONSTRAINT ck_listings_status CHECK (((status IS NULL) OR ((status)::text = ANY ((ARRAY['open'::character varying, 'cancelled'::character varying, 'sold_out'::character varying, 'pending'::character varying, 'rejected'::character varying])::text[])))) )`,
    );
    await queryRunner.query(
      `CREATE TABLE offers ( id bigint NOT NULL, listing_id bigint NOT NULL, buyer_id uuid NOT NULL, quantity bigint NOT NULL, unit_price bigint NOT NULL, status character varying(12), made_at timestamp with time zone NOT NULL, payment_due_at timestamp with time zone, paused_remaining integer, hold_event_block bigint DEFAULT '-1'::bigint NOT NULL, hold_event_log integer DEFAULT '-1'::integer NOT NULL, decided_at timestamp with time zone, payment_ref_enc text, payment_ref_hash character(66), paid_confirmed_by_id uuid, paid_at timestamp with time zone, receipt_part_id character(66), delivered_at timestamp with time zone, buyer_fee bigint, seller_fee bigint, seller_payout_ref_enc text, seller_payout_ref_hash character(66), seller_paid_by_id uuid, seller_paid_at timestamp with time zone, CONSTRAINT ck_offers_amounts CHECK (((quantity > 0) AND (unit_price > 0))), CONSTRAINT ck_offers_fees CHECK ((((buyer_fee IS NULL) OR (buyer_fee >= 0)) AND ((seller_fee IS NULL) OR (seller_fee >= 0)))), CONSTRAINT ck_offers_status CHECK (((status IS NULL) OR ((status)::text = ANY ((ARRAY['pending'::character varying, 'withdrawn'::character varying, 'rejected'::character varying, 'approved'::character varying, 'cancelled'::character varying, 'expired'::character varying, 'paid'::character varying, 'delivered'::character varying, 'seller_paid'::character varying])::text[])))) )`,
    );
    await queryRunner.query(
      `CREATE TABLE photos ( id uuid DEFAULT gen_random_uuid() NOT NULL, sha256 character(64) NOT NULL, mime_type character varying(20) NOT NULL, size_bytes integer NOT NULL, storage_path character varying(200) NOT NULL, uploaded_by_id uuid NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, CONSTRAINT ck_photos_size CHECK ((size_bytes > 0)), CONSTRAINT ck_photos_type CHECK (((mime_type)::text = ANY ((ARRAY['image/jpeg'::character varying, 'image/png'::character varying, 'image/webp'::character varying])::text[]))) )`,
    );
    await queryRunner.query(
      `ALTER TABLE deal_proof_files ADD CONSTRAINT "PK_1536bc29d83eb435380ba88d5e7" PRIMARY KEY (id)`,
    );
    await queryRunner.query(
      `ALTER TABLE buyer_requests ADD CONSTRAINT "PK_2ce35a627504947914880113889" PRIMARY KEY (id)`,
    );
    await queryRunner.query(
      `ALTER TABLE offers ADD CONSTRAINT "PK_4c88e956195bba85977da21b8f4" PRIMARY KEY (id)`,
    );
    await queryRunner.query(
      `ALTER TABLE listings ADD CONSTRAINT "PK_520ecac6c99ec90bcf5a603cdcb" PRIMARY KEY (id)`,
    );
    await queryRunner.query(
      `ALTER TABLE photos ADD CONSTRAINT "PK_5220c45b8e32d49d767b9b3d725" PRIMARY KEY (id)`,
    );
    await queryRunner.query(
      `ALTER TABLE listing_details ADD CONSTRAINT "PK_5b21b778d249ef6074911513b0c" PRIMARY KEY (id)`,
    );
    await queryRunner.query(
      `ALTER TABLE deal_proofs ADD CONSTRAINT "PK_7bfd1ea5f503edb3066a7c9b272" PRIMARY KEY (id)`,
    );
    await queryRunner.query(
      `ALTER TABLE deliveries ADD CONSTRAINT "PK_990aed52025958f537f0627b373" PRIMARY KEY (offer_id, side)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_buyer_requests_buyer ON buyer_requests USING btree (buyer_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_buyer_requests_status_produce ON buyer_requests USING btree (status, produce_code)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_deal_proof_files_proof ON deal_proof_files USING btree (proof_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_deal_proofs_offer ON deal_proofs USING btree (offer_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_deal_proofs_pending ON deal_proofs USING btree (created_at) WHERE ((status)::text = 'pending'::text)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_listing_details_seller ON listing_details USING btree (seller_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_listings_receipt ON listings USING btree (receipt_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_listings_seller ON listings USING btree (seller_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_listings_status_produce ON listings USING btree (status, produce_code)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_offers_buyer ON offers USING btree (buyer_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_offers_delivered ON offers USING btree (delivered_at) WHERE ((status)::text = 'delivered'::text)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_offers_listing_status ON offers USING btree (listing_id, status)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_offers_paid ON offers USING btree (paid_at) WHERE ((status)::text = 'paid'::text)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_offers_pending ON offers USING btree (made_at) WHERE ((status)::text = 'pending'::text)`,
    );
    await queryRunner.query(
      `CREATE INDEX ix_offers_status_due ON offers USING btree (status, payment_due_at)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_deal_proofs_refund_ref ON deal_proofs USING btree (refund_ref_hash) WHERE (refund_ref_hash IS NOT NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_deal_proofs_verified_ref ON deal_proofs USING btree (verified_ref_hash) WHERE (verified_ref_hash IS NOT NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_listing_details_hash ON listing_details USING btree (details_hash)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_listing_details_listing ON listing_details USING btree (listing_id) WHERE (listing_id IS NOT NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_offers_payment_ref ON offers USING btree (payment_ref_hash) WHERE (payment_ref_hash IS NOT NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_offers_seller_payout_ref ON offers USING btree (seller_payout_ref_hash) WHERE (seller_payout_ref_hash IS NOT NULL)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_photos_sha256 ON photos USING btree (sha256)`,
    );
    await queryRunner.query(
      `ALTER TABLE deal_proof_files ADD CONSTRAINT "FK_f4355a0f493e66daaac05fec19f" FOREIGN KEY (proof_id) REFERENCES deal_proofs(id) ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE offers ADD CONSTRAINT "FK_ff1371fdb408ba33d5d08a61629" FOREIGN KEY (listing_id) REFERENCES listings(id) ON DELETE RESTRICT`,
    );
  }
}
