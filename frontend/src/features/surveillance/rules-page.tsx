import { useNavigate } from '@tanstack/react-router';
import { History, Save } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type SettingsChangeDto,
  type SurveillanceSettingsBody,
  useSurveillanceGetSettingsQuery,
  useSurveillanceSetSettingsMutation,
  useSurveillanceSettingsChangesQuery,
} from '@/api/generated/surveillance';
import { FormError } from '@/app/auth/form-error';
import { actsAs } from '@/app/navigation';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useFormat } from '@/i18n/use-format';
import { latinDigits } from '@/lib/format';
import { useAppSelector } from '@/store/hooks';
import {
  plainPercent,
  RULES,
  type SurveillanceSearch,
} from './surveillance-utils';

const PAGE_SIZE = 20;

type Values = SurveillanceSettingsBody;
type Key = keyof Values;
type NumberKey = Exclude<
  Key,
  'priceFarEnabled' | 'pairEnabled' | 'moveEnabled' | 'holdingEnabled'
>;
/** What is typed into each number field. */
type Typed = Record<NumberKey, string>;

/** 0.01 to 100, with at most two places (as the API takes it). */
const PERCENT = /^(100(\.0{1,2})?|[1-9]\d?(\.\d{1,2})?|0\.(0[1-9]|[1-9]\d?))$/;

/** Each rule's switch and its fields, with whole-number ranges. */
const RULE_FIELDS = {
  'price-far': {
    on: 'priceFarEnabled',
    fields: [
      ['priceFarPercent', 'percent'],
      ['priceFarHours', [1, 720]],
    ],
  },
  'price-move': {
    on: 'moveEnabled',
    fields: [
      ['movePercent', 'percent'],
      ['moveMinutes', [1, 1440]],
    ],
  },
  'pair-trading': {
    on: 'pairEnabled',
    fields: [
      ['pairTrades', [2, 1000]],
      ['pairDays', [1, 365]],
    ],
  },
  holding: {
    on: 'holdingEnabled',
    fields: [
      ['holdingPercent', 'percent'],
      ['holdingMinKg', [0, 100_000_000]],
    ],
  },
} as const satisfies Record<
  (typeof RULES)[number],
  {
    on: Exclude<Key, NumberKey>;
    fields: ReadonlyArray<
      readonly [NumberKey, 'percent' | readonly [number, number]]
    >;
  }
>;

/** A field's check: a percentage, or a whole number in a range. */
type Rule = 'percent' | readonly [number, number];
type FieldDef = readonly [NumberKey, Rule];

/** Every number field with its check. */
const ALL_FIELDS: readonly FieldDef[] = Object.values(RULE_FIELDS).flatMap(
  (r): readonly FieldDef[] => r.fields,
);

/** Whether a typed value passes its field's rule. */
function fits(text: string, rule: Rule): boolean {
  const v = latinDigits(text.trim());
  if (rule === 'percent') return PERCENT.test(v);
  if (!/^\d{1,9}$/.test(v)) return false;
  return Number(v) >= rule[0] && Number(v) <= rule[1];
}

const typedOf = (s: Values): Typed => ({
  priceFarPercent: plainPercent(s.priceFarPercent),
  priceFarHours: String(s.priceFarHours),
  pairTrades: String(s.pairTrades),
  pairDays: String(s.pairDays),
  movePercent: plainPercent(s.movePercent),
  moveMinutes: String(s.moveMinutes),
  holdingPercent: plainPercent(s.holdingPercent),
  holdingMinKg: String(s.holdingMinKg),
});

/**
 * What the market rules watch for, across every product: each rule on or
 * off with its thresholds. Admins change them; auditors read them. Every
 * change is listed below, found by who made it.
 */
export function RulesPage({ search }: { search: SurveillanceSearch }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const role = useAppSelector((s) => s.session.user!.role);
  const sets = actsAs(role, 'admin');
  const query = useSurveillanceGetSettingsQuery();
  const s = query.data?.data;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t('nav.sub.surveillanceRules')}
        description={t('surveillance.rulesIntro')}
      />
      {query.isLoading ? (
        <LoadingState />
      ) : query.error || !s ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {s.updatedBy ? (
              <>
                {t('surveillance.updatedBy')}{' '}
                <span translate="no">{s.updatedBy.fullName}</span>
                {' · '}
                {fmt.dateTime(s.updatedAt)}
              </>
            ) : (
              t('surveillance.neverChanged')
            )}
            {!sets && <> {t('surveillance.readOnly')}</>}
          </p>
          {/* Saved (here or elsewhere): start again from what is stored. */}
          <RulesForm key={String(s.updatedAt)} settings={s} editable={sets} />
        </>
      )}
      <Changes search={search} />
    </div>
  );
}

