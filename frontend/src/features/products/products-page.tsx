import { Link, useNavigate } from '@tanstack/react-router';
import { ChevronRight, Package, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import { useCatalogGetQuery } from '@/api/generated/catalog';
import {
  type ProductDto,
  useProductsListQuery,
} from '@/api/generated/products';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { canEditCatalog } from '@/features/catalog/catalog';
import { FilterSelect } from '@/features/people/people-list';
import { useAppSelector } from '@/store/hooks';
import { ProductForm } from './product-form';
import { ProductStatusPill } from './product-parts';
import { useProductWords } from './use-product-words';
import type { ProductSearch } from './product-utils';

const PAGE_SIZE = 20;

/**
 * The standard products: what is traded, of what quality, where and in what
 * lots. Everyone reads them; admins define new ones. Searched by words of
 * the name, the variety, the crop or the warehouse, and filtered by crop
 * and status.
 */
export function ProductsPage({ search }: { search: ProductSearch }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const role = useAppSelector((s) => s.session.user!.role);
  const editor = canEditCatalog(role);
  const bengali = i18n.resolvedLanguage === 'bn';
  const catalog = useCatalogGetQuery({}).data?.data;
  const [adding, setAdding] = useState(false);
  const page = search.page ?? 1;
  const query = useProductsListQuery({
    page,
    limit: PAGE_SIZE,
    q: search.q,
    produceCode: search.produceCode,
    status: search.status,
  });
  const set = (patch: Partial<ProductSearch>) =>
    void navigate({
      to: '/catalog/products',
      search: { ...search, ...patch, page: undefined },
    });
  const crops = (catalog?.produceTypes ?? []).filter(
    (p) => p.category !== 'perishable',
  );
  const filtered = Boolean(search.q || search.produceCode || search.status);
  const meta = query.data?.meta;

  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.products')}
        description={t('products.intro')}
        actions={
          editor && (
            <Button onClick={() => setAdding(true)} disabled={!catalog}>
              <Plus /> {t('products.add')}
            </Button>
          )
        }
      />
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.4fr)_repeat(2,minmax(0,1fr))]">
        <SearchBox
          value={search.q}
          onSearch={(q) => set({ q })}
          placeholder={t('products.search')}
        />
        <FilterSelect
          label={t('products.fields.crop')}
          items={[
            { value: '', label: t('products.anyCrop') },
            ...crops.map((c) => ({
              value: c.code,
              label: bengali ? c.nameBn : c.name,
            })),
          ]}
          value={search.produceCode ?? ''}
          onChange={(v) => set({ produceCode: v || undefined })}
        />
        <FilterSelect
          label={t('products.fields.status')}
          items={[
            { value: '', label: t('products.anyStatus') },
            { value: 'active', label: t('products.status.active') },
            { value: 'paused', label: t('products.status.paused') },
          ]}
          value={search.status ?? ''}
          onChange={(v) =>
            set({ status: (v || undefined) as ProductSearch['status'] })
          }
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
          icon={Package}
          title={filtered ? t('products.noMatch') : t('products.none')}
          description={filtered ? t('search.noMatchHint') : undefined}
        />
      )}
      {query.data && query.data.data.length > 0 && (
        <>
          <ProductTable products={query.data.data} />
          <ProductCards products={query.data.data} />
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({
                  to: '/catalog/products',
                  search: { ...search, page: p },
                })
              }
            />
          )}
        </>
      )}
      {adding && catalog && (
        <ProductForm product={null} onClose={() => setAdding(false)} />
      )}
    </div>
  );
}

function ProductTable({ products }: { products: ProductDto[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const words = useProductWords();
  return (
    <div className="hidden overflow-hidden rounded-2xl border bg-card md:block">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('products.fields.product')}</TableHead>
            <TableHead>{t('products.fields.crop')}</TableHead>
            <TableHead>{t('products.fields.site')}</TableHead>
            <TableHead>{t('products.fields.lot')}</TableHead>
            <TableHead>{t('products.fields.tick')}</TableHead>
            <TableHead>{t('products.fields.status')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.map((p) => (
            <TableRow
              key={p.code}
              className="cursor-pointer"
              onClick={() =>
                void navigate({
                  to: '/catalog/products/$code',
                  params: { code: p.code },
                })
              }
            >
              <TableCell>
                <Link
                  to="/catalog/products/$code"
                  params={{ code: p.code }}
                  className="font-semibold hover:underline"
                  onClick={(e) => e.stopPropagation()}
                >
                  {words.name(p)}
                </Link>
                <p className="font-mono text-xs text-muted-foreground">
                  {p.code}
                </p>
              </TableCell>
              <TableCell>{words.crop(p)}</TableCell>
              <TableCell>{p.site.name}</TableCell>
              <TableCell>{words.lot(p)}</TableCell>
              <TableCell>{words.tick(p)}</TableCell>
              <TableCell>
                <ProductStatusPill product={p} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function ProductCards({ products }: { products: ProductDto[] }) {
  const words = useProductWords();
  return (
    <ul className="grid gap-3 md:hidden">
      {products.map((p) => (
        <li key={p.code}>
          <Link
            to="/catalog/products/$code"
            params={{ code: p.code }}
            className="flex items-center gap-3 rounded-2xl border bg-card p-4 shadow-xs"
          >
            <div className="grid min-w-0 flex-1 gap-1">
              <p className="font-semibold">{words.name(p)}</p>
              <p className="text-sm text-muted-foreground">
                {words.crop(p)} · {p.site.name}
              </p>
              <p className="text-sm">
                {words.lot(p)} · {words.tick(p)}
              </p>
              <ProductStatusPill product={p} />
            </div>
            <ChevronRight
              aria-hidden
              className="size-5 shrink-0 text-muted-foreground"
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}
