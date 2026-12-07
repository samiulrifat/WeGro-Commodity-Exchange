import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PriceHistoryDto } from '@/api/generated/orders';
import { columnPath } from '@/features/dashboard/chart-utils';
import { useKg, useNamed, usePrice } from '@/features/exchange/exchange-utils';
import { useFormat } from '@/i18n/use-format';
import { useWidth } from '@/lib/use-width';
import { labelEvery, priceAxis } from './price-utils';

// Drawn in real pixels at the card's width, so text keeps its size.
const TOP = 16;
const PRICE_H = 170;
const GAP = 12;
const VOL_H = 56;
const DATES = 22;
const H = TOP + PRICE_H + GAP + VOL_H + DATES;
const RIGHT = 8;
/** Axis and label text, in pixels. */
const TEXT = 12;
const BAR_MAX = 14;

/**
 * A product's daily closing price as a line, with the kilograms traded
 * each day as bars under it. Hover or tap a day for its open, high, low,
 * close and kilograms; the figures are also in a table underneath for
 * anyone who would rather read them.
 */
export function PriceChart({ history: h }: { history: PriceHistoryDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const price = usePrice();
  const kg = useKg();
  const [box, W] = useWidth(360);
  const [active, setActive] = useState<number | null>(null);
  const days = h.days;
  const each = (p: string) => price(p, h);
  const short = (day: string) => fmt.date(day).split(' ').slice(0, 2).join(' ');

  const axis = priceAxis(days.map((d) => Number(d.close)));
  const left = Math.ceil(
    Math.max(...axis.ticks.map((v) => fmt.taka(v).length)) * TEXT * 0.62 + 10,
  );
  const band = (W - left - RIGHT) / days.length;
  const x = (i: number) => left + i * band + band / 2;
  const y = (v: number) =>
    TOP + PRICE_H - ((v - axis.lo) / (axis.hi - axis.lo)) * PRICE_H;
  const volTop = TOP + PRICE_H + GAP;
  const most = Math.max(...days.map((d) => d.volume));
  const bar = Math.max(1, Math.min(BAR_MAX, band * 0.6));
  const longest = Math.max(...days.map((d) => short(d.day).length));
  const every = labelEvery(band, longest * TEXT * 0.6 + 8);
  const last = days.length - 1;
  const line = days
    .map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(Number(d.close))}`)
    .join('');
  const shown = active === null ? null : days[active]!;

  return (
    <figure className="grid gap-2">
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-0.5 w-4 rounded"
            style={{ background: 'var(--wegro-green-800)' }}
          />
          {t('prices.closeLine')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-3 w-2 rounded-sm"
            style={{ background: 'var(--wegro-green-200)' }}
          />
          {t('prices.volumeBars')}
        </span>
      </figcaption>
      <div ref={box} className="relative">
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          className="block max-w-full touch-manipulation"
          aria-hidden
        >
          {axis.ticks.map((v) => (
            <g key={v}>
              <line
                x1={left}
                x2={W - RIGHT}
                y1={y(v)}
                y2={y(v)}
                stroke="var(--border)"
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
              <text
                x={left - 6}
                y={y(v)}
                dy="0.32em"
                textAnchor="end"
                fontSize={TEXT}
                fill="var(--muted-foreground)"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {fmt.taka(v)}
              </text>
            </g>
          ))}
          {days.map((d, i) => {
            const hgt = (d.volume / most) * VOL_H;
            return (
              <g key={d.day}>
                <path
                  d={columnPath(x(i) - bar / 2, volTop + VOL_H - hgt, bar, hgt)}
                  fill={
                    active === i
                      ? 'var(--wegro-green-500)'
                      : 'var(--wegro-green-200)'
                  }
                />
                {(last - i) % every === 0 && (
                  <text
                    // Kept inside the chart at both ends.
                    x={Math.max(
                      left + (short(d.day).length * TEXT * 0.62) / 2,
                      Math.min(
                        x(i),
                        W - RIGHT - (short(d.day).length * TEXT * 0.62) / 2,
                      ),
                    )}
                    y={H - 6}
                    textAnchor="middle"
                    fontSize={TEXT}
                    fill="var(--muted-foreground)"
                  >
                    {short(d.day)}
                  </text>
                )}
              </g>
            );
          })}
          <path
            d={line}
            fill="none"
            stroke="var(--wegro-green-800)"
            strokeWidth={2}
            strokeLinejoin="round"
          />
          {(days.length === 1 || active !== null) && (
            <circle
              cx={x(active ?? 0)}
              cy={y(Number(days[active ?? 0]!.close))}
              r={4}
              fill="var(--wegro-green-800)"
            />
          )}
          {active !== null && (
            <line
              x1={x(active)}
              x2={x(active)}
              y1={TOP}
              y2={volTop + VOL_H}
              stroke="var(--muted-foreground)"
              strokeDasharray="3 3"
            />
          )}
          {active === null && (
            <text
              x={Math.min(W - RIGHT, x(last) + 4)}
              y={y(Number(days[last]!.close)) - 8}
              textAnchor="end"
              fontSize={TEXT}
              fontWeight={600}
              fill="var(--foreground)"
            >
              {fmt.taka(days[last]!.close)}
            </text>
          )}
          {days.map((d, i) => (
            // The whole band is the target: easier to hit than the line.
            <rect
              key={d.day}
              x={left + i * band}
              y={TOP}
              width={band}
              height={volTop + VOL_H - TOP}
              fill="transparent"
              onMouseEnter={() => setActive(i)}
              onMouseLeave={() => setActive(null)}
              onClick={() => setActive(i)}
            />
          ))}
        </svg>
        {shown && (
          <output
            className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-md whitespace-nowrap"
            style={{
              left: `${Math.min(80, Math.max(20, (x(active!) / W) * 100))}%`,
            }}
          >
            <span className="block text-muted-foreground">
              {fmt.date(shown.day)}
            </span>
            <span className="block font-semibold">
              {t('prices.close')}: {each(shown.close)}
            </span>
            <span className="block">
              {t('prices.open')} {fmt.taka(shown.open)} · {t('prices.high')}{' '}
              {fmt.taka(shown.high)} · {t('prices.low')} {fmt.taka(shown.low)}
            </span>
            <span className="block">
              {t('prices.volumeShort')}: {kg(shown.volume)}
            </span>
          </output>
        )}
      </div>
      <p className="sr-only">
        {t('prices.chartLabel', {
          product: named(h.product),
          days: fmt.number(days.length),
          close: each(days[last]!.close),
        })}
      </p>
      <details className="text-sm">
        <summary className="inline-flex min-h-11 w-fit cursor-pointer items-center text-muted-foreground hover:text-foreground">
          {t('prices.showFigures')}
        </summary>
        <div className="overflow-x-auto">
          <table className="mt-2 w-full min-w-md">
            <caption className="sr-only">{t('prices.history')}</caption>
            <thead>
              <tr className="text-left text-muted-foreground">
                <th scope="col" className="py-2 font-medium">
                  {t('prices.day')}
                </th>
                {(['open', 'high', 'low', 'close'] as const).map((k) => (
                  <th
                    key={k}
                    scope="col"
                    className="py-2 text-right font-medium"
                  >
                    {t(`prices.${k}`)}
                  </th>
                ))}
                <th scope="col" className="py-2 text-right font-medium">
                  {t('prices.volumeShort')}
                </th>
              </tr>
            </thead>
            <tbody>
              {[...days].reverse().map((d) => (
                <tr key={d.day} className="border-t">
                  <th scope="row" className="py-1.5 text-left font-normal">
                    {fmt.date(d.day)}
                  </th>
                  {([d.open, d.high, d.low, d.close] as const).map((p, i) => (
                    <td key={i} className="py-1.5 text-right tabular-nums">
                      {fmt.taka(p)}
                    </td>
                  ))}
                  <td className="py-1.5 text-right tabular-nums">
                    {kg(d.volume)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
