import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ListOrdered } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  useOrdersListQuery,
  useOrdersOneQuery,
  useOrdersOrderTradesQuery,
} from '@/api/generated/orders';
import { isStaff } from '@/app/navigation';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { PillTabs } from '@/features/cash/cash-parts';
import { type CashSearch, tabOf } from '@/features/cash/cash-search';
import { useAppSelector } from '@/store/hooks';
import { OrderCard, TradeRow } from './exchange-parts';

const PAGE_SIZE = 20;
const TABS = ['open', 'closed'] as const;

/**
 * Orders, open or ended, newest first: a trader's own, or everyone's for
 * the office. Found by product, and by trader for the office.
 */
export function OrdersPage({ search }: { search: CashSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const office = isStaff(useAppSelector((s) => s.session.user!.role));
  const tab = tabOf(TABS, search.tab);
  const page = search.page ?? 1;
  const query = useOrdersListQuery({
    status: tab,
    q: search.q,
    page,
    limit: PAGE_SIZE,
  });
  const set = (patch: Partial<CashSearch>) =>
    void navigate({
      to: '/exchange/orders',
      search: { ...search, ...patch, page: undefined },
    });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t(office ? 'nav.sub.orders' : 'nav.sub.myOrders')}
        description={t(
          office ? 'exchange.ordersIntro' : 'exchange.myOrdersIntro',
        )}
      />
      <PillTabs
        tabs={TABS}
        current={tab}
        label={t('exchange.ordersTabs')}
        word={(x) => t(`exchange.ordersTab.${x}`)}
        onPick={(x) => set({ tab: x === 'open' ? undefined : x })}
      />
      <SearchBox
        key={tab}
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q })}
        placeholder={t(
          office ? 'exchange.searchOffice' : 'exchange.searchProducts',
        )}
      />
      {query.isLoading ? (
        <LoadingState />
      ) : query.error ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={ListOrdered}
          title={
            search.q ? t('exchange.noMatch') : t(`exchange.noOrders.${tab}`)
          }
        />
      ) : (
        <>
          <ul className="grid gap-4 xl:grid-cols-2">
            {rows.map((o) => (
              <li key={o.id}>
                <OrderCard order={o} />
              </li>
            ))}
          </ul>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({
                  to: '/exchange/orders',
                  search: { ...search, page: p },
                })
              }
            />
          )}
        </>
      )}
    </div>
  );
}

/** One order and the trades it made, oldest first. */
export function OrderPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const query = useOrdersOneQuery({ id });
  const trades = useOrdersOrderTradesQuery({ id });
  const office = isStaff(useAppSelector((s) => s.session.user!.role));
  return (
    <div className="grid max-w-3xl gap-6">
      <Link
        to="/exchange/orders"
        className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {t(office ? 'nav.sub.orders' : 'nav.sub.myOrders')}
      </Link>
      {query.isLoading ? (
        <LoadingState />
      ) : query.error || !query.data ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <>
          <OrderCard order={query.data.data} link={false} />
          <section className="grid gap-2">
            <h2 className="text-lg font-semibold">{t('exchange.itsTrades')}</h2>
            {(trades.data?.data ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t('exchange.noTradesYet')}
              </p>
            ) : (
              <ul className="divide-y rounded-2xl border bg-card px-4">
                {trades.data!.data.map((x) => (
                  <TradeRow key={x.id} trade={x} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
