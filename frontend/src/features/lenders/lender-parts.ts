import type { LenderDto } from '@/api/generated/lenders';

/** A lender's name in the language shown: the bank list's in English, its own in Bengali. */
export function lenderName(
  l: Pick<LenderDto, 'name' | 'nameBn'>,
  lang: string,
): string {
  return lang === 'bn' ? l.nameBn : l.name;
}

/** At least two letters: what the API takes as a Bengali name. */
export const nameBnOk = (v: string) => v.trim().length >= 2;
