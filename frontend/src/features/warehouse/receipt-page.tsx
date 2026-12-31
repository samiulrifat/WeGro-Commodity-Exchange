import { Link } from '@tanstack/react-router';
import { ArrowLeft, ExternalLink, Printer } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import { useApiFile } from '@/api/files';
import {
  type ReceiptDetailDto,
  useWarehouseConfirmRecheckMutation,
  useWarehouseExtendMutation,
  useWarehouseFindOneQuery,
  useWarehouseListSitesQuery,
  useWarehouseRejectRecheckMutation,
} from '@/api/generated/warehouse';
import { FormError } from '@/app/auth/form-error';
import { ErrorState, LoadingState } from '@/components/states';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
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
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useFormat } from '@/i18n/use-format';
import { todayBd } from '@/lib/format';
import { useAppSelector } from '@/store/hooks';
import { ReceiptPrint } from './receipt-print';
import {
  dayAfter,
  daysLeft,
  expiringSoon,
  moisture,
  receiptNumber,
  unitRanges,
  wholeNumber,
  type ReadingTexts,
  readingsOf,
} from './receipt-utils';
import { qcNumber } from './qc-utils';
import { ReceiptStatus } from './status';
import { HistoryButton } from '@/features/audit/history-button';
import { useProductsOneQuery } from '@/api/generated/products';
import { StatusPill } from '@/components/status-pill';
import { MEASURE_UNIT } from '@/features/products/product-utils';
import { ReadingFields } from './readings';
import { CollectDialog } from './collect-dialog';
import { PurposeCard } from './purpose-card';
import { ReceiptLoanCard } from '@/features/loans/receipt-loan';
import { ReceiptSettlementCard } from '@/features/loans/receipt-settlement';
import { ExpectedCard } from './expected-card';
import { OrderDialog } from '@/features/exchange/order-form';
import { useOrdersBookQuery } from '@/api/generated/orders';

const RECHECKABLE = new Set(['issued']);

/**
 * One warehouse receipt: what is stored and where, its intake and
 * re-checks, the QR anyone can check, a printable copy, and each role's
 * moves on it.
 */
export function ReceiptPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const query = useWarehouseFindOneQuery({ id });
  const back = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Link
        to="/warehouse"
        className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {t('nav.sub.allReceipts')}
      </Link>
      <HistoryButton type="receipt" id={id} />
    </div>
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
    <div className="grid gap-6">
      {back}
      <Header receipt={r} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="grid gap-6">
          <Details receipt={r} />
          <Rechecks receipt={r} />
        </div>
        <div className="grid gap-6">
          <PurposeCard receipt={r} />
          <ReceiptLoanCard receipt={r} />
          <ReceiptSettlementCard receipt={r} />
          <ExpectedCard receipt={r} />
          <Inspection receipt={r} />
          <LenderSell receipt={r} />
          <Collect receipt={r} />
          <Moves receipt={r} />
          <ReceiptQr receipt={r} />
        </div>
      </div>
    </div>
  );
}

