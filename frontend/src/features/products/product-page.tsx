import { Link } from '@tanstack/react-router';
import { ArrowLeft, Pause, Pencil, Play } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type ProductDto,
  useProductsOneQuery,
  useProductsPauseMutation,
  useProductsResumeMutation,
  useProductsVersionsQuery,
} from '@/api/generated/products';
import { FormError } from '@/app/auth/form-error';
import { PageHeader } from '@/components/page-header';
import { ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { HistoryButton } from '@/features/audit/history-button';
import { canEditCatalog } from '@/features/catalog/catalog';
import { useFormat } from '@/i18n/use-format';
import { useDistrictName } from '@/i18n/use-names';
import { useAppSelector } from '@/store/hooks';
import { ProductForm } from './product-form';
import { ProductStatusPill } from './product-parts';
import { useProductWords } from './use-product-words';

/**
 * One product: what it is (crop, variety, quality, warehouse), the terms it
 * trades under now and every earlier version of them. Admins change the
 * terms and pause or resume trading.
 */
export function ProductPage({ code }: { code: string }) {
  const { t } = useTranslation();
  const role = useAppSelector((s) => s.session.user!.role);
  const editor = canEditCatalog(role);
  const query = useProductsOneQuery({ code });
  const words = useProductWords();
  const [editing, setEditing] = useState(false);
  const [move, setMove] = useState<'pause' | 'resume' | null>(null);
  const back = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Link
        to="/catalog/products"
        className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {t('nav.sub.products')}
      </Link>
      <HistoryButton type="product" id={code} />
    </div>
  );

  if (query.isLoading) return <LoadingState />;
  if (query.error || !query.data) {
    return (
      <div className="grid gap-6">
        {back}
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  }
  const p = query.data.data;
  return (
    <div className="grid gap-6">
      {back}
      <PageHeader
        title={words.name(p)}
        description={t('products.pageIntro')}
        actions={
          editor && (
            <>
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil /> {t('products.edit')}
              </Button>
              {p.status === 'active' ? (
                <Button variant="outline" onClick={() => setMove('pause')}>
                  <Pause /> {t('products.pause')}
                </Button>
              ) : (
                <Button onClick={() => setMove('resume')}>
                  <Play /> {t('products.resume')}
                </Button>
              )}
            </>
          )
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono text-sm text-muted-foreground">
          {p.code}
        </span>
        <ProductStatusPill product={p} />
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <WhatCard product={p} />
        <TermsCard product={p} />
      </div>
      <VersionsCard code={code} />
      {editing && <ProductForm product={p} onClose={() => setEditing(false)} />}
      {move && (
        <MoveDialog product={p} move={move} onClose={() => setMove(null)} />
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** What the product is: never changes once defined. */
function WhatCard({ product: p }: { product: ProductDto }) {
  const { t } = useTranslation();
  const words = useProductWords();
  const district = useDistrictName();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('products.what')}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Row label={t('products.fields.crop')}>{words.crop(p)}</Row>
          <Row label={t('products.fields.variety')}>
            {words.variety(p) ?? t('products.noVariety')}
          </Row>
          <Row label={t('products.fields.site')}>
            {p.site.name}
            <span className="block text-sm text-muted-foreground">
              {district({
                code: p.site.districtCode,
                name: p.site.districtCode,
              })}
            </span>
          </Row>
          <Row label={t('products.fields.quality')}>
            {p.qualityLimits.length === 0 ? (
              t('products.noLimits')
            ) : (
              <ul className="grid gap-0.5">
                {p.qualityLimits.map((l) => (
                  <li key={l.measure}>{words.limit(l)}</li>
                ))}
              </ul>
            )}
          </Row>
        </dl>
        <p className="mt-4 text-sm text-muted-foreground">
          {t('products.whatFixed')}
        </p>
      </CardContent>
    </Card>
  );
}

/** The terms it trades under now. */
function TermsCard({ product: p }: { product: ProductDto }) {
  const { t } = useTranslation();
  const words = useProductWords();
  const fmt = useFormat();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('products.terms')}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Row label={t('products.fields.lot')}>{words.lot(p)}</Row>
          <Row label={t('products.fields.priceUnit')}>{words.priceUnit(p)}</Row>
          <Row label={t('products.fields.tick')}>{words.tick(p)}</Row>
          <Row label={t('products.fields.priceLimit')}>
            {t('products.withinOfClose', {
              percent: words.percent(p.priceLimitPercent),
            })}
          </Row>
          <Row label={t('products.fields.version')}>
            {p.version > 0
              ? fmt.number(p.version)
              : t('products.awaitingLedger')}
          </Row>
        </dl>
      </CardContent>
    </Card>
  );
}

/** Every version of the terms the ledger holds, newest first. */
function VersionsCard({ code }: { code: string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const query = useProductsVersionsQuery({ code });
  const product = useProductsOneQuery({ code }).data?.data;
  const words = useProductWords();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('products.versions')}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {t('products.versionsText')}
        </p>
      </CardHeader>
      <CardContent>
        {query.isLoading && <LoadingState />}
        {query.error && (
          <ErrorState
            error={toApiError(query.error)!}
            onRetry={() => void query.refetch()}
          />
        )}
        {query.data && query.data.data.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t('products.noVersions')}
          </p>
        )}
        {query.data && query.data.data.length > 0 && product && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('products.fields.version')}</TableHead>
                  <TableHead>{t('products.fields.lot')}</TableHead>
                  <TableHead>{t('products.fields.tick')}</TableHead>
                  <TableHead>{t('products.fields.priceLimit')}</TableHead>
                  <TableHead>{t('products.fields.status')}</TableHead>
                  <TableHead>{t('products.fields.setAt')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {query.data.data.map((v) => {
                  const terms = { ...product, ...v };
                  return (
                    <TableRow key={v.version}>
                      <TableCell>{fmt.number(v.version)}</TableCell>
                      <TableCell>{words.lot(terms)}</TableCell>
                      <TableCell>{fmt.taka(v.tick)}</TableCell>
                      <TableCell>
                        {words.percent(v.priceLimitPercent)}
                      </TableCell>
                      <TableCell>
                        {v.active
                          ? t('products.status.active')
                          : t('products.status.paused')}
                      </TableCell>
                      <TableCell>{fmt.dateTime(v.setAt)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Pausing (no new orders) or resuming, after asking. */
function MoveDialog({
  product: p,
  move,
  onClose,
}: {
  product: ProductDto;
  move: 'pause' | 'resume';
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const words = useProductWords();
  const [pause, pausing] = useProductsPauseMutation();
  const [resume, resuming] = useProductsResumeMutation();
  const [error, setError] = useState<ApiError | null>(null);
  const busy = pausing.isLoading || resuming.isLoading;
  async function go() {
    setError(null);
    try {
      await (move === 'pause' ? pause : resume)({ code: p.code }).unwrap();
      onClose();
    } catch (e) {
      setError(toApiError(e as never));
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t(`products.${move}Title`, { name: words.name(p) })}
          </DialogTitle>
          <DialogDescription>{t(`products.${move}Text`)}</DialogDescription>
        </DialogHeader>
        <FormError error={error} />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('catalog.cancel')}
          </Button>
          <Button
            variant={move === 'pause' ? 'destructive' : 'default'}
            disabled={busy}
            onClick={() => void go()}
          >
            {busy ? t('people.actions.working') : t(`products.${move}`)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
