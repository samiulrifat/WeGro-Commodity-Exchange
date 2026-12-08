import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ChainClock } from '../../blockchain/chain-clock';
import { bdDate } from '../../common/time/bd-dates';
import type { AuthUser } from '../auth/auth-user';
import { CashService } from '../cash/cash.service';
import {
  ListOrdersQueryDto,
  ListTradesQueryDto,
  OrderListStatus,
} from '../orders/dto/orders.dto';
import { OrdersService } from '../orders/orders.service';
import { Role } from '../users/roles';
import { ListReceiptsQueryDto } from '../warehouse/dto/warehouse.dto';
import { WarehouseService } from '../warehouse/warehouse.service';
import type { QueueDto } from './dto/dashboard.dto';
import type {
  MyDashboardDto,
  SiteStockDto,
  TradingDto,
} from './dto/my-dashboard.dto';
import {
  type PersonalQueueDef,
  personalQueues,
  SOON_DAYS,
  type Who,
} from './personal-queues';

/** How many of each list the dashboard shows. */
const SHOWN = 5;
/** Later than any receipt's end: every held receipt, ending first. */
const ANY_END = '9999-12-31';

interface QueueRow {
  id: string;
  title: string;
  detail: string | null;
  since: Date;
  params: Record<string, string | number | boolean | null> | null;
}

/**
 * The dashboard of someone outside the office: what waits for them, and
 * their own picture. A buyer or seller sees their balance, open orders,
 * latest trades and the receipts they hold; an operator sees their site,
 * an inspector the sites they cover, with what waits there. Built from the
 * same services as their own pages, so each sees only what those show
 * them (never who is on the other side of a trade).
 */
@Injectable()
export class MyDashboardService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly clock: ChainClock,
    private readonly cash: CashService,
    private readonly orders: OrdersService,
    private readonly warehouse: WarehouseService,
  ) {}

  async mine(actor: AuthUser): Promise<MyDashboardDto> {
    const now = await this.clock.now();
    const soon = addDays(bdDate(now), SOON_DAYS);
    const who = whoIs(actor);
    const sites =
      who === 'trader' ? null : await this.warehouse.listSites(actor);
    const key = who === 'trader' ? actor.id : sites!.map((s) => s.id);
    const defs = personalQueues(who);
    const [queues, trading, stock] = await Promise.all([
      Promise.all(defs.map((d) => this.queue(d, key, soon))),
      who === 'trader' ? this.trading(actor) : null,
      sites ? this.stock(sites.map((s) => s.id)) : null,
    ]);
    return {
      asOf: now,
      queues,
      deadlines: defs.filter((d) => d.deadline).map((d) => d.key),
      trading,
      sites:
        sites?.map((site): SiteStockDto => ({
          site,
          receipts: stock?.get(site.id)?.receipts ?? 0,
          kg: stock?.get(site.id)?.kg ?? 0,
        })) ?? null,
    };
  }

  private async queue(
    def: PersonalQueueDef,
    key: string | string[],
    soon: string,
  ): Promise<QueueDto> {
    // Only queues about ends take the day.
    const params = def.count.includes('$2') ? [key, soon] : [key];
    const [[{ n }], rows] = await Promise.all([
      this.dataSource.query<Array<{ n: string }>>(def.count, params),
      this.dataSource.query<QueueRow[]>(def.items, params),
    ]);
    return {
      key: def.key,
      title: def.title,
      actionBy: def.actionBy,
      count: Number(n),
      oldest: rows.map((r) => ({
        id: r.id.trim(),
        title: r.title,
        detail: r.detail,
        params: r.params ?? {},
        person: null,
        since: r.since,
      })),
    };
  }

  private async trading(actor: AuthUser): Promise<TradingDto> {
    const [balance, orders, trades, receipts, [held]] = await Promise.all([
      this.cash.balance(actor),
      this.orders.list(
        actor,
        query(ListOrdersQueryDto, { status: OrderListStatus.OPEN }),
      ),
      this.orders.listTrades(actor, query(ListTradesQueryDto, {})),
      this.warehouse.list(
        actor,
        query(ListReceiptsQueryDto, { expiresBy: ANY_END }),
      ),
      this.dataSource.query<Array<{ kg: string }>>(
        `SELECT COALESCE(SUM(quantity), 0)::text AS kg FROM warehouse_receipts
          WHERE owner_id = $1 AND status = 'issued'`,
        [actor.id],
      ),
    ]);
    return {
      balance,
      openOrders: { total: orders.meta.total, latest: orders.items },
      recentTrades: { total: trades.meta.total, latest: trades.items },
      receipts: {
        total: receipts.meta.total,
        kg: Number(held.kg),
        endingFirst: receipts.items,
      },
    };
  }

  /** Receipts and kilograms in store at each site. */
  private async stock(
    ids: string[],
  ): Promise<Map<string, { receipts: number; kg: number }>> {
    const rows = await this.dataSource.query<
      Array<{ site_id: string; receipts: string; kg: string }>
    >(
      `SELECT site_id, COUNT(*)::text AS receipts, SUM(quantity)::text AS kg
         FROM warehouse_receipts
        WHERE status = 'issued' AND site_id = ANY($1::uuid[])
        GROUP BY site_id`,
      [ids],
    );
    return new Map(
      rows.map((r) => [
        r.site_id,
        { receipts: Number(r.receipts), kg: Number(r.kg) },
      ]),
    );
  }
}

/** Whose dashboard: buyers and sellers trade; operators and inspectors store. */
function whoIs(actor: AuthUser): Who {
  if (actor.role === Role.WAREHOUSE) return 'operator';
  if (actor.role === Role.INSPECTOR) return 'inspector';
  return 'trader';
}

/** A list query as the HTTP layer would build it: the first page of SHOWN. */
function query<T extends { page: number; limit: number }>(
  Dto: new () => T,
  over: Partial<T>,
): T {
  return Object.assign(new Dto(), { page: 1, limit: SHOWN }, over);
}

/** `iso` (YYYY-MM-DD) plus `days`. */
export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
