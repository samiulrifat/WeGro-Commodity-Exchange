import { useTranslation } from 'react-i18next';
import { DISTRICTS, type District } from '@/api/generated/codes';
import { en } from '@/i18n/en';

/** A district code the app has words for (the API also sends its English name). */
const knownDistrict = (code: string): code is District =>
  (DISTRICTS as readonly string[]).includes(code);

/** A district's code by its English name ("Bogura" → BOGURA), for answers that send only the name. */
const CODE_BY_NAME = new Map(
  Object.entries(en.districts).map(([code, name]) => [
    name.toLowerCase(),
    code,
  ]),
);

/**
 * A district in the reader's language, from its code and name or its
 * English name alone. A name not in the list (such as the bank list's own
 * spellings) stays as given.
 */
export function useDistrictName() {
  const { t } = useTranslation();
  return (d: { code: string; name: string } | string | null | undefined) => {
    if (!d) return '';
    const code =
      typeof d === 'string' ? CODE_BY_NAME.get(d.toLowerCase()) : d.code;
    const name = typeof d === 'string' ? d : d.name;
    return code && knownDistrict(code) ? t(`districts.${code}`) : name;
  };
}
