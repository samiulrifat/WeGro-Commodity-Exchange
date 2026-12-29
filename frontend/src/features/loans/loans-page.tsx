import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, HandCoins } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  type LoanDto,
  useLoansAcceptMutation,
  useLoansClaimDefaultMutation,
  useLoansDeclineMutation,
  useLoansDisburseMutation,
  useLoansListQuery,
  useLoansMarkRepaidMutation,
  useLoansOneQuery,
  useLoansRecordMutation,
  useLoansSendBackMutation,
  useLoansWithdrawMutation,
} from '@/api/generated/loans';
import { holdsRole, mayOpen } from '@/app/navigation';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { Amount } from '@/components/payments/payment-parts';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { StatusPill } from '@/components/status-pill';
import { PillTabs, StepDialog } from '@/components/step-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { VERIFIERS } from '@/features/audit/audit-utils';
import { VerifyPanel } from '@/features/audit/verify-panel';
import { useNamed } from '@/features/exchange/exchange-utils';
import { receiptNumber } from '@/features/warehouse/receipt-utils';
import { useFormat } from '@/i18n/use-format';
import { useDistrictName } from '@/i18n/use-names';
import { type ListSearch, tabOf } from '@/lib/list-search';
import { useAppSelector } from '@/store/hooks';
import { ApproveDialog } from './approve-dialog';
import {
  dayAfter,
  LOAN_TABS,
  lenderOf,
  statusTone,
  WITHDRAWABLE,
} from './loan-parts';

const PAGE_SIZE = 20;

/**
 * Loans against receipts. A seller sees their own; a bank's staff their
 * bank's applications and loans; Operations and CRM WeGro's; the rest of the
 * office every one. Searched by the borrower, the lender or the crop.
 */
export function LoansPage({ search }: { search: ListSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useAppSelector((s) => s.session.user!);
  const seller = holdsRole(user, 'seller');
  const page = search.page ?? 1;
  const tab = tabOf(LOAN_TABS, search.tab);
  const query = useLoansListQuery({ tab, q: search.q, page, limit: PAGE_SIZE });
  const set = (patch: Partial<ListSearch>) =>
    void navigate({
      to: '/loans',
      search: { ...search, ...patch, page: undefined },
    });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  const who = seller
    ? 'seller'
    : user.role === 'lender' ||
        user.role === 'operations' ||
        user.role === 'crm'
      ? user.role
      : 'office';
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t(seller ? 'nav.myLoans' : 'nav.loans')}
        description={t(`loans.intro.${who}`)}
      />
      <PillTabs
        tabs={LOAN_TABS}
        current={tab}
        label={t('loans.tabs')}
        word={(x) => t(`loans.tab.${x}`)}
        onPick={(x) => set({ tab: x === 'waiting' ? undefined : x })}
      />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q })}
        placeholder={t(seller ? 'loans.searchMine' : 'loans.search')}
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
          title={search.q ? t('loans.noMatch') : t(`loans.none.${tab}`)}
        />
      ) : (
        <>
          <div className="grid gap-3">
            {rows.map((l) => (
              <LoanCard key={l.id} loan={l} showBorrower={!seller} />
            ))}
          </div>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({ to: '/loans', search: { ...search, page: p } })
              }
            />
          )}
        </>
      )}
    </div>
  );
}

/** A loan in a list: whose, from whom, against what, and where it stands. */
export function LoanCard({
  loan: l,
  showBorrower,
}: {
  loan: LoanDto;
  showBorrower: boolean;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <Link
            to="/loans/$loanId"
            params={{ loanId: l.id }}
            className="inline-flex min-h-11 items-center font-semibold underline"
          >
            {showBorrower ? (
              <span translate="no">{l.borrower.fullName}</span>
            ) : (
              lenderOf(l, fmt.lang)
            )}
          </Link>
          <span className="text-sm text-muted-foreground">
            <Crop loan={l} />
            {showBorrower && ` · ${lenderOf(l, fmt.lang)}`}
          </span>
        </div>
        <StatusPill tone={statusTone(l.status)} appearance="soft">
          {t(`loans.status.${l.status}`)}
        </StatusPill>
      </div>
      <Figures loan={l} />
    </article>
  );
}

