import { ChartLine } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import { useOrdersHistoryQuery } from '@/api/generated/orders';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { PillTabs } from '@/features/cash/cash-parts';
import { PriceChart } from './price-chart';
import { FIRST_RANGE, PRICE_RANGES, type PriceRange } from './price-utils';

/** A product's price history, with buttons for how far back it goes. */
export function PriceHistory({ code }: { code: string }) {
  const { t } = useTranslation();
  const [range, setRange] = useState<PriceRange>(FIRST_RANGE);
  const query = useOrdersHistoryQuery({ code, range });
  const h = query.currentData?.data;
  return (
    <section className="grid gap-4 rounded-2xl border bg-card p-4">
      <h2 className="font-semibold">{t('prices.history')}</h2>
      <PillTabs
        tabs={PRICE_RANGES}
        current={range}
        label={t('prices.rangeLabel')}
        word={(r) => t(`prices.range.${r}`)}
        onPick={setRange}
      />
      {query.error ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : !h ? (
        <LoadingState />
      ) : h.days.length === 0 ? (
        <EmptyState icon={ChartLine} title={t('prices.noHistory')} />
      ) : (
        <PriceChart history={h} />
      )}
    </section>
  );
}
