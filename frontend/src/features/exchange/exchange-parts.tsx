import { Link } from '@tanstack/react-router';
import { X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { OrderDto, TradeDto } from '@/api/generated/orders';
import { Amount } from '@/components/payments/payment-parts';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { useFormat } from '@/i18n/use-format';
import { StepDialog } from '@/features/cash/cash-parts';
import { useOrdersCancelMutation } from './api';
import { ORDER_TONE, useKg, useNamed, usePrice } from './exchange-utils';

/**
 * One order: what it buys or sells, at what price, how much has traded, and
 * how it stands. Its owner may cancel what is left while it is open; the
 * office sees whose it is.
 */
export function OrderCard({
  order: o,
  link = true,
}: {
  order: OrderDto;
  link?: boolean;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const price = usePrice();
  const kg = useKg();
  const [cancelling, setCancelling] = useState(false);
  const [cancel] = useOrdersCancelMutation();
  // A trader's own orders come without an owner; the office sees whose.
  const mine = !o.owner;
  const title = t(`exchange.orderTitle.${o.side}`, {
    quantity: o.quantity,
    product: named(o.product),
  });
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          {link ? (
            <Link
              to="/exchange/orders/$orderId"
              params={{ orderId: o.id }}
              className="inline-flex min-h-11 items-center font-semibold hover:underline"
            >
              {title}
            </Link>
          ) : (
            <span className="font-semibold">{title}</span>
          )}
          <span className="text-sm text-muted-foreground">
            {o.owner ? `${o.owner.fullName} · ` : ''}
            {o.placedAt
              ? t('exchange.placed', { at: fmt.dateTime(o.placedAt) })
              : t('exchange.sending')}
          </span>
        </div>
        <StatusPill tone={ORDER_TONE[o.status]} appearance="soft">
          {t(`exchange.status.${o.status}`)}
        </StatusPill>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Amount
          label={t('exchange.price')}
          value={price(o.price, o.priceUnit, o.priceUnitSize)}
        />
        <Amount
          label={t('exchange.traded')}
          value={`${kg(o.filled)} / ${kg(o.quantity)}`}
        />
        {o.side === 'bid' ? (
          <Amount label={t('exchange.held')} value={fmt.taka(o.locked)} />
        ) : (
          <Amount label={t('exchange.minimum')} value={kg(o.minQuantity)} />
        )}
        <Amount label={t('exchange.endsOn')} value={fmt.date(o.endsOn)} />
      </dl>
      {o.stopReason && (
        <p className="text-sm text-danger">
          {t(`exchange.stopReason.${o.stopReason}`)}
        </p>
      )}
      {o.receiptId && (
        <p className="text-sm text-muted-foreground">
          {t('exchange.fromReceipt')}{' '}
          <Link
            to="/warehouse/receipts/$receiptId"
            params={{ receiptId: o.receiptId }}
            className="font-mono underline"
          >
            {o.receiptId.slice(0, 10)}…
          </Link>
        </p>
      )}
      {mine && o.status === 'open' && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => setCancelling(true)}
          >
            <X /> {t('exchange.cancel')}
          </Button>
        </div>
      )}
      {cancelling && (
        <StepDialog
          title={t('exchange.cancel')}
          text={t(`exchange.cancelText.${o.side}`, { kg: o.remaining })}
          confirm={t('exchange.cancel')}
          destructive
          done={t('exchange.cancelled')}
          onSubmit={() => cancel({ id: o.id }).unwrap()}
          onClose={() => setCancelling(false)}
        />
      )}
    </article>
  );
}

/**
 * One trade in a list: what traded at what price, and for a trader, their
 * side and what it came to after the fee; for the office, both sides.
 */
export function TradeRow({ trade: x }: { trade: TradeDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const price = usePrice();
  const label = t(`exchange.tradeTitle.${x.mySide ?? 'office'}`, {
    id: x.id,
    quantity: x.quantity,
    product: named(x.product),
  });
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="grid gap-0.5">
        <Link
          to="/exchange/trades/$tradeId"
          params={{ tradeId: String(x.id) }}
          className="inline-flex min-h-11 items-center font-semibold hover:underline"
        >
          {label}
        </Link>
        <span className="text-sm text-muted-foreground">
          {price(x.price, x.priceUnit, x.priceUnitSize)} ·{' '}
          {fmt.dateTime(x.tradedAt)}
        </span>
      </div>
      <div className="grid justify-items-end gap-0.5 text-right">
        <span className="text-lg font-bold">{fmt.taka(x.net ?? x.total)}</span>
        <span className="text-sm text-muted-foreground">
          {x.mySide ? t(`exchange.net.${x.mySide}`) : t('exchange.total')}
        </span>
      </div>
    </li>
  );
}
