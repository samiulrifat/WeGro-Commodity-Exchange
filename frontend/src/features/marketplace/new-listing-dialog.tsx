import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import { useCatalogGetQuery } from '@/api/generated/catalog';
import type { District } from '@/api/generated/codes';
import {
  useTradeListExternalMutation,
  useTradeListReceiptMutation,
} from '@/api/generated/marketplace';
import { useWarehouseListQuery } from '@/api/generated/warehouse';
import { FormError } from '@/app/auth/form-error';
import { PhotoPicker } from '@/components/photo-picker';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { usePhotoPicks } from '@/lib/use-photo-picks';
import { useDistrictOptions } from '@/features/people/use-district-options';
import { typedTaka } from '@/lib/money';
import { receiptNumber } from '@/features/warehouse/receipt-utils';
import { useFormat } from '@/i18n/use-format';
import {
  MAX_PHOTOS,
  produceName,
  validQuantity,
  wholeNumber,
} from './market-utils';
import { useUnit } from '@/i18n/use-unit';

/**
 * An outside seller lists their own produce: a catalog crop, how much in
 * its unit, the price per unit, where it is, a few words and one to three
 * photos. An admin approves it before buyers see it.
 */
export function SellerListingDialog({
  onClose,
  initial,
}: {
  onClose: () => void;
  /** Filled in to start with: answering a buyer's request. */
  initial?: { produce: string; quantity: number };
}) {
  const unitWord = useUnit();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const bengali = i18n.resolvedLanguage === 'bn';
  const catalog = useCatalogGetQuery({});
  const districts = useDistrictOptions();
  const [list, listing] = useTradeListExternalMutation();
  const [produce, setProduce] = useState<string | null>(
    initial?.produce ?? null,
  );
  const [quantity, setQuantity] = useState(
    initial ? String(initial.quantity) : '',
  );
  const [price, setPrice] = useState('');
  const [district, setDistrict] = useState<District | null>(null);
  const [description, setDescription] = useState('');
  const picks = usePhotoPicks(MAX_PHOTOS);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const options = useMemo(
    () =>
      (catalog.data?.data.produceTypes ?? [])
        .filter((p) => p.active)
        .map((p) => ({ value: p.code, label: bengali ? p.nameBn : p.name })),
    [catalog.data, bengali],
  );
  const type = catalog.data?.data.produceTypes.find((p) => p.code === produce);
  const unitEntry = catalog.data?.data.units.find(
    (u) => u.code === type?.unitCode,
  );
  const unit = unitEntry ? unitWord(unitEntry.symbol, unitEntry.symbolBn) : '';
  const qty = wholeNumber(quantity);
  const unitPrice = typedTaka(price);
  const { uploading } = picks;
  const missing = {
    produce: !produce,
    quantity: !validQuantity(qty),
    price: !unitPrice || unitPrice === '0',
    district: !district,
    photos: picks.ids.length === 0,
  };
  const show = (k: keyof typeof missing) => tried && missing[k];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (uploading || Object.values(missing).some(Boolean)) return;
    setError(null);
    try {
      const res = await list({
        listExternalDto: {
          produceCode: produce!,
          quantity: qty!,
          askingUnitPrice: unitPrice!,
          districtCode: district!,
          ...(description.trim() ? { description: description.trim() } : {}),
          photoIds: picks.ids,
        },
      }).unwrap();
      toast.success(t('market.listedExternal'));
      onClose();
      void navigate({
        to: '/marketplace/listings/$listingId',
        params: { listingId: String(res.data.id) },
      });
    } catch (err) {
      setError(toApiError(err as never));
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('market.newListing')}</DialogTitle>
          <DialogDescription>{t('market.newExternalText')}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <Field data-invalid={show('produce') || undefined}>
            <FieldLabel htmlFor="listing-produce">
              {t('market.produce')}
            </FieldLabel>
            <SearchSelect
              id="listing-produce"
              options={options}
              value={produce}
              onValueChange={setProduce}
              placeholder={t('market.chooseProduce')}
              emptyText={t('market.noProduce')}
              invalid={show('produce')}
            />
            {show('produce') && (
              <FieldError>{t('market.required.produce')}</FieldError>
            )}
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field data-invalid={show('quantity') || undefined}>
              <FieldLabel htmlFor="listing-quantity">
                {t('market.quantity')}
                {unit && ` (${unit})`}
              </FieldLabel>
              <Input
                id="listing-quantity"
                inputMode="numeric"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                aria-invalid={show('quantity') || undefined}
              />
              {show('quantity') && (
                <FieldError>{t('market.required.quantity')}</FieldError>
              )}
            </Field>
            <Field data-invalid={show('price') || undefined}>
              <FieldLabel htmlFor="listing-price">
                {t('market.askingPrice')}
              </FieldLabel>
              <Input
                id="listing-price"
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                aria-invalid={show('price') || undefined}
              />
              {show('price') ? (
                <FieldError>{t('market.required.price')}</FieldError>
              ) : (
                <FieldDescription>{t('market.priceHint')}</FieldDescription>
              )}
            </Field>
          </div>
          <Field data-invalid={show('district') || undefined}>
            <FieldLabel htmlFor="listing-district">
              {t('market.district')}
            </FieldLabel>
            <Select
              items={districts}
              value={district}
              onValueChange={(v) => setDistrict((v as District | null) ?? null)}
            >
              <SelectTrigger
                id="listing-district"
                className="w-full"
                aria-invalid={show('district') || undefined}
              >
                <SelectValue placeholder={t('person.chooseDistrict')} />
              </SelectTrigger>
              <SelectContent>
                {districts.map((d) => (
                  <SelectItem key={d.value} value={d.value}>
                    {d.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {show('district') ? (
              <FieldError>{t('market.required.district')}</FieldError>
            ) : (
              <FieldDescription>{t('market.districtHint')}</FieldDescription>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor="listing-description">
              {t('market.description')}
            </FieldLabel>
            <Textarea
              id="listing-description"
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <FieldDescription>
              {t('market.descriptionHint')} {t('market.noContactHint')}
            </FieldDescription>
          </Field>
          <Field data-invalid={show('photos') || undefined}>
            <FieldLabel>{t('market.photos')}</FieldLabel>
            <PhotoPicker picks={picks} invalid={show('photos')} />
            {show('photos') ? (
              <FieldError>{t('market.required.photos')}</FieldError>
            ) : (
              <FieldDescription>
                {t('market.photosHint', { count: MAX_PHOTOS })}
              </FieldDescription>
            )}
          </Field>
          <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
            {t('market.sellerFeeNote')}
          </p>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={listing.isLoading || uploading}>
              {listing.isLoading || uploading
                ? t('people.actions.working')
                : t('market.sendForApproval')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A farmer's field officer lists the farmer's warehouse receipt for sale:
 * the whole of it, at an asking price per unit. Live at once; WeGro's
 * admins decide the offers.
 */
export function NewListingDialog({ onClose }: { onClose: () => void }) {
  const unitWord = useUnit();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const fmt = useFormat();
  const bengali = i18n.resolvedLanguage === 'bn';
  const receipts = useWarehouseListQuery(
    { status: 'issued', limit: 100 },
    { refetchOnMountOrArgChange: true },
  );
  const [listReceipt, listing] = useTradeListReceiptMutation();
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [price, setPrice] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  // The officer's own farmers' receipts, still valid.
  const held = useMemo(
    () =>
      (receipts.data?.data ?? []).filter(
        (r) => r.owner.kind === 'farmer' && !r.expired,
      ),
    [receipts.data],
  );
  const receipt = held.find((r) => r.id === receiptId);
  const unitPrice = typedTaka(price);
  const missing = {
    receipt: !receipt,
    price: !unitPrice || unitPrice === '0',
  };
  const show = (k: keyof typeof missing) => tried && missing[k];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.values(missing).some(Boolean)) return;
    setError(null);
    try {
      const res = await listReceipt({
        listReceiptDto: {
          receiptId: receiptId!,
          askingUnitPrice: unitPrice!,
        },
      }).unwrap();
      toast.success(t('market.listed'));
      onClose();
      void navigate({
        to: '/marketplace/listings/$listingId',
        params: { listingId: String(res.data.id) },
      });
    } catch (err) {
      setError(toApiError(err as never));
    }
  }

  const chosen = receipt?.produce;
  const unit = chosen ? unitWord(chosen.unit, chosen.unitBn) : '';
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('market.newListing')}</DialogTitle>
          <DialogDescription>{t('market.newListingText')}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <Field data-invalid={show('receipt') || undefined}>
            <FieldLabel htmlFor="listing-receipt">
              {t('market.receipt')}
            </FieldLabel>
            <SearchSelect
              id="listing-receipt"
              options={held.map((r) => ({
                value: r.id,
                label: `${receiptNumber(r.id)} · ${produceName(r.produce, bengali)} · ${fmt.number(r.quantity)} ${unitWord(r.produce.unit, r.produce.unitBn)} · ${r.owner.name}`,
              }))}
              value={receiptId}
              onValueChange={setReceiptId}
              placeholder={t('market.chooseReceipt')}
              emptyText={t('market.noReceipts')}
              invalid={show('receipt')}
            />
            {show('receipt') ? (
              <FieldError>{t('market.required.receipt')}</FieldError>
            ) : (
              <FieldDescription>
                {receipt ? receipt.site.name : t('market.receiptHint')}
              </FieldDescription>
            )}
          </Field>
          <Field data-invalid={show('price') || undefined}>
            <FieldLabel htmlFor="listing-price">
              {t('market.askingPrice')}
              {unit && ` (${t('market.perUnitOf', { unit })})`}
            </FieldLabel>
            <Input
              id="listing-price"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              aria-invalid={show('price') || undefined}
            />
            {show('price') ? (
              <FieldError>{t('market.required.price')}</FieldError>
            ) : (
              <FieldDescription>{t('market.priceHint')}</FieldDescription>
            )}
          </Field>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={listing.isLoading}>
              {listing.isLoading
                ? t('people.actions.working')
                : t('market.list')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
