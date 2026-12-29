import { useNavigate } from '@tanstack/react-router';
import { HandCoins } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import { useSettlementPayoutsListQuery } from '@/api/generated/settlement-payouts';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { PillTabs } from '@/components/step-dialog';
import { type ListSearch, tabOf } from '@/lib/list-search';
import { SettlementPayoutCard } from './settlement-payout-card';

const PAGE_SIZE = 20;

/** Sellers still to be paid (longest waiting first), then those paid. */
const PAYOUT_TABS = ['to-pay', 'paid'] as const;

/**
 * Paying sellers what their crop was worth beyond the loan it settled: the
 * worth of what WeGro took less WeGro's commission and the loan, less any
 * Other Costs, paid into the seller's verified bank account. Kept apart
 * from trades' payouts. Searched by seller.
 */
export function SettlementPayoutsPage({ search }: { search: ListSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const page = search.page ?? 1;
  const tab = tabOf(PAYOUT_TABS, search.tab);
  const query = useSettlementPayoutsListQuery({
    tab,
    q: search.q,
    page,
    limit: PAGE_SIZE,
  });
  const set = (patch: Partial<ListSearch>) =>
    void navigate({
      to: '/payments/settlement-payouts',
      search: { ...search, ...patch, page: undefined },
    });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.settlementPayouts')}
        description={t('settlementPayouts.intro')}
      />
      <PillTabs
        tabs={PAYOUT_TABS}
        current={tab}
        label={t('payouts.tabs')}
        word={(x) => t(`payouts.tab.${x}`)}
        onPick={(x) => set({ tab: x === 'to-pay' ? undefined : x })}
      />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q })}
        placeholder={t('payouts.search')}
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
          icon={HandCoins}
          title={
            search.q
              ? t('payouts.noMatch')
              : t(`settlementPayouts.none.${tab}`)
          }
        />
      ) : (
        <>
          <div className="grid gap-3">
            {rows.map((p) => (
              <SettlementPayoutCard key={p.settlementId} payout={p} />
            ))}
          </div>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({
                  to: '/payments/settlement-payouts',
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
