import { Link } from '@tanstack/react-router';
import { ArrowLeft, CheckCheck } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type AlertDetailDto,
  type AlertOutcome,
  useSurveillanceCloseMutation,
  useSurveillanceOneQuery,
} from '@/api/generated/surveillance';
import { FormError } from '@/app/auth/form-error';
import { PageHeader } from '@/components/page-header';
import { ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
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
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { useNamed } from '@/features/exchange/exchange-utils';
import { useFormat } from '@/i18n/use-format';
import { AlertStatusPill } from './alerts-page';
import { OUTCOMES, useAlertText } from './surveillance-utils';

/** How many trades the API lists on an alert. */
const TRADES_SHOWN = 100;

/**
 * One alert: why it was raised, who and what it is about, the trades that
 * set it off, and the auditor's review. An open one is closed here with an
 * outcome and a note; closing changes no trade.
 */
export function AlertPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const why = useAlertText();
  const query = useSurveillanceOneQuery({ id });
  const [closing, setClosing] = useState(false);
  const back = (
    <Link
      to="/surveillance"
      className="inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" />
      {t('nav.sub.alerts')}
    </Link>
  );
  if (query.isLoading) return <LoadingState />;
  if (query.error || !query.data) {
    return (
      <div className="grid gap-4">
        {back}
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  }
  const a = query.data.data;
  return (
    <div className="grid max-w-4xl gap-6">
      {back}
      <PageHeader
        title={t(`surveillance.rule.${a.rule}`)}
        description={t('surveillance.raised', {
          when: fmt.dateTime(a.raisedAt),
        })}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <AlertStatusPill alert={a} />
            {a.status === 'open' && (
              <Button onClick={() => setClosing(true)}>
                <CheckCheck /> {t('surveillance.close')}
              </Button>
            )}
          </div>
        }
      />
      <section className="grid gap-3 rounded-2xl border bg-card p-4">
        <h2 className="text-lg font-semibold">{t('surveillance.whyTitle')}</h2>
        <p className="text-lg">{why(a)}</p>
        <dl className="grid gap-3 sm:grid-cols-3">
          {a.product && (
            <div className="grid gap-0.5">
              <dt className="text-sm text-muted-foreground">
                {t('surveillance.product')}
              </dt>
              <dd className="font-semibold">
                {named(a.product)}{' '}
                <span className="font-mono text-sm text-muted-foreground">
                  {a.product.code}
                </span>
              </dd>
            </div>
          )}
          {a.accounts.length > 0 && (
            <div className="grid gap-0.5">
              <dt className="text-sm text-muted-foreground">
                {t('surveillance.accounts', { count: a.accounts.length })}
              </dt>
              <dd className="grid font-semibold">
                {a.accounts.map((p) => (
                  <Link
                    key={p.id}
                    to="/people/$personId"
                    params={{ personId: p.id }}
                    className="inline-flex min-h-11 w-fit items-center hover:underline"
                    translate="no"
                  >
                    {p.fullName}
                  </Link>
                ))}
              </dd>
            </div>
          )}
          <div className="grid gap-0.5">
            <dt className="text-sm text-muted-foreground">
              {t('surveillance.lastSeenLabel')}
            </dt>
            <dd className="font-semibold">{fmt.dateTime(a.lastSeenAt)}</dd>
          </div>
          {a.endedAt && (
            <div className="grid gap-0.5">
              <dt className="text-sm text-muted-foreground">
                {t('surveillance.endedAt')}
              </dt>
              <dd className="font-semibold">{fmt.dateTime(a.endedAt)}</dd>
            </div>
          )}
        </dl>
      </section>
      {a.status === 'closed' && <Review alert={a} />}
      {a.trades.length > 0 && <Trades alert={a} />}
      {closing && <CloseDialog id={a.id} onClose={() => setClosing(false)} />}
    </div>
  );
}

