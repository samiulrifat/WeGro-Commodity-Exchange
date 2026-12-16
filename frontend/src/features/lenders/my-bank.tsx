import { Link } from '@tanstack/react-router';
import { Building2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import { useLendersMineQuery } from '@/api/generated/lenders';
import { useLoansListQuery } from '@/api/generated/loans';
import { LoanCard } from '@/features/loans/loans-page';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { buttonVariants } from '@/components/ui/button';
import { useFormat } from '@/i18n/use-format';
import { LenderCard } from './lender-card';
import { lenderName } from './lender-parts';

/** The bank a lender's staff member works for: its staff and the crop it holds. */
export function MyBankPage() {
  const { t } = useTranslation();
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.myBank')}
        description={t('lenders.mineIntro')}
      />
      <MyBank>{(lender) => <LenderCard lender={lender} />}</MyBank>
    </div>
  );
}

/** A lender's staff land here: where they work, and a way to their bank. */
export function LenderDashboardPage() {
  const { t } = useTranslation();
  const fmt = useFormat();
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.dashboard')}
        description={t('lenders.dashboardIntro')}
      />
      <MyBank>
        {(lender) => (
          <section className="grid gap-3 rounded-2xl border bg-card p-4 sm:max-w-xl">
            <p className="text-sm text-muted-foreground">
              {t('lenders.youWorkAt')}
            </p>
            <p className="text-lg font-bold">{lenderName(lender, fmt.lang)}</p>
            <p>
              {t('lenders.holdings', {
                receipts: lender.holdings.receipts,
                kg: lender.holdings.kg,
              })}
            </p>
            <Link
              to="/bank"
              className={buttonVariants({
                variant: 'outline',
                className: 'min-h-11 justify-self-start',
              })}
            >
              {t('lenders.openMine')}
            </Link>
          </section>
        )}
      </MyBank>
      <Waiting />
    </div>
  );
}

function MyBank({
  children,
}: {
  children: (
    lender: NonNullable<ReturnType<typeof useLendersMineQuery>['data']>['data'],
  ) => React.ReactNode;
}) {
  const { t } = useTranslation();
  const query = useLendersMineQuery();
  if (query.isLoading) return <LoadingState />;
  const error = toApiError(query.error);
  // Not placed at a bank yet: the super admin places them.
  if (error?.kind === 'not-found') {
    return (
      <EmptyState
        icon={Building2}
        title={t('lenders.notPlaced')}
        description={t('lenders.notPlacedText')}
      />
    );
  }
  if (error || !query.data) {
    return <ErrorState error={error!} onRetry={() => void query.refetch()} />;
  }
  return <>{children(query.data.data)}</>;
}

/** The bank's applications waiting for a decision, longest waiting last. */
function Waiting() {
  const { t } = useTranslation();
  const query = useLoansListQuery({ tab: 'waiting', limit: 5 });
  if (!query.data) return null;
  const rows = query.data.data;
  return (
    <section className="grid gap-3">
      <h2 className="text-lg font-bold">
        {t('loans.waitingTitle', { count: query.data.meta.total })}
      </h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{t('loans.none.waiting')}</p>
      ) : (
        rows.map((l) => <LoanCard key={l.id} loan={l} showBorrower />)
      )}
      <Link
        to="/loans"
        className={buttonVariants({
          variant: 'outline',
          className: 'min-h-11 justify-self-start',
        })}
      >
        {t('loans.openAll')}
      </Link>
    </section>
  );
}
