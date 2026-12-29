import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Scale } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  type SettlementDto,
  type SettlementWaitingDto,
  useSettlementsListQuery,
  useSettlementsOneQuery,
  useSettlementsWaitingQuery,
} from '@/api/generated/loan-settlements';
import { holdsRole, mayOpen } from '@/app/navigation';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { Amount } from '@/components/payments/payment-parts';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { StatusPill } from '@/components/status-pill';
import { PillTabs } from '@/components/step-dialog';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { VERIFIERS } from '@/features/audit/audit-utils';
import { VerifyPanel } from '@/features/audit/verify-panel';
import { useNamed } from '@/features/exchange/exchange-utils';
import { receiptNumber } from '@/features/warehouse/receipt-utils';
import { useFormat } from '@/i18n/use-format';
import { type ListSearch, tabOf } from '@/lib/list-search';
import { toPoisha } from '@/lib/money';
import { percentOf } from '@/features/seller-payouts/payout-parts';
import { useAppSelector } from '@/store/hooks';
import { Steps } from './receipt-settlement';
import { SETTLEMENT_TABS, settlementTone } from './settlement-parts';

const PAGE_SIZE = 20;

/**
 * Loan Settlements: sellers' Loan Settlement receipts waiting for Output's
 * first offer, those being agreed with the seller, then the loans settled
 * with crop and the receipts handed back. Searched by the seller or the
 * crop.
 */