/** The auditor's outcome and note. */
function Review({ alert: a }: { alert: AlertDetailDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  return (
    <section className="grid gap-2 rounded-2xl border bg-card p-4">
      <h2 className="text-lg font-semibold">
        {a.outcome && t(`surveillance.outcome.${a.outcome}`)}
      </h2>
      {a.note && (
        <p className="whitespace-pre-line" translate="no">
          {a.note}
        </p>
      )}
      {a.closedBy && a.closedAt && (
        <p className="text-sm text-muted-foreground">
          {t('surveillance.closedBy')}{' '}
          <span translate="no">{a.closedBy.fullName}</span>
          {' · '}
          {fmt.dateTime(a.closedAt)}
        </p>
      )}
    </section>
  );
}

/** The trades that set it off, newest first, each with its own figures. */
function Trades({ alert: a }: { alert: AlertDetailDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const why = useAlertText();
  return (
    <section className="grid gap-3 rounded-2xl border bg-card p-4">
      <h2 className="text-lg font-semibold">{t('surveillance.trades')}</h2>
      {a.hits > TRADES_SHOWN && (
        <p className="text-sm text-muted-foreground">
          {t('surveillance.tradesShown', { n: fmt.number(TRADES_SHOWN) })}
        </p>
      )}
      <ul className="divide-y">
        {a.trades.map((x) => (
          <li key={x.tradeId} className="grid gap-1 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link
                to="/exchange/trades/$tradeId"
                params={{ tradeId: String(x.tradeId) }}
                className="inline-flex min-h-11 items-center font-semibold hover:underline"
              >
                {t('surveillance.tradeNo', { id: fmt.number(x.tradeId) })}
              </Link>
              <span className="text-sm text-muted-foreground">
                {named(x.product)} · {fmt.dateTime(x.tradedAt)}
              </span>
            </div>
            <p className="text-sm">
              {why({ rule: a.rule, product: x.product, figures: x.figures })}
            </p>
            <p className="text-sm text-muted-foreground">
              {t('surveillance.buyer')}:{' '}
              <span translate="no">{x.buyer.fullName}</span>
              {' · '}
              {t('surveillance.seller')}:{' '}
              <span translate="no">{x.seller.fullName}</span>
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The auditor says what they found; the alert closes. */
function CloseDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [close] = useSurveillanceCloseMutation();
  const [outcome, setOutcome] = useState<AlertOutcome | null>(null);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const problems = { outcome: !outcome, note: note.trim().length < 3 };
  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (problems.outcome || problems.note) return;
    setError(null);
    setBusy(true);
    try {
      await close({
        id,
        closeAlertDto: { outcome: outcome!, note: note.trim() },
      }).unwrap();
      toast.success(t('surveillance.closed'));
      onClose();
    } catch (err) {
      setError(toApiError(err as never));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('surveillance.close')}</DialogTitle>
          <DialogDescription>{t('surveillance.closeText')}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <FieldSet data-invalid={(tried && problems.outcome) || undefined}>
            <FieldLegend variant="label">
              {t('surveillance.outcomeLabel')}
            </FieldLegend>
            <RadioGroup
              value={outcome ?? ''}
              onValueChange={(v) => setOutcome(v as AlertOutcome)}
              className="gap-2"
            >
              {OUTCOMES.map((o) => (
                <Field key={o} orientation="horizontal">
                  <RadioGroupItem value={o} id={`outcome-${o}`} />
                  <FieldLabel htmlFor={`outcome-${o}`} className="font-normal">
                    {t(`surveillance.outcome.${o}`)}
                  </FieldLabel>
                </Field>
              ))}
            </RadioGroup>
            {tried && problems.outcome && (
              <FieldError>{t('catalog.required.choose')}</FieldError>
            )}
          </FieldSet>
          <Field data-invalid={(tried && problems.note) || undefined}>
            <FieldLabel htmlFor="alert-note">
              {t('surveillance.note')}
            </FieldLabel>
            <Textarea
              id="alert-note"
              rows={4}
              maxLength={1000}
              value={note}
              aria-invalid={(tried && problems.note) || undefined}
              onChange={(e) => setNote(e.target.value)}
            />
            {tried && problems.note && (
              <FieldError>{t('surveillance.noteRule')}</FieldError>
            )}
          </Field>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t('people.actions.working') : t('surveillance.close')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
