import type { useFormat } from '@/i18n/use-format';

/** A rate in basis points as a percent, to two places: 100 → 1.00%. */
export const percentOf = (fmt: ReturnType<typeof useFormat>, bps: number) =>
  `${fmt.number(bps / 100, 2)}%`;
