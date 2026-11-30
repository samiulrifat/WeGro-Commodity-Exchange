import { latinDigits } from '@/lib/format';

/** Taka as the API sends it ("20000.00") to whole poisha, exactly. */
export function toPoisha(taka: string): bigint {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(taka.trim());
  if (!m) return 0n;
  const [, sign, whole, frac = ''] = m;
  const v = BigInt(whole!) * 100n + BigInt(frac.padEnd(2, '0'));
  return sign ? -v : v;
}

/** Whole poisha back to taka text ("20000.00"), as the formatters take it. */
export function toTaka(poisha: bigint): string {
  const neg = poisha < 0n;
  const abs = neg ? -poisha : poisha;
  return `${neg ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** A taka amount typed by a person (Bengali digits, commas allowed), or null. */
export function typedTaka(text: string): string | null {
  const t = latinDigits(text).replace(/[,\s৳]/g, '');
  return /^(0|[1-9]\d{0,13})(\.\d{1,2})?$/.test(t) ? t : null;
}
