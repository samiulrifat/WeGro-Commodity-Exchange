import { useNavigate } from '@tanstack/react-router';
import { Building2, Pencil, Plus, UserMinus, UserPlus } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import { useCatalogGetQuery } from '@/api/generated/catalog';
import { useParticipantsListQuery } from '@/api/generated/participants';
import {
  type CreateSiteDto,
  type SiteDto,
  useWarehouseAddInspectorMutation,
  useWarehouseAssignOperatorMutation,
  useWarehouseCloseSiteMutation,
  useWarehouseCreateSiteMutation,
  useWarehouseListSitesQuery,
  useWarehouseRemoveInspectorMutation,
  useWarehouseReopenSiteMutation,
  useWarehouseUpdateSiteMutation,
} from '@/api/generated/warehouse';
import { FormError } from '@/app/auth/form-error';
import { PageHeader } from '@/components/page-header';
import { SearchBox } from '@/components/search-box';
import { StatusPill } from '@/components/status-pill';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { SearchSelect } from '@/components/ui/combobox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useFormat } from '@/i18n/use-format';
import { cn } from '@/lib/utils';
import { useAppSelector } from '@/store/hooks';
import { actsAs } from '@/app/navigation';
import { type SiteListSearch, wholeNumber } from './receipt-utils';
import { useDistrictName } from '@/i18n/use-names';

type SiteMove = 'close' | 'reopen';
const STATES = ['all', 'open', 'closed'] as const;

/**
 * The warehouses and cold stores WeGro works with. Admins add them, keep
 * their details current, close them to new goods, and say who works where.
 */
