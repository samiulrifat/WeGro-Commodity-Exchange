import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import { useCatalogGetQuery } from '@/api/generated/catalog';
import type { QualityMeasure } from '@/api/generated/codes';
import { useProductsListQuery } from '@/api/generated/products';
import {
  type PersonRefDto,
  useLazyWarehouseDepositorQuery,
  useQualityChecksIssueMutation,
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
import { useProductWords } from '@/features/products/use-product-words';
import { useUnit } from '@/i18n/use-unit';
import { ReadingFields } from './readings';
import {
  dayAfter,
  meetsLimits,
  MAX_UNIT_KG,
  MIN_UNIT_KG,
  readingsOf,
  UNITS_PER_LOT,
  wholeNumber,
} from './receipt-utils';

const MAX_QUANTITY = 1_000_000_000_000;
/** A QC is good for a week from the day the crop was checked. */
export const QC_VALID_DAYS = 7;

/**
 * An inspector checks crop a seller brings to one of the sites they cover:
 * the standard product it is, a reading for each of the product's quality
 * limits, and its weight. The QC goes on the ledger at once; the seller
 * then shows it to the site's operator, who takes the crop in.
 */
export function QcDialog({ onClose }: { onClose: () => void }) {
  const unitWord = useUnit();
  const { t } = useTranslation();
  const navigate = useNavigate();
  // Fresh each time it opens: a site may have closed meanwhile.
  const sites = useWarehouseListSitesQuery(
    {},
    { refetchOnMountOrArgChange: true },
  );
  const catalog = useCatalogGetQuery({}).data?.data;
  const words = useProductWords();
  const [lookUp, lookingUp] = useLazyWarehouseDepositorQuery();
  const [issue, issuing] = useQualityChecksIssueMutation();
  const today = todayBd();
  const [siteId, setSiteId] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [seller, setSeller] = useState<PersonRefDto | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [productCode, setProductCode] = useState<string | null>(null);
  const [readings, setReadings] = useState<
    Partial<Record<QualityMeasure, string>>
  >({});
  const [quantity, setQuantity] = useState('');
  const [unitText, setUnitText] = useState('');
  const [bags, setBags] = useState('');
  const [checkedOn, setCheckedOn] = useState(today);
  const [notes, setNotes] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const open = (sites.data?.data ?? []).filter((s) => !s.closed);
  // One site covered: that one; else the one picked.
  const site = open.length === 1 ? open[0] : open.find((s) => s.id === siteId);
  const kept = useProductsListQuery(
    { siteId: site?.id, limit: 100 },
    { skip: !site },
  ).data?.data;
  const products = useMemo(() => kept ?? [], [kept]);
  const options = products.map((p) => ({
    value: p.code,
    label:
      p.status === 'paused'
        ? `${words.name(p)} (${t('products.status.paused')})`
        : words.name(p),
  }));
  const product = products.find((p) => p.code === productCode);
  const produce = catalog?.produceTypes.find(
    (c) => c.code === product?.produceCode,
  );
  const produceUnit = catalog?.units.find((u) => u.code === produce?.unitCode);
  const qty = wholeNumber(quantity);
  const unitKg = wholeNumber(unitText);
  const unitOk =
    unitKg !== null &&
    !Number.isNaN(unitKg) &&
    unitKg >= MIN_UNIT_KG &&
    unitKg <= MAX_UNIT_KG;
  const qtyOk =
    qty !== null && !Number.isNaN(qty) && qty >= 1 && qty <= MAX_QUANTITY;
  // Whole units of the inspector's size: none is ever part full.
  const units = qtyOk && unitOk && qty % unitKg === 0 ? qty / unitKg : null;
  const free = site ? site.lotCount * UNITS_PER_LOT - site.unitsUsed : null;
  const bagCount = wholeNumber(bags);
  const limits = product?.qualityLimits ?? [];
  const { read, over, ok: readingsOk, values } = readingsOf(limits, readings);
  // Other products here the crop meets, for crop over this one's limits.
  const fits = over.length
    ? products.filter(
        (p) =>
          p.code !== product?.code &&
          p.produceCode === product?.produceCode &&
          p.qualityLimits.length > 0 &&
          meetsLimits(p.qualityLimits, read),
      )
    : [];
  // Checked within the last week, so the QC is still good today.
  const earliest = dayAfter(1 - QC_VALID_DAYS, today);
  const missing = {
    site: !site,
    seller: !seller,
    produce: !product,
    readings: !readingsOk,
    unitKg: !unitOk,
    quantity: units === null,
    bags: bagCount !== null && (Number.isNaN(bagCount) || bagCount < 1),
    checkedOn: !checkedOn || checkedOn > today || checkedOn < earliest,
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
        issueQualityCheckDto: {
          siteId: site!.id,
          sellerId: seller!.id,
          productCode: product!.code,
          readings: values,
          quantity: qty!,
          unitKg: unitKg!,
          checkedOn,
          ...(bagCount ? { bagCount } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
      }).unwrap();
      toast.success(t('qc.issued'));
      onClose();
      void navigate({
        to: '/warehouse/quality-checks/$qcId',
        params: { qcId: res.data.id },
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
          <DialogTitle>{t('qc.new')}</DialogTitle>
          <DialogDescription>
            {open.length > 0 ? t('qc.newText') : t('qc.noSite')}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          {open.length > 1 && (
            <Field data-invalid={show('site') || undefined}>
              <FieldLabel htmlFor="qc-site">{t('qc.site')}</FieldLabel>
              <SearchSelect
                id="qc-site"
                options={open.map((s) => ({ value: s.id, label: s.name }))}
                value={siteId}
                onValueChange={(id) => {
                  setSiteId(id);
                  setProductCode(null);
                  setReadings({});
                }}
                placeholder={t('qc.chooseSite')}
                emptyText={t('qc.noSite')}
                invalid={show('site')}
              />
              {show('site') && <FieldError>{t('qc.required.site')}</FieldError>}
            </Field>
          )}
          {open.length === 1 && site && (
            <p className="text-sm">{t('qc.atSite', { site: site.name })}</p>
          )}
          <Field data-invalid={show('seller') || undefined}>
            <FieldLabel htmlFor="qc-seller-phone">
              {t('warehouse.sellerPhone')}
            </FieldLabel>
            <div className="flex gap-2">
              <Input
                id="qc-seller-phone"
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
                {t('qc.sellerFound', { name: seller.fullName })}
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
            <FieldLabel htmlFor="qc-product">
              {t('warehouse.product')}
            </FieldLabel>
            <SearchSelect
              id="qc-product"
              options={options}
              value={productCode}
              onValueChange={(code) => {
                setProductCode(code);
                setReadings({});
              }}
              placeholder={t('warehouse.chooseProduct')}
              emptyText={t('warehouse.noProductsHere')}
              invalid={show('produce')}
            />
            {show('produce') ? (
              <FieldError>{t('warehouse.required.product')}</FieldError>
            ) : (
              <FieldDescription>{t('warehouse.productHint')}</FieldDescription>
            )}
          </Field>
          <ReadingFields
            idPrefix="reading"
            limits={limits}
            texts={readings}
            onChange={setReadings}
            tried={tried}
          >
            {over.length > 0 && (
              <Alert>
                <AlertDescription>
                  {fits.length > 0
                    ? t('warehouse.meetsOther', {
                        products: fits.map((p) => words.name(p)).join(', '),
                      })
                    : t('warehouse.meetsNone')}
                </AlertDescription>
              </Alert>
            )}
          </ReadingFields>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field data-invalid={show('unitKg') || undefined}>
              <FieldLabel htmlFor="qc-unit">{t('qc.unitKg')}</FieldLabel>
              <Input
                id="qc-unit"
                inputMode="numeric"
                value={unitText}
                onChange={(e) => setUnitText(e.target.value)}
                aria-invalid={show('unitKg') || undefined}
              />
              {show('unitKg') ? (
                <FieldError>{t('qc.required.unitKg')}</FieldError>
              ) : (
                <FieldDescription>{t('qc.unitKgHint')}</FieldDescription>
              )}
            </Field>
            <Field data-invalid={show('quantity') || undefined}>
              <FieldLabel htmlFor="qc-quantity">
                {t('qc.weight')}
                {unit && ` (${unit})`}
              </FieldLabel>
              <Input
                id="qc-quantity"
                inputMode="numeric"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                aria-invalid={show('quantity') || undefined}
              />
              {show('quantity') ? (
                <FieldError>
                  {qtyOk && unitOk && qty >= unitKg
                    ? t('qc.required.weight', {
                        unit: unitKg,
                        down: qty - (qty % unitKg),
                      })
                    : t('qc.required.weightNoUnit')}
                </FieldError>
              ) : (
                <FieldDescription>{t('qc.weightHint')}</FieldDescription>
              )}
            </Field>
            <Field data-invalid={show('bags') || undefined}>
              <FieldLabel htmlFor="qc-bags">{t('warehouse.bags')}</FieldLabel>
              <Input
                id="qc-bags"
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
            <Field data-invalid={show('checkedOn') || undefined}>
              <FieldLabel htmlFor="qc-checked">{t('qc.checkedOn')}</FieldLabel>
              <Input
                id="qc-checked"
                type="date"
                min={earliest}
                max={today}
                value={checkedOn}
                onChange={(e) => setCheckedOn(e.target.value)}
                aria-invalid={show('checkedOn') || undefined}
              />
              {show('checkedOn') ? (
                <FieldError>{t('qc.required.checkedOn')}</FieldError>
              ) : (
                <FieldDescription>{t('qc.checkedOnHint')}</FieldDescription>
              )}
            </Field>
          </div>
          {units !== null && site && free !== null && (
            <Alert polite>
              <AlertDescription>
                {t('qc.units', { units, unit: unitKg })}{' '}
                {units > free
                  ? t('qc.noRoom', { site: site.name, free })
                  : t('qc.room', { site: site.name, free })}
              </AlertDescription>
            </Alert>
          )}
          <Field>
            <FieldLabel htmlFor="qc-notes">{t('warehouse.notes')}</FieldLabel>
            <Textarea
              id="qc-notes"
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
              disabled={issuing.isLoading || open.length === 0}
            >
              {issuing.isLoading ? t('people.actions.working') : t('qc.issue')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
