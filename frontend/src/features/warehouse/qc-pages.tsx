import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ClipboardCheck, ClipboardPlus } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type QualityCheckDto,
  useQualityChecksFindOneQuery,
  useQualityChecksListQuery,
  useQualityChecksWithdrawMutation,
  useWarehouseListSitesQuery,
} from '@/api/generated/warehouse';
import { FormError } from '@/app/auth/form-error';
import { actsAs, holdsRole } from '@/app/navigation';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { HistoryButton } from '@/features/audit/history-button';
import { PillTabs } from '@/components/step-dialog';
import { MEASURE_UNIT } from '@/features/products/product-utils';
import { useFormat } from '@/i18n/use-format';
import { useAppSelector } from '@/store/hooks';
import { QcDialog } from './qc-dialog';
import {
  QC_TABS,
  QC_TONE,
  type QcListSearch,
  qcNumber,
  type QcTab,
  qcTabStatus,
} from './qc-utils';
import { receiptNumber } from './receipt-utils';

const PAGE_SIZE = 12;
const PATH = '/warehouse/quality-checks';

type Reader = 'office' | 'inspector' | 'operator' | 'seller';

function useReader(): Reader {
  const user = useAppSelector((s) => s.session.user!);
  return user.role === 'inspector'
    ? 'inspector'
    : user.role === 'warehouse'
      ? 'operator'
      : actsAs(user.role, 'admin') ||
          actsAs(user.role, 'auditor') ||
          actsAs(user.role, 'accounts')
        ? 'office'
        : 'seller';
}

/** The page's title: the seller's own, or everyone's the reader may see. */
const titleKey = (reader: Reader) =>
  reader === 'seller' ? 'nav.sub.myQualityChecks' : 'nav.sub.qualityChecks';

/**
 * Quality checks: the crop an inspector checked, the QC they issued for it,
 * and whether the site has taken it in. Open ones first; searched by QC
 * number or (for all but the seller) the seller.
 */
