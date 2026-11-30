import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { getAddress } from 'ethers';
import { type EntityManager } from 'typeorm';
import { EventHandlerRegistry } from '../../blockchain/indexer/event-handler.registry';
import { KeyService } from '../../blockchain/keys/key.service';
import { bytes32ToUuidOrNull } from '../../blockchain/utils/ids';
import { PersonalDetails } from '../users/entities/personal-details.entity';
import { ChainState, User } from '../users/entities/user.entity';
import {
  ParticipantStatus,
  Role,
  ROLE_BY_CHAIN_ID,
  STATUS_BY_CHAIN,
} from '../users/roles';

/** One AccessRegistry event, from a receipt or from the indexer. */
export interface LedgerEvent {
  eventName: string;
  args: Record<string, unknown>;
  blockNumber: number;
  logIndex: number;
  txHash: string;
  blockTime?: Date;
}

const EVENTS = [
  'ParticipantRegistered',
  'ParticipantStatusChanged',
  'ParticipantAccountChanged',
  'ParticipantDetailsUpdated',
] as const;

/**
 * Keeps `users` in step with AccessRegistry, the source of truth for status
 * and account.
 *
 * Each event is applied twice: straight from the transaction receipt (so the
 * API answers with the new state at once) and again by the indexer (which
 * also catches changes made by anyone else). Both use `apply`, guarded by the
 * event's position (block, log index): an event never overwrites a newer one,
 * and applying the same event again gives the same row. Each apply is one
 * primary-key update.
 */
@Injectable()
export class ParticipantLedgerSync implements OnModuleInit {
  private readonly logger = new Logger(ParticipantLedgerSync.name);

  constructor(
    private readonly handlers: EventHandlerRegistry,
    private readonly keys: KeyService,
  ) {}

  onModuleInit(): void {
    for (const name of EVENTS) {
      this.handlers.on('AccessRegistry', name, (event, manager) =>
        this.apply(event, manager),
      );
    }
    // Full re-index: forget what the ledger told us; the replay restores it.
    // Until then nobody counts as registered, so no stale verification is trusted.
    this.handlers.onReset(async (manager) => {
      await manager
        .createQueryBuilder()
        .update(User)
        .set({
          chainState: ChainState.SUBMITTED,
          status: ParticipantStatus.PENDING,
          chainEventBlock: -1,
          chainEventLog: -1,
        })
        .where('role <> :operator', { operator: Role.SUPER_ADMIN })
        .execute();
    });
  }

  async apply(event: LedgerEvent, manager: EntityManager): Promise<void> {
    const userId = bytes32ToUuidOrNull(event.args.participantId);
    if (!userId) {
      this.logger.warn(`${event.eventName} for a non-platform id; ignored`);
      return;
    }

    const patch = await this.patchFor(event, userId, manager);
    if (!patch) return;

    const updated = await manager
      .createQueryBuilder()
      .update(User)
      .set({
        ...patch,
        chainEventBlock: event.blockNumber,
        chainEventLog: event.logIndex,
      })
      .where('id = :id', { id: userId })
      .andWhere('role <> :operator', { operator: Role.SUPER_ADMIN })
      // Not older than what is already applied.
      .andWhere('(chain_event_block, chain_event_log) <= (:block, :log)', {
        block: event.blockNumber,
        log: event.logIndex,
      })
      .execute();
    if (updated.affected === 0) {
      const exists = await manager.exists(User, { where: { id: userId } });
      if (!exists) {
        // Registered outside this database (e.g. by a test run on a shared
        // local chain); nothing to mirror.
        this.logger.debug(
          `${event.eventName} for participant ${userId} with no user row`,
        );
      }
    }
  }

  private async patchFor(
    event: LedgerEvent,
    userId: string,
    manager: EntityManager,
  ): Promise<Partial<User> | null> {
    const a = event.args;
    switch (event.eventName) {
      case 'ParticipantRegistered': {
        await this.checkRegistration(event, userId, manager);
        return {
          chainState: ChainState.CONFIRMED,
          account: getAddress(String(a.account)),
          registrationTx: event.txHash,
        };
      }
      case 'ParticipantStatusChanged': {
        const status = STATUS_BY_CHAIN[Number(a.newStatus)];
        if (!status) return null;
        return { status, statusChangedAt: event.blockTime ?? new Date() };
      }
      case 'ParticipantAccountChanged': {
        const account = getAddress(String(a.newAccount));
        const row = await manager.findOne(User, {
          where: { id: userId },
          select: { id: true, pendingKeyIndex: true },
        });
        // The key we asked for is now on-chain: switch to it.
        if (
          row?.pendingKeyIndex != null &&
          this.keys.addressOf(row.pendingKeyIndex) === account
        ) {
          return {
            account,
            keyIndex: row.pendingKeyIndex,
            pendingKeyIndex: null,
          };
        }
        return { account };
      }
      case 'ParticipantDetailsUpdated':
        // Approved details changes store the new details and fingerprint
        // themselves (they are not on the ledger); only the position moves.
        return {};
      default:
        return null;
    }
  }

  /** The ledger must hold exactly what we registered: same role, same fingerprint. */
  private async checkRegistration(
    event: LedgerEvent,
    userId: string,
    manager: EntityManager,
  ): Promise<void> {
    // One after the other: a transaction's connection runs one query at a time.
    const user = await manager.findOne(User, {
      where: { id: userId },
      select: { id: true, role: true },
    });
    const details = await manager.findOne(PersonalDetails, {
      where: { userId },
      select: { userId: true, detailsHash: true },
    });
    if (!user) return;
    const role = ROLE_BY_CHAIN_ID.get(String(event.args.role));
    if (role !== user.role || details?.detailsHash !== event.args.detailsHash) {
      this.logger.error(
        `Ledger registration of ${userId} does not match the database (role or details fingerprint)`,
      );
    }
  }
}
