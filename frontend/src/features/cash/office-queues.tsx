import { useNavigate } from '@tanstack/react-router';
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  type PayInStatus,
  type WithdrawalStatus,
  useCashListPayInsQuery,
  useCashListWithdrawalsQuery,
} from '@/api/generated/cash';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { PillTabs } from './cash-parts';
import { type CashSearch, tabOf } from './cash-search';
import { PayInCard } from './pay-in-card';
import { WithdrawalCard } from './withdrawal-card';

const PAGE_SIZE = 20;
const PAY_IN_TABS = [
  'submitted',
  'recorded',
  'approved',
  'rejected',
] as const satisfies readonly PayInStatus[];
const WITHDRAWAL_TABS = [
  'requested',
  'paid',
  'confirmed',
  'refused',
  'cancelled',
] as const satisfies readonly WithdrawalStatus[];

/** Moves between a queue's tabs and pages, in the address. */
function useQueueNav(to: '/cash' | '/cash/withdrawals', search: CashSearch) {
  const navigate = useNavigate();
  return {
    set: (patch: Partial<CashSearch>) =>
      void navigate({ to, search: { ...search, ...patch, page: undefined } }),
    onPage: (page: number) =>
      void navigate({ to, search: { ...search, page } }),
  };
}

/**
 * Traders' pay-ins for Accounts: to check against the bank statement and
 * record, to approve (by a second person), and those decided. Waiting ones
 * come oldest first. Found by the trader or an amount.
 */
export function PayInsQueue({ search }: { search: CashSearch }) {
  const { t } = useTranslation();
  const tab = tabOf(PAY_IN_TABS, search.tab);
  const { set, onPage } = useQueueNav('/cash', search);
  const page = search.page ?? 1;
  const query = useCashListPayInsQuery({
    status: tab,
    q: search.q,
    page,
    limit: PAGE_SIZE,
  });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.payIns')}
        description={t('cash.payInsIntro')}
      />
      <PillTabs
        tabs={PAY_IN_TABS}
        current={tab}
        label={t('cash.tabs')}
        word={(x) => t(`cash.payInTab.${x}`)}
        onPick={(x) => set({ tab: x === 'submitted' ? undefined : x })}
      />
      <SearchBox
        key={tab}
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q })}
        placeholder={t('cash.searchOffice')}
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
          icon={ArrowDownToLine}
          title={search.q ? t('cash.noMatch') : t(`cash.none.payIns.${tab}`)}
          description={search.q ? t('cash.noMatchHint') : undefined}
        />
      ) : (
        <>
          <ul className="grid gap-4 xl:grid-cols-2">
            {rows.map((p) => (
              <li key={p.id}>
                <PayInCard payIn={p} />
              </li>
            ))}
          </ul>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={onPage}
            />
          )}
        </>
      )}
    </div>
  );
}

/**
 * Traders' withdrawals for Accounts: to pay (or refuse), to confirm (by a
 * second person), and those ended. Found by the trader or an amount.
 */
export function WithdrawalsQueue({ search }: { search: CashSearch }) {
  const { t } = useTranslation();
  const tab = tabOf(WITHDRAWAL_TABS, search.tab);
  const { set, onPage } = useQueueNav('/cash/withdrawals', search);
  const page = search.page ?? 1;
  const query = useCashListWithdrawalsQuery({
    status: tab,
    q: search.q,
    page,
    limit: PAGE_SIZE,
  });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.withdrawals')}
        description={t('cash.withdrawalsIntro')}
      />
      <PillTabs
        tabs={WITHDRAWAL_TABS}
        current={tab}
        label={t('cash.tabs')}
        word={(x) => t(`cash.withdrawalTab.${x}`)}
        onPick={(x) => set({ tab: x === 'requested' ? undefined : x })}
      />
      <SearchBox
        key={tab}
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q })}
        placeholder={t('cash.searchOffice')}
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
          icon={ArrowUpFromLine}
          title={
            search.q ? t('cash.noMatch') : t(`cash.none.withdrawals.${tab}`)
          }
          description={search.q ? t('cash.noMatchHint') : undefined}
        />
      ) : (
        <>
          <ul className="grid gap-4 xl:grid-cols-2">
            {rows.map((w) => (
              <li key={w.id}>
                <WithdrawalCard withdrawal={w} />
              </li>
            ))}
          </ul>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={onPage}
            />
          )}
        </>
      )}
    </div>
  );
}
