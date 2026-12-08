/**
 * What waits for one person outside the office: a trader's own collections
 * and receipts nearing their end, and what waits at the sites an operator
 * runs or an inspector covers. Each queue's SQL takes `$1` (the trader's id,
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

const AT_SITES = `r.site_id = ANY($1::uuid[])`;
const INTAKES_WAITING = `r.status = 'pending' AND ${AT_SITES}`;
/** Held receipts ending soon with no re-check already waiting. */
const TO_RECHECK = `r.status = 'issued' AND ${AT_SITES} AND r.expires_on <= $2::date
  AND NOT EXISTS (SELECT 1 FROM receipt_rechecks c
                   WHERE c.receipt_id = r.id AND c.status = 'pending')`;

const QUEUES: Record<Who, PersonalQueueDef[]> = {
  trader: [
    collections(
      'my-collections.at-gate',
      'Your collections waiting at the gate',
      'you (whoever collects brings the code)',
      'x.holder_id = $1::uuid',
    ),
    receipts(
      'my-receipts.ending',
      'Your receipts whose storage term ends soon',
      'you (collect, sell, or wait for a re-check)',
      `r.owner_id = $1::uuid AND r.status = 'issued' AND r.expires_on <= $2::date`,
      true,
    ),
  ],
  operator: [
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
    receipts(
      'site-intakes.with-inspector',
      'Intakes waiting for a quality inspector',
      'quality inspector',
      `${INTAKES_WAITING}`,
      false,
    ),
    rechecks(
      'site-rechecks.with-inspector',
      'Re-checks waiting for a quality inspector',
      'quality inspector',
    ),
  ],
  inspector: [
    receipts(
      'site-intakes.to-confirm',
      'Intakes to confirm at your sites',
      'quality inspector',
      `${INTAKES_WAITING}`,
      false,
    ),
    rechecks(
      'site-rechecks.to-confirm',
      'Re-checks to confirm at your sites',
      'quality inspector',
    ),
  ],
};

export const personalQueues = (who: Who): readonly PersonalQueueDef[] =>
  QUEUES[who];