function RulesForm({
  settings,
  editable,
}: {
  settings: Values;
  editable: boolean;
}) {
  const { t } = useTranslation();
  const [save] = useSurveillanceSetSettingsMutation();
  const [on, setOn] = useState({
    priceFarEnabled: settings.priceFarEnabled,
    moveEnabled: settings.moveEnabled,
    pairEnabled: settings.pairEnabled,
    holdingEnabled: settings.holdingEnabled,
  });
  const [typed, setTyped] = useState<Typed>(() => typedOf(settings));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const bad = (k: NumberKey) =>
    !fits(typed[k], ALL_FIELDS.find(([f]) => f === k)![1]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (ALL_FIELDS.some(([k]) => bad(k))) return;
    setError(null);
    setBusy(true);
    const text = (k: NumberKey) => latinDigits(typed[k].trim());
    const whole = (k: NumberKey) => Number(text(k));
    try {
      await save({
        surveillanceSettingsBody: {
          ...on,
          priceFarPercent: text('priceFarPercent'),
          priceFarHours: whole('priceFarHours'),
          pairTrades: whole('pairTrades'),
          pairDays: whole('pairDays'),
          movePercent: text('movePercent'),
          moveMinutes: whole('moveMinutes'),
          holdingPercent: text('holdingPercent'),
          holdingMinKg: whole('holdingMinKg'),
        },
      }).unwrap();
      toast.success(t('surveillance.saved'));
      setTried(false);
    } catch (err) {
      setError(toApiError(err as never));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="grid gap-4">
      <div className="grid gap-4 xl:grid-cols-2">
        {RULES.map((rule) => {
          const r = RULE_FIELDS[rule];
          return (
            <fieldset
              key={rule}
              className="grid gap-4 rounded-2xl border bg-card p-4"
            >
              <legend className="sr-only">
                {t(`surveillance.rule.${rule}`)}
              </legend>
              <Field orientation="horizontal">
                <Switch
                  id={`rule-${rule}`}
                  checked={on[r.on]}
                  disabled={!editable}
                  onCheckedChange={(v) => setOn((o) => ({ ...o, [r.on]: v }))}
                />
                <div className="grid gap-0.5">
                  <FieldLabel htmlFor={`rule-${rule}`} className="text-base">
                    {t(`surveillance.rule.${rule}`)}
                  </FieldLabel>
                  <FieldDescription>
                    {t(`surveillance.ruleText.${rule}`)}
                  </FieldDescription>
                </div>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                {r.fields.map(([k, check]) => (
                  <Field key={k} data-invalid={(tried && bad(k)) || undefined}>
                    <FieldLabel htmlFor={`field-${k}`}>
                      {t(`surveillance.field.${k}`)}
                    </FieldLabel>
                    <Input
                      id={`field-${k}`}
                      inputMode={check === 'percent' ? 'decimal' : 'numeric'}
                      value={typed[k]}
                      disabled={!editable}
                      aria-invalid={(tried && bad(k)) || undefined}
                      onChange={(e) =>
                        setTyped((v) => ({ ...v, [k]: e.target.value }))
                      }
                    />
                    {tried && bad(k) && (
                      <FieldError>
                        {check === 'percent'
                          ? t('surveillance.percentRule')
                          : t('surveillance.wholeRule', {
                              min: check[0],
                              max: check[1],
                            })}
                      </FieldError>
                    )}
                  </Field>
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>
      {editable && (
        <>
          <FormError error={error} />
          <Button type="submit" disabled={busy} className="w-fit">
            <Save />
            {busy ? t('people.actions.working') : t('surveillance.save')}
          </Button>
        </>
      )}
    </form>
  );
}

/** Each change of the thresholds, newest first: who, when, what changed. */
function Changes({ search }: { search: SurveillanceSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const page = search.page ?? 1;
  const query = useSurveillanceSettingsChangesQuery({
    q: search.q,
    page,
    limit: PAGE_SIZE,
  });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  const go = (patch: Partial<SurveillanceSearch>) =>
    void navigate({
      to: '/surveillance/rules',
      search: { ...search, ...patch },
    });
  return (
    <section className="grid gap-4">
      <h2 className="text-lg font-semibold">{t('surveillance.changes')}</h2>
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => go({ q: q && latinDigits(q), page: undefined })}
        placeholder={t('surveillance.searchChanges')}
      />
      {query.isLoading ? (
        <LoadingState />
      ) : query.error ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={History}
          title={
            search.q
              ? t('surveillance.noChangeMatch')
              : t('surveillance.noChanges')
          }
        />
      ) : (
        <>
          <ul className="grid gap-3">
            {rows.map((c) => (
              <li key={c.id}>
                <ChangeCard change={c} />
              </li>
            ))}
          </ul>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) => go({ page: p })}
            />
          )}
        </>
      )}
    </section>
  );
}

function ChangeCard({ change: c }: { change: SettingsChangeDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const word = (k: Key, v: string | number | boolean): string =>
    typeof v === 'boolean'
      ? v
        ? t('surveillance.on')
        : t('surveillance.off')
      : k.endsWith('Percent')
        ? `${fmt.number(plainPercent(String(v)))}%`
        : k === 'holdingMinKg'
          ? t('exchange.kg', { kg: Number(v) })
          : fmt.number(v);
  const label = (k: Key): string => {
    const rule = t(`surveillance.rule.${ruleOf(k)}`);
    return k.endsWith('Enabled')
      ? rule
      : `${rule} · ${t(`surveillance.field.${k as NumberKey}`)}`;
  };
  const changed = (Object.keys(c.after) as Key[]).filter(
    (k) => c.before[k] !== c.after[k],
  );
  return (
    <article className="grid gap-2 rounded-2xl border bg-card p-4">
      <p className="text-sm text-muted-foreground">
        <span translate="no">{c.changedBy.fullName}</span>
        {' · '}
        {fmt.dateTime(c.changedAt)}
      </p>
      <ul className="grid gap-1">
        {changed.map((k) => (
          <li key={k}>
            <span className="text-muted-foreground">{label(k)}:</span>{' '}
            {word(k, c.before[k])} → <strong>{word(k, c.after[k])}</strong>
          </li>
        ))}
      </ul>
    </article>
  );
}

/** The rule a switch or threshold belongs to. */
function ruleOf(k: Key): (typeof RULES)[number] {
  return RULES.find(
    (r) =>
      RULE_FIELDS[r].on === k || RULE_FIELDS[r].fields.some(([f]) => f === k),
  )!;
}
