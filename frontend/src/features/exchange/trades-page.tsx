import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ArrowLeftRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  type TradeSideDto,
  useOrdersTradeQuery,
  useOrdersTradesQuery,
} from '@/api/generated/orders';
import { isStaff } from '@/app/navigation';
import { Amount } from '@/components/payments/payment-parts';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import type { CashSearch } from '@/features/cash/cash-search';
import { useFormat } from '@/i18n/use-format';
import { useAppSelector } from '@/store/hooks';
import { TradeRow } from './exchange-parts';
import { useKg, useNamed, usePrice } from './exchange-utils';

const PAGE_SIZE = 20;

/**
 * Trades, newest first: a trader's own (their side only: the other is
 * always the exchange), or every trade with both sides for the office.
 */
export function TradesPage({ search }: { search: CashSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const office = isStaff(useAppSelector((s) => s.session.user!.role));
  const page = search.page ?? 1;
  const query = useOrdersTradesQuery({ q: search.q, page, limit: PAGE_SIZE });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t(office ? 'nav.sub.trades' : 'nav.sub.myTrades')}
        description={t(
          office ? 'exchange.tradesIntro' : 'exchange.myTradesIntro',
        )}
      />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) =>
          void navigate({ to: '/exchange/trades', search: { q } })
        }
        placeholder={t(
          office ? 'exchange.searchTradesOffice' : 'exchange.searchTrades',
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
          icon={ArrowLeftRight}
          title={search.q ? t('exchange.noMatch') : t('exchange.noTrades')}
        />
      ) : (
        <>
          <ul className="divide-y rounded-2xl border bg-card px-4">
            {rows.map((x) => (
              <TradeRow key={x.id} trade={x} />
            ))}
          </ul>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({
                  to: '/exchange/trades',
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

/** One trade: what, at what price, and each side the reader may see. */
export function TradePage({ id }: { id: string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const price = usePrice();
  const kg = useKg();
  const office = isStaff(useAppSelector((s) => s.session.user!.role));
  const number = Number(id);
  const query = useOrdersTradeQuery({ id: number });
  return (
    <div className="grid max-w-3xl gap-6">
      <Link
        to="/exchange/trades"
        className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {t(office ? 'nav.sub.trades' : 'nav.sub.myTrades')}
      </Link>
      {query.isLoading ? (
        <LoadingState />
      ) : query.error || !query.data ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : (
        (() => {
          const x = query.data.data;
          return (
            <article className="grid gap-4 rounded-2xl border bg-card p-4">
              <div className="grid gap-0.5">
                <h1 className="text-xl font-bold">
                  {t(`exchange.tradeTitle.${x.mySide ?? 'office'}`, {
                    id: x.id,
                    quantity: x.quantity,
                    product: named(x.product),
                  })}
                </h1>
                <span className="text-sm text-muted-foreground">
                  {fmt.dateTime(x.tradedAt)}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Amount label={t('exchange.quantity')} value={kg(x.quantity)} />
                <Amount
                  label={t('exchange.price')}
                  value={price(x.price, x.priceUnit, x.priceUnitSize)}
                />
                <Amount label={t('exchange.total')} value={fmt.taka(x.total)} />
                {x.mySide && x.net && (
                  <Amount
                    label={t(`exchange.net.${x.mySide}`)}
                    value={fmt.taka(x.net)}
                    tone={x.mySide === 'sold' ? 'text-brand' : undefined}
                  />
                )}
              </dl>
              {x.buy && <Side kind="buy" side={x.buy} />}
              {x.sell && <Side kind="sell" side={x.sell} />}
              <p className="text-sm text-muted-foreground">
                {t('exchange.txHash')}:{' '}
                <span className="font-mono break-all">{x.txHash}</span>
              </p>
            </article>
          );
        })()
      )}
    </div>
  );
}

/** One side of a trade: its order, receipt and fee, and for the office, who. */
function Side({ kind, side }: { kind: 'buy' | 'sell'; side: TradeSideDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  return (
    <section className="grid gap-1 rounded-xl bg-muted p-3 text-sm">
      <h2 className="font-semibold">
        {t(`exchange.side.${kind}`)}
        {side.person ? ` · ${side.person.fullName}` : ''}
      </h2>
      <p>
        <Link
          to="/exchange/orders/$orderId"
          params={{ orderId: side.orderId }}
          className="font-medium underline"
        >
          {t('exchange.theOrder')}
        </Link>
        {' · '}
        <Link
          to="/warehouse/receipts/$receiptId"
          params={{ receiptId: side.receiptId }}
          className="font-medium underline"
        >
          {t(`exchange.theReceipt.${kind}`)}
        </Link>
        {' · '}
        {t('exchange.fee', { fee: fmt.taka(side.fee) })}
      </p>
    </section>
  );
}
