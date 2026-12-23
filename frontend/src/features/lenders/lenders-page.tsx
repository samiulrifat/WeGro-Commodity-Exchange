import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Building2, Plus } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import { useBankListBanksQuery } from '@/api/generated/bank-list';
import {
  useLendersAddMutation,
  useLendersListQuery,
  useLendersOneQuery,
} from '@/api/generated/lenders';
import { FormError } from '@/app/auth/form-error';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { SearchSelect } from '@/components/ui/combobox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { VerifyPanel } from '@/features/audit/verify-panel';
import { VERIFIERS } from '@/features/audit/audit-utils';
import { TextField } from '@/features/catalog/entry-form';
import { useFormat } from '@/i18n/use-format';
import type { ListSearch } from '@/lib/list-search';
import { useAppSelector } from '@/store/hooks';
import { PersonBankAccountCard } from '@/features/bank-details/bank-account-card';
import { LenderCard } from './lender-card';
import { lenderName, nameBnOk } from './lender-parts';

const PAGE_SIZE = 20;

/**
 * WeGro and the partner banks that lend against receipts. The super admin
 * adds a bank from the bank list, with its Bengali name, and takes one off
 * new loans; the office reads them. Searched by either name.
 */
export function LendersPage({ search }: { search: ListSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const role = useAppSelector((s) => s.session.user!.role);
  const manage = role === 'super_admin';
  const page = search.page ?? 1;
  const [adding, setAdding] = useState(false);
  const query = useLendersListQuery({ q: search.q, page, limit: PAGE_SIZE });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.lenders')}
        description={t('lenders.intro')}
        actions={
          manage && (
            <Button className="min-h-11" onClick={() => setAdding(true)}>
              <Plus /> {t('lenders.add')}
            </Button>
          )
        }
      />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) =>
          void navigate({ to: '/people/lenders', search: { q } })
        }
        placeholder={t('lenders.search')}
      />
      {query.isLoading ? (
        <LoadingState />
      ) : query.error ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState icon={Building2} title={t('lenders.noMatch')} />
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            {rows.map((l) => (
              <LenderCard
                key={l.id}
                lender={l}
                manage={manage}
                linkStaff
                title="link"
              />
            ))}
          </div>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({
                  to: '/people/lenders',
                  search: { ...search, page: p },
                })
              }
            />
          )}
        </>
      )}
      {adding && <AddBankDialog onClose={() => setAdding(false)} />}
    </div>
  );
}

/** One lender, for the office: its card and a check against the ledger. */
export function LenderPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const role = useAppSelector((s) => s.session.user!.role);
  const query = useLendersOneQuery({ id });
  const back = (
    <Link
      to="/people/lenders"
      className={buttonVariants({
        variant: 'ghost',
        className: 'min-h-11 justify-self-start',
      })}
    >
      <ArrowLeft /> {t('lenders.back')}
    </Link>
  );
  if (!query.data) {
    return (
      <div className="grid gap-6">
        {back}
        {query.error ? (
          <ErrorState
            error={toApiError(query.error)!}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <LoadingState />
        )}
      </div>
    );
  }
  const lender = query.data.data;
  return (
    <div className="grid gap-6">
      {back}
      <PageHeader title={lenderName(lender, fmt.lang)} />
      <div className="grid max-w-3xl gap-6">
        <LenderCard lender={lender} manage={role === 'super_admin'} linkStaff />
        {/* Where a bank is paid for crop it sells (claimed on a default). */}
        {lender.kind === 'bank' && (
          <PersonBankAccountCard
            personId={lender.id}
            personName={lenderName(lender, fmt.lang)}
          />
        )}
        {VERIFIERS.has(role) && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {t('audit.verify.title')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <VerifyPanel type="lender" id={lender.id} />
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

/** A bank from the bank list, its English name as listed, and its Bengali name. */
function AddBankDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const banks = useBankListBanksQuery();
  const [add, adding] = useLendersAddMutation();
  const [bankCode, setBankCode] = useState<string | null>(null);
  const [nameBn, setNameBn] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const options = useMemo(
    () =>
      (banks.data?.data ?? []).map((b) => ({
        value: String(b.code),
        label: b.name,
      })),
    [banks.data],
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (bankCode === null || !nameBnOk(nameBn)) return;
    setError(null);
    try {
      await add({
        addLenderDto: { bankCode: Number(bankCode), nameBn: nameBn.trim() },
      }).unwrap();
      toast.success(t('lenders.added'));
      onClose();
    } catch (err) {
      setError(toApiError(err as never));
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('lenders.add')}</DialogTitle>
          <DialogDescription>{t('lenders.addText')}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <Field data-invalid={(tried && bankCode === null) || undefined}>
            <FieldLabel htmlFor="lender-bank">{t('bank.bank')}</FieldLabel>
            <SearchSelect
              id="lender-bank"
              options={options}
              value={bankCode}
              onValueChange={setBankCode}
              placeholder={t('bank.chooseBank')}
              emptyText={t('bank.noMatch')}
              disabled={banks.isLoading}
              invalid={tried && bankCode === null}
            />
            {tried && bankCode === null && (
              <FieldError>{t('bank.required.bank')}</FieldError>
            )}
          </Field>
          <TextField
            id="lender-add-name-bn"
            label={t('lenders.nameBn')}
            value={nameBn}
            maxLength={100}
            onChange={setNameBn}
            hint={t('lenders.nameBnHint')}
            error={
              tried && !nameBnOk(nameBn) ? t('lenders.nameBnNeeded') : undefined
            }
          />
          <FormError error={error ?? toApiError(banks.error)} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={adding.isLoading}>
              {adding.isLoading ? t('catalog.saving') : t('lenders.add')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
