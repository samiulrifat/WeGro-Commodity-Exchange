import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import { useCashBalanceQuery } from '@/api/generated/cash';
import {
  type OrderBookDto,
  type OrderSide,
  useOrdersBidCostQuery,
} from '@/api/generated/orders';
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
import { useUnit } from '@/i18n/use-unit';
import { todayBd } from '@/lib/format';
import { toPoisha, typedTaka } from '@/lib/money';
import { useOrdersPlaceAskMutation, useOrdersPlaceBidMutation } from './api';
import {
  MAX_DAYS,
  UNIT_KG,
  addDays,
  useKg,
  useNamed,
  wholeUnits,
} from './exchange-utils';

/**
 * A buy or sell order on one product's book. A bid names the kilograms and
 * the price, and holds their cost and fee from the balance; an ask sells
 * from a receipt the trader holds, with the least it will trade at once.
 * Each field is checked here first; the ledger has the last word.
 */
export function OrderDialog({
  side,
  book,
  onClose,
}: {
  side: OrderSide;
  book: OrderBookDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const kg = useKg();
  const unit = useUnit();
  const navigate = useNavigate();
  const today = todayBd();
  const last = addDays(today, MAX_DAYS);
  const [quantity, setQuantity] = useState('');
  const [minimum, setMinimum] = useState(String(UNIT_KG));
  const [price, setPrice] = useState('');
  const [endsOn, setEndsOn] = useState(today);
  const [receiptId, setReceiptId] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [placeBid] = useOrdersPlaceBidMutation();
  const [placeAsk] = useOrdersPlaceAskMutation();
  const code = book.product.code;

  const qty = wholeUnits(quantity);
  const min = wholeUnits(minimum);
  const typed = typedTaka(price);
  const inLimit =
    typed !== null &&
    toPoisha(typed) > 0n &&
    (!book.low || toPoisha(typed) >= toPoisha(book.low)) &&
    (!book.high || toPoisha(typed) <= toPoisha(book.high));
  const problems = {
    quantity: qty === null,
    minimum: side === 'ask' && (min === null || (qty !== null && min > qty)),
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
          {side === 'ask' && (
            <ReceiptPicker
              code={code}
              value={receiptId}
              invalid={show('receipt')}
              onPick={setReceiptId}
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
            {show('quantity') ? (
              <FieldError>{t('exchange.unitRule', { kg: UNIT_KG })}</FieldError>
            ) : (
              <FieldDescription>
                {t('exchange.unitRule', { kg: UNIT_KG })}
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
                <FieldError>{t('exchange.minimumRule')}</FieldError>
              ) : (
                <FieldDescription>{t('exchange.minimumHint')}</FieldDescription>
              )}
            </Field>
          )}
          <Field data-invalid={show('price') || undefined}>
            <FieldLabel htmlFor="order-price">
              {t('exchange.pricePer', {
                unit: `${book.priceUnitSize > 1 ? `${fmt.number(book.priceUnitSize)} ` : ''}${unit(book.priceUnit)}`,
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
          {side === 'bid' && qty !== null && inLimit && (
            <BidCost code={code} quantity={qty} price={typed!} />
          )}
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

/** What a bid will hold from the balance, as the ledger reckons it. */
function BidCost({
  code,
  quantity,
  price,
}: {
  code: string;
  quantity: number;
  price: string;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const cost = useOrdersBidCostQuery({ productCode: code, quantity, price });
  const balance = useCashBalanceQuery();
  const c = cost.data?.data;
  const available = balance.data?.data.available;
  if (!c) return null;
  const short =
    available !== undefined && toPoisha(c.locked) > toPoisha(available);
  return (
    <div className="grid gap-1 rounded-xl bg-muted p-3 text-sm">
      <p>
        {t('exchange.cost', {
          total: fmt.taka(c.total),
          fee: fmt.taka(c.fee),
          locked: fmt.taka(c.locked),
        })}
      </p>
      {available !== undefined && (
        <p className={short ? 'font-semibold text-danger' : undefined}>
          {t(short ? 'exchange.short' : 'exchange.available', {
            available: fmt.taka(available),
          })}
        </p>
      )}
    </div>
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
  onPick: (id: string) => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const kg = useKg();
  const query = useWarehouseListQuery({ status: 'issued', limit: 100 });
  const items = (query.data?.data ?? [])
    .filter((r) => r.product?.code === code && !r.expired)
    .map((r) => ({
      value: r.id,
      label: t('exchange.receiptOption', {
        id: `${r.id.slice(0, 10)}…`,
        kg: kg(r.quantity),
        ends: fmt.date(r.expiresOn),
      }),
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
          onValueChange={(v) => onPick(String(v ?? ''))}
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
