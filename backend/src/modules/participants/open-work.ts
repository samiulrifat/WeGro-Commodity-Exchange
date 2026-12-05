import type { EntityManager } from 'typeorm';
import { Role } from '../users/roles';
import { OpenWorkKind } from './revocation';

/**
 * What each role can leave open, as counts over the person's id ($1). Read
 * straight from the tables, so this module needs none of the others. A kind
 * several roles share is counted once.
 */
const QUERIES: Array<[OpenWorkKind, readonly Role[], string]> = [
  [
    OpenWorkKind.BANK_DETAILS_ENTERED,
    [Role.ADMIN],
    `SELECT count(*) FROM bank_accounts
      WHERE entered_by_id = $1 AND status = 'pending' AND user_id <> $1`,
  ],
  [
    OpenWorkKind.RECEIPTS_HELD,
    [Role.SELLER, Role.BUYER],
    `SELECT count(*) FROM warehouse_receipts
      WHERE owner_id = $1 AND status = 'issued'`,
  ],
  [
    OpenWorkKind.ORDERS_OPEN,
    [Role.SELLER, Role.BUYER],
    `SELECT count(*) FROM orders WHERE participant_id = $1 AND status = 'open'`,
  ],
  [
    OpenWorkKind.SITE_ASSIGNED,
    [Role.WAREHOUSE],
    `SELECT count(*) FROM warehouse_operators WHERE operator_id = $1 AND site_id IS NOT NULL`,
  ],
  [
    OpenWorkKind.SITES_INSPECTED,
    [Role.INSPECTOR],
    `SELECT count(*) FROM warehouse_inspectors WHERE inspector_id = $1 AND assigned`,
  ],
];

export interface OpenWorkItem {
  kind: OpenWorkKind;
  count: number;
}

/** What `userId` (in each of `roles`) still has open; only kinds with something in them. */
export async function openWorkOf(
  m: EntityManager,
  userId: string,
  roles: readonly Role[],
): Promise<OpenWorkItem[]> {
  const queries = QUERIES.filter(([, of]) =>
    of.some((role) => roles.includes(role)),
  );
  const counts = await Promise.all(
    queries.map(async ([kind, , sql]) => {
      const rows: Array<{ count: string | number }> = await m.query(sql, [
        userId,
      ]);
      return { kind, count: Number(rows[0]?.count ?? 0) };
    }),
  );
  return counts.filter((c) => c.count > 0);
}
