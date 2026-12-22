import { Link, useNavigate } from '@tanstack/react-router';
import { Boxes } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import { useProductsListQuery } from '@/api/generated/products';
import {
  type LotDto,
  useWarehouseListSitesQuery,
  useWarehouseLotsQuery,
} from '@/api/generated/warehouse';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { StatusPill } from '@/components/status-pill';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FilterSelect } from '@/features/people/people-list';
import { useFormat } from '@/i18n/use-format';
import { cn } from '@/lib/utils';
import {
  type LotListSearch,
  receiptNumber,
  UNITS_PER_LOT,
} from './receipt-utils';

const PAGE_SIZE = 10;

/**
 * A warehouse's lot register: each lot's ten units (fixed floor spaces),
 * and whose crop of which product each holds, by receipt, and how many kg
 * (the receipt's unit size, set at its QC). Operators see their
 * site's, inspectors the sites they cover, the office any site's. Searched
 * by a holder, a receipt number or a product; filtered by product.
 */
export function LotsPage({ search }: { search: LotListSearch }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const fmt = useFormat();
  const bengali = i18n.resolvedLanguage === 'bn';
  const sites = useWarehouseListSitesQuery({});
  const all = sites.data?.data ?? [];
  const site = all.find((s) => s.id === search.siteId) ?? all[0];
  const page = search.page ?? 1;
  const query = useWarehouseLotsQuery(
    {
      id: site?.id ?? '',
      page,
      limit: PAGE_SIZE,
      q: search.q,
      productCode: search.productCode,
    },
    { skip: !site },
  );
  const products =
    useProductsListQuery({ siteId: site?.id, limit: 100 }, { skip: !site }).data
      ?.data ?? [];
  const set = (patch: Partial<LotListSearch>) =>
    void navigate({
      to: '/warehouse/lots',
      search: { ...search, ...patch, page: undefined },
    });
  const filtered = Boolean(search.q || search.productCode);
  const meta = query.data?.meta;

  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.lotRegister')}
        description={t('warehouse.lotsIntro')}
      />
      {sites.isLoading && <LoadingState />}
      {sites.data && !site && (
        <EmptyState icon={Boxes} title={t('warehouse.noLotSites')} />
      )}
      {site && (
        <>
          <p className="text-sm text-muted-foreground">
            {t('warehouse.lotsSummary', {
              site: site.name,
              lots: fmt.number(site.lotCount),
              used: fmt.number(site.unitsUsed),
              free: fmt.number(site.lotCount * UNITS_PER_LOT - site.unitsUsed),
            })}
          </p>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1.4fr)_repeat(2,minmax(0,1fr))]">
            <SearchBox
              value={search.q}
              onSearch={(q) => set({ q })}
              placeholder={t('warehouse.searchLots')}
            />
            {all.length > 1 ? (
              <FilterSelect
                label={t('warehouse.site')}
                items={all.map((s) => ({ value: s.id, label: s.name }))}
                value={site.id}
                onChange={(siteId) =>
                  set({ siteId, productCode: undefined, q: undefined })
                }
              />
            ) : (
              <span />
            )}
            <FilterSelect
              label={t('warehouse.product')}
              items={[
                { value: '', label: t('warehouse.anyProduct') },
                ...products.map((p) => ({
                  value: p.code,
                  label: bengali ? p.nameBn : p.name,
                })),
              ]}
              value={search.productCode ?? ''}
              onChange={(v) => set({ productCode: v || undefined })}
            />
          </div>
          {query.isLoading && <LoadingState />}
          {query.error && (
            <ErrorState
              error={toApiError(query.error)!}
              onRetry={() => void query.refetch()}
            />
          )}
          {query.data && query.data.data.length === 0 && (
            <EmptyState
              icon={Boxes}
              title={t('warehouse.noLotMatch')}
              description={filtered ? t('search.noMatchHint') : undefined}
            />
          )}
          {query.data && query.data.data.length > 0 && (
            <div className="grid gap-4">
              {query.data.data.map((lot) => (
                <LotCard key={lot.lot} lot={lot} />
              ))}
            </div>
          )}
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({
                  to: '/warehouse/lots',
                  search: { ...search, page: p },
                })
              }
            />
          )}
        </>
      )}
    </div>
  );
}

/** One lot: its ten units, each free or holding one receipt's crop. */
function LotCard({ lot }: { lot: LotDto }) {
  const { t, i18n } = useTranslation();
  const fmt = useFormat();
  const bengali = i18n.resolvedLanguage === 'bn';
  const byUnit = new Map(lot.units.map((u) => [u.unit, u]));
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-baseline justify-between gap-2">
        <CardTitle className="text-lg">
          {t('warehouse.lotN', { lot: fmt.number(lot.lot) })}
        </CardTitle>
        <span className="text-sm text-muted-foreground">
          {t('warehouse.unitsUsed', {
            used: fmt.number(lot.units.length),
            of: fmt.number(UNITS_PER_LOT),
          })}
        </span>
      </CardHeader>
      <CardContent>
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {Array.from({ length: UNITS_PER_LOT }, (_, i) => i + 1).map((n) => {
            const u = byUnit.get(n);
            const cell =
              'grid min-h-24 content-start gap-0.5 rounded-lg border p-2 text-sm';
            const label = (
              <span className="text-xs text-muted-foreground">
                {t('warehouse.unitN', { unit: fmt.number(n) })}
              </span>
            );
            return (
              <li key={n} className="grid">
                {u ? (
                  // The whole unit opens its receipt: a target a thumb can hit.
                  <Link
                    to="/warehouse/receipts/$receiptId"
                    params={{ receiptId: u.receiptId }}
                    className={cn(
                      cell,
                      'bg-muted/40 transition-colors hover:border-brand',
                    )}
                  >
                    {label}
                    <span className="font-medium">
                      {bengali ? u.product.nameBn : u.product.name}
                    </span>
                    <span>
                      {t('warehouse.unitKg', { kg: fmt.number(u.kg) })}
                    </span>
                    <span translate="no">{u.owner.name}</span>
                    <span className="font-mono text-xs">
                      {receiptNumber(u.receiptId)}
                    </span>
                    {u.pending && (
                      <StatusPill tone="warning" appearance="soft">
                        {t('warehouse.status.submitted')}
                      </StatusPill>
                    )}
                  </Link>
                ) : (
                  <div
                    className={cn(cell, 'border-dashed text-muted-foreground')}
                  >
                    {label}
                    <span>{t('warehouse.freeUnit')}</span>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
