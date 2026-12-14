import { takaToPoisha } from '../../blockchain/utils/money';

/**
 * The amount searched for, in poisha: undefined when nothing is asked,
 * null when what is asked is no amount (nothing matches).
 */
export function amountOf(q: string | undefined): bigint | null | undefined {
  const text = q?.trim().replace(/[,৳\s]/g, '');
  if (!text) return undefined;
  try {
    return takaToPoisha(text);
  } catch {
    return null;
  }
}
