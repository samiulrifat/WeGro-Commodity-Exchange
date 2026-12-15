import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
} from 'typeorm';
import { blockNumberTransformer } from '../../../blockchain/indexer/chain-event.entity';
import { BaseEntity } from '../../../database/base.entity';
import { Language } from '../language';
import type { RevocationReason } from '../../participants/revocation';
import { ParticipantStatus, Role } from '../roles';
import { PersonalDetails } from './personal-details.entity';

/** Where a person's registration stands on the ledger. */
export enum ChainState {
  /** Saved here; the registration transaction is not yet confirmed on-chain. */
  SUBMITTED = 'submitted',
  /** Seen on-chain. */
  CONFIRMED = 'confirmed',
  /** The super admin: the contracts' operator key, not a registered participant. */
  OPERATOR = 'operator',
}

/**
 * A person who can sign in. Holds what authentication and authorisation need;
 * personal details live encrypted in `personal_details`.
 *
 * `status` and `account` mirror the ledger (AccessRegistry
 * events), which is the source of truth for them.
 */
@Entity('users')
@Index('ix_users_role_status', ['role', 'status'])
@Index('uq_users_single_super_admin', ['role'], {
  unique: true,
  where: `"role" = 'super_admin'`,
})
@Index('ix_users_pending', ['createdAt'], { where: `"status" = 'pending'` })
@Check('ck_users_language', `"language" IN ('en', 'bn')`)
@Check(
  'ck_users_extra_roles',
  `"extra_roles" <@ ARRAY['buyer', 'seller']::text[]`,
)
export class User extends BaseEntity {
  @Column({ type: 'varchar', length: 20 })
  role: Role;

  /**
   * The further role of someone who signed up as both buyer and seller (as
   * on the ledger); their permissions merge with `role`'s.
   */
  @Column({ type: 'text', array: true, default: '{}' })
  extraRoles: Role[];

  @Column({ type: 'varchar', length: 10 })
  status: ParticipantStatus;

  @Column({ type: 'varchar', length: 10 })
  chainState: ChainState;

  /** Keyed hash of the normalised phone number: the login lookup. */
  @Index('uq_users_phone_index', { unique: true })
  @Column({ type: 'char', length: 64 })
  phoneIndex: string;

  /**
   * Blind index of their confirmed email address, which signs in like the
   * phone number; null until they confirm one.
   */
  @Index('uq_users_email_index', { unique: true })
  @Column({ type: 'char', length: 64, nullable: true })
  emailIndex: string | null;

  @Column({ type: 'varchar', length: 200 })
  passwordHash: string;

  /** Set for temporary passwords: until changed, the account can only change its password. */
  @Column({ type: 'boolean', default: false })
  mustChangePassword: boolean;

  /** Bumped to invalidate every access token at once (password change, logout everywhere, key change). */
  @Column({ type: 'int', default: 0 })
  tokenVersion: number;

  @Column({ type: 'int', default: 0 })
  failedLoginCount: number;

  @Column({ type: 'timestamptz', nullable: true })
  lockedUntil: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastLoginAt: Date | null;

  /** Index of this person's signing key under the master seed. */
  @Index('uq_users_key_index', { unique: true })
  @Column({ type: 'int' })
  keyIndex: number;

  /** New key index while a key replacement is being confirmed on-chain. */
  @Index('uq_users_pending_key_index', { unique: true })
  @Column({ type: 'int', nullable: true })
  pendingKeyIndex: number | null;

  /** Current on-chain address (from the ledger). */
  @Index('uq_users_account', { unique: true })
  @Column({ type: 'char', length: 42 })
  account: string;

  /**
   * The lender a lender's staff member works for, placed by the super admin
   * for good (as on the ledger, LoanBook); null for everyone else.
   */
  @Index('ix_users_lender')
  @Column({ type: 'uuid', nullable: true })
  lenderId: string | null;

  @Index('ix_users_registered_by')
  @Column({ type: 'uuid', nullable: true })
  registeredById: string | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'registered_by_id' })
  registeredBy?: User | null;

  /** Why the person was rejected, or a note on why their access was revoked; kept off-chain. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  statusReason: string | null;

  /**
   * Set when a verified person's access was revoked (left, dismissed...),
   * as against being turned down at registration; cleared on restoring it.
   */
  @Column({ type: 'timestamptz', nullable: true })
  accessRevokedAt: Date | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  revocationReason: RevocationReason | null;

  /** Who revoked it. */
  @Column({ type: 'uuid', nullable: true })
  accessRevokedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  statusChangedAt: Date | null;

  @Column({ type: 'char', length: 66, nullable: true })
  registrationTx: string | null;

  /**
   * Position (block, log index) of the last ledger event applied to this row.
   * Events apply only if newer, so applying one twice, or late, is harmless.
   */
  @Column({
    type: 'bigint',
    default: -1,
    transformer: blockNumberTransformer,
  })
  chainEventBlock: number;

  @Column({ type: 'int', default: -1 })
  chainEventLog: number;

  @Column({ type: 'boolean', default: false })
  isDemo: boolean;

  /** The language the person chose; null until they choose (the app shows English). */
  @Column({ type: 'varchar', length: 2, nullable: true })
  language: Language | null;

  @OneToOne(() => PersonalDetails, (d) => d.user)
  details?: PersonalDetails;
}
