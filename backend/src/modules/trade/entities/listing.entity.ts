import { Check, Column, Entity, Index, PrimaryColumn } from 'typeorm';
import {
  bigintTransformer,
  numericBigintTransformer,
} from '../../../database/transformers';
import { ListingStatus } from '../trade.enums';

/**
 * A sale listing, keyed by its ledger id: a seller's warehouse receipt, or
 * a seller's own produce (no receipt; its details in listing_details). Created from ListingCreated. `available`
 * and `unpaidDeals` move only with one-way offer status changes. `status`
 * null = waiting for replay after a re-index.
 */
@Entity('listings')
@Index('ix_listings_status_produce', ['status', 'produceCode'])
@Index('ix_listings_seller', ['sellerId'])
@Index('ix_listings_receipt', ['receiptId'])
@Check(
  'ck_listings_status',
  `"status" IS NULL OR "status" IN ('open', 'cancelled', 'sold_out', 'pending', 'rejected')`,
)
@Check(
  'ck_listings_amounts',
  `"quantity" > 0 AND "asking_unit_price" > 0 AND "available" BETWEEN 0 AND "quantity" AND "unpaid_deals" >= 0`,
)
export class Listing {
  @PrimaryColumn({ type: 'bigint', transformer: numericBigintTransformer })
  id: number;

  /** Null on a seller's own produce. */
  @Column({ type: 'char', length: 66, nullable: true })
  receiptId: string | null;

  /** The receipt's owner, or the seller of their own produce. */
  @Column({ type: 'uuid' })
  sellerId: string;

  @Column({ type: 'varchar', length: 31 })
  produceCode: string;

  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  quantity: number;

  /** Not yet reserved by an approved deal. */
  @Column({ type: 'bigint', transformer: numericBigintTransformer })
  available: number;

  @Column({ type: 'bigint', transformer: bigintTransformer })
  askingUnitPrice: bigint;

  @Column({ type: 'int', default: 0 })
  unpaidDeals: number;

  @Column({ type: 'varchar', length: 10, nullable: true })
  status: ListingStatus | null;

  @Column({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  /** External listing: its description, district and photos. */
  @Column({ type: 'uuid', nullable: true })
  detailsId: string | null;

  /** When an admin approved or turned down an external listing. */
  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  /** Why an admin turned it down; kept off the ledger. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  rejectReason: string | null;
}
