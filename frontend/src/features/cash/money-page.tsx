import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowDownToLine, ArrowUpFromLine, ReceiptText } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import { useBankAccountsMineQuery } from '@/api/generated/bank-accounts';
import {
  type StatementEntryDto,
  useCashBalanceQuery,
  useCashListPayInsQuery,
  useCashListWithdrawalsQuery,
  useCashRequestWithdrawalMutation,
  useCashStatementQuery,
} from '@/api/generated/cash';
import type { PaymentAccountDto } from '@/api/generated/payment-accounts';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { PayTo } from '@/components/payments/payment-parts';
import { ProofDialog } from '@/components/payments/proof-dialog';
import { SearchBox } from '@/components/search-box';
import { StatCard } from '@/components/stat-card';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useFormat } from '@/i18n/use-format';
import { toPoisha } from '@/lib/money';
import { cn } from '@/lib/utils';
import { useAppSelector } from '@/store/hooks';
import { useCashSubmitPayInMutation } from './api';
import { PillTabs, StepDialog } from './cash-parts';
import { type CashSearch, tabOf } from './cash-search';
import { payInPath, withdrawalPath } from './cash-utils';
import { PayInCard } from './pay-in-card';
import { WithdrawalCard } from './withdrawal-card';

const PAGE_SIZE = 20;
const TABS = ['statement', 'pay-ins', 'withdrawals'] as const;

/**
 * A trader's money with the exchange: the balance (to spend or take out,
 * set aside for a withdrawal, and pay-ins waiting for Accounts), paying in
 * with proof, asking to take money out, and the statement of every move.
 */
export function MoneyPage({ search }: { search: CashSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const tab = tabOf(TABS, search.tab);
  const set = (patch: Partial<CashSearch>) =>
    void navigate({
      to: '/money',
      search: { ...search, ...patch, page: undefined },
    });
  const onPage = (page: number) =>
    void navigate({ to: '/money', search: { ...search, page } });
  return (
    <div className="grid gap-6">
      <PageHeader title={t('nav.money')} description={t('cash.moneyIntro')} />
      <Balance />
      <PillTabs
        tabs={TABS}
        current={tab}
        label={t('cash.tabs')}
        word={(x) => t(`cash.moneyTab.${x}`)}
        onPick={(x) =>
          set({ tab: x === 'statement' ? undefined : x, q: undefined })
        }
      />
      <SearchBox
        key={tab}
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q })}
        placeholder={t(
          tab === 'statement' ? 'cash.searchAmount' : 'cash.searchMine',
        )}
      />
      {tab === 'statement' ? (
        <Statement search={search} onPage={onPage} />
      ) : tab === 'pay-ins' ? (
        <MyPayIns search={search} onPage={onPage} />
      ) : (
        <MyWithdrawals search={search} onPage={onPage} />
      )}
    </div>
  );
}

function Balance() {
  const { t } = useTranslation();
  const fmt = useFormat();
  const query = useCashBalanceQuery();
  const bank = useBankAccountsMineQuery().data?.data.verified;
  const [paying, setPaying] = useState(false);
  const [into, setInto] = useState<PaymentAccountDto | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [submit] = useCashSubmitPayInMutation();
  const [ask] = useCashRequestWithdrawalMutation();
  if (query.isLoading) return <LoadingState />;
  if (query.error || !query.data) {
    return (
      <ErrorState
        error={toApiError(query.error)!}
        onRetry={() => void query.refetch()}
      />
    );
  }
  const b = query.data.data;
  const canTakeOut = toPoisha(b.available) > 0n;
  return (
    <section className="grid gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard
          value={fmt.taka(b.available)}
          label={t('cash.available')}
          tone="positive"
        />
        <StatCard value={fmt.taka(b.locked)} label={t('cash.locked')} />
        <StatCard value={fmt.taka(b.awaiting)} label={t('cash.awaiting')} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button className="min-h-12" onClick={() => setPaying(true)}>
          <ArrowDownToLine /> {t('cash.payIn')}
        </Button>
        <Button
          variant="outline"
          className="min-h-12"
          disabled={!bank || !canTakeOut}
          onClick={() => setWithdrawing(true)}
        >
          <ArrowUpFromLine /> {t('cash.withdraw')}
        </Button>
        {!bank && (
          <p className="text-sm text-muted-foreground">
            {t('cash.needBank')}{' '}
            <Link to="/account" className="font-medium underline">
              {t('cash.addBank')}
            </Link>
          </p>
        )}
      </div>
      {paying && (
        <Dialog open onOpenChange={(o) => !o && setPaying(false)}>
          <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{t('cash.payIn')}</DialogTitle>
              <DialogDescription>{t('cash.payInText')}</DialogDescription>
            </DialogHeader>
            <PayTo
              use="balances"
              onPaid={(a) => {
                setPaying(false);
                setInto(a);
              }}
            />
          </DialogContent>
        </Dialog>
      )}
      {into && (
        <ProofDialog
          text={t('cash.proofText', { bank: into.bankName })}
          onSubmit={(body) =>
            submit({ body: { ...body, paymentAccountId: into.id } }).unwrap()
          }
          onClose={() => setInto(null)}
        />
      )}
      {withdrawing && bank && (
        <StepDialog
          title={t('cash.withdraw')}
          text={t('cash.withdrawText', {
            holder: bank.holderName,
            bank: bank.bankName,
            account: bank.accountNumber,
            available: fmt.taka(b.available),
          })}
          fields={['amount']}
          maxAmount={b.available}
          confirm={t('cash.withdraw')}
          done={t('cash.withdrawn')}
          onSubmit={(v) =>
            ask({ requestWithdrawalDto: { amount: v.amount! } }).unwrap()
          }
          onClose={() => setWithdrawing(false)}
        />
      )}
    </section>
  );
}

