import { Link, useNavigate } from '@tanstack/react-router';
import { ChartCandlestick } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import { type MarketDto, useOrdersMarketsQuery } from '@/api/generated/orders';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { StatusPill } from '@/components/status-pill';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import type { CashSearch } from '@/features/cash/cash-search';
import { useNamed, usePrice } from './exchange-utils';

const PAGE_SIZE = 20;

/**
 * Every product traded here, with its last price and the best bid and ask
 * waiting; each opens its order book.
 */
export function MarketsPage({ search }: { search: CashSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const page = search.page ?? 1;
  const query = useOrdersMarketsQuery({ q: search.q, page, limit: PAGE_SIZE });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.markets')}
        description={t('exchange.marketsIntro')}
      />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => void navigate({ to: '/exchange', search: { q } })}
        placeholder={t('exchange.searchProducts')}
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
                <MarketCard market={m} />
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
                  to: '/exchange',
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

function MarketCard({ market: m }: { market: MarketDto }) {
  const { t } = useTranslation();
  const named = useNamed();
  const price = usePrice();
  const show = (p: string | null | undefined) =>
    p ? price(p, m.priceUnit, m.priceUnitSize) : '—';
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <Link
            to="/exchange/products/$code"
            params={{ code: m.product.code }}
            className="inline-flex min-h-11 items-center font-semibold hover:underline"
          >
            {named(m.product)}
          </Link>
          <span className="font-mono text-sm text-muted-foreground">
            {m.product.code}
          </span>
        </div>
        {!m.active && (
          <StatusPill tone="neutral" appearance="soft">
            {t('exchange.paused')}
          </StatusPill>
        )}
      </div>
      <dl className="grid grid-cols-3 gap-3">
        <div className="grid gap-0.5">
          <dt className="text-sm text-muted-foreground">
            {m.traded ? t('exchange.lastPrice') : t('exchange.openingPrice')}
          </dt>
          <dd className="font-bold">
            {show(m.traded ? m.lastPrice : m.referencePrice)}
          </dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-sm text-muted-foreground">
            {t('exchange.bestBid')}
          </dt>
          <dd className="font-bold text-brand">{show(m.bestBid)}</dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-sm text-muted-foreground">
            {t('exchange.bestAsk')}
          </dt>
          <dd className="font-bold text-danger">{show(m.bestAsk)}</dd>
        </div>
      </dl>
    </article>
  );
}
