import { poishaToTaka } from '../../blockchain/utils/money';
import { WEGRO_LENDER_ID } from '../lenders/entities/lender.entity';
import { Role, STAFF_ROLES } from '../users/roles';

/** Roles with a dashboard. */
export const DASHBOARD_ROLES = [
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
  Role.OPERATIONS,
  Role.CRM,
  Role.OUTPUT,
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

type ItemParams = Record<string, string | number | boolean | null>;

/** An item's values as sent: money in taka, everything else as stored. */
export function itemParams(params: ItemParams | null): ItemParams {
  return Object.fromEntries(
    Object.entries(params ?? {}).map(([k, v]) => [
      k,
      ITEM_MONEY.has(k) && typeof v === 'string' ? poishaToTaka(BigInt(v)) : v,
    ]),
  );
}

/** A trade's values: its product, kilograms, amount and payment deadline. */
export const TRADE_PARAMS = `json_build_object('quantity', t.quantity, 'product', p.name,
  'productBn', p.name_bn, 'amount', t.total::text, 'dueAt', t.due_at)`;

/** A buyer's payment proof: how much, for which trade of what. */
const PROOF_PARAMS = `json_build_object('tradeId', t.id, 'quantity', t.quantity,
  'product', p.name, 'productBn', p.name_bn, 'amount', pp.amount::text)`;

/** Paid by the buyer, and the seller not yet paid out (ix_trades_to_pay_out). */
const TO_PAY_OUT = `t.status = 'paid' AND t.paid_out_at IS NULL`;

/** A payout's Final Payable: the trade's total less its commission and Other Costs. */
const FINAL_PAYABLE = `t.total - (t.total * COALESCE(t.commission_bps, 0) + 5000) / 10000
  - COALESCE((SELECT SUM(c.amount) FROM trade_costs c WHERE c.trade_id = t.id), 0)`;

/** Accepted for a trade that lapsed, and not yet paid back. */
const REFUND_DUE = `pp.status = 'accepted' AND pp.refunded_at IS NULL AND t.status = 'expired'`;

/** Applications to WeGro waiting for a decision (ix_loans_lender). */
/** A WeGro loan at one of its office steps (ix_loans_lender). */
const WEGRO_AT = (status: string) =>
  `l.lender_id = '${WEGRO_LENDER_ID}' AND l.status = '${status}'`;

/** Loan Settlement receipts held by sellers, nothing being agreed: waiting for Output's terms. */
const TO_OFFER = `r.status = 'issued' AND r.purpose = 'loan_settlement'
  AND NOT EXISTS (SELECT 1 FROM lenders k WHERE k.id = r.owner_id)
  AND NOT EXISTS (SELECT 1 FROM loan_settlements x WHERE x.receipt_id = r.id
                    AND x.status IN ('submitted', 'offered', 'countered', 'agreed'))`;

/** Settled with something over for the seller, not yet paid (ix_loan_settlements_to_pay_out). */
const SETTLEMENT_TO_PAY = `x.status = 'settled' AND x.extra > 0 AND x.paid_out_at IS NULL`;

/** A settlement at one of Output's steps, waiting longest first. */
function settlementsAt(key: string, title: string, status: string): QueueDef {
  const where = `x.status = '${status}'`;
  return {
    key,
    title,
    actionBy: 'output',
    roles: OUTPUT,
    count: `SELECT COUNT(*) AS n FROM loan_settlements x WHERE ${where}`,
    items: `SELECT r.id AS id, p.name AS title, s.name AS detail,
                   x.seller_id AS person_id, x.step_at AS since,
                   json_build_object('quantity', r.quantity, 'product', p.name,
                     'productBn', p.name_bn, 'site', s.name,
                     'amount', x.price_per_kg::text) AS params
              FROM loan_settlements x
              JOIN warehouse_receipts r ON r.id = x.receipt_id
              JOIN products p ON p.code = r.product_code
              JOIN warehouse_sites s ON s.id = r.site_id
             WHERE ${where} ORDER BY x.step_at, x.id LIMIT 5`,
  };
}

const ADMIN = [Role.ADMIN];
const ACCOUNTS = [Role.ACCOUNTS];
const OPERATIONS = [Role.OPERATIONS];
const CRM = [Role.CRM];
const OUTPUT = [Role.OUTPUT];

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
    // Oldest first: the trade's clock stands still until Accounts decides.
    key: 'trade-proofs.pending',
    title: 'Buyer payments to check against the bank statement',
    actionBy: 'accounts',
    roles: ACCOUNTS,
    count: `SELECT COUNT(*) AS n FROM trade_proofs WHERE status = 'pending'`,
    items: `SELECT pp.id::text AS id, p.name AS title, NULL AS detail,
                   pp.buyer_id AS person_id, pp.created_at AS since, ${PROOF_PARAMS} AS params
              FROM trade_proofs pp JOIN trades t ON t.id = pp.trade_id
              JOIN products p ON p.code = t.product_code
             WHERE pp.status = 'pending' ORDER BY pp.created_at, pp.id LIMIT 5`,
  },
  {
    // Money accepted for a trade that then lapsed unpaid: owed back.
    key: 'trade-proofs.refund-due',
    title: 'Buyer payments to refund (their trade lapsed)',
    actionBy: 'accounts',
    roles: ACCOUNTS,
    count: `SELECT COUNT(*) AS n FROM trade_proofs pp JOIN trades t ON t.id = pp.trade_id
             WHERE ${REFUND_DUE}`,
    items: `SELECT pp.id::text AS id, p.name AS title, NULL AS detail,
                   pp.buyer_id AS person_id, t.expired_at AS since, ${PROOF_PARAMS} AS params
              FROM trade_proofs pp JOIN trades t ON t.id = pp.trade_id
              JOIN products p ON p.code = t.product_code
             WHERE ${REFUND_DUE} ORDER BY t.expired_at, pp.id LIMIT 5`,
  },
  {
    // Oldest first: the seller has waited longest since the buyer paid.
    key: 'payouts.to-pay',
    title: 'Seller Payouts to Pay',
    actionBy: 'accounts',
    roles: ACCOUNTS,
    count: `SELECT COUNT(*) AS n FROM trades t WHERE ${TO_PAY_OUT}`,
    items: `SELECT t.id::text AS id, p.name AS title, NULL AS detail,
                   t.seller_id AS person_id, t.paid_at AS since,
                   json_build_object('tradeId', t.id, 'quantity', t.quantity, 'product', p.name,
                     'productBn', p.name_bn, 'amount', (${FINAL_PAYABLE})::text) AS params
              FROM trades t JOIN products p ON p.code = t.product_code
             WHERE ${TO_PAY_OUT} ORDER BY t.paid_at, t.id LIMIT 5`,
  },
  {
    // Oldest first: new applications to WeGro for Operations to record.
    key: 'loans.to-record',
    title: 'WeGro Loans to Record',
    actionBy: 'operations',
    roles: OPERATIONS,
    count: `SELECT COUNT(*) AS n FROM loans l WHERE ${WEGRO_AT('applied')}`,
    items: `SELECT l.id::text AS id, p.name AS title, s.name AS detail,
                   l.borrower_id AS person_id, l.created_at AS since,
                   json_build_object('quantity', r.quantity, 'product', p.name,
                     'productBn', p.name_bn, 'site', s.name, 'amount', COALESCE(l.amount, l.amount_asked)::text,
                     'termMonths', l.term_months) AS params
              FROM loans l
              JOIN warehouse_receipts r ON r.id = l.receipt_id
              JOIN products p ON p.code = r.product_code
              JOIN warehouse_sites s ON s.id = r.site_id
             WHERE ${WEGRO_AT('applied')} ORDER BY l.created_at, l.id LIMIT 5`,
  },
  {
    // Oldest first: recorded applications for CRM to set the terms of.
    key: 'loans.to-recommend',
    title: 'WeGro Loans to Recommend',
    actionBy: 'crm',
    roles: CRM,
    count: `SELECT COUNT(*) AS n FROM loans l WHERE ${WEGRO_AT('recorded')}`,
    items: `SELECT l.id::text AS id, p.name AS title, s.name AS detail,
                   l.borrower_id AS person_id, l.recorded_at AS since,
                   json_build_object('quantity', r.quantity, 'product', p.name,
                     'productBn', p.name_bn, 'site', s.name, 'amount', COALESCE(l.amount, l.amount_asked)::text,
                     'termMonths', l.term_months) AS params
              FROM loans l
              JOIN warehouse_receipts r ON r.id = l.receipt_id
              JOIN products p ON p.code = r.product_code
              JOIN warehouse_sites s ON s.id = r.site_id
             WHERE ${WEGRO_AT('recorded')} ORDER BY l.recorded_at, l.id LIMIT 5`,
  },
  {
    // Oldest first: agreed terms for Accounts to pay out.
    key: 'loans.to-disburse',
    title: 'WeGro Loans to Disburse',
    actionBy: 'accounts',
    roles: ACCOUNTS,
    count: `SELECT COUNT(*) AS n FROM loans l WHERE ${WEGRO_AT('accepted')}`,
    items: `SELECT l.id::text AS id, p.name AS title, s.name AS detail,
                   l.borrower_id AS person_id, l.accepted_at AS since,
                   json_build_object('quantity', r.quantity, 'product', p.name,
                     'productBn', p.name_bn, 'site', s.name, 'amount', COALESCE(l.amount, l.amount_asked)::text,
                     'termMonths', l.term_months) AS params
              FROM loans l
              JOIN warehouse_receipts r ON r.id = l.receipt_id
              JOIN products p ON p.code = r.product_code
              JOIN warehouse_sites s ON s.id = r.site_id
             WHERE ${WEGRO_AT('accepted')} ORDER BY l.accepted_at, l.id LIMIT 5`,
  },
  {
    // Oldest first: sellers' crop to settle their WeGro loans with.
    key: 'settlements.to-offer',
    title: 'Loan Settlements to Offer',
    actionBy: 'output',
    roles: OUTPUT,
    count: `SELECT COUNT(*) AS n FROM warehouse_receipts r WHERE ${TO_OFFER}`,
    items: `SELECT r.id AS id, p.name AS title, s.name AS detail,
                   r.owner_id AS person_id, COALESCE(r.issued_at, r.created_at) AS since,
                   json_build_object('quantity', r.quantity, 'product', p.name,
                     'productBn', p.name_bn, 'site', s.name) AS params
              FROM warehouse_receipts r
              JOIN products p ON p.code = r.product_code
              JOIN warehouse_sites s ON s.id = r.site_id
             WHERE ${TO_OFFER} ORDER BY COALESCE(r.issued_at, r.created_at), r.id LIMIT 5`,
  },
  // A seller asked a higher price; then terms both agreed, to confirm.
  settlementsAt(
    'settlements.to-answer',
    'Settlement Prices to Answer',
    'countered',
  ),
  settlementsAt(
    'settlements.to-confirm',
    'Loan Settlements to Confirm',
    'agreed',
  ),
  {
    // Oldest first: what was over from a settlement, for the seller.
    key: 'settlement-payouts.to-pay',
    title: 'Settlement Payouts to Pay',
    actionBy: 'accounts',
    roles: ACCOUNTS,
    count: `SELECT COUNT(*) AS n FROM loan_settlements x WHERE ${SETTLEMENT_TO_PAY}`,
    items: `SELECT x.id::text AS id, p.name AS title, NULL AS detail,
                   x.seller_id AS person_id, x.decided_at AS since,
                   json_build_object('quantity', x.quantity_taken, 'product', p.name,
                     'productBn', p.name_bn,
                     'amount', (x.extra - COALESCE((SELECT SUM(c.amount) FROM settlement_costs c
                                  WHERE c.settlement_id = x.id), 0))::text) AS params
              FROM loan_settlements x
              JOIN warehouse_receipts r ON r.id = x.receipt_id
              JOIN products p ON p.code = r.product_code
             WHERE ${SETTLEMENT_TO_PAY} ORDER BY x.decided_at, x.id LIMIT 5`,
  },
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
];
