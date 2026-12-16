import { TRADE_PARAMS } from './dashboard-queues';

/**
 * What waits for one person outside the office: a buyer's trades to pay, a trader's own collections,
 * receipts waiting for their choice, receipts nearing their end and QCs to bring in, and what waits at the
 * sites an operator runs or an inspector covers. Each queue's SQL takes `$1` (the trader's id,
 * or the site ids) and, if it uses it, `$2` (the last day counted as soon,
 * YYYY-MM-DD); it returns the same columns as the office queues (QueueDef).
 */

/** How far ahead a receipt's end counts as soon: the Expiring Soon tab's. */
export const SOON_DAYS = 14;

export interface PersonalQueueDef {
  key: string;
  title: string;
  actionBy: string;
  /** Whether its items' `since` is a deadline (when it ends), not a start. */
  deadline: boolean;
  count: string;
  items: string;
}

/** Whose queues: a buyer or seller, an operator, or an inspector. */
export type Who = 'trader' | 'operator' | 'inspector';

const RECEIPT_PARAMS = `json_build_object('quantity', r.quantity, 'product', p.name,
  'productBn', p.name_bn, 'site', s.name, 'expiresOn', r.expires_on)`;

/** Receipts with their product and site. */
const RECEIPTS = `warehouse_receipts r
  JOIN products p ON p.code = r.product_code
  JOIN warehouse_sites s ON s.id = r.site_id`;

function receipts(
  key: string,
  title: string,
  actionBy: string,
  where: string,
  deadline: boolean,
): PersonalQueueDef {
  const since = deadline ? 'r.expires_on::timestamptz' : 'r.created_at';
  return {
    key,
    title,
    actionBy,
    deadline,
    count: `SELECT COUNT(*) AS n FROM warehouse_receipts r WHERE ${where}`,
    items: `SELECT r.id AS id, p.name AS title, s.name AS detail,
                   NULL::uuid AS person_id, ${since} AS since, ${RECEIPT_PARAMS} AS params
              FROM ${RECEIPTS} WHERE ${where}
             ORDER BY ${deadline ? 'r.expires_on' : 'r.created_at'}, r.id LIMIT 5`,
  };
}

/** Collections set aside, waiting for the holder's collector at the gate. */
function collections(
  key: string,
  title: string,
  actionBy: string,
  where: string,
): PersonalQueueDef {
  const all = `${where} AND x.status = 'requested'`;
  return {
    key,
    title,
    actionBy,
    deadline: false,
    count: `SELECT COUNT(*) AS n FROM releases x WHERE ${all}`,
    items: `SELECT x.id::text AS id, s.name AS title, NULL AS detail,
                   NULL::uuid AS person_id, x.requested_at AS since,
                   json_build_object('quantity', x.quantity, 'product', p.name,
                     'productBn', p.name_bn, 'site', s.name) AS params
              FROM releases x
              JOIN warehouse_receipts r ON r.id = x.receipt_id
              JOIN products p ON p.code = r.product_code
              JOIN warehouse_sites s ON s.id = x.site_id
             WHERE ${all} ORDER BY x.requested_at, x.id LIMIT 5`,
  };
}

/** Re-checks an operator recorded, waiting for an inspector of the site. */
function rechecks(key: string, title: string, actionBy: string) {
  const where = `c.status = 'pending' AND r.site_id = ANY($1::uuid[])`;
  return {
    key,
    title,
    actionBy,
    deadline: false,
    count: `SELECT COUNT(*) AS n FROM receipt_rechecks c
              JOIN warehouse_receipts r ON r.id = c.receipt_id WHERE ${where}`,
    items: `SELECT r.id AS id, p.name AS title, s.name AS detail,
                   NULL::uuid AS person_id, c.created_at AS since, ${RECEIPT_PARAMS} AS params
              FROM receipt_rechecks c JOIN ${RECEIPTS} ON r.id = c.receipt_id
             WHERE ${where} ORDER BY c.created_at, c.id LIMIT 5`,
  } satisfies PersonalQueueDef;
}

/**
 * QCs issued and still valid, waiting for the operator's intake. `$2` is
 * the last day counted as soon, SOON_DAYS after today.
 */
function qcs(
  key: string,
  title: string,
  actionBy: string,
  where: string,
): PersonalQueueDef {
  // Open, still valid, and at a site that can still take it in.
  const open = `c.status = 'issued' AND c.valid_until >= $2::date - ${SOON_DAYS}
    AND NOT EXISTS (SELECT 1 FROM warehouse_sites cs WHERE cs.id = c.site_id AND cs.closed)
    AND ${where}`;
  return {
    key,
    title,
    actionBy,
    deadline: true,
    count: `SELECT COUNT(*) AS n FROM quality_checks c WHERE ${open}`,
    items: `SELECT c.id AS id, p.name AS title, s.name AS detail,
                   NULL::uuid AS person_id, c.valid_until::timestamptz AS since,
                   json_build_object('quantity', c.quantity, 'product', p.name,
                     'productBn', p.name_bn, 'site', s.name, 'validUntil', c.valid_until) AS params
              FROM quality_checks c
              JOIN products p ON p.code = c.product_code
              JOIN warehouse_sites s ON s.id = c.site_id
             WHERE ${open} ORDER BY c.valid_until, c.id LIMIT 5`,
  };
}