type ListProps = { search: CashSearch; onPage: (page: number) => void };

function Statement({ search, onPage }: ListProps) {
  const { t } = useTranslation();
  const page = search.page ?? 1;
  const query = useCashStatementQuery({ q: search.q, page, limit: PAGE_SIZE });
  if (query.isLoading) return <LoadingState />;
  if (query.error) {
    return (
      <ErrorState
        error={toApiError(query.error)!}
        onRetry={() => void query.refetch()}
      />
    );
  }
  const rows = query.data?.data ?? [];
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={ReceiptText}
        title={search.q ? t('cash.noMatch') : t('cash.none.statement')}
      />
    );
  }
  const meta = query.data?.meta;
  return (
    <>
      <ul className="divide-y rounded-2xl border bg-card px-4">
        {rows.map((e) => (
          <StatementRow key={`${e.txHash}-${e.kind}-${e.recordId}`} entry={e} />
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
  );
}

/** One move: what it was, its record, and the balance after it. */
function StatementRow({ entry: e }: { entry: StatementEntryDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const user = useAppSelector((s) => s.session.user!);
  const change = toPoisha(e.available);
  const path =
    e.recordType === 'pay-in'
      ? payInPath(user, e.recordId)
      : e.recordType === 'withdrawal'
        ? withdrawalPath(user, e.recordId)
        : e.recordType === 'order'
          ? `/exchange/orders/${e.recordId}`
          : `/exchange/trades/${e.recordId}`;
  const signed = (taka: string) =>
    toPoisha(taka) > 0n ? `+${fmt.taka(taka)}` : fmt.taka(taka);
  const label = t(`cash.statementKind.${e.kind}`, { defaultValue: e.kind });
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="grid gap-0.5">
        <Link
          to={path as never}
          className="inline-flex min-h-11 items-center font-semibold hover:underline"
        >
          {label}
        </Link>
        <span className="text-sm text-muted-foreground">
          {fmt.dateTime(e.at)}
        </span>
      </div>
      <div className="grid justify-items-end gap-0.5 text-right">
        <span
          className={cn(
            'text-lg font-bold',
            change > 0n && 'text-brand',
            change < 0n && 'text-danger',
          )}
        >
          {change === 0n ? fmt.taka(e.amount) : signed(e.available)}
        </span>
        <span className="text-sm text-muted-foreground">
          {t('cash.after', {
            available: fmt.taka(e.availableAfter),
            locked: fmt.taka(e.lockedAfter),
          })}
        </span>
      </div>
    </li>
  );
}

function MyPayIns({ search, onPage }: ListProps) {
  const { t } = useTranslation();
  const page = search.page ?? 1;
  const query = useCashListPayInsQuery({ q: search.q, page, limit: PAGE_SIZE });
  if (query.isLoading) return <LoadingState />;
  if (query.error) {
    return (
      <ErrorState
        error={toApiError(query.error)!}
        onRetry={() => void query.refetch()}
      />
    );
  }
  const rows = query.data?.data ?? [];
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={ArrowDownToLine}
        title={search.q ? t('cash.noMatch') : t('cash.none.myPayIns')}
      />
    );
  }
  const meta = query.data?.meta;
  return (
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
  );
}

function MyWithdrawals({ search, onPage }: ListProps) {
  const { t } = useTranslation();
  const page = search.page ?? 1;
  const query = useCashListWithdrawalsQuery({
    q: search.q,
    page,
    limit: PAGE_SIZE,
  });
  if (query.isLoading) return <LoadingState />;
  if (query.error) {
    return (
      <ErrorState
        error={toApiError(query.error)!}
        onRetry={() => void query.refetch()}
      />
    );
  }
  const rows = query.data?.data ?? [];
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={ArrowUpFromLine}
        title={search.q ? t('cash.noMatch') : t('cash.none.myWithdrawals')}
      />
    );
  }
  const meta = query.data?.meta;
  return (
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
  );
}
