import { RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  type DashboardDto,
  useDashboardGetQuery,
} from '@/api/generated/dashboard';
import { PageHeader } from '@/components/page-header';
import { StatCard } from '@/components/stat-card';
import { ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { useFormat } from '@/i18n/use-format';
import { TrendChart } from './trend-chart';
import { WaitingSection } from './waiting-section';

/** Roles the figures by role are listed in: the people WeGro works with first. */
const PEOPLE_ORDER = [
  'farmer',
  'investor',
  'buyer',
  'seller',
  'supplier',
  'warehouse',
  'insurer',
  'bank',
  'field_officer',
  'operations',
  'accounts',
  'admin',
  'auditor',
] as const;

/**
 * The office's dashboard, work first: headline figures, what is waiting
 * for this role, then the stock in store, the people by role and 12-month
 * trends of the marketplace. Fetched afresh on every visit.
 */
export function DashboardPage() {
  const { t } = useTranslation();
  const fmt = useFormat();
  // Fresh on every visit; figures asked for by the page's loader a moment
  // ago count as fresh.
  const query = useDashboardGetQuery(undefined, {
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
            : t('dashboard.intro')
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
      {d && <Dashboard d={d} />}
    </div>
  );
}

function Dashboard({ d }: { d: DashboardDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const waiting = d.queues.reduce((n, q) => n + q.count, 0);
  const f = d.figures;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          tone={waiting > 0 ? 'negative' : 'positive'}
          value={fmt.number(waiting)}
          label={t('dashboard.tiles.waiting')}
        />
        <StatCard
          tone="positive"
          value={fmt.takaShort(f.salesDelivered)}
          label={t('dashboard.figures.salesDelivered')}
        />
        <StatCard
          tone="positive"
          value={fmt.takaShort(f.feesEarned)}
          label={t('dashboard.figures.feesEarned')}
        />
        <StatCard
          tone="total"
          value={fmt.takaShort(f.sellerPayouts)}
          label={t('dashboard.figures.sellerPayouts')}
        />
      </div>
      <WaitingSection queues={d.queues} />
      <Figures d={d} />
      <Trends d={d} />
    </>
  );
}

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  // Laid out only once scrolled near: on a phone the page opens with what
  // is on screen, not the charts below.
  return (
    <section
      aria-labelledby={id}
      className="grid gap-4 [contain-intrinsic-size:auto_480px] [content-visibility:auto]"
    >
      <div>
        <h2 id={id} className="text-xl font-bold">
          {title}
        </h2>
        {description && (
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

function Figures({ d }: { d: DashboardDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const f = d.figures;
  const people = PEOPLE_ORDER.filter((r) => (f.participants[r] ?? 0) > 0);
  return (
    <Section
      id="figures-title"
      title={t('dashboard.figuresTitle')}
      description={t('dashboard.figuresAsOf', {
        time: fmt.dateTime(d.figuresAsOf),
      })}
    >
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          tone="total"
          value={fmt.number(f.receiptsStored)}
          label={t('dashboard.figures.receiptsStored')}
        />
      </div>
      {people.length > 0 && (
        <div className="grid gap-2">
          <h3 className="font-semibold">{t('dashboard.peopleTitle')}</h3>
          <ul className="flex flex-wrap gap-2">
            {people.map((r) => (
              <li
                key={r}
                className="rounded-full border bg-card px-3 py-1.5 text-sm"
              >
                <span className="font-semibold">
                  {fmt.number(f.participants[r] ?? 0)}
                </span>{' '}
                <span className="text-muted-foreground">{t(`roles.${r}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

function Trends({ d }: { d: DashboardDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const tr = d.trends;
  const month = (m: string) => fmt.month(`${m}-15`).split(' ')[0] ?? m;
  const monthLong = (m: string) => fmt.month(`${m}-15`);
  const money = {
    format: (v: number) => fmt.taka(v.toFixed(2)),
    tick: (v: number) => fmt.takaShort(v),
    month,
    monthLong,
    whole: false,
  };
  const counts = {
    format: (v: number) => fmt.number(v),
    tick: (v: number) => fmt.compact(v),
    month,
    monthLong,
    whole: true,
  };
  const charts = [
    { key: 'salesDelivered', values: tr.salesDelivered.map(Number), ...money },
    { key: 'sellerPayouts', values: tr.sellerPayouts.map(Number), ...money },
    { key: 'receiptsIssued', values: tr.receiptsIssued, ...counts },
  ] as const;
  return (
    <Section
      id="trends-title"
      title={t('dashboard.trendsTitle')}
      description={t('dashboard.trendsText')}
    >
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {charts.map((c) => (
          <TrendChart
            key={c.key}
            title={t(`dashboard.trend.${c.key}`)}
            months={tr.months}
            values={c.values}
            format={c.format}
            tick={c.tick}
            month={c.month}
            monthLong={c.monthLong}
            whole={c.whole}
          />
        ))}
      </div>
    </Section>
  );
}