const AT_SITES = `r.site_id = ANY($1::uuid[])`;
/** Held receipts ending soon with no re-check already waiting. */
const TO_RECHECK = `r.status = 'issued' AND ${AT_SITES} AND r.expires_on <= $2::date
  AND NOT EXISTS (SELECT 1 FROM receipt_rechecks c
                   WHERE c.receipt_id = r.id AND c.status = 'pending')`;

/**
 * A buyer's trades waiting for their payment, nearest deadline first; not
 * while a proof of theirs is under review (the clock stands still).
 */
const TO_PAY = `t.buyer_id = $1::uuid AND t.status = 'awaiting_payment' AND t.paused_remaining IS NULL`;

/** A seller's running loans due by the last day counted as soon. */
const LOANS_DUE = `l.borrower_id = $1::uuid AND l.status = 'active' AND l.due_on <= $2::date`;

const QUEUES: Record<Who, PersonalQueueDef[]> = {
  trader: [
    {
      key: 'my-trades.to-pay',
      title: 'Your trades waiting for your payment',
      actionBy: 'you (pay WeGro before the deadline)',
      deadline: true,
      count: `SELECT COUNT(*) AS n FROM trades t WHERE ${TO_PAY}`,
      items: `SELECT t.id::text AS id, p.name AS title, NULL AS detail,
                     NULL::uuid AS person_id, t.due_at AS since, ${TRADE_PARAMS} AS params
                FROM trades t JOIN products p ON p.code = t.product_code
               WHERE ${TO_PAY} ORDER BY t.due_at, t.id LIMIT 5`,
    },
    collections(
      'my-collections.at-gate',
      'Your collections waiting at the gate',
      'you (whoever collects brings the code)',
      'x.holder_id = $1::uuid',
    ),
    receipts(
      'my-receipts.to-choose',
      'Your receipts waiting for you to choose what the crop is for',
      'you (For Sale, New Loan or Loan Settlement)',
      `r.owner_id = $1::uuid AND r.status = 'issued' AND r.purpose = 'not_chosen'`,
      false,
    ),
    receipts(
      'my-receipts.ending',
      'Your receipts whose storage term ends soon',
      'you (collect, sell, or wait for a re-check)',
      `r.owner_id = $1::uuid AND r.status = 'issued' AND r.expires_on <= $2::date`,
      true,
    ),
    {
      key: 'my-loans.due',
      title: 'Your loans due soon',
      actionBy: 'you (repay the lender by the due date)',
      deadline: true,
      count: `SELECT COUNT(*) AS n FROM loans l WHERE ${LOANS_DUE}`,
      items: `SELECT l.id::text AS id, p.name AS title, k.name AS detail,
                     NULL::uuid AS person_id, l.due_on::timestamptz AS since,
                     json_build_object('quantity', r.quantity, 'product', p.name,
                       'productBn', p.name_bn, 'lender', k.name, 'lenderBn', k.name_bn,
                       'amount', l.amount::text, 'dueOn', l.due_on) AS params
                FROM loans l
                JOIN lenders k ON k.id = l.lender_id
                JOIN warehouse_receipts r ON r.id = l.receipt_id
                JOIN products p ON p.code = r.product_code
               WHERE ${LOANS_DUE} ORDER BY l.due_on, l.id LIMIT 5`,
    },
    qcs(
      'my-qcs.to-bring',
      'Your QCs to take to the warehouse',
      'you (bring the crop and its QC to the warehouse)',
      'c.seller_id = $1::uuid',
    ),
  ],
  operator: [
    qcs(
      'site-qcs.to-take-in',
      'QCs waiting to be taken in at your site',
      'warehouse operator',
      'c.site_id = ANY($1::uuid[])',
    ),
    collections(
      'site-collections.to-hand-over',
      'Collections to hand over at your site',
      'warehouse operator',
      'x.site_id = ANY($1::uuid[])',
    ),
    receipts(
      'site-receipts.to-recheck',
      'Receipts at your site to re-check before their term ends',
      'warehouse operator',
      TO_RECHECK,
      true,
    ),
    rechecks(
      'site-rechecks.with-inspector',
      'Re-checks waiting for a quality inspector',
      'quality inspector',
    ),
  ],
  inspector: [
    rechecks(
      'site-rechecks.to-confirm',
      'Re-checks to confirm at your sites',
      'quality inspector',
    ),
  ],
};

export const personalQueues = (who: Who): readonly PersonalQueueDef[] =>
  QUEUES[who];
