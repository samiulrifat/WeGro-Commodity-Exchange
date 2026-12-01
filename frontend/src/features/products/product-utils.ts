import { type QualityMeasure, QUALITY_MEASURES } from '@/api/generated/codes';
import type { ProductsListApiArg } from '@/api/generated/products';

/** The list's filters, kept in the address so they survive back and forward. */
export interface ProductSearch {
  page?: number;
  q?: string;
  produceCode?: string;
  status?: NonNullable<ProductsListApiArg['status']>;
}

const CODE = /^[A-Z0-9_-]{1,31}$/;
const STATUSES = new Set<string>(['active', 'paused']);

/** Only what the list understands is kept from the address. */
export function parseProductSearch(
  raw: Record<string, unknown>,
): ProductSearch {
  const out: ProductSearch = {};
  const page = Number(raw.page);
  if (Number.isInteger(page) && page > 1) out.page = page;
  if (typeof raw.q === 'string' && raw.q.trim())
    out.q = raw.q.trim().slice(0, 100);
  if (typeof raw.produceCode === 'string' && CODE.test(raw.produceCode)) {
    out.produceCode = raw.produceCode;
  }
  if (typeof raw.status === 'string' && STATUSES.has(raw.status)) {
    out.status = raw.status as ProductSearch['status'];
  }
  return out;
}

/** How each quality measure is written: its unit and decimal places (as the API checks). */
export const MEASURE_UNIT: Readonly<
  Record<QualityMeasure, { unit: '%' | 'ppb'; decimals: number }>
> = {
  MOISTURE: { unit: '%', decimals: 1 },
  FOREIGN_MATTER: { unit: '%', decimals: 1 },
  BROKEN_GRAINS: { unit: '%', decimals: 1 },
  DAMAGED_GRAINS: { unit: '%', decimals: 1 },
  IMMATURE_GRAINS: { unit: '%', decimals: 1 },
  OTHER_VARIETIES: { unit: '%', decimals: 1 },
  AFLATOXIN: { unit: 'ppb', decimals: 0 },
};

export { QUALITY_MEASURES };
