import { Link } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  useCashPayInQuery,
  useCashWithdrawalQuery,
} from '@/api/generated/cash';
import { mayOpen } from '@/app/navigation';
import { ErrorState, LoadingState } from '@/components/states';
import { HistoryButton } from '@/features/audit/history-button';
import { useAppSelector } from '@/store/hooks';
import { PayInCard } from './pay-in-card';
import { WithdrawalCard } from './withdrawal-card';

/** Back to the list it belongs to: the office's queue, or the trader's tab. */
function Back({
  office,
  trader,
  label,
  children,
}: {
  office: { to: '/cash' | '/cash/withdrawals'; label: string };
  trader: 'pay-ins' | 'withdrawals';
  label: string;
  children: ReactNode;
}) {
  const user = useAppSelector((s) => s.session.user!);
  const link =
    'inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground';
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      {mayOpen(user, office.to) ? (
        <Link to={office.to} className={link}>
          <ArrowLeft className="size-4" />
          {office.label}
        </Link>
      ) : (
        <Link to="/money" search={{ tab: trader }} className={link}>
          <ArrowLeft className="size-4" />
          {label}
        </Link>
      )}
      {children}
    </div>
  );
}

export function PayInPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const query = useCashPayInQuery({ id });
  const back = (
    <Back
      office={{ to: '/cash', label: t('nav.sub.payIns') }}
      trader="pay-ins"
      label={t('cash.moneyTab.pay-ins')}
    >
      <HistoryButton type="pay-in" id={id} />
    </Back>
  );
  return (
    <div className="grid max-w-3xl gap-6">
      {back}
      {query.isLoading ? (
        <LoadingState />
      ) : query.error || !query.data ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <PayInCard payIn={query.data.data} link={false} />
      )}
    </div>
  );
}

export function WithdrawalPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const query = useCashWithdrawalQuery({ id });
  const back = (
    <Back
      office={{ to: '/cash/withdrawals', label: t('nav.sub.withdrawals') }}
      trader="withdrawals"
      label={t('cash.moneyTab.withdrawals')}
    >
      <HistoryButton type="withdrawal" id={id} />
    </Back>
  );
  return (
    <div className="grid max-w-3xl gap-6">
      {back}
      {query.isLoading ? (
        <LoadingState />
      ) : query.error || !query.data ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <WithdrawalCard withdrawal={query.data.data} link={false} />
      )}
    </div>
  );
}
