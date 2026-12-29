import { randomBytes } from 'node:crypto';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ContractRevertException } from '../../blockchain/errors/contract-errors';
import { KeyService } from '../../blockchain/keys/key.service';
import { PasswordHasher } from '../../common/crypto/password-hasher.service';
import type { EnvironmentVariables } from '../../config/env.validation';
import type { AuthUser } from '../auth/auth-user';
import { BankListService } from '../bank-list/bank-list.service';
import { LendersService } from '../lenders/lenders.service';
import { PersonalDetails } from '../users/entities/personal-details.entity';
import { ChainState, User } from '../users/entities/user.entity';
import { PersonalDetailsCodec } from '../users/personal-details.codec';
import { type ParticipantRole, ParticipantStatus, Role } from '../users/roles';
import { ParticipantsService } from './participants.service';

/** Staff first (the super admin registers them), then everyone the demo admin registers. */
const STAFF: ParticipantRole[] = [
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
  Role.INSPECTOR,
  Role.LENDER,
  Role.OPERATIONS,
  Role.CRM,
  Role.OUTPUT,
];
const OTHERS: ParticipantRole[] = [Role.WAREHOUSE, Role.BUYER, Role.SELLER];
/** Whose demo number is which: roles added later go last, so none moves. */
const PHONE_ORDER: ParticipantRole[] = [
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
  Role.WAREHOUSE,
  Role.BUYER,
  Role.SELLER,
  Role.INSPECTOR,
  Role.LENDER,
  Role.OPERATIONS,
  Role.CRM,
  Role.OUTPUT,
];
/** The demo lender's staff work at this partner bank (its code on the bank list). */
export const DEMO_BANK = {
  bankCode: 35,
  nameBn: 'বাংলাদেশ কৃষি ব্যাংক',
} as const;

const LABEL: Record<Role, string> = {
  [Role.SUPER_ADMIN]: 'Super Admin',
  [Role.ADMIN]: 'Admin',
  [Role.ACCOUNTS]: 'Accounts',
  [Role.AUDITOR]: 'Auditor',
  [Role.WAREHOUSE]: 'Warehouse Operator',
  [Role.BUYER]: 'Buyer',
  [Role.SELLER]: 'Seller',
  [Role.INSPECTOR]: 'Quality Inspector',
  [Role.LENDER]: 'Lender',
  [Role.OPERATIONS]: 'Operations',
  [Role.CRM]: 'CRM',
  [Role.OUTPUT]: 'Output',
};

/**
 * DEMO_MODE only: one ready-made, verified account per role, signed in
 * without a password through /auth/demo/login. Made-up details, marked
 * isDemo. Runs at startup and is idempotent: each account is created,
 * re-registered (after a chain reset) or verified only if needed.
 */
