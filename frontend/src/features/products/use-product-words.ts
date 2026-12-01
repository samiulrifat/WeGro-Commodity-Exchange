import { useTranslation } from 'react-i18next';
import { useCatalogGetQuery } from '@/api/generated/catalog';
import type { QualityMeasure } from '@/api/generated/codes';
import type { ProductDto } from '@/api/generated/products';
import { useFormat } from '@/i18n/use-format';
import { MEASURE_UNIT } from './product-utils';

type Terms = Pick<
  ProductDto,
  'produceCode' | 'lotSize' | 'priceUnitCode' | 'priceUnitSize' | 'tick'
>;

/**
 * A product in the reader's language: its name, crop, lot ("1,000 kg"),
 * price unit ("per kg", "per 40 kg") and tick ("৳ 0.10 per kg"). Crop and
 * unit names come from the catalog; codes stand in until it has loaded.
 */
export function useProductWords() {
  const { t, i18n } = useTranslation();
  const fmt = useFormat();
  const catalog = useCatalogGetQuery({}).data?.data;
  const bengali = i18n.resolvedLanguage === 'bn';

  const unit = (code: string) => {
    const u = catalog?.units.find((x) => x.code === code);
    return u ? (bengali ? u.symbolBn : u.symbol) : code;
  };
  const cropOf = (code: string) =>
    catalog?.produceTypes.find((x) => x.code === code);
  const cropUnit = (p: Pick<ProductDto, 'produceCode'>) =>
    unit(cropOf(p.produceCode)?.unitCode ?? '');
  const priceUnit = (p: Terms) =>
    p.priceUnitSize === 1 || p.priceUnitCode !== cropOf(p.produceCode)?.unitCode
      ? t('products.perUnit', { unit: unit(p.priceUnitCode) })
      : t('products.perUnits', {
          count: p.priceUnitSize,
          unit: unit(p.priceUnitCode),
        });

  return {
    name: (p: Pick<ProductDto, 'name' | 'nameBn'>) =>
      bengali ? p.nameBn : p.name,
    variety: (p: Pick<ProductDto, 'variety' | 'varietyBn'>) =>
      (bengali ? p.varietyBn || p.variety : p.variety || p.varietyBn) ?? null,
    crop: (p: Pick<ProductDto, 'produceCode'>) => {
      const c = cropOf(p.produceCode);
      return c ? (bengali ? c.nameBn : c.name) : p.produceCode;
    },
    lot: (p: Terms) => `${fmt.number(p.lotSize)} ${cropUnit(p)}`,
    priceUnit,
    tick: (p: Terms) => `${fmt.taka(p.tick)} ${priceUnit(p)}`,
    /** "Moisture: at most 14.0%" */
    limit: (l: { measure: QualityMeasure; max: string }) =>
      t('products.atMost', {
        measure: t(`products.measure.${l.measure}`),
        value: `${fmt.number(l.max, MEASURE_UNIT[l.measure].decimals)}${
          MEASURE_UNIT[l.measure].unit === '%' ? '%' : ` ${t('products.ppb')}`
        }`,
      }),
    percent: (v: string) => `${fmt.number(v, 2)}%`,
  };
}
