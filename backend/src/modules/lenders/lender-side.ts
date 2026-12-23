import type { EntityManager } from 'typeorm';
import type { AuthUser } from '../auth/auth-user';
import { User } from '../users/entities/user.entity';
import { holdsRole, Role } from '../users/roles';
import { WEGRO_LENDER_ID } from './entities/lender.entity';

/**
 * The lender whose own crop (receipts it holds: WeGro's taken in loan
 * settlements, a bank's claimed on a default) `actor` acts on, as the
 * ledger's LoanBook.actsFor says: an admin or the super admin for WeGro, a
 * bank's own Lender staff for that bank. Null for anyone else.
 */
export async function lenderActedFor(
  manager: EntityManager,
  actor: AuthUser,
): Promise<string | null> {
  if (actor.role === Role.SUPER_ADMIN || holdsRole(actor, Role.ADMIN)) {
    return WEGRO_LENDER_ID;
  }
  return bankOf(manager, actor);
}

/**
 * The lender whose own receipts `actor` sees: those who act for it, and an
 * auditor for WeGro's (to look, not to act). Null for anyone else.
 */
export async function lenderSeenBy(
  manager: EntityManager,
  actor: AuthUser,
): Promise<string | null> {
  if (holdsRole(actor, Role.AUDITOR)) return WEGRO_LENDER_ID;
  return lenderActedFor(manager, actor);
}

/** Whether `actor` acts for `ownerId`, a lender holding the receipt. */
export async function actsForLender(
  manager: EntityManager,
  actor: AuthUser,
  ownerId: string,
): Promise<boolean> {
  return (await lenderActedFor(manager, actor)) === ownerId;
}

async function bankOf(
  manager: EntityManager,
  actor: AuthUser,
): Promise<string | null> {
  if (actor.role !== Role.LENDER) return null;
  const me = await manager.findOneBy(User, { id: actor.id });
  return me?.lenderId ?? null;
}
