import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import { type OrderBookDto, type OrderSide } from '@/api/generated/orders';
import { useWarehouseListQuery } from '@/api/generated/warehouse';
import { FormError } from '@/app/auth/form-error';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useFormat } from '@/i18n/use-format';
import { todayBd } from '@/lib/format';
import { toPoisha, typedTaka } from '@/lib/money';
import { useOrdersPlaceAskMutation, useOrdersPlaceBidMutation } from './api';
import {
  MAX_DAYS,
  MIN_BID_KG,
  addDays,
  useKg,
  useNamed,
  usePer,
  wholeUnits,
} from './exchange-utils';

/**
 * A buy or sell order on one product's book. A bid names the kilograms and
 * the price (any kg: each fill is whole units of the seller's receipt, never
 * more than asked), and holds no money: the buyer pays WeGro for each trade;
 * an ask sells whole units of a receipt the trader holds, with the least it
 * will trade at once.
 * Each field is checked here first; the ledger has the last word.
 */
export function OrderDialog({
  side,
  book,
  receipt,
  onClose,
}: {
  side: OrderSide;
  book: OrderBookDto;
  /**
   * The receipt to sell from, already chosen: a lender's own crop, sold
   * from its receipt page.
   */
  receipt?: { id: string; unitKg: number; label: string };
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const kg = useKg();
  const per = usePer();
  const navigate = useNavigate();
  const today = todayBd();
  const last = addDays(today, MAX_DAYS);
  const [quantity, setQuantity] = useState('');
  const [minimum, setMinimum] = useState(receipt ? String(receipt.unitKg) : '');
  const [price, setPrice] = useState('');
  const [endsOn, setEndsOn] = useState(today);
  const [receiptId, setReceiptId] = useState(receipt?.id ?? '');
  // The picked receipt's unit size: an ask sells whole units of it.
  const [unitKg, setUnitKg] = useState<number | null>(receipt?.unitKg ?? null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [placeBid] = useOrdersPlaceBidMutation();
  const [placeAsk] = useOrdersPlaceAskMutation();
  const code = book.product.code;

  const qty =
    side === 'bid'
      ? wholeUnits(quantity, 1, MIN_BID_KG)
      : unitKg
        ? wholeUnits(quantity, unitKg)
        : null;
  const min = unitKg ? wholeUnits(minimum, unitKg) : null;
  const typed = typedTaka(price);
  const inLimit =
    typed !== null &&
    toPoisha(typed) > 0n &&
    (!book.low || toPoisha(typed) >= toPoisha(book.low)) &&
    (!book.high || toPoisha(typed) <= toPoisha(book.high));
  // A sell order's kilograms are checked once its receipt, and so its unit,
  // is chosen.
  const sizing = side === 'bid' || unitKg !== null;
  const problems = {
    quantity: sizing && qty === null,
    minimum:
      side === 'ask' && sizing && (min === null || (qty !== null && min > qty)),
    price: !inLimit,
    endsOn:
      !/^\d{4}-\d{2}-\d{2}$/.test(endsOn) || endsOn < today || endsOn > last,
    receipt: side === 'ask' && !receiptId,
  };
  const show = (k: keyof typeof problems) => tried && problems[k];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    setError(null);
    setBusy(true);
    try {
      const terms = { quantity: qty!, price: typed!, endsOn };
      const placed =
        side === 'bid'
          ? await placeBid({
              placeBidDto: { ...terms, productCode: code },
            }).unwrap()
          : await placeAsk({
              placeAskDto: { ...terms, receiptId, minQuantity: min! },
            }).unwrap();
      toast.success(t(`exchange.placedToast.${placed.data.status}`));
      onClose();
      void navigate({
        to: '/exchange/orders/$orderId',
        params: { orderId: placed.data.id },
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
          <DialogTitle>
            {t(`exchange.place.${side}`, { product: named(book.product) })}
          </DialogTitle>
          <DialogDescription>
            {t(`exchange.placeText.${side}`)}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          {side === 'ask' && receipt && (
            <Field>
              <FieldLabel>{t('exchange.receipt')}</FieldLabel>
              <FieldDescription translate="no">
                {receipt.label}
              </FieldDescription>
            </Field>
          )}
          {side === 'ask' && !receipt && (
            <ReceiptPicker
              code={code}
              value={receiptId}
              invalid={show('receipt')}
              onPick={(id, unit) => {
                setReceiptId(id);
                setUnitKg(unit);
                // The least at once starts at one unit of it.
                setMinimum(String(unit));
              }}
            />
          )}
          <Field data-invalid={show('quantity') || undefined}>
            <FieldLabel htmlFor="order-quantity">
              {t('exchange.quantity')}
            </FieldLabel>
            <Input
              id="order-quantity"
              inputMode="numeric"
              value={quantity}
              aria-invalid={show('quantity') || undefined}
              onChange={(e) => setQuantity(e.target.value)}
            />
            {side === 'bid' ? (
              show('quantity') ? (
                <FieldError>
                  {t('exchange.bidRule', { kg: MIN_BID_KG })}
                </FieldError>
              ) : (
                <FieldDescription>
                  {t('exchange.bidHint', { kg: MIN_BID_KG })}
                </FieldDescription>
              )
            ) : unitKg ? (
              show('quantity') ? (
                <FieldError>
                  {t('exchange.unitRule', { kg: unitKg })}
                </FieldError>
              ) : (
                <FieldDescription>
                  {t('exchange.unitRule', { kg: unitKg })}
                </FieldDescription>
              )
            ) : (
              <FieldDescription>
                {t('exchange.pickReceiptFirst')}
              </FieldDescription>
            )}
          </Field>
          {side === 'ask' && (
            <Field data-invalid={show('minimum') || undefined}>
              <FieldLabel htmlFor="order-minimum">
                {t('exchange.minimum')}
              </FieldLabel>
              <Input
                id="order-minimum"
                inputMode="numeric"
                value={minimum}
                aria-invalid={show('minimum') || undefined}
                onChange={(e) => setMinimum(e.target.value)}
              />
              {show('minimum') ? (
                <FieldError>
                  {t('exchange.minimumRule', { kg: unitKg })}
                </FieldError>
              ) : (
                unitKg && (
                  <FieldDescription>
                    {t('exchange.minimumHint', { kg: unitKg })}
                  </FieldDescription>
                )
              )}
            </Field>
          )}
          <Field data-invalid={show('price') || undefined}>
            <FieldLabel htmlFor="order-price">
              {t('exchange.pricePer', {
                unit: per(book),
              })}
            </FieldLabel>
            <Input
              id="order-price"
              inputMode="decimal"
              value={price}
              aria-invalid={show('price') || undefined}
              onChange={(e) => setPrice(e.target.value)}
              className="text-lg font-bold"
            />
            {book.low && book.high && (
              <FieldDescription>
                {t('exchange.limitHint', {
                  low: fmt.taka(book.low),
                  high: fmt.taka(book.high),
                  tick: fmt.taka(book.tick),
                })}
              </FieldDescription>
            )}
            {show('price') && (
              <FieldError>{t('exchange.priceRule')}</FieldError>
            )}
          </Field>
          <Field data-invalid={show('endsOn') || undefined}>
            <FieldLabel htmlFor="order-ends">{t('exchange.endsOn')}</FieldLabel>
            <Input
              id="order-ends"
              type="date"
              min={today}
              max={last}
              value={endsOn}
              aria-invalid={show('endsOn') || undefined}
              onChange={(e) => setEndsOn(e.target.value)}
            />
            {show('endsOn') ? (
              <FieldError>
                {t('exchange.endsRule', { days: MAX_DAYS })}
              </FieldError>
            ) : (
              <FieldDescription>{t('exchange.endsHint')}</FieldDescription>
            )}
          </Field>
          {qty !== null && (
            <p className="text-sm text-muted-foreground">
              {t(`exchange.summary.${side}`, {
                kg: kg(qty),
                product: named(book.product),
              })}
            </p>
          )}
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('exchange.back')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t(`exchange.confirm.${side}`)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The trader's receipts of this product that can still be sold. */
function ReceiptPicker({
  code,
  value,
  invalid,
  onPick,
}: {
  code: string;
  value: string;
  invalid: boolean;
  onPick: (id: string, unitKg: number) => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const kg = useKg();
  // Only crop its holder put up for sale can be sold.
  const query = useWarehouseListQuery({
    status: 'issued',
    purpose: 'for_sale',
    limit: 100,
  });
  const items = (query.data?.data ?? [])
    .filter((r) => r.product?.code === code && !r.expired)
    .map((r) => ({
      value: r.id,
      label: t('exchange.receiptOption', {
        id: `${r.id.slice(0, 10)}…`,
        kg: kg(r.quantity),
        unit: kg(r.unitKg),
        ends: fmt.date(r.expiresOn),
      }),
      unitKg: r.unitKg,
    }));
  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor="order-receipt">{t('exchange.receipt')}</FieldLabel>
      {query.isLoading ? (
        <FieldDescription>{t('states.loading')}</FieldDescription>
      ) : items.length === 0 ? (
        <FieldDescription>{t('exchange.noReceipt')}</FieldDescription>
      ) : (
        <Select
          items={items}
          value={value}
          onValueChange={(v) => {
            const picked = items.find((x) => x.value === v);
            if (picked) onPick(picked.value, picked.unitKg);
          }}
        >
          <SelectTrigger
            id="order-receipt"
            aria-invalid={invalid || undefined}
            className="w-full"
          >
            <SelectValue placeholder={t('exchange.pickReceipt')} />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {invalid && <FieldError>{t('exchange.receiptRule')}</FieldError>}
    </Field>
  );
}
