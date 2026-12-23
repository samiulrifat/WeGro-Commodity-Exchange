import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { WarehouseSite } from '../../warehouse/entities/warehouse-site.entity';
import { ReleaseStatus } from '../releases.enums';

/**
 * A holder's request to collect kilograms of a receipt (WarehouseReceipt's
 * release), as the ledger holds it. Saved as `submitted` before it is sent;
 * the ledger's events move it on. Who collects and the gate code are kept
 * encrypted; the ledger has only fingerprints of who collects, of the
 * hand-over record and of each reason.
 */
@Entity('releases')
@Check(
  'ck_releases_status',
  `"status" IN ('submitted', 'requested', 'handed_over', 'disputed', 'closed', 'cancelled')`,
)
@Check(
  'ck_releases_quantity',
  `"quantity" > 0 AND ("handed_over" IS NULL OR "handed_over" BETWEEN 0 AND "quantity")`,
)
@Check(
  'ck_releases_collector',
  `("collector_name_enc" IS NULL) = ("collector_phone_enc" IS NULL)`,
)
@Index('ix_releases_holder', ['holderId', 'createdAt'])
@Index('ix_releases_site', ['siteId', 'createdAt'])
@Index('ix_releases_receipt', ['receiptId'])
/** The admins' queue of disputes, longest waiting first. */
@Index('ix_releases_disputed', ['disputedAt'], {
  where: `"status" = 'disputed'`,
})
@Index('ux_releases_open', ['receiptId'], {
  unique: true,
  where: `"status" IN ('submitted', 'requested', 'handed_over', 'disputed')`,
})
export class Release {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  /**
   * No foreign key, as for orders: replaying the ledger rebuilds the
   * receipts split off by trades, under the same ids.
   */
  @Column({ type: 'char', length: 66 })
  receiptId: string;

  /** The receipt's site, where the crop is handed over. */
  @Column({ type: 'uuid' })
  siteId: string;

  @ManyToOne(() => WarehouseSite, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'site_id' })
  site?: WarehouseSite;

  /**
   * The receipt's holder: a person, or a lender collecting the crop it
   * holds (WeGro, a partner bank), so not tied to the users.
   */
  @Column({ type: 'uuid' })
  holderId: string;

  /**
   * Who asked: the holder, or who acts for the lender holding it. Their key
   * confirms the hand-over, and the code is worded in their language.
   */
  @Column({ type: 'uuid', nullable: true })
  requestedById: string | null;

  /** Kilograms asked for, whole units of the receipt. */
  @Column({ type: 'int' })
  quantity: number;

  /** Recorded by the operator; what left the receipt, once closed. */
  @Column({ type: 'int', nullable: true })
  handedOver: number | null;

  /** Someone the holder named to collect; both null when the holder collects. */
  @Column({ type: 'text', nullable: true })
  collectorNameEnc: string | null;

  @Column({ type: 'text', nullable: true })
  collectorPhoneEnc: string | null;

  /** Fingerprint of who collects, on the ledger. */
  @Column({ type: 'char', length: 66 })
  collectorHash: string;

  /** The 6-digit gate code, encrypted: the holder sees it, the collector has it by SMS. */
  @Column({ type: 'text' })
  codeEnc: string;

  /** Wrong codes entered since it was sent; it stops working at the limit. */
  @Column({ type: 'int', default: 0 })
  codeTries: number;

  @Column({ type: 'timestamptz' })
  codeSentAt: Date;

  /** The operator's record of the hand-over: vehicle, bags, weighing. */
  @Column({ type: 'text', nullable: true })
  handoverNotes: string | null;

  @Column({ type: 'char', length: 66, nullable: true })
  handoverHash: string | null;

  @Column({ type: 'uuid', nullable: true })
  operatorId: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  handedOverAt: Date | null;

  @Column({ type: 'text', nullable: true })
  disputeReason: string | null;

  @Column({ type: 'uuid', nullable: true })
  disputedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  disputedAt: Date | null;

  /** The admin's reason when settling a dispute. */
  @Column({ type: 'text', nullable: true })
  resolutionReason: string | null;

  /** The admin who settled a dispute; null when the holder closed or took it back. */
  @Column({ type: 'uuid', nullable: true })
  resolvedById: string | null;

  @Column({ type: 'varchar', length: 12, default: ReleaseStatus.SUBMITTED })
  status: ReleaseStatus;

  /** When the ledger took it. */
  @Column({ type: 'timestamptz', nullable: true })
  requestedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @Column({ type: 'char', length: 66, nullable: true })
  txHash: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