export function SettlementsPage({ search }: { search: ListSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const page = search.page ?? 1;
  const tab = tabOf(SETTLEMENT_TABS, search.tab);
  const waiting = tab === 'to-offer';
  const args = { q: search.q, page, limit: PAGE_SIZE };
  const toSettle = useSettlementsWaitingQuery(args, { skip: !waiting });
  const done = useSettlementsListQuery(
    { ...args, tab: tab === 'to-offer' ? 'open' : tab },
    { skip: waiting },
  );
  const query = waiting ? toSettle : done;
  const set = (patch: Partial<ListSearch>) =>
    void navigate({
      to: '/loans/settlements',
      search: { ...search, ...patch, page: undefined },
    });
  const meta = query.data?.meta;
  const rows = waiting ? (toSettle.data?.data ?? []) : (done.data?.data ?? []);
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.settlements')}
        description={t('settlements.intro')}
      />
      <PillTabs
        tabs={SETTLEMENT_TABS}
        current={tab}
        label={t('settlements.tabs')}
        word={(x) => t(`settlements.tab.${x}`)}
        onPick={(x) => set({ tab: x === 'to-offer' ? undefined : x })}
      />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q })}
        placeholder={t('settlements.search')}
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
          title={
            search.q ? t('settlements.noMatch') : t(`settlements.none.${tab}`)
          }
        />
      ) : (
        <>
          <div className="grid gap-3">
            {waiting
              ? (rows as SettlementWaitingDto[]).map((w) => (
                  <WaitingCard key={w.receipt.id} waiting={w} />
                ))
              : (rows as SettlementDto[]).map((s) => (
                  <SettlementCard key={s.id} settlement={s} />
                ))}
          </div>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({
                  to: '/loans/settlements',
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

/** A receipt waiting: whose, how much of what, where; settled on its page. */
function WaitingCard({ waiting: w }: { waiting: SettlementWaitingDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  return (
    <article className="grid gap-1 rounded-2xl border bg-card p-4">
      <Link
        to="/warehouse/receipts/$receiptId"
        params={{ receiptId: w.receipt.id }}
        className="inline-flex min-h-11 items-center font-semibold underline"
      >
        <span translate="no">{w.seller.fullName}</span>
      </Link>
      <span className="text-sm text-muted-foreground">
        {t('loans.against', {
          kg: fmt.number(w.receipt.kg),
          product: named(w.receipt.product),
          site: w.receipt.site,
        })}
        {' · '}
        {t('settlements.issuedOn', { date: fmt.date(w.issuedAt) })}
      </span>
    </article>
  );
}

/** A settlement in a list: whose crop, what was taken or why it went back. */
function SettlementCard({ settlement: s }: { settlement: SettlementDto }) {
  const { t } = useTranslation();
  const named = useNamed();
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <Link
            to="/loans/settlements/$settlementId"
            params={{ settlementId: s.id }}
            className="inline-flex min-h-11 items-center font-semibold underline"
          >
            <span translate="no">{s.seller.fullName}</span>
          </Link>
          <span className="text-sm text-muted-foreground">
            {named(s.receipt.product)}
          </span>
        </div>
        <StatusPill tone={settlementTone(s.status)} appearance="soft">
          {t(`settlements.status.${s.status}`)}
        </StatusPill>
      </div>
      <Figures settlement={s} />
    </article>
  );
}

/**
 * What was owed, the price, what WeGro took and what it was worth, WeGro's
 * commission, and what is still owed or over for the seller. While being
 * agreed, as it would be at today's commission.
 */
function Figures({ settlement: s }: { settlement: SettlementDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  if (s.amountOwed === null || s.amountOwed === undefined) {
    return s.reason ? (
      <p className="text-sm">
        <span className="text-muted-foreground">
          {t('settlements.reason')}:{' '}
        </span>
        <span translate="no">{s.reason}</span>
      </p>
    ) : null;
  }
  const owes = toPoisha(s.stillOwed ?? '0') > 0n;
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <Amount
        label={t('settlements.amountOwed')}
        value={fmt.taka(s.amountOwed)}
      />
      <Amount
        label={t('settlements.pricePerKg')}
        value={fmt.taka(s.pricePerKg!)}
      />
      <Amount
        label={t('settlements.quantityTaken')}
        value={t('collect.kg', {
          quantity: fmt.number(s.quantityTaken ?? 0),
        })}
      />
      <Amount label={t('settlements.worth')} value={fmt.taka(s.worth ?? '0')} />
      <Amount
        label={t('payouts.commissionAt', {
          rate: percentOf(fmt, s.commissionBps ?? 0),
        })}
        value={`−${fmt.taka(s.commission ?? '0')}`}
      />
      {owes ? (
        <Amount
          label={t('settlements.stillOwed')}
          value={fmt.taka(s.stillOwed!)}
          tone="text-destructive"
        />
      ) : (
        <Amount
          label={t('settlements.extra')}
          value={fmt.taka(s.extra ?? '0')}
          tone="text-success"
        />
      )}
    </dl>
  );
}

/** One settlement: the seller's receipt, the loan, what WeGro took, and a ledger check. */
export function SettlementPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const user = useAppSelector((s) => s.session.user!);
  const query = useSettlementsOneQuery({ id });
  const back = (
    <Link
      to="/loans/settlements"
      className={buttonVariants({
        variant: 'ghost',
        className: 'min-h-11 justify-self-start',
      })}
    >
      <ArrowLeft /> {t('settlements.back')}
    </Link>
  );
  if (!query.data) {
    return (
      <div className="grid gap-6">
        {back}
        {query.error ? (
          <ErrorState
            error={toApiError(query.error)!}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <LoadingState />
        )}
      </div>
    );
  }
  const s = query.data.data;
  // A bank's staff open only their bank's receipts: never a settlement's,
  // which are the seller's or WeGro's.
  const receiptLink = (receiptId: string, words: string) =>
    mayOpen(user, `/warehouse/receipts/${receiptId}`) &&
    !holdsRole(user, 'lender') ? (
      <Link
        to="/warehouse/receipts/$receiptId"
        params={{ receiptId }}
        className="inline-flex min-h-11 items-center font-medium underline"
      >
        {words}
      </Link>
    ) : (
      words
    );
  const allTaken = s.takenReceiptId === s.receipt.id;
  return (
    <div className="grid gap-6">
      {back}
      <PageHeader
        title={t('settlements.title')}
        description={t(`settlements.header.${s.status}`, {
          name: (s.confirmedBy ?? s.decidedBy).fullName,
          at: fmt.dateTime(s.decidedAt ?? s.createdAt),
        })}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
            <CardTitle className="text-lg">
              <span className="text-muted-foreground">
                {t('settlements.seller')}:{' '}
              </span>
              <span translate="no">{s.seller.fullName}</span>
            </CardTitle>
            <StatusPill tone={settlementTone(s.status)} appearance="soft">
              {t(`settlements.status.${s.status}`)}
            </StatusPill>
          </CardHeader>
          <CardContent className="grid gap-4">
            <p>
              {receiptLink(
                s.receipt.id,
                t('loans.receipt', { number: receiptNumber(s.receipt.id) }),
              )}
              {' · '}
              {named(s.receipt.product)}
            </p>
            <Figures settlement={s} />
            {s.loanId && (
              <p className="text-sm">
                <Link
                  to="/loans/$loanId"
                  params={{ loanId: s.loanId }}
                  className="inline-flex min-h-11 items-center font-medium underline"
                >
                  {t('settlements.paidLoan')}
                </Link>
              </p>
            )}
            {s.loanReference && (
              <p className="text-sm">
                <span className="text-muted-foreground">
                  {t('settlements.loanReference')}:{' '}
                </span>
                <span className="font-mono" translate="no">
                  {s.loanReference}
                </span>
              </p>
            )}
            {s.takenReceiptId &&
              (allTaken ? (
                <p className="text-sm">{t('settlements.allTaken')}</p>
              ) : (
                <p className="text-sm">
                  {receiptLink(
                    s.takenReceiptId,
                    t('settlements.takenReceipt', {
                      number: receiptNumber(s.takenReceiptId),
                    }),
                  )}
                </p>
              ))}
            {s.payout && (
              <p className="text-sm">
                {s.payout.status === 'paid'
                  ? t('settlements.payoutPaid', {
                      amount: fmt.taka(s.payout.finalPayable),
                      at: fmt.dateTime(s.payout.paidOutAt ?? s.createdAt),
                    })
                  : t('settlements.payoutToPay', {
                      amount: fmt.taka(s.payout.finalPayable),
                    })}
              </p>
            )}
            {s.status === 'submitted' && (
              <p className="text-sm text-muted-foreground">
                {t('settlements.sending')}
              </p>
            )}
            {s.steps.length > 0 && (
              <section className="grid gap-2">
                <h2 className="font-semibold">{t('settlements.steps')}</h2>
                <Steps steps={s.steps} />
              </section>
            )}
          </CardContent>
        </Card>
        {VERIFIERS.has(user.role) && s.status !== 'submitted' && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {t('audit.verify.title')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <VerifyPanel type="settlement" id={s.id} />
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
