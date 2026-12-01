import { useNavigate } from '@tanstack/react-router';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalogGetQuery } from '@/api/generated/catalog';
import type { QualityMeasure } from '@/api/generated/codes';
import {
  type ProductDto,
  useProductsCreateMutation,
  useProductsUpdateMutation,
} from '@/api/generated/products';
import { useWarehouseListSitesQuery } from '@/api/generated/warehouse';
import { Button } from '@/components/ui/button';
import {
  ChoiceField,
  EntryDialog,
  Fixed,
  TextField,
} from '@/features/catalog/entry-form';
import { latinDigits } from '@/lib/format';
import { useProductWords } from './use-product-words';
import { QUALITY_MEASURES } from './product-utils';

const CODE = /^[A-Z0-9_-]{1,31}$/;
const WHOLE = /^[1-9]\d{0,11}$/;

interface Draft {
  code: string;
  name: string;
  nameBn: string;
  produceCode: string;
  variety: string;
  varietyBn: string;
  siteId: string;
  limits: Array<{ measure: QualityMeasure | ''; max: string }>;
  lotSize: string;
  priceUnitCode: string;
  priceUnitSize: string;
  tick: string;
  priceLimitPercent: string;
  sortOrder: string;
}

type Problem =
  | 'code'
  | 'name'
  | 'nameBn'
  | 'produceCode'
  | 'siteId'
  | 'limits'
  | 'lotSize'
  | 'priceUnitCode'
  | 'priceUnitSize'
  | 'tick'
  | 'priceLimitPercent'
  | 'sortOrder';

const fromProduct = (p: ProductDto | null): Draft => ({
  code: p?.code ?? '',
  name: p?.name ?? '',
  nameBn: p?.nameBn ?? '',
  produceCode: p?.produceCode ?? '',
  variety: p?.variety ?? '',
  varietyBn: p?.varietyBn ?? '',
  siteId: p?.site.id ?? '',
  limits: p?.qualityLimits.map((l) => ({ ...l })) ?? [],
  lotSize: p ? String(p.lotSize) : '',
  priceUnitCode: p?.priceUnitCode ?? '',
  priceUnitSize: p ? String(p.priceUnitSize) : '1',
  tick: p?.tick ?? '',
  priceLimitPercent: p?.priceLimitPercent ?? '',
  sortOrder: String(p?.sortOrder ?? 0),
});

/** What is missing or cannot be right, checked before sending; the server checks again. */
function problemsOf(d: Draft, creating: boolean): Set<Problem> {
  const out = new Set<Problem>();
  const decimal = (v: string) => /^\d+(\.\d+)?$/.test(latinDigits(v).trim());
  if (creating && !CODE.test(d.code)) out.add('code');
  if (!d.name.trim()) out.add('name');
  if (!d.nameBn.trim()) out.add('nameBn');
  if (creating && !d.produceCode) out.add('produceCode');
  if (creating && !d.siteId) out.add('siteId');
  if (creating && d.limits.some((l) => !l.measure || !decimal(l.max)))
    out.add('limits');
  if (!WHOLE.test(latinDigits(d.lotSize).trim())) out.add('lotSize');
  if (!d.priceUnitCode) out.add('priceUnitCode');
  if (!WHOLE.test(latinDigits(d.priceUnitSize).trim()))
    out.add('priceUnitSize');
  if (!decimal(d.tick)) out.add('tick');
  if (!decimal(d.priceLimitPercent)) out.add('priceLimitPercent');
  if (!/^\d{1,5}$/.test(latinDigits(d.sortOrder).trim())) out.add('sortOrder');
  return out;
}

/**
 * Defining a product (product null) or changing its terms. Its crop,
 * variety, quality and warehouse are fixed once defined: a different one
 * is a different product. Every change of terms is a new version on the
 * ledger; orders placed earlier keep theirs.
 */
