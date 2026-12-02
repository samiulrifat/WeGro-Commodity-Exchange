import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { MEASURE_UNIT } from '@/features/products/product-utils';
import { useProductWords } from '@/features/products/use-product-words';
import { useFormat } from '@/i18n/use-format';
import { type Limit, type ReadingTexts, readingsOf } from './receipt-utils';

/**
 * A reading for each of a product's quality limits, each checked as typed
 * against its limit; `children` follows them (what to do when over).
 */
export function ReadingFields({
  idPrefix,
  limits,
  texts,
  onChange,
  tried,
  children,
}: {
  idPrefix: string;
  limits: readonly Limit[];
  texts: ReadingTexts;
  onChange: (texts: ReadingTexts) => void;
  tried: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const words = useProductWords();
  const { read, over } = readingsOf(limits, texts);
  if (limits.length === 0) return null;
  return (
    <fieldset className="grid gap-3 rounded-lg border p-4">
      <legend className="px-1 text-sm font-medium">
        {t('warehouse.readings')}
      </legend>
      <div className="grid gap-4 sm:grid-cols-2">
        {limits.map((l) => {
          const u = MEASURE_UNIT[l.measure];
          const v = read[l.measure];
          const isOver = over.includes(l);
          const bad = isOver || v === undefined || (tried && v === null);
          const id = `${idPrefix}-${l.measure}`;
          return (
            <Field key={l.measure} data-invalid={bad || undefined}>
              <FieldLabel htmlFor={id}>
                {t(`products.measure.${l.measure}`)} (
                {u.unit === '%' ? '%' : t('products.ppb')})
              </FieldLabel>
              <Input
                id={id}
                inputMode="decimal"
                value={texts[l.measure] ?? ''}
                onChange={(e) =>
                  onChange({ ...texts, [l.measure]: e.target.value })
                }
                aria-invalid={bad || undefined}
              />
              {isOver ? (
                <FieldError>
                  {t('warehouse.readingOver', {
                    max: fmt.number(l.max, u.decimals),
                  })}
                </FieldError>
              ) : v === undefined ? (
                <FieldError>
                  {u.decimals > 0
                    ? t('warehouse.readingDecimal')
                    : t('warehouse.readingWhole')}
                </FieldError>
              ) : tried && v === null ? (
                <FieldError>{t('warehouse.readingNeeded')}</FieldError>
              ) : (
                <FieldDescription>{words.limit(l)}</FieldDescription>
              )}
            </Field>
          );
        })}
      </div>
      {children}
    </fieldset>
  );
}