function Header({ receipt: r }: { receipt: ReceiptDetailDto }) {
  const { t, i18n } = useTranslation();
  const fmt = useFormat();
  const bengali = i18n.resolvedLanguage === 'bn';
  // The standard product when there is one; else the crop.
  const produce = r.product
    ? bengali
      ? r.product.nameBn
      : r.product.name
    : bengali && r.produce.nameBn
      ? r.produce.nameBn
      : r.produce.name;
  const left = daysLeft(r.expiresOn);
  return (
    <section className="grid gap-4 rounded-2xl bg-banner p-5 text-banner-foreground sm:p-8">
      <ReceiptStatus receipt={r} />
      <div className="grid gap-1">
        <h1 className="text-2xl font-bold sm:text-4xl">
          {produce} ·{' '}
          {t('warehouse.quantityOf', {
            quantity: fmt.number(r.quantity),
            unit: r.produce.unit,
          })}
        </h1>
        <p className="text-banner-foreground/85">
          {receiptNumber(r.id)} · {r.site.name}
        </p>
      </div>
      <p className="text-banner-foreground/85">
        <span className="font-semibold text-banner-foreground" translate="no">
          {r.owner.kind === 'lender' && bengali
            ? (r.owner.nameBn ?? r.owner.name)
            : r.owner.name}
        </span>
        {r.owner.kind === 'lender' && (
          <span className="text-banner-foreground/85">
            {' '}
            · {t('warehouse.lenderHeld')}
          </span>
        )}
      </p>
      {expiringSoon(r) && (
        <p className="w-fit rounded-lg bg-warning px-3 py-1.5 text-sm font-semibold text-warning-foreground">
          {t('warehouse.daysLeft', { count: left })}
        </p>
      )}
    </section>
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

function Details({ receipt: r }: { receipt: ReceiptDetailDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const q = (n: number) =>
    t('warehouse.quantityOf', {
      quantity: fmt.number(n),
      unit: r.produce.unit,
    });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('warehouse.details')}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="divide-y">
          <Row label={t('warehouse.held')}>{q(r.quantity)}</Row>
          <Row label={t('warehouse.unitSize')}>
            {t('warehouse.unitSizeValue', {
              unit: fmt.number(r.unitKg),
              units: fmt.number(r.quantity / r.unitKg),
            })}
          </Row>
          {r.originalQuantity !== r.quantity && (
            <Row label={t('warehouse.original')}>{q(r.originalQuantity)}</Row>
          )}
          {r.intake.readings.map((reading) => (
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
          {r.intake.placements.length > 0 && (
            <Row label={t('warehouse.lots')}>
              <span className="grid gap-0.5">
                {r.intake.placements.map((p) => (
                  <span key={p.lot}>
                    {t('warehouse.lotUnits', {
                      lot: fmt.number(p.lot),
                      units: unitRanges(p.units, fmt.number),
                    })}
                  </span>
                ))}
              </span>
            </Row>
          )}
          {r.heldIn.length > 0 && heldElsewhere(r) && (
            <Row label={t('warehouse.heldIn')}>
              <span className="grid gap-0.5">
                {r.heldIn.map((p) => (
                  <span key={p.lot}>
                    {t('warehouse.lotUnits', {
                      lot: fmt.number(p.lot),
                      units: unitRanges(p.units, fmt.number),
                    })}
                  </span>
                ))}
              </span>
            </Row>
          )}
          {r.intake.bagCount != null && (
            <Row label={t('warehouse.bags')}>
              {fmt.number(r.intake.bagCount)}
            </Row>
          )}
          {r.intake.moisturePercent && (
            <Row label={t('warehouse.moisture')}>
              {fmt.number(r.intake.moisturePercent, 1)}%
            </Row>
          )}
          <Row label={t('warehouse.intakeDate')}>
            {fmt.date(r.intake.intakeDate)}
          </Row>
          <Row label={t('warehouse.expiresOn')}>{fmt.date(r.expiresOn)}</Row>
          {r.intake.qualityCheck && (
            <Row label={t('warehouse.qualityCheck')}>
              <span className="grid gap-0.5">
                <Link
                  to="/warehouse/quality-checks/$qcId"
                  params={{ qcId: r.intake.qualityCheck.id }}
                  className="inline-flex min-h-11 items-center underline underline-offset-4"
                >
                  {qcNumber(r.intake.qualityCheck.id)}
                </Link>
                <span className="text-sm font-normal text-muted-foreground">
                  {t('qc.checkedBy', {
                    name: r.intake.qualityCheck.inspector.name,
                    date: fmt.date(r.intake.qualityCheck.checkedOn),
                  })}
                </span>
              </span>
            </Row>
          )}
          {r.issuedAt && (
            <Row label={t('warehouse.issuedAt')}>
              {fmt.dateTime(r.issuedAt)}
            </Row>
          )}
          {r.collectedAt && (
            <Row label={t('warehouse.collectedAt')}>
              {fmt.dateTime(r.collectedAt)}
            </Row>
          )}
          {r.parentId && (
            <Row label={t('warehouse.splitFrom')}>
              <Link
                to="/warehouse/receipts/$receiptId"
                params={{ receiptId: r.parentId }}
                className="hover:underline"
              >
                {receiptNumber(r.parentId)}
              </Link>
            </Row>
          )}
          {r.children.length > 0 && (
            <Row label={t('warehouse.splitTo')}>
              {r.children.map((c, i) => (
                <span key={c}>
                  {i > 0 && ', '}
                  <Link
                    to="/warehouse/receipts/$receiptId"
                    params={{ receiptId: c }}
                    className="hover:underline"
                  >
                    {receiptNumber(c)}
                  </Link>
                </span>
              ))}
            </Row>
          )}
        </dl>
        {r.intake.notes && (
          <p
            translate="no"
            className="mt-4 whitespace-pre-line text-muted-foreground"
          >
            {r.intake.notes}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/** Whether its crop is now held in other units than the intake placed (a part was sold). */
function heldElsewhere(r: ReceiptDetailDto): boolean {
  const key = (p: ReceiptDetailDto['heldIn']) =>
    p.map((x) => `${x.lot}:${x.units.join(',')}`).join(' ');
  return key(r.heldIn) !== key(r.intake.placements);
}

/** An inspector of the site confirms a waiting re-check, or rejects it with a reason. */
function Inspection({ receipt: r }: { receipt: ReceiptDetailDto }) {
  const { t } = useTranslation();
  const role = useAppSelector((s) => s.session.user!.role);
  const waiting = r.recheckPending;
  const mine = useWarehouseListSitesQuery(
    {},
    { skip: role !== 'inspector' || !waiting },
  ).data?.data;
  const [confirmRecheck, confirmingRecheck] =
    useWarehouseConfirmRecheckMutation();
  const [rejecting, setRejecting] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  if (!waiting || !mine?.some((s) => s.id === r.site.id)) return null;
  const decision: Decision = 'recheck';
  const busy = confirmingRecheck.isLoading;

  async function go() {
    setError(null);
    try {
      await confirmRecheck({ id: r.id }).unwrap();
      toast.success(t(`warehouse.decision.${decision}.confirmed`));
    } catch (e) {
      setError(toApiError(e as never));
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">
          {t(`warehouse.decision.${decision}.title`)}
        </CardTitle>
        <CardDescription>
          {t(`warehouse.decision.${decision}.text`)}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        <FormError error={error} />
        <Button disabled={busy} onClick={() => void go()}>
          {busy
            ? t('people.actions.working')
            : t(`warehouse.decision.${decision}.confirm`)}
        </Button>
        <Button variant="outline" onClick={() => setRejecting(true)}>
          {t(`warehouse.decision.${decision}.reject`)}
        </Button>
      </CardContent>
      {rejecting && (
        <RejectDialog
          receipt={r}
          kind={decision}
          onClose={() => setRejecting(false)}
        />
      )}
    </Card>
  );
}

type Decision = 'recheck';

function RejectDialog({
  receipt: r,
  kind,
  onClose,
}: {
  receipt: ReceiptDetailDto;
  kind: Decision;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [reject, rejecting] = useWarehouseRejectRecheckMutation();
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
      await reject({
        id: r.id,
        reasonDto: { reason: reason.trim() },
      }).unwrap();
      toast.success(t(`warehouse.decision.${kind}.rejected`));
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
            {t(`warehouse.decision.${kind}.rejectTitle`, {
              number: receiptNumber(r.id),
            })}
          </DialogTitle>
          <DialogDescription>
            {t(`warehouse.decision.${kind}.rejectText`)}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-4"
        >
          <Field data-invalid={(tried && short) || undefined}>
            <FieldLabel htmlFor="reject-reason">
              {t('warehouse.rejectReason')}
            </FieldLabel>
            <Textarea
              id="reject-reason"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={(tried && short) || undefined}
            />
            {tried && short ? (
              <FieldError>{t('warehouse.required.reason')}</FieldError>
            ) : (
              <FieldDescription>
                {t('warehouse.rejectReasonHint')}
              </FieldDescription>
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
              disabled={rejecting.isLoading}
            >
              {rejecting.isLoading
                ? t('people.actions.working')
                : t(`warehouse.decision.${kind}.reject`)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Rechecks({ receipt: r }: { receipt: ReceiptDetailDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  if (r.rechecks.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('warehouse.rechecks')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="relative grid gap-4 border-l pl-5">
          {r.rechecks.map((c, i) => (
            <li key={`${c.checkedOn}-${i}`} className="relative">
              <span
                aria-hidden
                className="absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full bg-brand"
              />
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {t('warehouse.recheckOn', {
                  date: fmt.date(c.checkedOn),
                  until: fmt.date(c.newExpiresOn),
                })}
                {c.status !== 'recorded' && (
                  <StatusPill
                    tone={c.status === 'rejected' ? 'danger' : 'warning'}
                    appearance="soft"
                  >
                    {t(`warehouse.recheckStatus.${c.status}`)}
                  </StatusPill>
                )}
              </p>
              <p className="text-sm text-muted-foreground">
                {[
                  ...c.readings.map(
                    (x) =>
                      `${t(`products.measure.${x.measure}`)}: ${fmt.number(
                        x.value,
                        MEASURE_UNIT[x.measure].decimals,
                      )}${
                        MEASURE_UNIT[x.measure].unit === '%'
                          ? '%'
                          : ` ${t('products.ppb')}`
                      }`,
                  ),
                  c.bagCount != null &&
                    t('warehouse.bagsCount', { count: c.bagCount }),
                  c.moisturePercent &&
                    `${t('warehouse.moisture')}: ${fmt.number(c.moisturePercent, 1)}%`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {c.notes && (
                <p translate="no" className="text-sm whitespace-pre-line">
                  {c.notes}
                </p>
              )}
              {c.decidedBy && (
                <p className="text-sm text-muted-foreground">
                  {t(
                    c.status === 'rejected'
                      ? 'warehouse.recheckRejectedBy'
                      : 'warehouse.recheckConfirmedBy',
                    { name: c.decidedBy.name },
                  )}
                </p>
              )}
              {c.rejectionReason && (
                <p translate="no" className="text-sm whitespace-pre-line">
                  {c.rejectionReason}
                </p>
              )}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

/**
 * A lender's own crop (WeGro's from a loan settlement, a bank's from a
 * default): who acts for the lender sells it on the exchange from here,
 * the order the lender's. Buyers see only the exchange.
 */
function LenderSell({ receipt: r }: { receipt: ReceiptDetailDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [selling, setSelling] = useState(false);
  const code = r.product?.code ?? '';
  const sellable =
    r.owner.kind === 'lender' &&
    r.actsForHolder &&
    r.status === 'issued' &&
    r.purpose === 'for_sale' &&
    !r.expired &&
    !!code;
  const book = useOrdersBookQuery({ code }, { skip: !sellable || !selling });
  if (!sellable) return null;
  const free = r.quantity - r.heldForOrders - r.awaitingPayment - r.releasing;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('warehouse.lenderSell')}</CardTitle>
        <CardDescription>
          {free >= r.unitKg
            ? t('warehouse.lenderSellText')
            : t('collect.nothingFree')}
        </CardDescription>
      </CardHeader>
      {free >= r.unitKg && (
        <CardContent>
          <Button onClick={() => setSelling(true)}>
            {t('warehouse.lenderSellButton')}
          </Button>
        </CardContent>
      )}
      {selling && book.data && (
        <OrderDialog
          side="ask"
          book={book.data.data}
          receipt={{
            id: r.id,
            unitKg: r.unitKg,
            label: t('exchange.receiptOption', {
              id: `${r.id.slice(0, 10)}…`,
              kg: t('warehouse.quantityOf', {
                quantity: fmt.number(r.quantity),
                unit: r.produce.unit,
              }),
              unit: t('warehouse.quantityOf', {
                quantity: fmt.number(r.unitKg),
                unit: r.produce.unit,
              }),
              ends: fmt.date(r.expiresOn),
            }),
          }}
          onClose={() => setSelling(false)}
        />
      )}
    </Card>
  );
}

/**
 * The holder takes crop out: asks to collect what is not held for sell
 * orders, or follows the collection under way.
 */
function Collect({ receipt: r }: { receipt: ReceiptDetailDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [asking, setAsking] = useState(false);
  // Only crop put up for sale can be collected, by its holder or who acts
  // for the lender holding it.
  if (!r.actsForHolder || r.status !== 'issued' || r.purpose !== 'for_sale')
    return null;
  // Whole units of the receipt's own size.
  const free =
    Math.floor(
      (r.quantity - r.heldForOrders - r.awaitingPayment - r.releasing) /
        r.unitKg,
    ) * r.unitKg;
  const q = (n: number) =>
    t('warehouse.quantityOf', {
      quantity: fmt.number(n),
      unit: r.produce.unit,
    });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('collect.card')}</CardTitle>
        <CardDescription>
          {r.openReleaseId
            ? t('collect.underWay', { quantity: q(r.releasing) })
            : free > 0
              ? t('collect.cardText')
              : t('collect.nothingFree')}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        {r.heldForOrders > 0 && (
          <p className="text-sm text-muted-foreground">
            {t('collect.heldForOrders', { quantity: q(r.heldForOrders) })}
          </p>
        )}
        {r.awaitingPayment > 0 && (
          <p className="text-sm text-muted-foreground">
            {t('collect.awaitingPayment', { quantity: q(r.awaitingPayment) })}
          </p>
        )}
        {r.openReleaseId ? (
          <Link
            to="/warehouse/collections/$releaseId"
            params={{ releaseId: r.openReleaseId }}
            className={buttonVariants({ variant: 'outline' })}
          >
            {t('collect.open')}
          </Link>
        ) : (
          free > 0 && (
            <Button onClick={() => setAsking(true)}>
              {t('collect.button')}
            </Button>
          )
        )}
      </CardContent>
      {asking && (
        <CollectDialog
          receipt={r}
          free={free}
          onClose={() => setAsking(false)}
        />
      )}
    </Card>
  );
}

/** Each role's moves at this status; the ledger checks them again. */
function Moves({ receipt: r }: { receipt: ReceiptDetailDto }) {
  const { t } = useTranslation();
  const role = useAppSelector((s) => s.session.user!.role);
  const mySite = useWarehouseListSitesQuery({}, { skip: role !== 'warehouse' })
    .data?.data[0];
  const [rechecking, setRechecking] = useState(false);
  const atMySite = role === 'warehouse' && mySite?.id === r.site.id;
  if (!atMySite || !RECHECKABLE.has(r.status)) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('warehouse.manage')}</CardTitle>
        <CardDescription>
          {t(`warehouse.manageText.${r.status}`)}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        <Button onClick={() => setRechecking(true)}>
          {t('warehouse.recheck')}
        </Button>
      </CardContent>
      {rechecking && (
        <RecheckDialog receipt={r} onClose={() => setRechecking(false)} />
      )}
    </Card>
  );
}

/** The issuing site checks the goods again and gives them a later last valid day. */
function RecheckDialog({
  receipt: r,
  onClose,
}: {
  receipt: ReceiptDetailDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [extend, extending] = useWarehouseExtendMutation();
  // A product's receipt is re-checked against its quality limits.
  const product = useProductsOneQuery(
    { code: r.product?.code ?? '' },
    { skip: !r.product },
  ).data?.data;
  const limits = product?.qualityLimits ?? [];
  const [readings, setReadings] = useState<ReadingTexts>({});
  const checked = readingsOf(limits, readings);
  const today = todayBd();
  const later = r.expiresOn > today ? r.expiresOn : today;
  const [checkedOn, setCheckedOn] = useState(today);
  const [newExpiresOn, setNewExpiresOn] = useState(dayAfter(90, later));
  const [bags, setBags] = useState(
    r.intake.bagCount != null ? String(r.intake.bagCount) : '',
  );
  const [moist, setMoist] = useState('');
  const [notes, setNotes] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const bagCount = wholeNumber(bags);
  const moistureValue = moisture(moist);
  const missing = {
    checkedOn: !checkedOn || checkedOn > today,
    newExpiresOn:
      !newExpiresOn || newExpiresOn <= r.expiresOn || newExpiresOn <= today,
    bags: bagCount !== null && (Number.isNaN(bagCount) || bagCount < 1),
    moisture: moistureValue === undefined,
    readings: !checked.ok,
  };
  const show = (k: keyof typeof missing) => tried && missing[k];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.values(missing).some(Boolean)) return;
    setError(null);
    try {
      await extend({
        id: r.id,
        recheckDto: {
          checkedOn,
          newExpiresOn,
          ...(limits.length > 0 ? { readings: checked.values } : {}),
          ...(bagCount ? { bagCount } : {}),
          ...(moistureValue ? { moisturePercent: moistureValue } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
      }).unwrap();
      toast.success(t('warehouse.recheckRecorded'));
      onClose();
    } catch (err) {
      setError(toApiError(err as never));
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('warehouse.recheck')}</DialogTitle>
          <DialogDescription>
            {t('warehouse.recheckText', { date: fmt.date(r.expiresOn) })}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <Field data-invalid={show('checkedOn') || undefined}>
              <FieldLabel htmlFor="recheck-on">
                {t('warehouse.checkedOn')}
              </FieldLabel>
              <Input
                id="recheck-on"
                type="date"
                max={today}
                value={checkedOn}
                onChange={(e) => setCheckedOn(e.target.value)}
                aria-invalid={show('checkedOn') || undefined}
              />
              {show('checkedOn') && (
                <FieldError>{t('warehouse.required.checkedOn')}</FieldError>
              )}
            </Field>
            <Field data-invalid={show('newExpiresOn') || undefined}>
              <FieldLabel htmlFor="recheck-until">
                {t('warehouse.newExpiresOn')}
              </FieldLabel>
              <Input
                id="recheck-until"
                type="date"
                min={dayAfter(1, later)}
                value={newExpiresOn}
                onChange={(e) => setNewExpiresOn(e.target.value)}
                aria-invalid={show('newExpiresOn') || undefined}
              />
              {show('newExpiresOn') && (
                <FieldError>
                  {t('warehouse.required.newExpiresOn', {
                    date: fmt.date(r.expiresOn),
                  })}
                </FieldError>
              )}
            </Field>
            <Field data-invalid={show('bags') || undefined}>
              <FieldLabel htmlFor="recheck-bags">
                {t('warehouse.bags')}
              </FieldLabel>
              <Input
                id="recheck-bags"
                inputMode="numeric"
                value={bags}
                onChange={(e) => setBags(e.target.value)}
                aria-invalid={show('bags') || undefined}
              />
              {show('bags') ? (
                <FieldError>{t('warehouse.required.bags')}</FieldError>
              ) : (
                <FieldDescription>{t('warehouse.optional')}</FieldDescription>
              )}
            </Field>
            {/* Receipts from before products: moisture alone. */}
            {!r.product && (
              <Field data-invalid={show('moisture') || undefined}>
                <FieldLabel htmlFor="recheck-moisture">
                  {t('warehouse.moisture')}
                </FieldLabel>
                <Input
                  id="recheck-moisture"
                  inputMode="decimal"
                  value={moist}
                  onChange={(e) => setMoist(e.target.value)}
                  aria-invalid={show('moisture') || undefined}
                />
                {show('moisture') ? (
                  <FieldError>{t('warehouse.required.moisture')}</FieldError>
                ) : (
                  <FieldDescription>{t('warehouse.optional')}</FieldDescription>
                )}
              </Field>
            )}
          </div>
          <ReadingFields
            idPrefix="recheck-reading"
            limits={limits}
            texts={readings}
            onChange={setReadings}
            tried={tried}
          >
            {checked.over.length > 0 && (
              <Alert>
                <AlertDescription>
                  {t('warehouse.recheckOver')}
                </AlertDescription>
              </Alert>
            )}
          </ReadingFields>
          <Field>
            <FieldLabel htmlFor="recheck-notes">
              {t('warehouse.notes')}
            </FieldLabel>
            <Textarea
              id="recheck-notes"
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={extending.isLoading}>
              {extending.isLoading
                ? t('people.actions.working')
                : t('warehouse.saveRecheck')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ReceiptQr({ receipt: r }: { receipt: ReceiptDetailDto }) {
  const { t } = useTranslation();
  const { url, error } = useApiFile(`/api/verify/receipts/${r.id}/qr.svg`);
  const [printing, setPrinting] = useState(false);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('warehouse.qrTitle')}</CardTitle>
        <CardDescription>{t('warehouse.qrText')}</CardDescription>
      </CardHeader>
      <CardContent className="grid justify-items-center gap-3">
        {url ? (
          <img
            src={url}
            alt={t('warehouse.qrAlt')}
            className="size-48 rounded-lg border bg-white p-2"
          />
        ) : error ? (
          <Alert variant="destructive">
            <AlertDescription>{t('warehouse.qrFailed')}</AlertDescription>
          </Alert>
        ) : (
          <div className="size-48 animate-pulse rounded-lg bg-muted" />
        )}
        <a
          href={`/verify/receipt/${r.id}`}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: 'ghost', className: 'w-full' })}
        >
          <ExternalLink /> {t('warehouse.openCheck')}
        </a>
        <Button
          className="w-full"
          disabled={!url}
          onClick={() => setPrinting(true)}
        >
          <Printer /> {t('warehouse.printReceipt')}
        </Button>
      </CardContent>
      {printing && url && (
        <ReceiptPrint receipt={r} qr={url} onDone={() => setPrinting(false)} />
      )}
    </Card>
  );
}