export function SitesPage({ search }: { search: SiteListSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const role = useAppSelector((s) => s.session.user!.role);
  const admin = actsAs(role, 'admin');
  const query = useWarehouseListSitesQuery({
    q: search.q,
    state: search.state,
  });
  const [editing, setEditing] = useState<SiteDto | 'new' | null>(null);
  const set = (patch: Partial<SiteListSearch>) =>
    void navigate({ to: '/warehouse/sites', search: { ...search, ...patch } });
  const state = search.state ?? 'all';
  const operator = role === 'warehouse';
  const inspector = role === 'inspector';

  return (
    <div className="grid gap-6">
      <PageHeader
        title={
          operator
            ? t('nav.sub.mySite')
            : inspector
              ? t('nav.sub.mySites')
              : t('nav.sub.sites')
        }
        description={t(
          `warehouse.sitesIntro.${admin ? 'admin' : operator ? 'operator' : inspector ? 'inspector' : 'other'}`,
        )}
        actions={
          admin && (
            <Button onClick={() => setEditing('new')}>
              <Plus /> {t('warehouse.addSite')}
            </Button>
          )
        }
      />
      {!operator && (
        <>
          <div
            role="tablist"
            aria-label={t('warehouse.siteState')}
            className="flex gap-2"
          >
            {STATES.map((x) => (
              <button
                key={x}
                type="button"
                role="tab"
                aria-selected={state === x}
                onClick={() => set({ state: x === 'all' ? undefined : x })}
                className={cn(
                  'min-h-11 shrink-0 rounded-full border px-5 text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                  state === x
                    ? 'border-ink bg-ink text-ink-foreground'
                    : 'bg-card hover:bg-muted',
                )}
              >
                {t(`warehouse.siteTab.${x}`)}
              </button>
            ))}
          </div>
          <SearchBox
            className="lg:max-w-xl"
            value={search.q}
            onSearch={(q) => set({ q })}
            placeholder={t('warehouse.searchSites')}
          />
        </>
      )}
      {query.isLoading && <LoadingState />}
      {query.error && (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      )}
      {query.data && query.data.data.length === 0 && (
        <EmptyState
          icon={Building2}
          title={
            search.q
              ? t('warehouse.noSiteMatch')
              : operator
                ? t('warehouse.noOwnSite')
                : inspector
                  ? t('warehouse.noInspectedSites')
                  : t('warehouse.noSites')
          }
          description={search.q ? t('search.noMatchHint') : undefined}
        />
      )}
      <ul className="grid gap-4 md:grid-cols-2">
        {(query.data?.data ?? []).map((s) => (
          <li key={s.id}>
            <SiteCard site={s} admin={admin} onEdit={() => setEditing(s)} />
          </li>
        ))}
      </ul>
      {editing && (
        <SiteForm
          site={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function SiteCard({
  site: s,
  admin,
  onEdit,
}: {
  site: SiteDto;
  admin: boolean;
  onEdit: () => void;
}) {
  const districtName = useDistrictName();
  const { t } = useTranslation();
  const fmt = useFormat();
  const [move, setMove] = useState<SiteMove | null>(null);
  const [adding, setAdding] = useState<SiteStaff | null>(null);
  const [removing, setRemoving] = useState<{
    kind: SiteStaff;
    person: Named;
  } | null>(null);
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold">{s.name}</h3>
        <StatusPill
          tone={
            s.closed
              ? 'neutral'
              : s.status === 'registered'
                ? 'success'
                : 'warning'
          }
          appearance="soft"
        >
          {s.closed
            ? t('warehouse.siteClosed')
            : t(`warehouse.siteStatus.${s.status}`)}
        </StatusPill>
      </div>
      <p className="text-sm text-muted-foreground">
        {t(`warehouse.storageType.${s.storageType}`)} ·{' '}
        {districtName({ code: s.districtCode, name: s.districtName })}
        {` · ${t('warehouse.lotsOf', {
          count: s.lotCount,
          free: fmt.number(s.lotCount * 10 - s.unitsUsed),
        })}`}
      </p>
      <p translate="no" className="text-sm">
        {s.address}
      </p>
      {s.closed && s.closedAt && (
        <p className="text-sm text-muted-foreground">
          {t('warehouse.closedSince', { at: fmt.date(s.closedAt) })}
        </p>
      )}
      {SITE_STAFF.map((kind) => (
        <div key={kind} className="grid gap-1.5">
          <p className="text-sm font-medium">{t(WORDS[kind].list)}</p>
          {staffOf(s, kind).length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t(WORDS[kind].none)}
            </p>
          ) : (
            <ul className="grid gap-1">
              {staffOf(s, kind).map((o) => (
                <li
                  key={o.id}
                  className="flex items-center justify-between gap-2 text-sm"
                >
                  <span>{o.name}</span>
                  {admin && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setRemoving({ kind, person: o })}
                    >
                      <UserMinus /> {t(WORDS[kind].remove)}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {admin && s.status === 'registered' && (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={onEdit}>
            <Pencil /> {t('warehouse.editSite')}
          </Button>
          {!s.closed &&
            SITE_STAFF.map((kind) => (
              <Button
                key={kind}
                variant="outline"
                size="sm"
                onClick={() => setAdding(kind)}
              >
                <UserPlus /> {t(WORDS[kind].add)}
              </Button>
            ))}
          <Button
            variant={s.closed ? 'outline' : 'ghost'}
            size="sm"
            onClick={() => setMove(s.closed ? 'reopen' : 'close')}
          >
            {s.closed ? t('warehouse.reopenSite') : t('warehouse.closeSite')}
          </Button>
        </div>
      )}
      {move && (
        <SiteMoveDialog site={s} move={move} onClose={() => setMove(null)} />
      )}
      {adding && (
        <AddStaffDialog
          kind={adding}
          site={s}
          onClose={() => setAdding(null)}
        />
      )}
      {removing && (
        <RemoveStaffDialog
          kind={removing.kind}
          site={s}
          person={removing.person}
          onClose={() => setRemoving(null)}
        />
      )}
    </article>
  );
}

/** Adds a site, or changes one (only the details that changed are sent). */
function SiteForm({
  site,
  onClose,
}: {
  site: SiteDto | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const catalog = useCatalogGetQuery({});
  const [create, creating] = useWarehouseCreateSiteMutation();
  const [update, updating] = useWarehouseUpdateSiteMutation();
  const [name, setName] = useState(site?.name ?? '');
  const [district, setDistrict] = useState<string | null>(
    site?.districtCode ?? null,
  );
  const [address, setAddress] = useState(site?.address ?? '');
  const [type, setType] = useState<CreateSiteDto['storageType']>(
    site?.storageType ?? 'warehouse',
  );
  const [lots, setLots] = useState(site ? String(site.lotCount) : '');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const districts = useMemo(
    () =>
      (catalog.data?.data.districts ?? []).map((d) => ({
        value: d.code,
        label: d.name,
      })),
    [catalog.data],
  );
  const lotCount = wholeNumber(lots);
  const missing = {
    name: name.trim().length < 2,
    district: !district,
    address: address.trim().length < 5,
    lots:
      lotCount === null ||
      Number.isNaN(lotCount) ||
      lotCount < 1 ||
      lotCount > 100_000,
  };
  const show = (k: keyof typeof missing) => tried && missing[k];
  const busy = creating.isLoading || updating.isLoading;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.values(missing).some(Boolean)) return;
    setError(null);
    const values = {
      name: name.trim(),
      districtCode: district!,
      address: address.trim(),
      storageType: type,
      lotCount: lotCount!,
    };
    try {
      if (!site) {
        await create({ createSiteDto: values as CreateSiteDto }).unwrap();
        toast.success(t('warehouse.siteAdded'));
      } else {
        const changed = Object.fromEntries(
          Object.entries(values).filter(
            ([k, v]) => site[k as keyof SiteDto] !== v,
          ),
        );
        if (Object.keys(changed).length > 0) {
          await update({ id: site.id, updateSiteDto: changed }).unwrap();
        }
        toast.success(t('warehouse.siteSaved'));
      }
      onClose();
    } catch (err) {
      setError(toApiError(err as never));
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {site ? t('warehouse.editSite') : t('warehouse.addSite')}
          </DialogTitle>
          <DialogDescription>
            {site ? t('warehouse.editSiteText') : t('warehouse.addSiteText')}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <Field data-invalid={show('name') || undefined}>
            <FieldLabel htmlFor="site-name">
              {t('warehouse.siteName')}
            </FieldLabel>
            <Input
              id="site-name"
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={show('name') || undefined}
            />
            {show('name') && (
              <FieldError>{t('warehouse.required.siteName')}</FieldError>
            )}
          </Field>
          <Field data-invalid={show('district') || undefined}>
            <FieldLabel htmlFor="site-district">
              {t('warehouse.district')}
            </FieldLabel>
            <SearchSelect
              id="site-district"
              options={districts}
              value={district}
              onValueChange={setDistrict}
              placeholder={t('warehouse.chooseDistrict')}
              emptyText={t('bank.noMatch')}
              invalid={show('district')}
            />
            {show('district') && (
              <FieldError>{t('warehouse.required.district')}</FieldError>
            )}
          </Field>
          <Field data-invalid={show('address') || undefined}>
            <FieldLabel htmlFor="site-address">
              {t('warehouse.address')}
            </FieldLabel>
            <Input
              id="site-address"
              maxLength={300}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              aria-invalid={show('address') || undefined}
            />
            {show('address') && (
              <FieldError>{t('warehouse.required.address')}</FieldError>
            )}
          </Field>
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">
              {t('warehouse.storage')}
            </legend>
            <RadioGroup
              value={type}
              onValueChange={(v) => setType(v as CreateSiteDto['storageType'])}
              className="grid gap-2 sm:grid-cols-2"
            >
              {(['warehouse', 'cold_storage'] as const).map((x) => (
                <Field
                  key={x}
                  orientation="horizontal"
                  className="rounded-lg border px-3 py-2"
                >
                  <RadioGroupItem id={`site-type-${x}`} value={x} />
                  <FieldLabel
                    htmlFor={`site-type-${x}`}
                    className="font-normal"
                  >
                    {t(`warehouse.storageType.${x}`)}
                  </FieldLabel>
                </Field>
              ))}
            </RadioGroup>
          </fieldset>
          <Field data-invalid={show('lots') || undefined}>
            <FieldLabel htmlFor="site-lots">
              {t('warehouse.lotCount')}
            </FieldLabel>
            <Input
              id="site-lots"
              inputMode="numeric"
              value={lots}
              onChange={(e) => setLots(e.target.value)}
              aria-invalid={show('lots') || undefined}
            />
            {show('lots') ? (
              <FieldError>{t('warehouse.required.lots')}</FieldError>
            ) : (
              <FieldDescription>
                {lotCount && !Number.isNaN(lotCount)
                  ? t('warehouse.lotCountHint', {
                      units: fmt.number(lotCount * 10),
                    })
                  : t('warehouse.lotCountText')}
              </FieldDescription>
            )}
          </Field>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy
                ? t('people.actions.working')
                : site
                  ? t('warehouse.saveSite')
                  : t('warehouse.addSite')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SiteMoveDialog({
  site: s,
  move,
  onClose,
}: {
  site: SiteDto;
  move: SiteMove;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [close, closing] = useWarehouseCloseSiteMutation();
  const [reopen, reopening] = useWarehouseReopenSiteMutation();
  const [error, setError] = useState<ApiError | null>(null);
  const busy = closing.isLoading || reopening.isLoading;
  async function go() {
    setError(null);
    try {
      await (
        move === 'close' ? close({ id: s.id }) : reopen({ id: s.id })
      ).unwrap();
      toast.success(t(`warehouse.siteMoved.${move}`, { name: s.name }));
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
            {t(`warehouse.siteMoveTitle.${move}`, { name: s.name })}
          </DialogTitle>
          <DialogDescription>
            {t(`warehouse.siteMoveText.${move}`)}
          </DialogDescription>
        </DialogHeader>
        <FormError error={error} />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('catalog.cancel')}
          </Button>
          <Button
            variant={move === 'close' ? 'destructive' : 'default'}
            disabled={busy}
            onClick={() => void go()}
          >
            {busy
              ? t('people.actions.working')
              : move === 'close'
                ? t('warehouse.closeSite')
                : t('warehouse.reopenSite')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Named = { id: string; name: string };

/** Who works at a site: its operators, and the quality inspectors who cover it. */
type SiteStaff = 'operator' | 'inspector';
const SITE_STAFF: readonly SiteStaff[] = ['operator', 'inspector'];
const staffOf = (s: SiteDto, kind: SiteStaff): Named[] =>
  kind === 'operator' ? s.operators : s.inspectors;

/** The words for each, and who may be chosen. */
const WORDS = {
  operator: {
    role: 'warehouse',
    list: 'warehouse.operators',
    none: 'warehouse.noOperators',
    add: 'warehouse.addOperator',
    addTo: 'warehouse.addOperatorTo',
    addText: 'warehouse.addOperatorText',
    noChoices: 'warehouse.noOperatorChoices',
    added: 'warehouse.operatorAdded',
    remove: 'warehouse.removeOperator',
    removeTitle: 'warehouse.removeOperatorTitle',
    removeText: 'warehouse.removeOperatorText',
    removed: 'warehouse.operatorRemoved',
  },
  inspector: {
    role: 'inspector',
    list: 'warehouse.inspectors',
    none: 'warehouse.noInspectors',
    add: 'warehouse.addInspector',
    addTo: 'warehouse.addInspectorTo',
    addText: 'warehouse.addInspectorText',
    noChoices: 'warehouse.noInspectorChoices',
    added: 'warehouse.inspectorAdded',
    remove: 'warehouse.removeInspector',
    removeTitle: 'warehouse.removeInspectorTitle',
    removeText: 'warehouse.removeInspectorText',
    removed: 'warehouse.inspectorRemoved',
  },
} as const;

/**
 * Puts a verified person at this site: an operator (moving them from any
 * other site), or an inspector (who may cover others too).
 */
function AddStaffDialog({
  kind,
  site: s,
  onClose,
}: {
  kind: SiteStaff;
  site: SiteDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const words = WORDS[kind];
  const [q, setQ] = useState<string | undefined>();
  const people = useParticipantsListQuery({
    role: words.role,
    status: 'verified',
    q,
    limit: 50,
  });
  const [assign, assigning] = useWarehouseAssignOperatorMutation();
  const [addInspector, adding] = useWarehouseAddInspectorMutation();
  const [error, setError] = useState<ApiError | null>(null);
  const here = new Set(staffOf(s, kind).map((o) => o.id));
  const choices = (people.data?.data ?? []).filter((p) => !here.has(p.id));
  const busy = assigning.isLoading || adding.isLoading;

  async function pick(id: string, name: string) {
    setError(null);
    try {
      await (
        kind === 'operator'
          ? assign({ operatorId: id, assignOperatorDto: { siteId: s.id } })
          : addInspector({ id: s.id, inspectorId: id })
      ).unwrap();
      toast.success(t(words.added, { name, site: s.name }));
      onClose();
    } catch (e) {
      setError(toApiError(e as never));
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(words.addTo, { site: s.name })}</DialogTitle>
          <DialogDescription>{t(words.addText)}</DialogDescription>
        </DialogHeader>
        <SearchBox
          value={q}
          onSearch={setQ}
          placeholder={t('warehouse.findPerson')}
        />
        {people.isLoading && <LoadingState />}
        {people.data && choices.length === 0 && (
          <p className="text-sm text-muted-foreground">{t(words.noChoices)}</p>
        )}
        <ul className="grid max-h-72 gap-1.5 overflow-y-auto">
          {choices.map((p) => (
            <li key={p.id}>
              <Button
                variant="outline"
                className="w-full justify-start"
                disabled={busy}
                onClick={() => void pick(p.id, p.fullName)}
              >
                <UserPlus /> {p.fullName}
              </Button>
            </li>
          ))}
        </ul>
        <FormError error={error} />
      </DialogContent>
    </Dialog>
  );
}

function RemoveStaffDialog({
  kind,
  site: s,
  person,
  onClose,
}: {
  kind: SiteStaff;
  site: SiteDto;
  person: Named;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const words = WORDS[kind];
  const [assign, assigning] = useWarehouseAssignOperatorMutation();
  const [removeInspector, removing] = useWarehouseRemoveInspectorMutation();
  const [error, setError] = useState<ApiError | null>(null);
  const busy = assigning.isLoading || removing.isLoading;
  async function go() {
    setError(null);
    try {
      await (
        kind === 'operator'
          ? assign({
              operatorId: person.id,
              assignOperatorDto: { siteId: null },
            })
          : removeInspector({ id: s.id, inspectorId: person.id })
      ).unwrap();
      toast.success(t(words.removed, { name: person.name }));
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
            {t(words.removeTitle, { name: person.name, site: s.name })}
          </DialogTitle>
          <DialogDescription>{t(words.removeText)}</DialogDescription>
        </DialogHeader>
        <FormError error={error} />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('catalog.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => void go()}
          >
            {busy ? t('people.actions.working') : t(words.remove)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
