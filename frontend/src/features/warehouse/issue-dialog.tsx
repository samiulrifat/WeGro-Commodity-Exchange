import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type PersonRefDto,
  type QualityCheckDto,
  useLazyWarehouseDepositorQuery,
  useQualityChecksListQuery,
  useWarehouseIssueMutation,
  useWarehouseListSitesQuery,
} from '@/api/generated/warehouse';
import { FormError } from '@/app/auth/form-error';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { useFormat } from '@/i18n/use-format';
import { todayBd } from '@/lib/format';
import { qcNumber } from './qc-utils';
import { dayAfter } from './receipt-utils';

/** Default storage term offered: about six months. */
const DEFAULT_TERM_DAYS = 180;

/**
 * An operator takes in crop a seller brings with its QC: they find the
 * seller by the phone number given at the counter, pick the QC the
 * inspector issued for this crop at their site, and set the storage term.
 * The product, readings and weight come from the QC; the receipt is issued
 * at once.
 */
export function IssueDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // Fresh each time it opens: the site may have closed meanwhile.
  const sites = useWarehouseListSitesQuery(
    {},
    { refetchOnMountOrArgChange: true },
  );
  const [lookUp, lookingUp] = useLazyWarehouseDepositorQuery();
  const [issue, issuing] = useWarehouseIssueMutation();
  const today = todayBd();
  const [phone, setPhone] = useState('');
  const [seller, setSeller] = useState<PersonRefDto | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [qcId, setQcId] = useState<string | null>(null);
  const [bay, setBay] = useState('');
  const [intakeDate, setIntakeDate] = useState(today);
  const [expiresOn, setExpiresOn] = useState(
    dayAfter(DEFAULT_TERM_DAYS, today),
  );
  const [notes, setNotes] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const site = sites.data?.data[0];
  // The seller's QCs at this site still waiting to be taken in.
  const checks = useQualityChecksListQuery(
    { siteId: site?.id, sellerId: seller?.id, status: 'issued', limit: 50 },
    { skip: !site || !seller, refetchOnMountOrArgChange: true },
  );
  const open = (checks.data?.data ?? []).filter((q) => !q.expired);
  const qc = open.find((q) => q.id === qcId);
  const missing = {
    seller: !seller,
    qc: !qc,
    intakeDate:
      !intakeDate ||
      intakeDate > today ||
      (qc !== undefined && intakeDate < qc.checkedOn),
    expiresOn: !expiresOn || expiresOn <= today || expiresOn < intakeDate,
  };
  const show = (k: keyof typeof missing) => tried && missing[k];

  async function find() {
    setNotFound(false);
    setQcId(null);
    try {
      const res = await lookUp({ phone: phone.trim() }).unwrap();
      setSeller(res.data);
    } catch {
      setSeller(null);
      setNotFound(true);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.values(missing).some(Boolean)) return;
    setError(null);
    try {
      const res = await issue({
        issueReceiptDto: {
          qualityCheckId: qc!.id,
          intakeDate,
          expiresOn,
          ...(bay.trim() ? { storageBay: bay.trim() } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
      }).unwrap();
      toast.success(t('warehouse.recorded'));
      onClose();
      void navigate({
        to: '/warehouse/receipts/$receiptId',
        params: { receiptId: res.data.id },
      });
    } catch (err) {
      setError(toApiError(err as never));
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('warehouse.issue')}</DialogTitle>
          <DialogDescription>
            {site
              ? t('warehouse.issueText', { site: site.name })
              : t('warehouse.noSite')}
          </DialogDescription>
        </DialogHeader>
        {site?.closed && (
          <Alert variant="destructive">
            <AlertDescription>
              {t('warehouse.siteClosedNoIntake')}
            </AlertDescription>
          </Alert>
        )}
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <Field data-invalid={show('seller') || undefined}>
            <FieldLabel htmlFor="receipt-seller-phone">
              {t('warehouse.sellerPhone')}
            </FieldLabel>
            <div className="flex gap-2">
              <Input
                id="receipt-seller-phone"
                inputMode="tel"
                autoComplete="off"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setSeller(null);
                  setNotFound(false);
                  setQcId(null);
                }}
                aria-invalid={show('seller') || undefined}
              />
              <Button
                type="button"
                variant="outline"
                disabled={lookingUp.isFetching || phone.trim() === ''}
                onClick={() => void find()}
              >
                {t('warehouse.findSeller')}
              </Button>
            </div>
            {seller ? (
              <FieldDescription>
                {t('warehouse.sellerFound', { name: seller.fullName })}
              </FieldDescription>
            ) : notFound ? (
              <FieldError>{t('warehouse.sellerNotFound')}</FieldError>
            ) : show('seller') ? (
              <FieldError>{t('warehouse.required.seller')}</FieldError>
            ) : (
              <FieldDescription>
                {t('warehouse.sellerPhoneHint')}
              </FieldDescription>
            )}
          </Field>
          {seller && (
            <fieldset
              className="grid gap-2"
              aria-invalid={show('qc') || undefined}
            >
              <legend className="mb-1 text-sm font-medium">
                {t('warehouse.qcToTakeIn')}
              </legend>
              {checks.isFetching ? null : open.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t('warehouse.noOpenQc')}
                </p>
              ) : (
                <RadioGroup
                  value={qcId}
                  onValueChange={(v) => setQcId(v as string)}
                  className="grid gap-2"
                >
                  {open.map((q) => (
                    <QcChoice key={q.id} qc={q} />
                  ))}
                </RadioGroup>
              )}
              {show('qc') && open.length > 0 && (
                <p className="text-sm text-destructive">
                  {t('warehouse.required.qc')}
                </p>
              )}
            </fieldset>
          )}
          <div className="grid gap-5 sm:grid-cols-2">
            <Field data-invalid={show('intakeDate') || undefined}>
              <FieldLabel htmlFor="receipt-intake">
                {t('warehouse.intakeDate')}
              </FieldLabel>
              <Input
                id="receipt-intake"
                type="date"
                min={qc?.checkedOn}
                max={today}
                value={intakeDate}
                onChange={(e) => setIntakeDate(e.target.value)}
                aria-invalid={show('intakeDate') || undefined}
              />
              {show('intakeDate') && (
                <FieldError>{t('warehouse.required.intakeDate')}</FieldError>
              )}
            </Field>
            <Field data-invalid={show('expiresOn') || undefined}>
              <FieldLabel htmlFor="receipt-expires">
                {t('warehouse.expiresOn')}
              </FieldLabel>
              <Input
                id="receipt-expires"
                type="date"
                min={dayAfter(1, today)}
                value={expiresOn}
                onChange={(e) => setExpiresOn(e.target.value)}
                aria-invalid={show('expiresOn') || undefined}
              />
              {show('expiresOn') ? (
                <FieldError>{t('warehouse.required.expiresOn')}</FieldError>
              ) : (
                <FieldDescription>
                  {t('warehouse.expiresHint')}
                </FieldDescription>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor="receipt-bay">
                {t('warehouse.bay')}
              </FieldLabel>
              <Input
                id="receipt-bay"
                maxLength={40}
                value={bay}
                onChange={(e) => setBay(e.target.value)}
              />
              <FieldDescription>{t('warehouse.optional')}</FieldDescription>
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="receipt-notes">
              {t('warehouse.notes')}
            </FieldLabel>
            <Textarea
              id="receipt-notes"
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
            <Button
              type="submit"
              disabled={issuing.isLoading || !site || site.closed}
            >
              {issuing.isLoading
                ? t('people.actions.working')
                : t('warehouse.record')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One of the seller's open QCs, to pick. */
function QcChoice({ qc: q }: { qc: QualityCheckDto }) {
  const { t, i18n } = useTranslation();
  const fmt = useFormat();
  const product =
    i18n.resolvedLanguage === 'bn'
      ? (q.product.nameBn ?? q.product.name)
      : q.product.name;
  const id = `receipt-qc-${q.id}`;
  return (
    <Field orientation="horizontal" className="rounded-lg border px-3 py-2">
      <RadioGroupItem id={id} value={q.id} className="mt-0.5" />
      <FieldLabel htmlFor={id} className="grid gap-0.5 font-normal">
        <span className="font-semibold">
          {qcNumber(q.id)} · {product} ·{' '}
          {t('warehouse.quantityOf', {
            quantity: fmt.number(q.quantity),
            unit: q.produce.unit,
          })}
        </span>
        <span className="text-muted-foreground">
          {t('qc.checkedBy', {
            name: q.inspector.name,
            date: fmt.date(q.checkedOn),
          })}{' '}
          · {t('qc.goodUntil', { date: fmt.date(q.validUntil) })}
        </span>
      </FieldLabel>
    </Field>
  );
}
