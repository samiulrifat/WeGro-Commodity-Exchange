import { useTranslation } from 'react-i18next';
import type {
  NamedCodeDto,
  OrderStatus,
  TradeStatus,
} from '@/api/generated/orders';
import { useFormat } from '@/i18n/use-format';
import { useUnit } from '@/i18n/use-unit';

type Tone = 'success' | 'neutral' | 'warning' | 'danger';

export const ORDER_TONE: Record<OrderStatus, Tone> = {
  submitted: 'neutral',
  open: 'warning',
  filled: 'success',
  cancelled: 'neutral',
  expired: 'neutral',
  stopped: 'danger',
};

export const TRADE_TONE: Record<TradeStatus, Tone> = {
  awaiting_payment: 'warning',
  paid: 'success',
  expired: 'neutral',
};

/** The trades list's tabs, and the status each one lists. */
export const TRADE_TABS = ['all', 'awaiting', 'paid', 'expired'] as const;
export type TradeTab = (typeof TRADE_TABS)[number];
export const tradeTabStatus = (tab: TradeTab): TradeStatus | undefined =>
  tab === 'all' ? undefined : tab === 'awaiting' ? 'awaiting_payment' : tab;

/** A product's name in the reader's language. */
export function useNamed() {
  const { i18n } = useTranslation();
  return (p: NamedCodeDto) =>
    i18n.resolvedLanguage === 'bn' && p.nameBn ? p.nameBn : p.name;
}

/** What a price is for, as answers give it. */
export interface PriceUnit {
  priceUnitSymbol: string;
  priceUnitSymbolBn: string;
  priceUnitSize: number;
}

/** What a price is per, in the reader's language: "kg", or "40 kg". */
export function usePer() {
  const fmt = useFormat();
  const unit = useUnit();
  return (u: PriceUnit) =>
    `${u.priceUnitSize > 1 ? `${fmt.number(u.priceUnitSize)} ` : ''}${unit(u.priceUnitSymbol, u.priceUnitSymbolBn)}`;
}

/** A price with what it is for: "৳30.00 / kg", or "৳1,200.00 / 40 kg". */
export function usePrice() {
  const fmt = useFormat();
  const per = usePer();
  return (price: string, u: PriceUnit) => `${fmt.taka(price)} / ${per(u)}`;
}

/** Kilograms in the reader's digits: "1,000 kg". */
export function useKg() {
  const { t } = useTranslation();
  return (kg: number) => t('exchange.kg', { kg });
}

/** The least a bid may ask for: the smallest unit a receipt can have. */
export const MIN_BID_KG = 10;
/** An order may run to the end of this many days after today. */
export const MAX_DAYS = 29;

/** A day `days` after `day` (YYYY-MM-DD), as a date field takes it. */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Whole units of `unit` kg (a receipt's own size; 1 for a bid, any kg), at
 * least `least`; null otherwise.
 */
export function wholeUnits(
  text: string,
  unit: number,
  least: number = unit,
): number | null {
  const n = Number(text.trim());
  return /^\d+$/.test(text.trim()) && n >= least && n % unit === 0 ? n : null;
}
