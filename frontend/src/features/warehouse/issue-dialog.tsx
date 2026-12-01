import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import { useCatalogGetQuery } from '@/api/generated/catalog';
import {
  type PersonRefDto,
  useLazyWarehouseDepositorQuery,
  useWarehouseIssueMutation,
  useWarehouseListSitesQuery,
} from '@/api/generated/warehouse';
import { FormError } from '@/app/auth/form-error';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { SearchSelect } from '@/components/ui/combobox';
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
import { todayBd } from '@/lib/format';
import { dayAfter, moisture, wholeNumber } from './receipt-utils';
import { useUnit } from '@/i18n/use-unit';

/** Default storage term offered: about six months. */
const DEFAULT_TERM_DAYS = 180;
const MAX_QUANTITY = 1_000_000_000_000;

/**
 * An operator records goods coming in at their site and issues the
 * receipt to the seller who brought them, found by the phone number they
 * give at the counter. Only produce that can be stored (not fresh
 * produce) takes receipts.
 */
export function IssueDialog({ onClose }: { onClose: () => void }) {
  const unitWord = useUnit();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const bengali = i18n.resolvedLanguage === 'bn';
  // Fresh each time it opens: the site may have closed meanwhile.
  const sites = useWarehouseListSitesQuery(
    {},
    { refetchOnMountOrArgChange: true },
  );
  const catalog = useCatalogGetQuery({}).data?.data;
  const [lookUp, lookingUp] = useLazyWarehouseDepositorQuery();
  const [issue, issuing] = useWarehouseIssueMutation();
  const today = todayBd();
  const [phone, setPhone] = useState('');
  const [seller, setSeller] = useState<PersonRefDto | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [produceCode, setProduceCode] = useState<string | null>(null);
  const [quantity, setQuantity] = useState('');
  const [bags, setBags] = useState('');
  const [moist, setMoist] = useState('');
  const [bay, setBay] = useState('');
  const [intakeDate, setIntakeDate] = useState(today);
  const [expiresOn, setExpiresOn] = useState(
    dayAfter(DEFAULT_TERM_DAYS, today),
  );
  const [notes, setNotes] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const site = sites.data?.data[0];
  const storable = useMemo(
    () =>
      (catalog?.produceTypes ?? []).filter(
        (p) => p.active && p.category !== 'perishable',
      ),
    [catalog],
  );
  const options = storable.map((p) => ({
    value: p.code,
    label: bengali ? p.nameBn : p.name,
  }));
  const produce = storable.find((p) => p.code === produceCode);
  const produceUnit = catalog?.units.find((u) => u.code === produce?.unitCode);
  const qty = wholeNumber(quantity);
  const bagCount = wholeNumber(bags);
  const moistureValue = moisture(moist);
  const missing = {
    seller: !seller,
    produce: !produce,
    quantity:
      qty === null || Number.isNaN(qty) || qty < 1 || qty > MAX_QUANTITY,
    bags: bagCount !== null && (Number.isNaN(bagCount) || bagCount < 1),
    moisture: moistureValue === undefined,
    intakeDate: !intakeDate || intakeDate > today,
    expiresOn: !expiresOn || expiresOn <= today || expiresOn < intakeDate,
  };
  const show = (k: keyof typeof missing) => tried && missing[k];

  async function find() {
    setNotFound(false);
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
          sellerId: seller!.id,
          produceCode: produceCode!,
          quantity: qty!,
          intakeDate,
          expiresOn,
          ...(bagCount ? { bagCount } : {}),
          ...(moistureValue ? { moisturePercent: moistureValue } : {}),
          ...(bay.trim() ? { storageBay: bay.trim() } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
      }).unwrap();
      toast.success(t('warehouse.issued'));
      onClose();
      void navigate({
        to: '/warehouse/receipts/$receiptId',
        params: { receiptId: res.data.id },
      });
    } catch (err) {
      setError(toApiError(err as never));
    }
  }

  const unit = produceUnit
    ? unitWord(produceUnit.symbol, produceUnit.symbolBn)
    : '';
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
          <Field data-invalid={show('produce') || undefined}>
            <FieldLabel htmlFor="receipt-produce">
              {t('warehouse.produce')}
            </FieldLabel>
            <SearchSelect
              id="receipt-produce"
              options={options}
              value={produceCode}
              onValueChange={setProduceCode}
              placeholder={t('warehouse.chooseProduce')}
              emptyText={t('catalog.noMatch')}
              invalid={show('produce')}
            />
            {show('produce') && (
              <FieldError>{t('warehouse.required.produce')}</FieldError>
            )}
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field data-invalid={show('quantity') || undefined}>
              <FieldLabel htmlFor="receipt-quantity">
                {t('warehouse.quantity')}
                {unit && ` (${unit})`}
              </FieldLabel>
              <Input
                id="receipt-quantity"
                inputMode="numeric"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                aria-invalid={show('quantity') || undefined}
              />
              {show('quantity') && (
                <FieldError>{t('warehouse.required.quantity')}</FieldError>
              )}
            </Field>
            <Field data-invalid={show('bags') || undefined}>
              <FieldLabel htmlFor="receipt-bags">
                {t('warehouse.bags')}
              </FieldLabel>
              <Input
                id="receipt-bags"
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
            <Field data-invalid={show('moisture') || undefined}>
              <FieldLabel htmlFor="receipt-moisture">
                {t('warehouse.moisture')}
              </FieldLabel>
              <Input
                id="receipt-moisture"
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
            <Field data-invalid={show('intakeDate') || undefined}>
              <FieldLabel htmlFor="receipt-intake">
                {t('warehouse.intakeDate')}
              </FieldLabel>
              <Input
                id="receipt-intake"
                type="date"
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
                : t('warehouse.issue')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
