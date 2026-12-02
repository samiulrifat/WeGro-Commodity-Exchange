import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../../database/base.entity';
import { PayIn } from './pay-in.entity';

/**
 * One file of a pay-in's proof: a photo or a PDF, stored encrypted (bound
 * to this row) under UPLOAD_DIR/proofs/. `sha256` is of the file as received.
 */
@Entity('pay_in_files')
@Index('ix_pay_in_files_pay_in', ['payInId'])
export class PayInFile extends BaseEntity {
  @Column({ type: 'uuid' })
  payInId: string;

  @ManyToOne(() => PayIn, (p) => p.files, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'pay_in_id' })
  payIn?: PayIn;

  @Column({ type: 'varchar', length: 40 })
  mimeType: string;

  @Column({ type: 'int' })
  sizeBytes: number;

  @Column({ type: 'char', length: 64 })
  sha256: string;

  @Column({ type: 'varchar', length: 200 })
  storagePath: string;
}
