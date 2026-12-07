import { Link } from '@tanstack/react-router';
import { ArrowLeft, ShoppingCart, Store, Tag } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type BookLevelDto,
  type OrderBookDto,
  type OrderSide,
  useOrdersBookQuery,
  useOrdersSetOpeningPriceMutation,
} from '@/api/generated/orders';
import { FormError } from '@/app/auth/form-error';
import { actsAs, holdsRole } from '@/app/navigation';
import { PageHeader } from '@/components/page-header';
import { StatCard } from '@/components/stat-card';
import { ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useFormat } from '@/i18n/use-format';
import { toPoisha, typedTaka } from '@/lib/money';
import { useAppSelector } from '@/store/hooks';
import { useKg, useNamed, usePrice } from './exchange-utils';
import { OrderDialog } from './order-form';
import { Change } from '@/features/prices/change';
import { PriceHistory } from '@/features/prices/price-history';

/**
 * One product's order book: the best prices on each side with the
 * kilograms waiting at each (never who), today's price limit and the last
 * price. Buyers bid; holders of its receipts ask. An admin sets the opening
 * price until it first trades.
 */
export function BookPage({ code }: { code: string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const price = usePrice();
  const user = useAppSelector((s) => s.session.user!);
  const query = useOrdersBookQuery({ code });
  const [placing, setPlacing] = useState<OrderSide | null>(null);
  const [opening, setOpening] = useState(false);
  const back = (
    <Link
      to="/exchange"
      className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" />
      {t('nav.sub.markets')}
    </Link>
  );
  if (query.isLoading) return <LoadingState />;
  if (query.error || !query.data) {
    return (
      <div className="grid gap-6">
        {back}
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  }
  const b = query.data.data;
  const open = b.active && !!b.referencePrice;
  const each = (p: string) => price(p, b);
  const canBid = holdsRole(user, 'buyer');
  const canAsk = canBid || holdsRole(user, 'seller');
  return (
    <div className="grid gap-6">
      {back}
      <PageHeader
        title={named(b.product)}
        description={<span className="font-mono">{b.product.code}</span>}
        actions={
          <>
            {canBid && (
              <Button
                className="min-h-11"
                disabled={!open}
                onClick={() => setPlacing('bid')}
              >
                <ShoppingCart /> {t('exchange.buy')}
              </Button>
            )}
            {canAsk && (
              <Button
                variant="outline"
                className="min-h-11"
                disabled={!open}
                onClick={() => setPlacing('ask')}
              >
                <Store /> {t('exchange.sell')}
              </Button>
            )}
            {actsAs(user.role, 'admin') && !b.traded && (
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setOpening(true)}
              >
                <Tag /> {t('exchange.setOpening')}
              </Button>
            )}
          </>
        }
      />
      {!b.active ? (
        <p className="rounded-xl bg-muted p-3 text-sm">
          {t('exchange.pausedText')}
        </p>
      ) : (
        !b.referencePrice && (
          <p className="rounded-xl bg-warning-soft p-3 text-sm text-warning-on-soft">
            {t('exchange.noOpening')}
          </p>
        )
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard
          value={
            <span className="grid justify-items-center gap-1">
              {b.traded && b.lastPrice
                ? each(b.lastPrice)
                : b.referencePrice
                  ? each(b.referencePrice)
                  : '—'}
              {b.traded && <Change day={b.day} className="text-sm" />}
            </span>
          }
          label={
            b.traded ? t('exchange.lastPrice') : t('exchange.openingPrice')
          }
          tone="total"
        />
        <StatCard
          value={
            b.low && b.high ? `${fmt.taka(b.low)} – ${fmt.taka(b.high)}` : '—'
          }
          label={t('exchange.todayLimit')}
        />
        <StatCard value={fmt.taka(b.tick)} label={t('exchange.tick')} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Levels
          title={t('exchange.bids')}
          empty={t('exchange.noBids')}
          levels={b.bids}
          each={each}
          tone="text-brand"
        />
        <Levels
          title={t('exchange.asks')}
          empty={t('exchange.noAsks')}
          levels={b.asks}
          each={each}
          tone="text-danger"
        />
      </div>
      <PriceHistory code={b.product.code} />
      {placing && (
        <OrderDialog side={placing} book={b} onClose={() => setPlacing(null)} />
      )}
      {opening && (
        <OpeningPriceDialog book={b} onClose={() => setOpening(false)} />
      )}
    </div>
  );
}

/** One side of the book, best price first. */
export function Levels({
  title,
  empty,
  levels,
  each,
  tone,
}: {
  title: string;
  empty: string;
  levels: BookLevelDto[];
  each: (price: string) => string;
  tone: string;
}) {
  const { t } = useTranslation();
  const kg = useKg();
  const fmt = useFormat();
  return (
    <section className="grid content-start gap-2 rounded-2xl border bg-card p-4">
      <h2 className="font-semibold">{title}</h2>
      {levels.length === 0 ? (
        <p className="py-3 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-2 font-medium">{t('exchange.price')}</th>
              <th className="py-2 text-right font-medium">
                {t('exchange.quantity')}
              </th>
              <th className="py-2 text-right font-medium">
                {t('exchange.orders')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {levels.map((l) => (
              <tr key={l.price}>
                <td className={`py-2 font-bold ${tone}`}>{each(l.price)}</td>
                <td className="py-2 text-right">{kg(l.quantity)}</td>
                <td className="py-2 text-right">{fmt.number(l.orders)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** An admin sets the price today's limit is measured from, before any trade. */
function OpeningPriceDialog({
  book,
  onClose,
}: {
  book: OrderBookDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const [price, setPrice] = useState(book.referencePrice ?? '');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [save] = useOrdersSetOpeningPriceMutation();
  const typed = typedTaka(price);
  const bad = typed === null || toPoisha(typed) <= 0n;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (bad) return;
    setError(null);
    setBusy(true);
    try {
      await save({
        code: book.product.code,
        setOpeningPriceDto: { price: typed },
      }).unwrap();
      toast.success(t('exchange.openingSet'));
      onClose();
    } catch (err) {
      setError(toApiError(err as never));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('exchange.setOpening')}</DialogTitle>
          <DialogDescription>
            {t('exchange.openingText', {
              product: named(book.product),
              tick: fmt.taka(book.tick),
            })}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <Field data-invalid={(tried && bad) || undefined}>
            <FieldLabel htmlFor="opening-price">
              {t('exchange.openingPrice')}
            </FieldLabel>
            <Input
              id="opening-price"
              inputMode="decimal"
              value={price}
              aria-invalid={(tried && bad) || undefined}
              onChange={(e) => setPrice(e.target.value)}
              className="text-lg font-bold"
            />
            {tried && bad && <FieldError>{t('exchange.priceRule')}</FieldError>}
          </Field>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('exchange.back')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('exchange.setOpening')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
