import { ArrowDown, ArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DayPricesDto } from '@/api/generated/orders';
import { useFormat } from '@/i18n/use-format';
import { cn } from '@/lib/utils';

/**
 * Today's change from the previous close: an arrow, the taka and the
 * percent, green up and red down, with the direction in words for screen
 * readers. A dash before any price is set.
 */
export function Change({
  day,
  className,
}: {
  day: DayPricesDto;
  className?: string;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  if (day.change == null) return <span className={className}>—</span>;
  const n = Number(day.change);
  const [Icon, tone, word] =
    n > 0
      ? [ArrowUp, 'text-brand', t('prices.up')]
      : n < 0
        ? [ArrowDown, 'text-danger', t('prices.down')]
        : // No arrow: a dash beside ৳0 would read as minus.
          [null, 'text-muted-foreground', t('prices.unchanged')];
  const percent =
    day.changePercent == null
      ? ''
      : ` (${fmt.number(Math.abs(Number(day.changePercent)), 2)}%)`;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 font-semibold tabular-nums',
        tone,
        className,
      )}
    >
      {Icon && <Icon className="size-4 shrink-0" aria-hidden />}
      <span className="sr-only">{word}</span>
      {fmt.taka(day.change.replace('-', ''))}
      {percent}
    </span>
  );
}
