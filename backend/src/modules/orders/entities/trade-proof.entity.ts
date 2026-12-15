import { Check, Column, Entity, Index, OneToMany } from 'typeorm';
import { BaseEntity } from '../../../database/base.entity';
import { bigintTransformer } from '../../../database/transformers';
import {
  PaymentMethod,
  ProofStatus,
} from '../../payment-proofs/payment-proof.enums';
import { TradeProofFile } from './trade-proof-file.entity';

/**
 * A buyer's evidence of a transfer for a trade: how much, when, how, into
 * which of WeGro's accounts, and the files (photos or PDFs, encrypted). A
 * trade is paid in one or more of them; Accounts accepts each against the
 * bank statement, with the bank's reference, or rejects it. When accepted
 * proofs add up to the trade's total, the trade is confirmed on the ledger.
 * Money accepted for a trade that then lapsed unpaid is refunded, and the
 * refund recorded here.
 */
@Entity('trade_proofs')
@Check('ck_trade_proofs_amount', `"amount" > 0`)
@Check(
  'ck_trade_proofs_routing',
  `"routing_number" IS NULL OR "routing_number" ~ '^[0-9]{9}$'`,
)
@Check(
  'ck_trade_proofs_status',
  `"status" IN ('pending', 'accepted', 'rejected')`,
)
@Check(
  'ck_trade_proofs_method',
  `"method" IN ('bank_deposit', 'cash', 'cheque')`,
)
@Index('ix_trade_proofs_trade', ['tradeId'])
@Index('ix_trade_proofs_pending', ['createdAt'], {
  where: `"status" = 'pending'`,
})
@Index('ix_trade_proofs_refund', ['tradeId'], {
  where: `"status" = 'accepted' AND "refunded_at" IS NULL`,
})
@Index('uq_trade_proofs_verified_ref', ['verifiedRefHash'], {
  unique: true,
  where: '"verified_ref_hash" IS NOT NULL',
})
@Index('uq_trade_proofs_refund_ref', ['refundRefHash'], {
  unique: true,
  where: '"refund_ref_hash" IS NOT NULL',
})
export class TradeProof extends BaseEntity {
  @Column({ type: 'int' })
  tradeId: number;

  @Column({ type: 'uuid' })
  buyerId: string;

  /** The WeGro account the buyer says they paid into. */
  @Column({ type: 'uuid' })
  paymentAccountId: string;

  /** Poisha. */
  @Column({ type: 'bigint', transformer: bigintTransformer })
  amount: bigint;

  @Column({ type: 'date' })
  transferredOn: string;

  @Column({ type: 'varchar', length: 12 })
  method: PaymentMethod;

  /** The bank paid from (deposit or cheque), as the bank list names it. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  bankName: string | null;

  /** The branch paid from, its district and routing number, as the bank list had them. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  branchName: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  districtName: string | null;

  @Column({ type: 'char', length: 9, nullable: true })
  routingNumber: string | null;

  /** The transaction reference as the buyer typed it; encrypted. */
  @Column({ type: 'text', nullable: true })
  referenceEnc: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ type: 'varchar', length: 10 })
  status: ProofStatus;

  /** The reference Accounts found on the statement; encrypted, and keyed-hashed so it is used once. */
  @Column({ type: 'text', nullable: true })
  verifiedRefEnc: string | null;

  @Column({ type: 'char', length: 66, nullable: true })
  verifiedRefHash: string | null;

  @Column({ type: 'uuid', nullable: true })
  decidedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  rejectionReason: string | null;

  /** Money accepted for a trade that lapsed unpaid, paid back. */
  @Column({ type: 'text', nullable: true })
  refundRefEnc: string | null;

  @Column({ type: 'char', length: 66, nullable: true })
  refundRefHash: string | null;

  @Column({ type: 'uuid', nullable: true })
  refundedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  refundedAt: Date | null;

  @OneToMany(() => TradeProofFile, (f) => f.proof)
  files?: TradeProofFile[];
}
