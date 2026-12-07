import { Link, useNavigate } from '@tanstack/react-router';
import { ShieldAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  type AlertDto,
  type AlertStatus,
  useSurveillanceListQuery,
} from '@/api/generated/surveillance';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { StatusPill } from '@/components/status-pill';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { PillTabs } from '@/features/cash/cash-parts';
import { tabOf } from '@/features/cash/cash-search';
import { useNamed } from '@/features/exchange/exchange-utils';
import { useFormat } from '@/i18n/use-format';
import { latinDigits } from '@/lib/format';
import {
  RULES,
  type SurveillanceSearch,
  useAlertText,
} from './surveillance-utils';

const PAGE_SIZE = 20;
const TABS = ['open', 'closed', 'all'] as const;
const ANY_RULE = 'any';

/**
 * The alerts the market rules raised, latest first: open ones wait for an
 * auditor to look into and close with a note. Found by product, person or
 * trade number.
 */
export function AlertsPage({ search }: { search: SurveillanceSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const tab = tabOf(TABS, search.tab);
  const page = search.page ?? 1;
  const set = (patch: Partial<SurveillanceSearch>) =>
    void navigate({
      to: '/surveillance',
      search: { ...search, ...patch, page: undefined },
    });
  const query = useSurveillanceListQuery({
    ...(tab !== 'all' && { status: tab satisfies AlertStatus }),
    ...(search.rule && { rule: search.rule }),
    q: search.q,
    page,
    limit: PAGE_SIZE,
  });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.alerts')}
        description={t('surveillance.alertsIntro')}
      />
      <PillTabs
        tabs={TABS}
        current={tab}
        label={t('surveillance.tabs')}
        word={(x) => t(`surveillance.tab.${x}`)}
        onPick={(x) => set({ tab: x === 'open' ? undefined : x })}
      />
      <PillTabs
        tabs={[ANY_RULE, ...RULES] as const}
        current={search.rule ?? ANY_RULE}
        label={t('surveillance.ruleFilter')}
        word={(x) =>
          x === ANY_RULE
            ? t('surveillance.allRules')
            : t(`surveillance.rule.${x}`)
        }
        onPick={(x) => set({ rule: x === ANY_RULE ? undefined : x })}
      />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q: q && latinDigits(q) })}
        placeholder={t('surveillance.search')}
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
          icon={ShieldAlert}
          title={
            search.q || search.rule
              ? t('surveillance.noMatch')
              : t(`surveillance.none.${tab}`)
          }
        />
      ) : (
        <>
          <ul className="grid gap-4 xl:grid-cols-2">
            {rows.map((a) => (
              <li key={a.id}>
                <AlertCard alert={a} />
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
                  to: '/surveillance',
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

/** Open (and whether its holding has ended) or closed with its outcome. */
export function AlertStatusPill({ alert: a }: { alert: AlertDto }) {
  const { t } = useTranslation();
  if (a.status === 'closed') {
    return (
      <StatusPill
        tone={a.outcome === 'referred' ? 'danger' : 'success'}
        appearance="soft"
      >
        {a.outcome
          ? t(`surveillance.outcome.${a.outcome}`)
          : t('surveillance.status.closed')}
      </StatusPill>
    );
  }
  return (
    <StatusPill tone={a.endedAt ? 'neutral' : 'warning'} appearance="soft">
      {a.endedAt ? t('surveillance.ended') : t('surveillance.status.open')}
    </StatusPill>
  );
}

function AlertCard({ alert: a }: { alert: AlertDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const why = useAlertText();
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <Link
            to="/surveillance/$alertId"
            params={{ alertId: a.id }}
            className="inline-flex min-h-11 items-center font-semibold hover:underline"
          >
            {t(`surveillance.rule.${a.rule}`)}
          </Link>
          <span className="text-sm text-muted-foreground">
            {[
              a.product && named(a.product),
              t('surveillance.lastSeen', { when: fmt.dateTime(a.lastSeenAt) }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
        <AlertStatusPill alert={a} />
      </div>
      <p>{why(a)}</p>
      <p className="border-t pt-3 text-sm text-muted-foreground">
        {a.accounts.length > 0 && (
          <>
            <span translate="no">
              {a.accounts.map((p) => p.fullName).join(', ')}
            </span>
            {' · '}
          </>
        )}
        {t('surveillance.hits', { count: a.hits })}
      </p>
    </article>
  );
}
