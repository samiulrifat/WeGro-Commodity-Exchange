import { Link } from '@tanstack/react-router';
import { ArrowRight, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  type MyDashboardDto,
  type SiteStockDto,
  type TradingDto,
  useDashboardMineQuery,
} from '@/api/generated/dashboard';
import type { OrderDto } from '@/api/generated/orders';
import type { ReceiptDto } from '@/api/generated/warehouse';
import { mayOpen } from '@/app/navigation';
import { PageHeader } from '@/components/page-header';
import { StatCard } from '@/components/stat-card';
import { ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { TradeRow } from '@/features/exchange/exchange-parts';
import { useKg, useNamed, usePrice } from '@/features/exchange/exchange-utils';
import { receiptNumber } from '@/features/warehouse/receipt-utils';
import { useFormat } from '@/i18n/use-format';
import { useDistrictName } from '@/i18n/use-names';
import { useAppSelector } from '@/store/hooks';
import { share } from './chart-utils';
import { Section } from './dashboard-section';
import { WaitingSection } from './waiting-section';

/** Units of 100 kg in each 1-tonne lot. */
const UNITS_PER_LOT = 10;

/**
 * The dashboard of someone outside the office, work first. A buyer or
 * seller: their money, open orders, latest trades and the receipts they
 * hold, with what waits for them. An operator or inspector: what waits at
 * their sites, and what each holds. Fetched afresh on every visit.
 */
export function MyDashboardPage() {
  const { t } = useTranslation();
  const fmt = useFormat();
  const query = useDashboardMineQuery(undefined, {
    refetchOnMountOrArgChange: 30,
  });
  const d = query.data?.data;
  return (
    <div className="grid gap-8">
      <PageHeader
        title={t('nav.dashboard')}
        description={
          d
            ? t('dashboard.asOf', { time: fmt.dateTime(d.asOf) })
            : t('dashboard.myIntro')
        }
        actions={
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw className={query.isFetching ? 'animate-spin' : ''} />
            {t('dashboard.refresh')}
          </Button>
        }
      />
      {query.isLoading && <LoadingState />}
      {query.error && (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      )}
      {d?.trading && <Trading d={d} trading={d.trading} />}
      {d?.sites && <Sites d={d} sites={d.sites} />}
    </div>
  );
}

/** A link to a whole list, when this person may open it. */
function ListLink({
  to,
  search,
  children,
}: {
  to: string;
  search?: object;
  children: ReactNode;
}) {
  const user = useAppSelector((s) => s.session.user!);
  if (!mayOpen(user, to)) return null;
  return (
    <Link
      to={to as never}
      search={search as never}
      className="inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-semibold text-brand hover:underline"
    >
      {children}
      <ArrowRight className="size-4" aria-hidden />
    </Link>
  );
}

/** A list in a card, or a line saying it is empty. */
function ListCard({
  empty,
  children,
}: {
  empty: string | null;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-2 rounded-2xl border bg-card p-4">
      {empty ? <p className="text-muted-foreground">{empty}</p> : children}
    </div>
  );
}

function Trading({
  d,
  trading: x,
}: {
  d: MyDashboardDto;
  trading: TradingDto;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const kg = useKg();
  const b = x.balance;
  return (
    <>
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <StatCard
            tone="positive"
            value={fmt.taka(b.available)}
            label={t('dashboard.my.available')}
          />
          <StatCard
            tone="total"
            value={fmt.taka(b.locked)}
            label={t('dashboard.my.setAside')}
          />
          <StatCard
            value={fmt.number(x.openOrders.total)}
            label={t('dashboard.my.openOrders')}
          />
          <StatCard
            value={kg(x.receipts.kg)}
            label={t('dashboard.my.inStore')}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {Number(b.awaiting) > 0 &&
              t('dashboard.my.awaiting', { amount: fmt.taka(b.awaiting) })}
          </p>
          <ListLink to="/money">{t('dashboard.my.openMoney')}</ListLink>
        </div>
      </div>
      <WaitingSection queues={d.queues} deadlines={d.deadlines} />
      <Section id="my-orders-title" title={t('dashboard.my.ordersTitle')}>
        <ListCard
          empty={x.openOrders.total ? null : t('dashboard.my.noOrders')}
        >
          <ul className="divide-y">
            {x.openOrders.latest.map((o) => (
              <OrderLine key={o.id} order={o} />
            ))}
          </ul>
        </ListCard>
        {x.openOrders.total ? (
          <ListLink to="/exchange/orders">
            <More
              total={x.openOrders.total}
              shown={x.openOrders.latest.length}
            />
          </ListLink>
        ) : (
          <ListLink to="/exchange">{t('dashboard.my.openMarkets')}</ListLink>
        )}
      </Section>
      <Section id="my-trades-title" title={t('dashboard.my.tradesTitle')}>
        <ListCard
          empty={x.recentTrades.total ? null : t('dashboard.my.noTrades')}
        >
          <ul className="divide-y">
            {x.recentTrades.latest.map((trade) => (
              <TradeRow key={trade.id} trade={trade} />
            ))}
          </ul>
        </ListCard>
        {x.recentTrades.total > 0 && (
          <ListLink to="/exchange/trades">
            <More
              total={x.recentTrades.total}
              shown={x.recentTrades.latest.length}
            />
          </ListLink>
        )}
      </Section>
      <Section
        id="my-receipts-title"
        title={t('dashboard.my.receiptsTitle')}
        description={
          x.receipts.total
            ? t('dashboard.my.receiptsText', {
                count: x.receipts.total,
                n: fmt.number(x.receipts.total),
                kg: kg(x.receipts.kg),
              })
            : undefined
        }
      >
        <ListCard
          empty={x.receipts.total ? null : t('dashboard.my.noReceipts')}
        >
          <ul className="divide-y">
            {x.receipts.endingFirst.map((r) => (
              <ReceiptLine key={r.id} receipt={r} />
            ))}
          </ul>
        </ListCard>
        {x.receipts.total > 0 && (
          <ListLink to="/warehouse">
            <More
              total={x.receipts.total}
              shown={x.receipts.endingFirst.length}
            />
          </ListLink>
        )}
      </Section>
    </>
  );
}

/** "Open the List", or "Open the List (3 more)". */
function More({ total, shown }: { total: number; shown: number }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const rest = total - shown;
  return rest > 0
    ? t('dashboard.openAllMore', { n: fmt.number(rest), count: rest })
    : t('dashboard.openAll');
}

/** One open order: what, at what price, how much is left, until when. */
function OrderLine({ order: o }: { order: OrderDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const price = usePrice();
  const kg = useKg();
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="grid gap-0.5">
        <Link
          to="/exchange/orders/$orderId"
          params={{ orderId: o.id }}
          className="inline-flex min-h-11 items-center font-semibold hover:underline"
        >
          {t(`exchange.orderTitle.${o.side}`, {
            quantity: o.quantity,
            product: named(o.product),
          })}
        </Link>
        <span className="text-sm text-muted-foreground">
          {price(o.price, o)} ·{' '}
          {t('dashboard.my.endsOn', { date: fmt.date(o.endsOn) })}
        </span>
      </div>
      <div className="grid justify-items-end gap-0.5 text-right">
        <span className="text-lg font-bold">{kg(o.remaining)}</span>
        <span className="text-sm text-muted-foreground">
          {t('dashboard.my.left')}
        </span>
      </div>
    </li>
  );
}

/** One receipt held: its number, crop, site and when its term ends. */
function ReceiptLine({ receipt: r }: { receipt: ReceiptDto }) {
  const { t, i18n } = useTranslation();
  const fmt = useFormat();
  const kg = useKg();
  const product = r.product
    ? i18n.resolvedLanguage === 'bn' && r.product.nameBn
      ? r.product.nameBn
      : r.product.name
    : r.produce.name;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="grid gap-0.5">
        <Link
          to="/warehouse/receipts/$receiptId"
          params={{ receiptId: r.id }}
          className="inline-flex min-h-11 items-center font-semibold hover:underline"
        >
          <span className="font-mono">{receiptNumber(r.id)}</span>
          &nbsp;· {product}
        </Link>
        <span className="text-sm text-muted-foreground">
          {r.site.name} ·{' '}
          {t('dashboard.endsOn', { date: fmt.date(r.expiresOn) })}
        </span>
      </div>
      <span className="text-lg font-bold">{kg(r.quantity)}</span>
    </li>
  );
}

function Sites({ d, sites }: { d: MyDashboardDto; sites: SiteStockDto[] }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const kg = useKg();
  const waiting = d.queues.reduce((n, q) => n + q.count, 0);
  const units = sites.reduce((n, s) => n + s.site.lotCount * UNITS_PER_LOT, 0);
  const used = sites.reduce((n, s) => n + s.site.unitsUsed, 0);
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          tone={waiting > 0 ? 'negative' : 'positive'}
          value={fmt.number(waiting)}
          label={t('dashboard.tiles.waiting')}
        />
        <StatCard
          tone="total"
          value={fmt.number(sites.reduce((n, s) => n + s.receipts, 0))}
          label={t('dashboard.figures.receiptsStored')}
        />
        <StatCard
          value={kg(sites.reduce((n, s) => n + s.kg, 0))}
          label={t('dashboard.my.inStore')}
        />
        <StatCard
          value={t('dashboard.my.percent', {
            n: fmt.number(share(used, units)),
          })}
          label={t('dashboard.my.spaceUsed')}
        />
      </div>
      <WaitingSection queues={d.queues} deadlines={d.deadlines} />
      <Section
        id="my-sites-title"
        title={t('dashboard.my.sitesTitle', { count: sites.length })}
      >
        {sites.length === 0 ? (
          <ListCard empty={t('dashboard.my.noSites')}>{null}</ListCard>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {sites.map((s) => (
              <li key={s.site.id}>
                <SiteCard stock={s} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

/** A site: where it is, what it holds and how full it is. */
function SiteCard({ stock: s }: { stock: SiteStockDto }) {
  const { t } = useTranslation();
  const district = useDistrictName();
  const fmt = useFormat();
  const kg = useKg();
  const units = s.site.lotCount * UNITS_PER_LOT;
  return (
    <article className="grid h-full content-start gap-3 rounded-2xl border bg-card p-4">
      <header className="grid gap-0.5">
        <h3 translate="no" className="font-semibold leading-snug">
          {s.site.name}
        </h3>
        <span className="text-sm text-muted-foreground">
          {district({ code: s.site.districtCode, name: s.site.districtName })}
          {s.site.closed && ` · ${t('dashboard.my.closed')}`}
        </span>
      </header>
      <dl className="grid grid-cols-3 gap-3 text-sm">
        <div className="grid gap-0.5">
          <dt className="text-muted-foreground">
            {t('dashboard.my.receipts')}
          </dt>
          <dd className="text-lg font-bold">{fmt.number(s.receipts)}</dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-muted-foreground">{t('dashboard.my.inStore')}</dt>
          <dd className="text-lg font-bold">{kg(s.kg)}</dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-muted-foreground">
            {t('dashboard.my.spaceUsed')}
          </dt>
          <dd className="text-lg font-bold">
            {t('dashboard.my.percent', {
              n: fmt.number(share(s.site.unitsUsed, units)),
            })}
          </dd>
        </div>
      </dl>
      <p className="text-sm text-muted-foreground">
        {t('dashboard.my.units', {
          used: fmt.number(s.site.unitsUsed),
          total: fmt.number(units),
          lots: fmt.number(s.site.lotCount),
        })}
      </p>
      <ListLink to="/warehouse/lots" search={{ siteId: s.site.id }}>
        {t('dashboard.my.openLots')}
      </ListLink>
    </article>
  );
}