@Injectable()
export class DemoAccountsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DemoAccountsService.name);
  private readonly enabled: boolean;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly participants: ParticipantsService,
    private readonly codec: PersonalDetailsCodec,
    private readonly hasher: PasswordHasher,
    private readonly keys: KeyService,
    private readonly lenders: LendersService,
    private readonly bankList: BankListService,
  ) {
    this.enabled = config.get('DEMO_MODE', { infer: true });
  }

  onApplicationBootstrap(): void {
    if (!this.enabled) return;
    // In the background: the API starts even if the chain is not up yet.
    void this.ensureAll().catch((error: unknown) =>
      this.logger.error(
        `Demo accounts not ready: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }

  async ensureAll(): Promise<void> {
    const operator = asActor(await this.ensureSuperAdmin());
    // The bank list may still be loading at startup.
    await this.bankList.loadBundled();
    const bankId = await this.lenders.ensureBank(
      operator,
      DEMO_BANK.bankCode,
      DEMO_BANK.nameBn,
    );
    for (const role of STAFF) {
      await this.ensure(role, operator, operator, bankId);
    }

    const admin = asActor(await this.demoUser(Role.ADMIN));
    for (const role of OTHERS) await this.ensure(role, admin, admin);
    this.logger.log('Demo accounts ready');
  }

  /** The existing super admin, or a demo one if none has been created. */
  private async ensureSuperAdmin(): Promise<User> {
    const existing = await this.users.findOne({
      where: { role: Role.SUPER_ADMIN },
    });
    if (existing) return existing;
    const phone = demoPhone(0);
    const user = this.users.create({
      role: Role.SUPER_ADMIN,
      status: ParticipantStatus.VERIFIED,
      chainState: ChainState.OPERATOR,
      phoneIndex: this.codec.phoneIndex(phone),
      passwordHash: await this.unusablePassword(),
      keyIndex: KeyService.OPERATOR_INDEX,
      account: this.keys.operatorAddress(),
      isDemo: true,
    });
    await this.users.manager.transaction(async (m) => {
      await m.save(user);
      await m.insert(
        PersonalDetails,
        this.codec.sealOperator(
          user.id,
          `Demo ${LABEL[Role.SUPER_ADMIN]}`,
          phone,
        ),
      );
    });
    return user;
  }

  private async ensure(
    role: ParticipantRole,
    registrar: AuthUser,
    manager: AuthUser,
    bankId?: string,
  ): Promise<void> {
    const phone = demoPhone(PHONE_ORDER.indexOf(role) + 1);
    let user = await this.users.findOne({
      where: [
        { role, isDemo: true },
        // Saved by an earlier start that stopped before marking it (the
        // ledger had not confirmed the registration yet).
        { role, phoneIndex: this.codec.phoneIndex(phone) },
      ],
    });
    if (!user) {
      const { participant } = await this.participants.register(
        registrar,
        {
          role,
          fullName: `Demo ${LABEL[role]}`,
          phone,
          nid: demoNid(role),
          dateOfBirth: '1990-01-15',
          district: 'BOGURA',
          address: 'Made-up demo address, Bogura Sadar',
          lenderId: role === Role.LENDER ? bankId : undefined,
        },
        // Demo numbers belong to nobody: nothing to text.
        { text: false },
      );
      user = await this.users.findOneByOrFail({ id: participant.id });
    } else {
      // Brings it back onto the ledger after a chain reset; no-op otherwise.
      await this.participants.syncWithLedger(manager, user.id);
      user = await this.users.findOneByOrFail({ id: user.id });
    }
    if (!user.isDemo) {
      await this.users.update(
        { id: user.id },
        {
          isDemo: true,
          mustChangePassword: false,
          passwordHash: await this.unusablePassword(),
        },
      );
    }
    if (user.status !== ParticipantStatus.VERIFIED) {
      await this.participants.verify(manager, user.id, true);
    }
    // Not placed if the ledger had not confirmed the registration in time.
    if (role === Role.LENDER && !user.lenderId && bankId) {
      try {
        await this.lenders.placeStaff(manager, bankId, user.id);
      } catch (error) {
        // Placed by an earlier start whose event the indexer has yet to
        // apply: the ledger has it, and the indexer will record it.
        if (
          !(error instanceof ContractRevertException) ||
          error.revert.name !== 'StaffAlreadyPlaced'
        ) {
          throw error;
        }
      }
    }
  }

  private async demoUser(role: Role): Promise<User> {
    return this.users.findOneByOrFail({ role, isDemo: true });
  }

  /** Demo accounts sign in only through demo login: their password is random and discarded. */
  private unusablePassword(): Promise<string> {
    return this.hasher.hash(randomBytes(32).toString('base64'));
  }
}

function asActor(user: User): AuthUser {
  return {
    id: user.id,
    role: user.role,
    status: user.status,
    chainState: user.chainState,
    keyIndex: user.keyIndex,
    mustChangePassword: false,
  };
}

/** +88017000000NN: a block of made-up numbers. */
function demoPhone(n: number): string {
  return `+8801700000${String(n).padStart(3, '0')}`;
}

/** A made-up 10-digit smart-card NID per role. */
function demoNid(role: Role): string {
  const n = Object.values(Role).indexOf(role);
  return `59000000${String(n).padStart(2, '0')}`;
}
