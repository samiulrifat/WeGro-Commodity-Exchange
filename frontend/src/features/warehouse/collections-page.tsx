import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, PackageOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  useReleasesListQuery,
  useReleasesOneQuery,
} from '@/api/generated/releases';
import { actsAs, holdsRole } from '@/app/navigation';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { HistoryButton } from '@/features/audit/history-button';
import { PillTabs } from '@/features/cash/cash-parts';
import { useAppSelector } from '@/store/hooks';
import { ReleaseCard } from './release-card';
import {
  RELEASE_TABS,
  type ReleaseListSearch,
  type ReleaseTab,
  tabStatus,
} from './release-utils';

const PAGE_SIZE = 12;
const PATH = '/warehouse/collections';

type Reader = 'office' | 'operator' | 'trader';

function useReader(): Reader {
  const user = useAppSelector((s) => s.session.user!);
  return holdsRole(user, 'warehouse')
    ? 'operator'
    : actsAs(user.role, 'admin') || actsAs(user.role, 'auditor')
      ? 'office'
      : 'trader';
}

/**
 * Collections: the site's gate queue, the office's disputes to settle, or
 * a trader's own requests. Open ones first; searched by receipt number,
 * product and (for the office and the site) the holder.
 */
export function CollectionsPage({ search }: { search: ReleaseListSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const reader = useReader();
  const page = search.page ?? 1;
  const tab: ReleaseTab = search.tab ?? 'open';
  const query = useReleasesListQuery({
    page,
    limit: PAGE_SIZE,
    q: search.q,
    status: tabStatus(tab),
  });
  const set = (patch: Partial<ReleaseListSearch>) =>
    void navigate({
      to: PATH,
      search: { ...search, ...patch, page: undefined },
    });
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t(
          reader === 'trader' ? 'nav.sub.myCollections' : 'nav.sub.collections',
        )}
        description={t(`collect.intro.${reader}`)}
      />
      <PillTabs
        tabs={RELEASE_TABS}
        current={tab}
        label={t('collect.tabs')}
        word={(x) => t(`collect.tab.${x}`)}
        onPick={(x) => set({ tab: x === 'open' ? undefined : x })}
      />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q })}
        placeholder={t(`collect.search.${reader}`)}
      />
      {query.isLoading && <LoadingState />}
      {query.error && (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      )}
      {query.data && query.data.data.length === 0 && (
        <EmptyState
          icon={PackageOpen}
          title={search.q ? t('collect.noMatch') : t(`collect.none.${tab}`)}
          description={
            search.q
              ? t('search.noMatchHint')
              : reader === 'trader'
                ? t('collect.howTo')
                : undefined
          }
        />
      )}
      {query.data && query.data.data.length > 0 && (
        <>
          <ul className="grid gap-4 lg:grid-cols-2">
            {query.data.data.map((r) => (
              <li key={r.id}>
                <ReleaseCard release={r} />
              </li>
            ))}
          </ul>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({ to: PATH, search: { ...search, page: p } })
              }
            />
          )}
        </>
      )}
    </div>
  );
}

/** One collection, with its ledger history. */
export function ReleasePage({ id }: { id: string }) {
  const { t } = useTranslation();
  const reader = useReader();
  const query = useReleasesOneQuery({ id });
  return (
    <div className="grid max-w-3xl gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to={PATH}
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {t(
            reader === 'trader'
              ? 'nav.sub.myCollections'
              : 'nav.sub.collections',
          )}
        </Link>
        <HistoryButton type="release" id={id} />
      </div>
      {query.isLoading ? (
        <LoadingState />
      ) : query.error || !query.data ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <ReleaseCard release={query.data.data} link={false} />
      )}
    </div>
  );
}
