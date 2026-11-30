import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { poishaToTaka } from '../../blockchain/utils/money';
import { bdDate, bdDayStart } from '../../common/time/bd-dates';
import type { AuthUser } from '../auth/auth-user';
import { PeopleNames } from '../users/people-names';
import type {
  DashboardDto,
  FiguresDto,
  QueueDto,
  TrendsDto,
} from './dto/dashboard.dto';
import { ITEM_MONEY, type QueueDef, queuesFor } from './dashboard-queues';

/** Figures and trends are sums over whole tables: computed at most this often. */
const FIGURES_TTL_MS = 60_000;

interface QueueRow {
  id: string;
  title: string;
  detail: string | null;
  person_id: string | null;
  since: Date;
  params: Record<string, string | number | boolean | null> | null;
}

interface Cached {
  at: Date;
  figures: FiguresDto;
  trends: TrendsDto;
}

/**
 * The staff dashboard: the queues the caller's role acts on, and all-time
 * marketplace figures with 12-month trends. Everything comes from the database in one round of parallel,
 * index-backed queries, plus one query for every name on the page. Figures
 * and trends are cached for a minute and computed once however many
 * requests arrive together.
 */
@Injectable()
export class DashboardService {
  private cached: Cached | null = null;
  private computing: Promise<Cached> | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly people: PeopleNames,
    private readonly clock: ChainClock,
  ) {}

  async dashboard(actor: AuthUser): Promise<DashboardDto> {
    const now = await this.clock.now();
    const [queues, cached] = await Promise.all([
      Promise.all(queuesFor(actor.role).map((q) => this.queue(q, now))),
      this.figures(now),
    ]);
    const names = await this.people.names(
      queues.flatMap(({ rows }) =>
        rows.flatMap((r) => (r.person_id ? [r.person_id] : [])),
      ),
    );
    return {
      asOf: now,
      queues: queues.map(({ def, count, urgent, rows }): QueueDto => ({
        key: def.key,
        title: def.title,
        actionBy: def.actionBy,
        count,
        ...(urgent && { urgent }),
        oldest: rows.map((r) => ({
          id: r.id.trim(),
          title: r.title,
          detail: r.detail,
          params: itemParams(r.params),
          person: r.person_id
            ? { id: r.person_id, name: names.get(r.person_id) ?? '' }
            : null,
          since: r.since,
        })),
      })),
      figures: cached.figures,
      trends: cached.trends,
      figuresAsOf: cached.at,
    };
  }

  // --- Live parts ---

  private async queue(def: QueueDef, now: Date) {
    const run = <T>(sql: string) =>
      this.dataSource.query<T[]>(sql, sql.includes('$1') ? [now] : []);
    const urgentKeys = Object.keys(def.urgent ?? {});
    const [[{ n }], rows, ...urgentCounts] = await Promise.all([
      run<{ n: string }>(def.count),
      run<QueueRow>(def.items),
      ...urgentKeys.map((k) => run<{ n: string }>(def.urgent![k])),
    ]);
    return {
      def,
      count: Number(n),
      rows,
      urgent: def.urgent
        ? Object.fromEntries(
            urgentKeys.map((k, i) => [k, Number(urgentCounts[i][0].n)]),
          )
        : undefined,
    };
  }

  // --- Cached figures and trends ---

  private async figures(now: Date): Promise<Cached> {
    if (
      this.cached &&
      now.getTime() - this.cached.at.getTime() < FIGURES_TTL_MS
    )
      return this.cached;
    // One computation shared by every request that arrives meanwhile.
    this.computing ??= this.compute(now).finally(() => {
      this.computing = null;
    });
    return this.computing;
  }

  private async compute(now: Date): Promise<Cached> {
    const months = lastMonths(bdDate(now).slice(0, 7), 12);
    const from = new Date(bdDayStart(`${months[0]}-01`) * 1000);
    const to = new Date(bdDayStart(`${monthAfter(months[11])}-01`) * 1000);
    const month = (col: string) =>
      `to_char(${col} AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM')`;
    const series = (sql: string) =>
      this.dataSource.query<Array<{ m: string; v: string }>>(sql, [from, to]);

    const [[totals], roles, sales, payouts, receipts] = await Promise.all([
      this.dataSource.query<
        Array<Record<'sales' | 'fees' | 'payouts' | 'stored', string>>
      >(
        `SELECT
           (SELECT COALESCE(SUM(unit_price * quantity), 0) FROM offers
             WHERE status IN ('delivered', 'seller_paid'))::text AS sales,
           ((SELECT COALESCE(SUM(buyer_fee), 0) FROM offers
              WHERE status IN ('paid', 'delivered', 'seller_paid'))
            + (SELECT COALESCE(SUM(seller_fee), 0) FROM offers
              WHERE status = 'seller_paid'))::text AS fees,
           (SELECT COALESCE(SUM(unit_price * quantity - COALESCE(seller_fee, 0)), 0) FROM offers
             WHERE status = 'seller_paid')::text AS payouts,
           (SELECT COUNT(*) FROM warehouse_receipts
             WHERE status IN ('issued', 'listed', 'sold'))::text AS stored`,
      ),
      this.dataSource.query<Array<{ role: string; n: string }>>(
        // Someone with several roles counts once in each.
        `SELECT r.role, COUNT(*) AS n
           FROM users u, unnest(ARRAY[u.role::text] || u.extra_roles) AS r(role)
          WHERE u.status = 'verified' AND u.role <> 'super_admin' GROUP BY r.role`,
      ),
      series(
        `SELECT ${month('delivered_at')} AS m, SUM(unit_price * quantity)::text AS v
           FROM offers WHERE status IN ('delivered', 'seller_paid')
            AND delivered_at >= $1 AND delivered_at < $2 GROUP BY 1`,
      ),
      series(
        `SELECT ${month('seller_paid_at')} AS m,
                SUM(unit_price * quantity - COALESCE(seller_fee, 0))::text AS v
           FROM offers WHERE status = 'seller_paid'
            AND seller_paid_at >= $1 AND seller_paid_at < $2 GROUP BY 1`,
      ),
      series(
        `SELECT ${month('issued_at')} AS m, COUNT(*)::text AS v FROM warehouse_receipts
          WHERE parent_id IS NULL AND issued_at >= $1 AND issued_at < $2 GROUP BY 1`,
      ),
    ]);
    const byMonth = (rows: Array<{ m: string; v: string }>) => {
      const map = new Map(rows.map((r) => [r.m, r.v]));
      return months.map((m) => map.get(m) ?? '0');
    };
    const taka = (rows: Array<{ m: string; v: string }>) =>
      byMonth(rows).map((v) => poishaToTaka(BigInt(v)));
    const count = (rows: Array<{ m: string; v: string }>) =>
      byMonth(rows).map(Number);
    this.cached = {
      at: now,
      figures: {
        salesDelivered: poishaToTaka(BigInt(totals.sales)),
        feesEarned: poishaToTaka(BigInt(totals.fees)),
        sellerPayouts: poishaToTaka(BigInt(totals.payouts)),
        receiptsStored: Number(totals.stored),
        participants: Object.fromEntries(
          roles.map((r) => [r.role, Number(r.n)]),
        ),
      },
      trends: {
        months,
        salesDelivered: taka(sales),
        sellerPayouts: taka(payouts),
        receiptsIssued: count(receipts),
      },
    };
    return this.cached;
  }
}

/** The `count` months ending with `last` (YYYY-MM), oldest first. */
export function lastMonths(last: string, count: number): string[] {
  const [y, m] = last.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

/** The month after `month` (YYYY-MM). */
export function monthAfter(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}

/** An item's values as sent: money in taka, everything else as stored. */
function itemParams(
  params: QueueRow['params'],
): Record<string, string | number | boolean | null> {
  return Object.fromEntries(
    Object.entries(params ?? {}).map(([k, v]) => [
      k,
      ITEM_MONEY.has(k) && typeof v === 'string' ? poishaToTaka(BigInt(v)) : v,
    ]),
  );
}
