import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Scale } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type ReconciliationDto,
  useCashReconciliationOneQuery,
  useCashReconciliationsQuery,
  useCashRecordReconciliationMutation,
} from '@/api/generated/cash';
import { usePaymentAccountsInUseQuery } from '@/api/generated/payment-accounts';
import { FormError } from '@/app/auth/form-error';
import { actsAs } from '@/app/navigation';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { Amount } from '@/components/payments/payment-parts';
import { SearchBox } from '@/components/search-box';
import { StatusPill } from '@/components/status-pill';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useFormat } from '@/i18n/use-format';
import { latinDigits } from '@/lib/format';
import { typedTaka } from '@/lib/money';
import { useAppSelector } from '@/store/hooks';
import { PillTabs } from './cash-parts';
import { expectedOf } from './cash-utils';
import { type CashSearch, tabOf } from './cash-search';

const PAGE_SIZE = 20;
const TABS = ['all', 'mismatch', 'matched'] as const;

/**
 * Each count of the balance accounts against the cash ledger, newest
 * first: Accounts records one (any number a day); admins are told of a
 * mismatch; auditors read them all. Found by day or by the note.
 */
export function ReconciliationList({ search }: { search: CashSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const role = useAppSelector((s) => s.session.user!.role);
  const [counting, setCounting] = useState(false);
  const tab = tabOf(TABS, search.tab);
  const page = search.page ?? 1;
  const set = (patch: Partial<CashSearch>) =>
    void navigate({
      to: '/cash/reconciliation',
      search: { ...search, ...patch, page: undefined },
    });
  const query = useCashReconciliationsQuery({
    ...(tab !== 'all' && { status: tab }),
    q: search.q,
    page,
    limit: PAGE_SIZE,
  });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.reconciliation')}
        description={t('cash.reconcileIntro')}
        actions={
          actsAs(role, 'accounts') && (
            <Button onClick={() => setCounting(true)}>
              <Scale /> {t('cash.count')}
            </Button>
          )
        }
      />
      <PillTabs
        tabs={TABS}
        current={tab}
        label={t('cash.tabs')}
        word={(x) => t(`cash.reconcileTab.${x}`)}
        onPick={(x) => set({ tab: x === 'all' ? undefined : x })}
      />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q: q && latinDigits(q) })}
        placeholder={t('cash.searchCounts')}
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
          icon={Scale}
          title={search.q ? t('cash.noMatch') : t('cash.none.counts')}
        />
      ) : (
        <>
          <ul className="grid gap-4 xl:grid-cols-2">
            {rows.map((r) => (
              <li key={r.id}>
                <CountCard count={r} />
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
                  to: '/cash/reconciliation',
                  search: { ...search, page: p },
                })
              }
            />
          )}
        </>
      )}
      {counting && <CountDialog onClose={() => setCounting(false)} />}
    </div>
  );
}

function CountStatus({ count: r }: { count: ReconciliationDto }) {
  const { t } = useTranslation();
  return (
    <StatusPill
      tone={r.status === 'matched' ? 'success' : 'danger'}
      appearance="soft"
    >
      {t(`cash.countStatus.${r.status}`)}
    </StatusPill>
  );
}

function CountCard({ count: r }: { count: ReconciliationDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <Link
            to="/cash/reconciliation/$reconciliationId"
            params={{ reconciliationId: r.id }}
            className="inline-flex min-h-11 items-center font-semibold hover:underline"
          >
            {fmt.date(r.day)}
          </Link>
          <span className="text-sm text-muted-foreground">
            {t('cash.countedBy', {
              name: r.recordedBy.fullName,
              at: r.recordedAt,
            })}
          </span>
        </div>
        <CountStatus count={r} />
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Amount label={t('cash.inBank')} value={fmt.taka(r.bankTotal)} />
        <Amount label={t('cash.shouldBe')} value={fmt.taka(expectedOf(r))} />
        {r.status === 'mismatch' && (
          <Amount
            label={t('cash.difference')}
            value={fmt.taka(r.difference)}
            tone="text-danger"
          />
        )}
      </dl>
    </article>
  );
}

