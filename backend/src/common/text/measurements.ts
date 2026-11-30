import { ErrorCode } from '../errors/error-code';
import { type Problem, problem } from '../errors/problem';

/** A measured value a form asks for: moisture, a quality limit and so on. */
export interface MeasurementDefinition {
  /** Stable key the value is stored under, e.g. "moisture". */
  key: string;
  label: string;
  labelBn: string;
  /** Shown after the number, e.g. "cm" or "%". */
  unit: string | null;
  min: number | null;
  max: number | null;
  /** Decimal places allowed, 0 to 3. */
  decimals: number;
  required: boolean;
}

/**
 * Measured values in one canonical text form, so the same reading always
 * produces the same fingerprint: decimals are strings with exactly the
 * places the definition allows. No floating point is involved after
 * parsing the input.
 */

const DECIMAL = /^-?(0|[1-9]\d{0,14})(\.\d{1,15})?$/;

/** Number or numeric string -> canonical decimal string, or null if not a plain decimal. */
function asDecimal(value: unknown): string | null {
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    text = String(value);
  } else if (typeof value === 'string') {
    text = value.trim();
  } else {
    return null;
  }
  return DECIMAL.test(text) ? text.replace(/^-0(\.0+)?$/, '0') : null;
}

/** "12.5" with 2 places -> "12.50"; null if it has more places than allowed. */
function fixPlaces(decimal: string, places: number): string | null {
  const [whole, fraction = ''] = decimal.split('.');
  if (fraction.replace(/0+$/, '').length > places) return null;
  return places === 0
    ? whole
    : `${whole}.${fraction.padEnd(places, '0').slice(0, places)}`;
}

/** Exact comparison of two canonical decimals (same places). */
function compare(a: string, b: string): number {
  const sign = (s: string) => (s.startsWith('-') ? -1 : 1);
  if (sign(a) !== sign(b)) return sign(a);
  const [aw, af = ''] = a.replace('-', '').split('.');
  const [bw, bf = ''] = b.replace('-', '').split('.');
  const magnitude =
    aw.length !== bw.length
      ? aw.length - bw.length
      : aw !== bw
        ? aw > bw
          ? 1
          : -1
        : af === bf
          ? 0
          : af > bf
            ? 1
            : -1;
  return sign(a) * Math.sign(magnitude);
}

/**
 * Checks the readings against the record type's definitions: known keys only,
 * required ones present, within range, no more decimals than allowed.
 * Returns the canonical readings, or the list of problems.
 */
export function normaliseMeasurements(
  input: Record<string, unknown>,
  defs: readonly MeasurementDefinition[],
): { values: Record<string, string>; problems: Problem[] } {
  const problems: Problem[] = [];
  const values: Record<string, string> = {};
  const known = new Map(defs.map((d) => [d.key, d]));
  for (const key of Object.keys(input)) {
    if (!known.has(key)) {
      problems.push(
        problem(
          ErrorCode.MEASUREMENT_UNKNOWN,
          `${key}: not a measurement asked for here`,
          { key },
        ),
      );
    }
  }
  for (const d of defs) {
    const named = { key: d.key, label: d.label, labelBn: d.labelBn };
    const raw = input[d.key];
    if (raw === undefined || raw === null || raw === '') {
      if (d.required) {
        problems.push(
          problem(ErrorCode.MEASUREMENT_REQUIRED, `${d.key}: required`, named),
        );
      }
      continue;
    }
    const decimal = asDecimal(raw);
    const fixed = decimal === null ? null : fixPlaces(decimal, d.decimals);
    if (fixed === null) {
      problems.push(
        problem(
          ErrorCode.MEASUREMENT_NOT_A_NUMBER,
          `${d.key}: must be a number with at most ${d.decimals} decimal places`,
          { ...named, decimals: d.decimals },
        ),
      );
      continue;
    }
    if (
      d.min !== null &&
      compare(fixed, fixPlaces(String(d.min), d.decimals)!) < 0
    ) {
      problems.push(
        problem(
          ErrorCode.MEASUREMENT_BELOW_MIN,
          `${d.key}: below the minimum ${d.min}`,
          { ...named, min: d.min },
        ),
      );
    } else if (
      d.max !== null &&
      compare(fixed, fixPlaces(String(d.max), d.decimals)!) > 0
    ) {
      problems.push(
        problem(
          ErrorCode.MEASUREMENT_ABOVE_MAX,
          `${d.key}: above the maximum ${d.max}`,
          { ...named, max: d.max },
        ),
      );
    } else {
      values[d.key] = fixed;
    }
  }
  return { values, problems };
}

/** One decimal value checked against its range and places, or its problem. */
export function normaliseDecimal(
  value: unknown,
  places: number,
  min: number,
  max: number,
  field: { key: string; label: string; labelBn: string },
): string | { problem: Problem } {
  const out = normaliseMeasurements({ [field.key]: value }, [
    {
      ...field,
      unit: null,
      min,
      max,
      decimals: places,
      required: true,
    },
  ]);
  const [first] = out.problems;
  return first ? { problem: first } : out.values[field.key];
}
