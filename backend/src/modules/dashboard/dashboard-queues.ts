import { Role, STAFF_ROLES } from '../users/roles';

/** Roles with a dashboard. */
export const DASHBOARD_ROLES = [
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
] as const;

/**
 * One "waiting for someone" queue. `count` and `items` share a WHERE that a
 * partial or composite index serves, so both stay cheap however long the
 * queue is; `items` returns the 5 waiting longest.
 */
export interface QueueDef {
  key: string;
  title: string;
  /** Who acts on it. */
  actionBy: string;
  /** Dashboard roles that see it (super admin and auditor see every queue). */
  roles: readonly Role[];
  count: string;
  /**
   * Columns: id, title, detail, person_id, since, params (the item's values,
   * for wording it in the reader's language; money in poisha under
   * ITEM_MONEY's keys).
   */
  items: string;
}

/** Item params holding poisha, sent as taka. */
export const ITEM_MONEY = new Set(['amount']);

const ADMIN = [Role.ADMIN];
const ACCOUNTS = [Role.ACCOUNTS, Role.ADMIN];

const staffRoles = [...STAFF_ROLES].map((r) => `'${r}'`).join(', ');

/**
 * Participants waiting for verification. The super admin verifies staff and
 * sees everyone; an admin verifies everyone else.
 */
function participants(onlyNonStaff: boolean): QueueDef {
  const where = `status = 'pending' AND chain_state = 'confirmed' AND role <> 'super_admin'${
    onlyNonStaff ? ` AND role NOT IN (${staffRoles})` : ''
  }`;
  return {
    key: 'participants.pending',
    title: 'Participants awaiting verification',
    actionBy: onlyNonStaff ? 'admin' : 'super admin (staff), admin (others)',
    roles: [],
    count: `SELECT COUNT(*) AS n FROM users WHERE ${where}`,
    items: `SELECT id::text AS id, 'Registration' AS title, role AS detail, id AS person_id,
                   created_at AS since, json_build_object('role', role) AS params
              FROM users WHERE ${where} ORDER BY created_at LIMIT 5`,
  };
}

export function queuesFor(role: Role): QueueDef[] {
  const all = role === Role.SUPER_ADMIN || role === Role.AUDITOR;
  const list: QueueDef[] = [
    ...(all || role === Role.ADMIN ? [participants(!all)] : []),
    ...QUEUES,
  ];
  return list.filter(
    (q) => q.key === 'participants.pending' || all || q.roles.includes(role),
  );
}

/** An open, registered site that no inspector covers. */
const NO_INSPECTOR = `s.status = 'registered' AND NOT s.closed AND NOT EXISTS (
  SELECT 1 FROM warehouse_inspectors i WHERE i.site_id = s.id AND i.assigned)`;

const QUEUES: QueueDef[] = [
  {
    key: 'bank-accounts.pending',
    title: 'Bank details awaiting verification',
    actionBy: 'admin (not the one who entered them)',
    roles: ADMIN,
    count: `SELECT COUNT(*) AS n FROM bank_accounts WHERE status = 'pending'`,
    items: `SELECT b.id::text AS id,
                   CASE WHEN EXISTS (SELECT 1 FROM bank_accounts v
                                      WHERE v.user_id = b.user_id AND v.status = 'verified')
                        THEN 'Change of bank details' ELSE 'New bank details' END AS title,
                   NULL AS detail, b.user_id AS person_id, b.created_at AS since,
                   json_build_object('change', EXISTS (SELECT 1 FROM bank_accounts v WHERE v.user_id = b.user_id AND v.status = 'verified')) AS params
              FROM bank_accounts b WHERE b.status = 'pending' ORDER BY b.created_at LIMIT 5`,
  },
  {
    // No receipt can be confirmed there until one is.
    key: 'sites.no-inspector',
    title: 'Open warehouse sites without a quality inspector',
    actionBy: 'admin',
    roles: ADMIN,
    count: `SELECT COUNT(*) AS n FROM warehouse_sites s WHERE ${NO_INSPECTOR}`,
    items: `SELECT s.id::text AS id, s.name AS title, s.district_code AS detail,
                   NULL::uuid AS person_id, s.created_at AS since,
                   json_build_object('site', s.name, 'district', s.district_code) AS params
              FROM warehouse_sites s WHERE ${NO_INSPECTOR} ORDER BY s.created_at LIMIT 5`,
  },
  {
    // The holder and the site disagree on what left the gate.
    key: 'releases.disputed',
    title: 'Disputed collections awaiting an admin',
    actionBy: 'admin',
    roles: ADMIN,
    count: `SELECT COUNT(*) AS n FROM releases WHERE status = 'disputed'`,
    items: `SELECT r.id::text AS id, s.name AS title, r.dispute_reason AS detail,
                   r.holder_id AS person_id, r.disputed_at AS since,
                   json_build_object('quantity', r.quantity, 'site', s.name) AS params
              FROM releases r JOIN warehouse_sites s ON s.id = r.site_id
             WHERE r.status = 'disputed' ORDER BY r.disputed_at LIMIT 5`,
  },
  {
    // Only the auditors (and the super admin, who sees every queue) review alerts.
    key: 'surveillance.open',
    title: 'Market surveillance alerts to review',
    actionBy: 'auditor',
    roles: [],
    count: `SELECT COUNT(*) AS n FROM surveillance_alerts WHERE status = 'open'`,
    items: `SELECT a.id::text AS id, a.rule AS title, p.name AS detail,
                   a.account_id AS person_id, a.raised_at AS since,
                   json_build_object('rule', a.rule, 'product', p.name, 'productBn', p.name_bn) AS params
              FROM surveillance_alerts a LEFT JOIN products p ON p.code = a.product_code
             WHERE a.status = 'open' ORDER BY a.raised_at LIMIT 5`,
  },
  cashQueue(
    'pay-ins.to-record',
    'Traders’ pay-ins to check against the bank statement',
    'pay_ins',
    'submitted',
    'Pay-in',
  ),
  cashQueue(
    'pay-ins.to-approve',
    'Recorded pay-ins awaiting a second Accounts person',
    'pay_ins',
    'recorded',
    'Pay-in',
    'credited_amount',
  ),
  cashQueue(
    'withdrawals.to-pay',
    'Traders’ withdrawals to pay',
    'withdrawals',
    'requested',
    'Withdrawal',
  ),
  cashQueue(
    'withdrawals.to-confirm',
    'Paid withdrawals awaiting a second Accounts person',
    'withdrawals',
    'paid',
    'Withdrawal',
  ),
];

/**
 * A step of a trader's pay-in or withdrawal that Accounts takes (the open
 * ones are served by a partial index on created_at).
 */
function cashQueue(
  key: string,
  title: string,
  table: 'pay_ins' | 'withdrawals',
  status: string,
  what: string,
  amount = 'amount',
): QueueDef {
  const where = `status = '${status}'`;
  return {
    key,
    title,
    actionBy: 'accounts',
    roles: ACCOUNTS,
    count: `SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`,
    items: `SELECT x.id::text AS id, '${what}' AS title, NULL AS detail,
                   x.participant_id AS person_id, x.created_at AS since,
                   json_build_object('amount', x.${amount}::text) AS params
              FROM ${table} x WHERE x.${where} ORDER BY x.created_at LIMIT 5`,
  };
}