/** Accounts types what each balance account holds now, as the bank shows it. */
function CountDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const fmt = useFormat();
  const accounts =
    usePaymentAccountsInUseQuery({ for: 'balances' }).data?.data ?? [];
  const [record] = useCashRecordReconciliationMutation();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const bad = (id: string) => typedTaka(typed[id] ?? '') === null;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (accounts.length === 0 || accounts.some((a) => bad(a.id))) return;
    setError(null);
    setBusy(true);
    try {
      const saved = await record({
        recordReconciliationDto: {
          balances: accounts.map((a) => ({
            paymentAccountId: a.id,
            balance: typedTaka(typed[a.id]!)!,
          })),
          ...(note.trim() && { note: note.trim() }),
        },
      }).unwrap();
      const r = saved.data;
      if (r.status === 'matched') toast.success(t('cash.countMatched'));
      else
        toast.error(
          t('cash.countMismatch', { difference: fmt.taka(r.difference) }),
        );
      onClose();
      void navigate({
        to: '/cash/reconciliation/$reconciliationId',
        params: { reconciliationId: r.id },
      });
    } catch (err) {
      setError(toApiError(err as never));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('cash.count')}</DialogTitle>
          <DialogDescription>{t('cash.countText')}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          {accounts.length === 0 && (
            <p className="text-muted-foreground">{t('booking.noAccounts')}</p>
          )}
          {accounts.map((a) => (
            <Field key={a.id} data-invalid={(tried && bad(a.id)) || undefined}>
              <FieldLabel htmlFor={`count-${a.id}`}>
                {a.bankName} · {a.accountName}{' '}
                <span className="font-mono">{a.accountNumber}</span>
              </FieldLabel>
              <Input
                id={`count-${a.id}`}
                inputMode="decimal"
                value={typed[a.id] ?? ''}
                aria-invalid={(tried && bad(a.id)) || undefined}
                onChange={(e) =>
                  setTyped((v) => ({ ...v, [a.id]: e.target.value }))
                }
                className="text-lg font-bold"
              />
              {tried && bad(a.id) && (
                <FieldError>{t('cash.balanceRule')}</FieldError>
              )}
            </Field>
          ))}
          <Field>
            <FieldLabel htmlFor="count-note">{t('booking.note')}</FieldLabel>
            <Textarea
              id="count-note"
              rows={2}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={busy || accounts.length === 0}>
              {busy ? t('people.actions.working') : t('cash.compare')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One count: each account's balance, and how the ledger's figure is made up. */
export function ReconciliationPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const query = useCashReconciliationOneQuery({ id });
  const back = (
    <Link
      to="/cash/reconciliation"
      className="inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" />
      {t('nav.sub.reconciliation')}
    </Link>
  );
  if (query.isLoading) return <LoadingState />;
  if (query.error || !query.data) {
    return (
      <div className="grid gap-4">
        {back}
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  }
  const r = query.data.data;
  return (
    <div className="grid max-w-3xl gap-6">
      {back}
      <PageHeader
        title={t('cash.countOf', { day: fmt.date(r.day) })}
        description={t('cash.countedBy', {
          name: r.recordedBy.fullName,
          at: r.recordedAt,
        })}
        actions={<CountStatus count={r} />}
      />
      <section className="grid gap-3 rounded-2xl border bg-card p-4">
        <h2 className="text-lg font-semibold">{t('cash.inBank')}</h2>
        <ul className="divide-y">
          {r.lines.map((l) => (
            <li
              key={l.paymentAccount.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <span>
                {l.paymentAccount.bankName} · {l.paymentAccount.accountName}{' '}
                <span className="font-mono text-sm text-muted-foreground">
                  {l.paymentAccount.accountNumber}
                </span>
              </span>
              <span className="font-bold">{fmt.taka(l.balance)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="grid gap-3 rounded-2xl border bg-card p-4">
        <h2 className="text-lg font-semibold">{t('cash.workings')}</h2>
        <dl className="grid gap-2">
          {(
            [
              ['ledgerTotal', r.ledgerTotal, ''],
              ['pendingPayIns', r.pendingPayIns, '+ '],
              ['unconfirmedPayouts', r.unconfirmedPayouts, '− '],
              ['shouldBe', expectedOf(r), '= '],
              ['inBank', r.bankTotal, ''],
            ] as const
          ).map(([key, value, sign]) => (
            <div key={key} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t(`cash.${key}`)}</dt>
              <dd className="font-semibold">
                {sign}
                {fmt.taka(value)}
              </dd>
            </div>
          ))}
          <div className="flex justify-between gap-3 border-t pt-2">
            <dt className="font-semibold">{t('cash.difference')}</dt>
            <dd
              className={
                r.status === 'matched'
                  ? 'font-bold text-brand'
                  : 'font-bold text-danger'
              }
            >
              {fmt.taka(r.difference)}
            </dd>
          </div>
        </dl>
        {r.note && <p className="text-sm">{r.note}</p>}
      </section>
    </div>
  );
}
