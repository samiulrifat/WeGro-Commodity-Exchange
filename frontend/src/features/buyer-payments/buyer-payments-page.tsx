import { useNavigate } from '@tanstack/react-router';
import { Banknote } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import { useTradeProofsListQuery } from '@/api/generated/orders';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { PillTabs } from '@/components/step-dialog';
import { type ListSearch, tabOf } from '@/lib/list-search';
import { TradeProofCard } from './trade-proof-card';

const PAGE_SIZE = 20;

/** The list's tabs: by Accounts' decision, then the money owed back. */
const PROOF_TABS = [
  'pending',
  'accepted',
  'rejected',
  'refund-due',
  'refunded',
] as const;
type Tab = (typeof PROOF_TABS)[number];

const filter = (tab: Tab) =>
  tab === 'refund-due'
    ? { refund: 'due' as const }
    : tab === 'refunded'
      ? { refund: 'refunded' as const }
      : { status: tab };

/**
 * The proofs buyers sent of paying WeGro for their trades, for Accounts to
 * check against the bank statement: those under review first, oldest
 * first; then those decided, and the money kept from trades that lapsed,
 * owed back or refunded. Searched by buyer.
 */
export function BuyerPaymentsPage({ search }: { search: ListSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const page = search.page ?? 1;
  const tab = tabOf(PROOF_TABS, search.tab);
  const query = useTradeProofsListQuery({
    ...filter(tab),
    q: search.q,
    page,
    limit: PAGE_SIZE,
  });
  const set = (patch: Partial<ListSearch>) =>
    void navigate({
      to: '/payments/buyer-payments',
      search: { ...search, ...patch, page: undefined },
    });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.buyerPayments')}
        description={t('tradePay.intro')}
      />
      <PillTabs
        tabs={PROOF_TABS}
        current={tab}
        label={t('tradePay.tabs')}
        word={(x) => t(`tradePay.tab.${x}`)}
        onPick={(x) => set({ tab: x === 'pending' ? undefined : x })}
      />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q })}
        placeholder={t('tradePay.search')}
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
          icon={Banknote}
          title={search.q ? t('tradePay.noMatch') : t(`tradePay.none.${tab}`)}
        />
      ) : (
        <>
          <div className="grid gap-3">
            {rows.map((p) => (
              <TradeProofCard key={p.id} proof={p} office />
            ))}
          </div>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({
                  to: '/payments/buyer-payments',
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