export function ProductForm({
  product,
  onClose,
}: {
  product: ProductDto | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const words = useProductWords();
  const creating = product === null;
  const bengali = i18n.resolvedLanguage === 'bn';
  const catalog = useCatalogGetQuery({}).data?.data;
  const sites = useWarehouseListSitesQuery(
    { state: 'open' },
    { skip: !creating },
  ).data?.data;
  const [create] = useProductsCreateMutation();
  const [update] = useProductsUpdateMutation();
  const [draft, setDraft] = useState<Draft>(() => fromProduct(product));
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const problems = tried ? problemsOf(draft, creating) : new Set<Problem>();
  const err = (p: Problem) =>
    problems.has(p) ? t(`products.required.${p}`) : undefined;

  const crops = (catalog?.produceTypes ?? []).filter(
    (c) => c.active && c.category !== 'perishable',
  );
  const crop = catalog?.produceTypes.find((c) => c.code === draft.produceCode);
  const cropUnit = catalog?.units.find((u) => u.code === crop?.unitCode);
  // Prices are per a unit of the crop's kind: a mass crop, per a mass unit.
  const units = (catalog?.units ?? []).filter(
    (u) => u.active && (!cropUnit || u.kind === cropUnit.kind),
  );
  const unitName = (u: { name: string; nameBn: string }) =>
    bengali ? u.nameBn : u.name;
  const free = QUALITY_MEASURES.filter(
    (m) => !draft.limits.some((l) => l.measure === m),
  );

  async function submit(): Promise<boolean> {
    setTried(true);
    if (problemsOf(draft, creating).size > 0) return false;
    const terms = {
      name: draft.name.trim(),
      nameBn: draft.nameBn.trim(),
      lotSize: Number(latinDigits(draft.lotSize)),
      priceUnitCode: draft.priceUnitCode,
      priceUnitSize: Number(latinDigits(draft.priceUnitSize)),
      tick: latinDigits(draft.tick).trim(),
      priceLimitPercent: latinDigits(draft.priceLimitPercent).trim(),
      sortOrder: Number(latinDigits(draft.sortOrder)),
    };
    if (creating) {
      const res = await create({
        createProductDto: {
          ...terms,
          code: draft.code,
          produceCode: draft.produceCode,
          ...(draft.variety.trim() && { variety: draft.variety.trim() }),
          ...(draft.varietyBn.trim() && { varietyBn: draft.varietyBn.trim() }),
          siteId: draft.siteId,
          qualityLimits: draft.limits.map((l) => ({
            measure: l.measure as QualityMeasure,
            max: latinDigits(l.max).trim(),
          })),
        },
      }).unwrap();
      void navigate({
        to: '/catalog/products/$code',
        params: { code: res.data.code },
      });
    } else {
      await update({ code: product.code, updateProductDto: terms }).unwrap();
    }
    return true;
  }

  return (
    <EntryDialog
      open
      onClose={onClose}
      title={
        creating
          ? t('products.add')
          : t('products.editTitle', { name: words.name(product) })
      }
      description={creating ? t('products.addText') : t('products.editText')}
      onSubmit={submit}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          id="product-name"
          label={t('catalog.fields.name')}
          value={draft.name}
          maxLength={80}
          onChange={(name) => set({ name })}
          error={err('name')}
        />
        <TextField
          id="product-name-bn"
          label={t('catalog.fields.nameBn')}
          value={draft.nameBn}
          maxLength={80}
          lang="bn"
          onChange={(nameBn) => set({ nameBn })}
          error={err('nameBn')}
        />
      </div>

      {creating ? (
        <>
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              id="product-code"
              label={t('catalog.fields.code')}
              value={draft.code}
              maxLength={31}
              mono
              onChange={(code) => set({ code: code.toUpperCase() })}
              hint={t('catalog.fields.codeHint')}
              error={err('code')}
            />
            <ChoiceField
              id="product-crop"
              label={t('products.fields.crop')}
              value={draft.produceCode}
              placeholder={t('products.chooseCrop')}
              options={crops.map((c) => ({
                value: c.code,
                label: bengali ? c.nameBn : c.name,
              }))}
              onChange={(produceCode) =>
                set({
                  produceCode,
                  // Prices start per the crop's own unit.
                  priceUnitCode:
                    catalog?.produceTypes.find((c) => c.code === produceCode)
                      ?.unitCode ?? '',
                  priceUnitSize: '1',
                })
              }
              error={err('produceCode')}
            />
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              id="product-variety"
              label={t('products.fields.variety')}
              value={draft.variety}
              maxLength={80}
              onChange={(variety) => set({ variety })}
              hint={t('products.varietyHint')}
            />
            <TextField
              id="product-variety-bn"
              label={t('products.fields.varietyBn')}
              value={draft.varietyBn}
              maxLength={80}
              lang="bn"
              onChange={(varietyBn) => set({ varietyBn })}
            />
          </div>
          <ChoiceField
            id="product-site"
            label={t('products.fields.site')}
            value={draft.siteId}
            placeholder={t('products.chooseSite')}
            options={(sites ?? [])
              .filter((s) => s.status === 'registered' && !s.closed)
              .map((s) => ({ value: s.id, label: s.name }))}
            onChange={(siteId) => set({ siteId })}
            hint={t('products.siteHint')}
            error={err('siteId')}
          />
          <fieldset className="grid gap-3">
            <legend className="mb-1 text-sm font-medium">
              {t('products.fields.quality')}
            </legend>
            <p className="text-sm text-muted-foreground">
              {t('products.qualityHint')}
            </p>
            {draft.limits.map((l, i) => (
              <div
                key={i}
                className="grid grid-cols-[minmax(0,1fr)_8rem_auto] items-end gap-2"
              >
                <ChoiceField
                  id={`product-limit-${i}`}
                  label={t('products.fields.measure')}
                  value={l.measure}
                  placeholder={t('products.chooseMeasure')}
                  options={[...(l.measure ? [l.measure] : []), ...free].map(
                    (m) => ({ value: m, label: t(`products.measure.${m}`) }),
                  )}
                  onChange={(measure) =>
                    set({
                      limits: draft.limits.map((x, j) =>
                        j === i ? { ...x, measure } : x,
                      ),
                    })
                  }
                />
                <TextField
                  id={`product-limit-max-${i}`}
                  label={t('products.fields.atMost')}
                  value={l.max}
                  inputMode="decimal"
                  maxLength={10}
                  onChange={(max) =>
                    set({
                      limits: draft.limits.map((x, j) =>
                        j === i ? { ...x, max } : x,
                      ),
                    })
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('products.removeLimit')}
                  onClick={() =>
                    set({ limits: draft.limits.filter((_, j) => j !== i) })
                  }
                >
                  <X />
                </Button>
              </div>
            ))}
            {problems.has('limits') && (
              <p className="text-sm text-destructive">
                {t('products.required.limits')}
              </p>
            )}
            {free.length > 0 && (
              <Button
                type="button"
                variant="outline"
                className="justify-self-start"
                onClick={() =>
                  set({ limits: [...draft.limits, { measure: '', max: '' }] })
                }
              >
                <Plus /> {t('products.addLimit')}
              </Button>
            )}
          </fieldset>
        </>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2">
          <Fixed label={t('catalog.fields.code')} mono>
            {product.code}
          </Fixed>
          <Fixed label={t('products.fields.crop')}>
            {[words.crop(product), words.variety(product)]
              .filter(Boolean)
              .join(' · ')}
          </Fixed>
          <Fixed label={t('products.fields.site')}>{product.site.name}</Fixed>
          <Fixed label={t('products.fields.quality')}>
            {product.qualityLimits.length === 0
              ? t('products.noLimits')
              : product.qualityLimits.map(words.limit).join('; ')}
          </Fixed>
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          id="product-lot"
          label={t('products.fields.lotSize', {
            unit: cropUnit ? unitName(cropUnit) : '',
          })}
          value={draft.lotSize}
          inputMode="numeric"
          maxLength={13}
          onChange={(lotSize) => set({ lotSize })}
          hint={t('products.lotHint')}
          error={err('lotSize')}
        />
        <TextField
          id="product-tick"
          label={t('products.fields.tick')}
          value={draft.tick}
          inputMode="decimal"
          maxLength={16}
          onChange={(tick) => set({ tick })}
          hint={t('products.tickHint')}
          error={err('tick')}
        />
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <ChoiceField
          id="product-price-unit"
          label={t('products.fields.priceUnit')}
          value={draft.priceUnitCode}
          placeholder={t('products.chooseUnit')}
          options={units.map((u) => ({ value: u.code, label: unitName(u) }))}
          onChange={(priceUnitCode) => set({ priceUnitCode })}
          error={err('priceUnitCode')}
        />
        <TextField
          id="product-price-unit-size"
          label={t('products.fields.priceUnitSize', {
            unit: cropUnit ? unitName(cropUnit) : '',
          })}
          value={draft.priceUnitSize}
          inputMode="numeric"
          maxLength={13}
          onChange={(priceUnitSize) => set({ priceUnitSize })}
          hint={t('products.priceUnitSizeHint')}
          error={err('priceUnitSize')}
        />
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          id="product-limit"
          label={t('products.fields.priceLimit')}
          value={draft.priceLimitPercent}
          inputMode="decimal"
          maxLength={6}
          onChange={(priceLimitPercent) => set({ priceLimitPercent })}
          hint={t('products.priceLimitHint')}
          error={err('priceLimitPercent')}
        />
        <TextField
          id="product-order"
          label={t('catalog.fields.sortOrder')}
          value={draft.sortOrder}
          inputMode="numeric"
          maxLength={5}
          onChange={(sortOrder) => set({ sortOrder })}
          hint={t('catalog.fields.sortOrderHint')}
          error={err('sortOrder')}
        />
      </div>
    </EntryDialog>
  );
}