/** The crop it is against: how much of what, where. */
function Crop({ loan: l }: { loan: LoanDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  return (
    <>
      {t('loans.against', {
        kg: fmt.number(l.receipt.kg),
        product: named(l.receipt.product),
        site: l.receipt.site,
      })}
    </>
  );
}

/** What was asked for and, once approved, what is owed and when. */
function Figures({ loan: l }: { loan: LoanDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Amount label={t('loans.amountAsked')} value={fmt.taka(l.amountAsked)} />
      <Amount
        label={t('loans.term')}
        value={t('loans.months', { count: l.termMonths })}
      />
      {l.amount && (
        <>
          <Amount
            label={t('loans.amountDueOn', { date: fmt.date(l.dueOn!) })}
            value={fmt.taka(l.amountDue!)}
            tone="text-success"
          />
          <Amount
            label={t('loans.rate')}
            value={t('loans.ratePerYear', {
              rate: fmt.number(Number(l.ratePercent)),
            })}
          />
        </>
      )}
    </dl>
  );
}

/** One loan: the application, the borrower for the lender's side, the terms, and what may be done next. */
export function LoanPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const user = useAppSelector((s) => s.session.user!);
  const query = useLoansOneQuery({ id });
  const back = (
    <Link
      to="/loans"
      className={buttonVariants({
        variant: 'ghost',
        className: 'min-h-11 justify-self-start',
      })}
    >
      <ArrowLeft /> {t('loans.back')}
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
  const l = query.data.data;
  const own = l.borrower.id === user.id;
  const receiptPath = `/warehouse/receipts/${l.receipt.id}`;
  // Taken on default, the receipt is the lender's: not the seller's to open.
  const linkReceipt =
    mayOpen(user, receiptPath) && !(own && l.status === 'defaulted');
  return (
    <div className="grid gap-6">
      {back}
      <PageHeader
        title={t('loans.title', { lender: lenderOf(l, fmt.lang) })}
        description={t('loans.appliedOn', { at: fmt.dateTime(l.appliedAt) })}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="grid gap-6">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
              <CardTitle className="text-lg">
                {t('loans.application')}
              </CardTitle>
              <StatusPill tone={statusTone(l.status)} appearance="soft">
                {t(`loans.status.${l.status}`)}
              </StatusPill>
            </CardHeader>
            <CardContent className="grid gap-4">
              <p>
                {linkReceipt ? (
                  <Link
                    to="/warehouse/receipts/$receiptId"
                    params={{ receiptId: l.receipt.id }}
                    className="inline-flex min-h-11 items-center font-medium underline"
                  >
                    {t('loans.receipt', {
                      number: receiptNumber(l.receipt.id),
                    })}
                  </Link>
                ) : (
                  t('loans.receipt', { number: receiptNumber(l.receipt.id) })
                )}
                {' · '}
                <Crop loan={l} />
              </p>
              <Figures loan={l} />
              {l.note && (
                <p className="text-sm">
                  <span className="text-muted-foreground">
                    {t('loans.note')}:{' '}
                  </span>
                  <span translate="no">{l.note}</span>
                </p>
              )}
              <Waiting loan={l} own={own} />
              <Outcome loan={l} />
            </CardContent>
          </Card>
          {l.recordedAt && <Steps loan={l} />}
          {l.borrowerDetails && <Borrower loan={l} />}
        </div>
        <div className="grid gap-6">
          <Actions loan={l} own={own} />
          {l.recommended && <Offer loan={l} />}
          {l.amount &&
            l.status !== 'recommended' &&
            l.status !== 'accepted' && <Terms loan={l} />}
          {VERIFIERS.has(user.role) && l.status !== 'submitted' && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">
                  {t('audit.verify.title')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <VerifyPanel type="loan" id={l.id} />
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

/** How it was decided and closed, by whom, when. */
function Outcome({ loan: l }: { loan: LoanDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const lines: string[] = [];
  if (l.decidedAt) {
    lines.push(
      t(
        l.status === 'declined'
          ? 'loans.declinedBy'
          : l.lender.kind === 'wegro'
            ? 'loans.disbursedBy'
            : 'loans.approvedBy',
        {
          name: l.decidedBy?.fullName ?? '',
          at: fmt.dateTime(l.decidedAt),
        },
      ),
    );
  }
  if (l.closedAt) {
    lines.push(
      t(`loans.closed.${l.status}` as 'loans.closed.repaid', {
        name: l.closedBy?.fullName ?? '',
        at: fmt.dateTime(l.closedAt),
      }),
    );
  }
  if (lines.length === 0 && !l.declineReason) return null;
  return (
    <div className="grid gap-1 text-sm text-muted-foreground">
      {lines.map((x) => (
        <p key={x}>{x}</p>
      ))}
      {l.declineReason && (
        <p className="text-foreground">
          {t('loans.reason')}: <span translate="no">{l.declineReason}</span>
        </p>
      )}
    </div>
  );
}

/** Whose step a WeGro application waits for, said to the seller in their own words. */
function Waiting({ loan: l, own }: { loan: LoanDto; own: boolean }) {
  const { t } = useTranslation();
  if (!l.waitingFor) return null;
  return (
    <p className="rounded-xl bg-muted p-3 text-sm">
      {t(
        own
          ? (`loans.waitingMine.${l.waitingFor}` as 'loans.waitingMine.crm')
          : (`loans.waitingFor.${l.waitingFor}` as 'loans.waitingFor.crm'),
      )}
    </p>
  );
}

/** A WeGro application's steps so far: recorded, terms set, agreed, sent back. */
function Steps({ loan: l }: { loan: LoanDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const lines = [
    t('loans.recordedBy', {
      name: l.recordedBy?.fullName ?? '',
      at: fmt.dateTime(l.recordedAt!),
    }),
    ...(l.sentBackAt
      ? [
          t('loans.sentBackBy', {
            name: l.sentBackBy?.fullName ?? '',
            at: fmt.dateTime(l.sentBackAt),
          }),
        ]
      : []),
    ...(l.recommendedAt
      ? [
          t('loans.recommendedBy', {
            name: l.recommendedBy?.fullName ?? '',
            at: fmt.dateTime(l.recommendedAt),
          }),
        ]
      : []),
    ...(l.acceptedAt
      ? [t('loans.acceptedOn', { at: fmt.dateTime(l.acceptedAt) })]
      : []),
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('loans.steps')}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        <ul className="grid gap-1 text-muted-foreground">
          {lines.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        {l.recordNote && (
          <p>
            <span className="text-muted-foreground">
              {t('loans.recordNote')}:{' '}
            </span>
            <span translate="no">{l.recordNote}</span>
          </p>
        )}
        {l.sentBackReason && (
          <p>
            <span className="text-muted-foreground">
              {t('loans.sentBackReason')}:{' '}
            </span>
            <span translate="no">{l.sentBackReason}</span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/** The terms CRM set, while they wait for the seller or for Accounts. */
function Offer({ loan: l }: { loan: LoanDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const o = l.recommended!;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('loans.offer')}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <dl className="grid grid-cols-2 gap-3">
          <Amount
            label={t('loans.amountOffered')}
            value={fmt.taka(o.amount)}
            tone="text-success"
          />
          <Amount
            label={t('loans.rate')}
            value={t('loans.ratePerYear', {
              rate: fmt.number(Number(o.ratePercent)),
            })}
          />
          <Amount label={t('loans.dueDate')} value={fmt.date(o.dueOn)} />
        </dl>
        <p className="text-sm text-muted-foreground">
          {o.full
            ? t('loans.offerFull')
            : t('loans.offerLess', {
                amount: fmt.taka(o.amount),
                asked: fmt.taka(l.amountAsked),
              })}
        </p>
      </CardContent>
    </Card>
  );
}

/** Whom the bank would lend to: their ID details, for the lender's side. */
function Borrower({ loan: l }: { loan: LoanDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const district = useDistrictName();
  const d = l.borrowerDetails!;
  const rows: Array<[string, string | null | undefined]> = [
    [t('person.phone'), d.phone],
    [t('person.nid'), d.nid],
    [t('person.dateOfBirth'), d.dateOfBirth && fmt.date(d.dateOfBirth)],
    [
      t('person.district'),
      d.district && district({ code: d.district, name: d.district }),
    ],
    [t('person.address'), d.address],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('loans.borrower')}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <p className="text-lg font-semibold" translate="no">
          {l.borrower.fullName}
        </p>
        <dl className="grid gap-2 sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label} className="grid gap-0.5">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="font-medium" translate="no">
                {value || '—'}
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

/** What was lent, at what rate, what is due when, and the payment's reference. */
function Terms({ loan: l }: { loan: LoanDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('loans.terms')}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <dl className="grid grid-cols-2 gap-3">
          <Amount label={t('loans.amountLent')} value={fmt.taka(l.amount!)} />
          <Amount
            label={t('loans.rate')}
            value={t('loans.ratePerYear', {
              rate: fmt.number(Number(l.ratePercent)),
            })}
          />
          <Amount label={t('loans.interest')} value={fmt.taka(l.interest!)} />
          <Amount
            label={t('loans.amountDueOn', { date: fmt.date(l.dueOn!) })}
            value={fmt.taka(l.amountDue!)}
            tone="text-success"
          />
        </dl>
        <p className="text-sm text-muted-foreground">{t('loans.dueGuide')}</p>
        {l.paymentReference && (
          <p className="text-sm">
            {t('loans.paymentReference')}:{' '}
            <span className="font-mono">{l.paymentReference}</span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}

type Step =
  | 'withdraw'
  | 'decline'
  | 'approve'
  | 'repaid'
  | 'default'
  | 'record'
  | 'recommend'
  | 'accept'
  | 'disburse'
  | 'send-back';

/**
 * The next steps: the seller withdraws before the money (and accepts lower
 * terms); a bank decides, then closes it; WeGro's go Operations, CRM, Accounts.
 */
function Actions({ loan: l, own }: { loan: LoanDto; own: boolean }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [step, setStep] = useState<Step | null>(null);
  const [withdraw] = useLoansWithdrawMutation();
  const [decline] = useLoansDeclineMutation();
  const [repaid] = useLoansMarkRepaidMutation();
  const [claim] = useLoansClaimDefaultMutation();
  const [record] = useLoansRecordMutation();
  const [accept] = useLoansAcceptMutation();
  const [disburse] = useLoansDisburseMutation();
  const [sendBack] = useLoansSendBackMutation();
  const wegro = l.lender.kind === 'wegro';
  const waiting = l.status === 'applied';
  const active = l.status === 'active';
  const mine = (s: LoanDto['waitingFor']) => l.myStep && l.waitingFor === s;
  const buttons: Array<{ step: Step; label: string; outline?: boolean }> = [
    ...(own && mine('seller')
      ? [{ step: 'accept' as const, label: t('loans.accept') }]
      : []),
    ...(own && WITHDRAWABLE.includes(l.status)
      ? [
          {
            step: 'withdraw' as const,
            label: t('loans.withdraw'),
            outline: true,
          },
        ]
      : []),
    ...(!wegro && l.lenderSide && waiting
      ? [
          { step: 'approve' as const, label: t('loans.approve') },
          {
            step: 'decline' as const,
            label: t('loans.decline'),
            outline: true,
          },
        ]
      : []),
    ...(mine('operations')
      ? [{ step: 'record' as const, label: t('loans.record') }]
      : []),
    ...(mine('crm')
      ? [
          { step: 'recommend' as const, label: t('loans.recommend') },
          {
            step: 'decline' as const,
            label: t('loans.decline'),
            outline: true,
          },
        ]
      : []),
    ...(mine('accounts')
      ? [
          { step: 'disburse' as const, label: t('loans.disburse') },
          {
            step: 'send-back' as const,
            label: t('loans.sendBack'),
            outline: true,
          },
        ]
      : []),
    ...(l.lenderSide && active
      ? [
          { step: 'repaid' as const, label: t('loans.markRepaid') },
          ...(l.defaultClaimable
            ? [
                {
                  step: 'default' as const,
                  label: t('loans.claimDefault'),
                  outline: true,
                },
              ]
            : []),
        ]
      : []),
  ];
  if (buttons.length === 0 && !(l.lenderSide && active)) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('loans.next')}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2">
        {l.lenderSide && active && !l.defaultClaimable && (
          <p className="text-sm text-muted-foreground">
            {t('loans.defaultFrom', { date: fmt.date(dayAfter(l.dueOn!)) })}
          </p>
        )}
        {buttons.map((b) => (
          <Button
            key={b.step}
            className="min-h-11"
            variant={b.outline ? 'outline' : 'default'}
            onClick={() => setStep(b.step)}
          >
            {b.label}
          </Button>
        ))}
      </CardContent>
      {step === 'approve' && (
        <ApproveDialog loan={l} onClose={() => setStep(null)} />
      )}
      {step === 'recommend' && (
        <ApproveDialog loan={l} recommend onClose={() => setStep(null)} />
      )}
      {step === 'record' && (
        <StepDialog
          title={t('loans.recordTitle')}
          text={t('loans.recordText')}
          fields={['note']}
          labels={{ note: t('loans.recordNoteLabel') }}
          confirm={t('loans.record')}
          done={t('loans.recordedDone')}
          onSubmit={(v) =>
            record({ id: l.id, recordLoanDto: { note: v.note } }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {step === 'accept' && (
        <StepDialog
          title={t('loans.acceptTitle')}
          text={t('loans.acceptText', {
            amount: fmt.taka(l.recommended!.amount),
            rate: fmt.number(Number(l.recommended!.ratePercent)),
            date: fmt.date(l.recommended!.dueOn),
          })}
          confirm={t('loans.accept')}
          done={t('loans.acceptedDone')}
          onSubmit={() => accept({ id: l.id }).unwrap()}
          onClose={() => setStep(null)}
        />
      )}
      {step === 'disburse' && (
        <StepDialog
          title={t('loans.disburseTitle')}
          text={t('loans.disburseText', {
            amount: fmt.taka(l.recommended!.amount),
          })}
          fields={['reference']}
          confirm={t('loans.disburse')}
          done={t('loans.disbursedDone')}
          onSubmit={(v) =>
            disburse({
              id: l.id,
              disburseLoanDto: { paymentReference: v.reference! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {step === 'send-back' && (
        <StepDialog
          title={t('loans.sendBackTitle')}
          text={t('loans.sendBackText')}
          fields={['reason']}
          confirm={t('loans.sendBack')}
          destructive
          done={t('loans.sentBackDone')}
          onSubmit={(v) =>
            sendBack({
              id: l.id,
              sendBackLoanDto: { reason: v.reason! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {step === 'withdraw' && (
        <StepDialog
          title={t('loans.withdrawTitle')}
          text={t('loans.withdrawText')}
          confirm={t('loans.withdraw')}
          destructive
          done={t('loans.withdrawn')}
          onSubmit={() => withdraw({ id: l.id }).unwrap()}
          onClose={() => setStep(null)}
        />
      )}
      {step === 'decline' && (
        <StepDialog
          title={t('loans.declineTitle')}
          text={t('loans.declineText')}
          fields={['reason']}
          confirm={t('loans.decline')}
          destructive
          done={t('loans.declined')}
          onSubmit={(v) =>
            decline({
              id: l.id,
              declineLoanDto: { reason: v.reason! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {step === 'repaid' && (
        <StepDialog
          title={t('loans.repaidTitle')}
          text={t('loans.repaidText')}
          confirm={t('loans.markRepaid')}
          done={t('loans.repaid')}
          onSubmit={() => repaid({ id: l.id }).unwrap()}
          onClose={() => setStep(null)}
        />
      )}
      {step === 'default' && (
        <StepDialog
          title={t('loans.defaultTitle')}
          text={t('loans.defaultText', { kg: fmt.number(l.receipt.kg) })}
          confirm={t('loans.claimDefault')}
          destructive
          done={t('loans.defaulted')}
          onSubmit={() => claim({ id: l.id }).unwrap()}
          onClose={() => setStep(null)}
        />
      )}
    </Card>
  );
}
