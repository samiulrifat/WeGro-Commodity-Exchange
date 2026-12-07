import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ChartCandlestick } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  useOrdersBookQuery,
  useOrdersMarketsQuery,
} from '@/api/generated/orders';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { StatCard } from '@/components/stat-card';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import type { CashSearch } from '@/features/cash/cash-search';
import { Levels } from '@/features/exchange/book-page';
import { useKg, useNamed, usePrice } from '@/features/exchange/exchange-utils';
import { MarketCard } from '@/features/exchange/markets-page';
import { useFormat } from '@/i18n/use-format';
import { Change } from './change';
import { PriceHistory } from './price-history';
import { PublicFrame } from './public-frame';
import { REFRESH_MS } from './price-utils';

const PAGE_SIZE = 20;
/** Prices shown on each side of a public book. */
const LEVELS = 5;

/**
 * Open to anyone, without signing in: every product's price today, its
 * change from the previous close, the best bid and ask and what traded.
 */
export function PricesPage({ search }: { search: CashSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const page = search.page ?? 1;
  const query = useOrdersMarketsQuery(
    { q: search.q, page, limit: PAGE_SIZE },
    { pollingInterval: REFRESH_MS },
  );
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <PublicFrame>
      <PageHeader title={t('prices.title')} description={t('prices.intro')} />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => void navigate({ to: '/prices', search: { q } })}
        placeholder={t('prices.search')}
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
          icon={ChartCandlestick}
          title={search.q ? t('exchange.noMatch') : t('exchange.noMarkets')}
        />
      ) : (
        <>
          <ul className="grid gap-4 xl:grid-cols-2">
            {rows.map((m) => (
              <li key={m.product.code}>
                <MarketCard market={m} open="prices" />
              </li>
            ))}
          </ul>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({ to: '/prices', search: { ...search, page: p } })
              }
            />
          )}
        </>
      )}
    </PublicFrame>
  );
}

/**
 * One product's prices, open to anyone: today's figures, its price history
 * and the best prices waiting on each side of its book (never who).
 */
export function PricePage({ code }: { code: string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const price = usePrice();
  const kg = useKg();
  const query = useOrdersBookQuery(
    { code, levels: LEVELS },
    { pollingInterval: REFRESH_MS },
  );
  const back = (
    <Link
      to="/prices"
      className="inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" />
      {t('prices.back')}
    </Link>
  );
  if (query.isLoading)
    return (
      <PublicFrame>
        {back}
        <LoadingState />
      </PublicFrame>
    );
  if (query.error || !query.data)
    return (
      <PublicFrame>
        {back}
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      </PublicFrame>
    );
  const b = query.data.data;
  const each = (p: string) => price(p, b);
  const shown = b.traded ? b.lastPrice : b.referencePrice;
  return (
    <PublicFrame>
      {back}
      <PageHeader
        title={named(b.product)}
        description={<span className="font-mono">{b.product.code}</span>}
      />
      {!b.active && (
        <p className="rounded-xl bg-card p-3 text-sm">
          {t('exchange.pausedText')}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          className="col-span-2 lg:col-span-1"
          value={
            <span className="grid justify-items-center gap-1">
              {shown ? each(shown) : '—'}
              {b.traded && <Change day={b.day} className="text-sm" />}
            </span>
          }
          label={
            b.traded ? t('exchange.lastPrice') : t('exchange.openingPrice')
          }
          tone="total"
        />
        <StatCard
          value={
            b.day.high && b.day.low
              ? `${fmt.taka(b.day.low)} – ${fmt.taka(b.day.high)}`
              : '—'
          }
          label={`${t('prices.dayLow')} – ${t('prices.dayHigh')}`}
        />
        <StatCard value={kg(b.day.volume)} label={t('prices.volume')} />
        <StatCard
          value={
            b.low && b.high ? `${fmt.taka(b.low)} – ${fmt.taka(b.high)}` : '—'
          }
          label={t('exchange.todayLimit')}
        />
      </div>
      <PriceHistory code={code} />
      <section className="grid gap-3">
        <div className="grid gap-1">
          <h2 className="text-lg font-semibold">{t('prices.book')}</h2>
          <p className="text-sm text-muted-foreground">
            {t('prices.bookIntro')}
          </p>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Levels
            title={t('exchange.bids')}
            empty={t('exchange.noBids')}
            levels={b.bids}
            each={each}
            tone="text-brand"
          />
          <Levels
            title={t('exchange.asks')}
            empty={t('exchange.noAsks')}
            levels={b.asks}
            each={each}
            tone="text-danger"
          />
        </div>
      </section>
    </PublicFrame>
  );
}