export function QcListPage({ search }: { search: QcListSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const reader = useReader();
  const [issuing, setIssuing] = useState(false);
  const page = search.page ?? 1;
  const tab: QcTab = search.tab ?? 'issued';
  const query = useQualityChecksListQuery({
    page,
    limit: PAGE_SIZE,
    q: search.q,
    status: qcTabStatus(tab),
  });
  const set = (patch: Partial<QcListSearch>) =>
    void navigate({
      to: PATH,
      search: { ...search, ...patch, page: undefined },
    });
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t(titleKey(reader))}
        description={t(`qc.intro.${reader}`)}
        actions={
          reader === 'inspector' && (
            <Button onClick={() => setIssuing(true)}>
              <ClipboardPlus /> {t('qc.new')}
            </Button>
          )
        }
      />
      <PillTabs
        tabs={QC_TABS}
        current={tab}
        label={t('qc.tabs')}
        word={(x) => t(`qc.tab.${x}`)}
        onPick={(x) => set({ tab: x === 'issued' ? undefined : x })}
      />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q })}
        placeholder={t(
          reader === 'seller' ? 'qc.search.seller' : 'qc.search.staff',
        )}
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
          icon={ClipboardCheck}
          title={search.q ? t('qc.noMatch') : t(`qc.none.${tab}`)}
          description={search.q ? t('search.noMatchHint') : undefined}
        />
      )}
      {query.data && query.data.data.length > 0 && (
        <>
          <ul className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {query.data.data.map((q) => (
              <li key={q.id}>
                <QcCard qc={q} />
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
      {issuing && <QcDialog onClose={() => setIssuing(false)} />}
    </div>
  );
}

/** Where a QC stands, flagged once it can no longer be taken in. */
function QcStatus({ qc: q }: { qc: QualityCheckDto }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-wrap gap-1.5">
      <StatusPill tone={QC_TONE[q.status]} appearance="soft">
        {t(`qc.status.${q.status}`)}
      </StatusPill>
      {q.expired && (
        <StatusPill tone="danger" appearance="soft">
          {t('qc.expired')}
        </StatusPill>
      )}
    </span>
  );
}

/** One QC: what was checked, how much, whose, where and until when. */
function QcCard({ qc: q }: { qc: QualityCheckDto }) {
  const { t, i18n } = useTranslation();
  const fmt = useFormat();
  const product =
    i18n.resolvedLanguage === 'bn'
      ? (q.product.nameBn ?? q.product.name)
      : q.product.name;
  return (
    <article className="relative grid gap-3 rounded-2xl border bg-card p-4 shadow-xs transition-shadow hover:shadow-md">
      <div className="grid min-w-0 gap-0.5">
        <h3 className="font-bold leading-snug">
          <Link
            to="/warehouse/quality-checks/$qcId"
            params={{ qcId: q.id }}
            className="outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
          >
            {product} ·{' '}
            {t('warehouse.quantityOf', {
              quantity: fmt.number(q.quantity),
              unit: q.produce.unit,
            })}
          </Link>
        </h3>
        <p className="text-sm text-muted-foreground">{qcNumber(q.id)}</p>
      </div>
      <p className="truncate text-sm">
        <span className="font-medium">{q.seller.name}</span>
      </p>
      <p className="text-sm text-muted-foreground">
        {q.site.name} · {t('qc.goodUntil', { date: fmt.date(q.validUntil) })}
      </p>
      <QcStatus qc={q} />
    </article>
  );
}

/** One QC in full, with its ledger history and the inspector's withdrawal. */
export function QcPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const reader = useReader();
  const query = useQualityChecksFindOneQuery({ id });
  return (
    <div className="grid max-w-3xl gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to={PATH}
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {t(titleKey(reader))}
        </Link>
        <HistoryButton type="quality-check" id={id} />
      </div>
      {query.isLoading ? (
        <LoadingState />
      ) : query.error || !query.data ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <>
          <QcDetails qc={query.data.data} />
          <Withdraw qc={query.data.data} />
        </>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}

function QcDetails({ qc: q }: { qc: QualityCheckDto }) {
  const { t, i18n } = useTranslation();
  const fmt = useFormat();
  const product =
    i18n.resolvedLanguage === 'bn'
      ? (q.product.nameBn ?? q.product.name)
      : q.product.name;
  return (
    <Card>
      <CardHeader className="gap-2">
        <CardTitle className="text-xl">
          {product} ·{' '}
          {t('warehouse.quantityOf', {
            quantity: fmt.number(q.quantity),
            unit: q.produce.unit,
          })}
        </CardTitle>
        <CardDescription>{qcNumber(q.id)}</CardDescription>
        <QcStatus qc={q} />
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          {t(`qc.state.${q.status}`)}
        </p>
        <dl className="divide-y">
          <Row label={t('qc.seller')}>{q.seller.name}</Row>
          <Row label={t('qc.site')}>{q.site.name}</Row>
          <Row label={t('warehouse.unitSize')}>
            {t('warehouse.unitSizeValue', {
              unit: fmt.number(q.unitKg),
              units: fmt.number(q.units),
            })}
          </Row>
          <Row label={t('qc.inspector')}>{q.inspector.name}</Row>
          <Row label={t('qc.checkedOn')}>{fmt.date(q.checkedOn)}</Row>
          <Row label={t('qc.validUntil')}>{fmt.date(q.validUntil)}</Row>
          {q.readings.map((reading) => (
            <Row
              key={reading.measure}
              label={t(`products.measure.${reading.measure}`)}
            >
              {fmt.number(
                reading.value,
                MEASURE_UNIT[reading.measure].decimals,
              )}
              {MEASURE_UNIT[reading.measure].unit === '%'
                ? '%'
                : ` ${t('products.ppb')}`}
            </Row>
          ))}
          {q.bagCount != null && (
            <Row label={t('warehouse.bags')}>{fmt.number(q.bagCount)}</Row>
          )}
          {q.moisturePercent && (
            <Row label={t('warehouse.moisture')}>
              {fmt.number(q.moisturePercent, 1)}%
            </Row>
          )}
          {q.receiptId && (
            <Row label={t('qc.receipt')}>
              <Link
                to="/warehouse/receipts/$receiptId"
                params={{ receiptId: q.receiptId }}
                className="underline underline-offset-4"
              >
                {receiptNumber(q.receiptId)}
              </Link>
            </Row>
          )}
          {q.withdrawnAt && (
            <Row label={t('qc.withdrawnOn')}>{fmt.date(q.withdrawnAt)}</Row>
          )}
        </dl>
        {q.withdrawalReason && (
          <div className="grid gap-1 text-sm">
            <span className="font-medium">{t('qc.withdrawalReason')}</span>
            <span translate="no" className="whitespace-pre-line">
              {q.withdrawalReason}
            </span>
          </div>
        )}
        {q.notes && (
          <div className="grid gap-1 text-sm">
            <span className="font-medium">{t('warehouse.notes')}</span>
            <span translate="no" className="whitespace-pre-line">
              {q.notes}
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** An inspector of the site withdraws a QC not yet taken in, with a reason. */
function Withdraw({ qc: q }: { qc: QualityCheckDto }) {
  const { t } = useTranslation();
  const user = useAppSelector((s) => s.session.user!);
  const inspector = holdsRole(user, 'inspector');
  const mine = useWarehouseListSitesQuery(
    {},
    { skip: !inspector || q.status !== 'issued' },
  ).data?.data;
  const [open, setOpen] = useState(false);
  if (q.status !== 'issued' || !mine?.some((s) => s.id === q.site.id))
    return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('qc.withdraw.title')}</CardTitle>
        <CardDescription>{t('qc.withdraw.text')}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" onClick={() => setOpen(true)}>
          {t('qc.withdraw.button')}
        </Button>
      </CardContent>
      {open && <WithdrawDialog qc={q} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function WithdrawDialog({
  qc: q,
  onClose,
}: {
  qc: QualityCheckDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [withdraw, withdrawing] = useQualityChecksWithdrawMutation();
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const short = reason.trim().length < 3;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (short) return;
    setError(null);
    try {
      await withdraw({
        id: q.id,
        reasonDto: { reason: reason.trim() },
      }).unwrap();
      toast.success(t('qc.withdraw.done'));
      onClose();
    } catch (err) {
      setError(toApiError(err as never));
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t('qc.withdraw.dialogTitle', { number: qcNumber(q.id) })}
          </DialogTitle>
          <DialogDescription>{t('qc.withdraw.dialogText')}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <Field data-invalid={(tried && short) || undefined}>
            <FieldLabel htmlFor="qc-withdraw-reason">
              {t('qc.withdraw.reason')}
            </FieldLabel>
            <Textarea
              id="qc-withdraw-reason"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={(tried && short) || undefined}
            />
            {tried && short && (
              <FieldError>{t('qc.withdraw.reasonShort')}</FieldError>
            )}
          </Field>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={withdrawing.isLoading}
            >
              {withdrawing.isLoading
                ? t('people.actions.working')
                : t('qc.withdraw.button')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
