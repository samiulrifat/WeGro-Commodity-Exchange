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
 * queue is; `items` returns the 5 waiting longest. `$1` is the ledger's
 * current time where a query needs it.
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
  /** Urgent subsets, each a COUNT. */
  urgent?: Record<string, string>;
}

/** Item params holding poisha, sent as taka. */
export const ITEM_MONEY = new Set(['unitPrice', 'amount']);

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
    key: 'listings.pending',
    title: 'Outside sellers’ listings awaiting approval',
    actionBy: 'admin',
    roles: ADMIN,
    count: `SELECT COUNT(*) AS n FROM listings WHERE status = 'pending'`,
    items: `SELECT l.id::text AS id, 'Listing #' || l.id AS title,
                   l.quantity || ' ' || l.produce_code AS detail,
                   l.seller_id AS person_id, l.created_at AS since,
                   json_build_object('id', l.id, 'quantity', l.quantity::text, 'produce', l.produce_code, 'unitPrice', l.asking_unit_price::text) AS params
              FROM listings l WHERE l.status = 'pending' ORDER BY l.created_at LIMIT 5`,
  },
  {
    key: 'deal-proofs.pending',
    title: 'Buyers’ payment proofs to review',
    actionBy: 'accounts',
    roles: ACCOUNTS,
    count: `SELECT COUNT(*) AS n FROM deal_proofs WHERE status = 'pending'`,
    items: `SELECT f.id::text AS id, 'Proof for deal #' || f.offer_id AS title, NULL AS detail,
                   f.buyer_id AS person_id, f.created_at AS since,
                   json_build_object('id', f.offer_id, 'amount', f.amount::text) AS params
              FROM deal_proofs f WHERE f.status = 'pending' ORDER BY f.created_at LIMIT 5`,
  },
  {
    key: 'deals.awaiting-payment',
    title: 'Deals awaiting buyer payment confirmation',
    actionBy: 'accounts',
    roles: ACCOUNTS,
    count: `SELECT COUNT(*) AS n FROM offers WHERE status = 'approved'`,
    items: `SELECT o.id::text AS id, 'Deal #' || o.id AS title,
                   o.quantity || ' ' || l.produce_code || ', due' AS detail,
                   o.buyer_id AS person_id, o.payment_due_at AS since,
                   json_build_object('id', o.id, 'quantity', o.quantity::text, 'produce', l.produce_code) AS params
              FROM offers o JOIN listings l ON l.id = o.listing_id
             WHERE o.status = 'approved' ORDER BY o.payment_due_at LIMIT 5`,
    urgent: {
      overdue: `SELECT COUNT(*) AS n FROM offers
                 WHERE status = 'approved' AND paused_remaining IS NULL AND payment_due_at <= $1::timestamptz`,
    },
  },
  {
    key: 'deliveries.discrepancy',
    title: 'Paid deals with a delivery quantity that differs',
    actionBy: 'admin',
    roles: ADMIN,
    count: `SELECT COUNT(*) AS n FROM offers o
             WHERE o.status = 'paid' AND EXISTS (SELECT 1 FROM deliveries d
                     WHERE d.offer_id = o.id AND d.status = 'recorded' AND d.quantity <> o.quantity)`,
    items: `SELECT o.id::text AS id, 'Deal #' || o.id AS title,
                   'deal ' || o.quantity || ', confirmed ' ||
                     (SELECT string_agg(d.side || ' ' || d.quantity, ', ' ORDER BY d.side)
                        FROM deliveries d WHERE d.offer_id = o.id AND d.status = 'recorded') AS detail,
                   o.buyer_id AS person_id, o.paid_at AS since,
                   json_build_object('id', o.id, 'quantity', o.quantity::text, 'produce', l.produce_code, 'buyer', (SELECT d.quantity::text FROM deliveries d WHERE d.offer_id = o.id AND d.status = 'recorded' AND d.side = 'buyer'),
                     'handler', (SELECT d.quantity::text FROM deliveries d WHERE d.offer_id = o.id AND d.status = 'recorded' AND d.side = 'handler')) AS params
              FROM offers o JOIN listings l ON l.id = o.listing_id
             WHERE o.status = 'paid' AND EXISTS (SELECT 1 FROM deliveries d
                     WHERE d.offer_id = o.id AND d.status = 'recorded' AND d.quantity <> o.quantity)
             ORDER BY o.paid_at LIMIT 5`,
  },
  {
    key: 'payouts.due',
    title: 'Delivered deals awaiting the seller’s payout',
    actionBy: 'accounts',
    roles: ACCOUNTS,
    count: `SELECT COUNT(*) AS n FROM offers WHERE status = 'delivered'`,
    items: `SELECT o.id::text AS id, 'Deal #' || o.id AS title,
                   o.quantity || ' ' || l.produce_code AS detail,
                   l.seller_id AS person_id, o.delivered_at AS since,
                   json_build_object('id', o.id, 'quantity', o.quantity::text, 'produce', l.produce_code,
                     'amount', (o.unit_price * o.quantity - COALESCE(o.seller_fee, 0))::text) AS params
              FROM offers o JOIN listings l ON l.id = o.listing_id
             WHERE o.status = 'delivered' ORDER BY o.delivered_at LIMIT 5`,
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
