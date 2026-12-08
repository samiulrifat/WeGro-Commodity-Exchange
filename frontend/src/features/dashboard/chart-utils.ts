// Drawing helpers for the dashboard's charts.

/** A round axis top just above `max`: 1, 2 or 5 times a power of ten. */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 5, 10].find((m) => m * power >= max) ?? 10;
  return step * power;
}

/** A column with a 4-unit rounded top, square on the baseline. */
export function columnPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** `part` of `whole` as a whole percentage (0 of nothing). */
export const share = (part: number, whole: number) =>
  whole ? Math.round((part / whole) * 100) : 0;
