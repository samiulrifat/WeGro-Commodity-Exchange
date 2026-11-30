import { useTranslation } from 'react-i18next';
import type {
  CatalogDto,
  ProduceTypeDto,
  UnitDto,
} from '@/api/generated/catalog';
import type { CatalogSearch } from './catalog';
import { CatalogEntryPage } from './catalog-entry';
import { CatalogList } from './catalog-list';
import { ProduceForm, UnitForm } from './forms';
import { useEntryLabels } from './labels';

// Stable selectors: the lists are filtered in memos keyed on them.
const units = (c: CatalogDto) => c.units;
const produce = (c: CatalogDto) => c.produceTypes;

const unitSearch = (u: UnitDto) => [u.symbol, u.symbolBn];

// --- Units ---

export function UnitsPage({ search }: { search: CatalogSearch }) {
  const { t } = useTranslation();
  return (
    <CatalogList
      path="/catalog/units"
      detail="/catalog/units/$code"
      title={t('nav.sub.units')}
      intro={t('catalog.intro.units')}
      addLabel={t('catalog.add.units')}
      select={units}
      searchExtra={unitSearch}
      search={search}
      Form={UnitForm}
      columns={[
        {
          header: t('catalog.fields.unitKind'),
          cell: (u) => t(`catalog.unitKind.${u.kind}`),
        },
        { header: t('catalog.fields.symbol'), cell: (u) => u.symbol },
        { header: t('catalog.fields.symbolBn'), cell: (u) => u.symbolBn },
      ]}
    />
  );
}

export function UnitPage({ code }: { code: string }) {
  const { t } = useTranslation();
  return (
    <CatalogEntryPage
      code={code}
      list="/catalog/units"
      listLabel={t('nav.sub.units')}
      select={units}
      Form={UnitForm}
      facts={(u) => [
        {
          label: t('catalog.fields.unitKind'),
          value: t(`catalog.unitKind.${u.kind}`),
        },
        { label: t('catalog.fields.symbol'), value: u.symbol },
        { label: t('catalog.fields.symbolBn'), value: u.symbolBn },
      ]}
    />
  );
}

// --- Produce ---

function Months({ months }: { months: number | null | undefined }) {
  const { t } = useTranslation();
  return months ? t('catalog.months', { count: months }) : '—';
}

export function ProduceListPage({ search }: { search: CatalogSearch }) {
  const { t } = useTranslation();
  const labels = useEntryLabels();
  return (
    <CatalogList
      path="/catalog/produce"
      detail="/catalog/produce/$code"
      title={t('nav.sub.produce')}
      intro={t('catalog.intro.produce')}
      addLabel={t('catalog.add.produce')}
      select={produce}
      search={search}
      Form={ProduceForm}
      columns={[
        {
          header: t('catalog.fields.category'),
          cell: (p) => t(`catalog.category.${p.category}`),
        },
        {
          header: t('catalog.fields.unit'),
          cell: (p, c) => labels.unit(c, p.unitCode),
        },
        {
          header: t('catalog.column.duration'),
          cell: (p) => <Months months={p.typicalDurationMonths} />,
        },
      ]}
    />
  );
}

export function ProducePage({ code }: { code: string }) {
  const { t, i18n } = useTranslation();
  const labels = useEntryLabels();
  const bengali = i18n.resolvedLanguage === 'bn';
  return (
    <CatalogEntryPage
      code={code}
      list="/catalog/produce"
      listLabel={t('nav.sub.produce')}
      select={produce}
      Form={ProduceForm}
      facts={(p: ProduceTypeDto, c) => [
        {
          label: t('catalog.fields.category'),
          value: (
            <>
              {t(`catalog.category.${p.category}`)}
              <span className="block text-sm font-normal text-muted-foreground">
                {t(`catalog.categoryMeans.${p.category}`)}
              </span>
            </>
          ),
        },
        { label: t('catalog.fields.unit'), value: labels.unit(c, p.unitCode) },
        {
          label: t('catalog.fields.duration'),
          value: <Months months={p.typicalDurationMonths} />,
        },
        {
          label: t('catalog.fields.about'),
          value:
            (bengali ? p.descriptionBn || p.description : p.description) || '—',
          wide: true,
        },
      ]}
    />
  );
}
