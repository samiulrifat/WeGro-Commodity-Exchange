import { useTranslation } from 'react-i18next';
import type {
  AlertDto,
  AlertFiguresDto,
  AlertOutcome,
  AlertRule,
} from '@/api/generated/surveillance';
import { useNamed } from '@/features/exchange/exchange-utils';
import { useFormat } from '@/i18n/use-format';

/** The rules in the order they are shown. */
export const RULES = [
  'price-far',
  'price-move',
  'pair-trading',
  'holding',
] as const satisfies readonly AlertRule[];

export const OUTCOMES = [
  'no-issue',
  'referred',
] as const satisfies readonly AlertOutcome[];

/** A surveillance list's place in the address: its tab, rule, search and page. */
export interface SurveillanceSearch {
  tab?: string;
  rule?: AlertRule;
  q?: string;
  page?: number;
}

export function parseSurveillanceSearch(
  raw: Record<string, unknown>,
): SurveillanceSearch {
  const page = Number(raw.page);
  const q = typeof raw.q === 'string' ? raw.q.trim().slice(0, 100) : '';
  const tab =
    typeof raw.tab === 'string' && /^[a-z]{1,10}$/.test(raw.tab)
      ? raw.tab
      : undefined;
  const rule = RULES.find((r) => r === raw.rule);
  return {
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
    ...(q ? { q } : {}),
    ...(tab ? { tab } : {}),
    ...(rule ? { rule } : {}),
  };
}

/** A percentage without trailing zeros: "5.00" → "5", "6.50" → "6.5". */
export const plainPercent = (v: string): string =>
  v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v;

/**
 * Why an alert was raised, in one sentence in the reader's language, from
 * its figures: "A trade at ৳32.00 was 6.66% from the 24-hour average…".
 */
export function useAlertText() {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const taka = (v?: string) => (v ? fmt.taka(v) : '');
  const pct = (v?: string) => `${fmt.number(plainPercent(v ?? '0'))}%`;
  const kg = (v?: number) => t('exchange.kg', { kg: v ?? 0 });
  return (
    a: Pick<AlertDto, 'rule' | 'product'> & { figures: AlertFiguresDto },
  ): string => {
    const f = a.figures;
    const values = {
      price: taka(f.price),
      reference: taka(f.reference),
      percent: pct(f.percent),
      limit: pct(f.limit),
      hours: fmt.number(f.hours ?? 0),
      minutes: fmt.number(f.minutes ?? 0),
      days: fmt.number(f.days ?? 0),
      trades: fmt.number(f.trades ?? 0),
      limitTrades: fmt.number(f.limitTrades ?? 0),
      kg: kg(f.quantity),
      held: kg(f.held),
      total: kg(f.total),
      product: a.product ? named(a.product) : '',
    };
    switch (a.rule) {
      case 'price-far':
        return t(`surveillance.why.price-far.${f.basis ?? 'average'}`, values);
      case 'price-move':
        return t(`surveillance.why.price-move.${f.direction ?? 'up'}`, values);
      case 'pair-trading':
        return t('surveillance.why.pair-trading', values);
      case 'holding':
        return t(`surveillance.why.holding.${f.measure ?? 'receipts'}`, values);
    }
  };
}
