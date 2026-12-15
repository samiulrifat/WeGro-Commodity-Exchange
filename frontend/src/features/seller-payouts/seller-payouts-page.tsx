import { useNavigate } from '@tanstack/react-router';
import { HandCoins, Pencil } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  usePayoutsCommissionQuery,
  usePayoutsListQuery,
  usePayoutsSetCommissionMutation,
} from '@/api/generated/payouts';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { PillTabs, StepDialog } from '@/components/step-dialog';
import { Button } from '@/components/ui/button';
import { useFormat } from '@/i18n/use-format';
import { type ListSearch, tabOf } from '@/lib/list-search';
import { useAppSelector } from '@/store/hooks';
import { PayoutCard } from './payout-card';
import { percentOf } from './payout-parts';

const PAGE_SIZE = 20;

/** Sellers still to be paid (longest waiting first), then those paid. */
const PAYOUT_TABS = ['to-pay', 'paid'] as const;

/**
 * Paying sellers for their paid trades: each trade's price less WeGro's
 * commission and any Other Costs, paid into the seller's verified bank
 * account. Searched by seller. The super admin sets the commission rate
 * here, for trades paid from then on.
 */
export function SellerPayoutsPage({ search }: { search: ListSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const page = search.page ?? 1;
  const tab = tabOf(PAYOUT_TABS, search.tab);
  const query = usePayoutsListQuery({
    tab,
    q: search.q,
    page,
    limit: PAGE_SIZE,
  });
  const set = (patch: Partial<ListSearch>) =>
    void navigate({
      to: '/payments/seller-payouts',
      search: { ...search, ...patch, page: undefined },
    });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.sellerPayouts')}
        description={t('payouts.intro')}
      />
      <Commission />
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
          title={search.q ? t('payouts.noMatch') : t(`payouts.none.${tab}`)}
        />
      ) : (
        <>
          <div className="grid gap-3">
            {rows.map((p) => (
              <PayoutCard key={p.tradeId} payout={p} office />
            ))}
          </div>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({
                  to: '/payments/seller-payouts',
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

/** WeGro's commission now; the super admin changes it. */
function Commission() {
  const { t } = useTranslation();
  const fmt = useFormat();
  const role = useAppSelector((s) => s.session.user!.role);
  const [changing, setChanging] = useState(false);
  const query = usePayoutsCommissionQuery();
  const [setRate] = usePayoutsSetCommissionMutation();
  const rate = query.data?.data;
  if (!rate) return null;
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4">
      <div className="grid gap-0.5">
        <span className="text-sm text-muted-foreground">
          {t('payouts.commission')}
        </span>
        <span className="text-lg font-bold">
          {percentOf(fmt, rate.basisPoints)}
        </span>
        <span className="text-sm text-muted-foreground">
          {t('payouts.commissionText')}
        </span>
      </div>
      {role === 'super_admin' && (
        <Button
          variant="outline"
          className="min-h-11"
          onClick={() => setChanging(true)}
        >
          <Pencil /> {t('payouts.changeRate')}
        </Button>
      )}
      {changing && (
        <StepDialog
          title={t('payouts.rateTitle')}
          text={t('payouts.rateText')}
          fields={['amount']}
          initial={{ amount: rate.percent }}
          maxAmount="10"
          labels={{ amount: t('payouts.ratePercent') }}
          confirm={t('payouts.changeRate')}
          done={t('payouts.rateSet')}
          onSubmit={(v) =>
            setRate({ setCommissionDto: { percent: v.amount! } }).unwrap()
          }
          onClose={() => setChanging(false)}
        />
      )}
    </section>
  );
}
