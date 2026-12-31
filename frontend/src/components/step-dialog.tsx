import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import { FormError } from '@/app/auth/form-error';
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
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { toPoisha, typedTaka } from '@/lib/money';
import { cn } from '@/lib/utils';

/** A row of pill tabs over a list. */
export function PillTabs<T extends string>({
  tabs,
  current,
  label,
  word,
  onPick,
}: {
  tabs: readonly T[];
  current: T;
  label: string;
  word: (tab: T) => string;
  onPick: (tab: T) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
    >
      {tabs.map((x) => (
        <button
          key={x}
          type="button"
          role="tab"
          aria-selected={current === x}
          onClick={() => onPick(x)}
          className={cn(
            'min-h-11 shrink-0 rounded-full border px-5 text-sm font-semibold whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
            current === x
              ? 'border-ink bg-ink text-ink-foreground'
              : 'bg-card hover:bg-muted',
          )}
        >
          {word(x)}
        </button>
      ))}
    </div>
  );
}

/** What a step asks for, beyond a yes. */
export interface StepValues {
  amount?: string;
  reference?: string;
  reason?: string;
  /** Optional, unlike the reason. */
  note?: string;
}

/**
 * One step on a record: a question, the fields it needs (an
 * amount, a bank reference, a reason; each checked here first), and the
 * API's answer when it refuses.
 */
export function StepDialog({
  title,
  text,
  fields = [],
  initial = {},
  maxAmount,
  labels = {},
  confirm,
  destructive,
  done,
  onSubmit,
  onClose,
}: {
  title: string;
  text: string;
  fields?: ReadonlyArray<keyof StepValues>;
  initial?: StepValues;
  /** The most the amount may be, in taka. */
  maxAmount?: string;
  /** What the amount, the reason and the note are called here, if not that. */
  labels?: { amount?: string; reason?: string; note?: string };
  confirm: string;
  destructive?: boolean;
  /** Said once it is done. */
  done: string;
  onSubmit: (values: StepValues) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState<StepValues>(initial);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const asks = (f: keyof StepValues) => fields.includes(f);
  const typed = typedTaka(values.amount ?? '');
  const problems = {
    amount:
      asks('amount') &&
      (typed === null ||
        toPoisha(typed) <= 0n ||
        (maxAmount !== undefined && toPoisha(typed) > toPoisha(maxAmount))),
    reference: asks('reference') && !values.reference?.trim(),
    reason: asks('reason') && (values.reason?.trim().length ?? 0) < 3,
  };
  const show = (k: keyof typeof problems) => tried && problems[k];
  const set = (patch: StepValues) => setValues((v) => ({ ...v, ...patch }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    setError(null);
    setBusy(true);
    try {
      await onSubmit({
        ...(asks('amount') && { amount: typed! }),
        ...(asks('reference') && { reference: values.reference!.trim() }),
        ...(asks('reason') && { reason: values.reason!.trim() }),
        ...(asks('note') &&
          values.note?.trim() && { note: values.note.trim() }),
      });
      toast.success(done);
      onClose();
    } catch (err) {
      setError(toApiError(err as never));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          {asks('amount') && (
            <Field data-invalid={show('amount') || undefined}>
              <FieldLabel htmlFor="step-amount">
                {labels.amount ?? t('step.amount')}
              </FieldLabel>
              <Input
                id="step-amount"
                inputMode="decimal"
                value={values.amount ?? ''}
                aria-invalid={show('amount') || undefined}
                onChange={(e) => set({ amount: e.target.value })}
                className="text-lg font-bold"
              />
              {show('amount') && (
                <FieldError>{t('step.amountRule')}</FieldError>
              )}
            </Field>
          )}
          {asks('reference') && (
            <Field data-invalid={show('reference') || undefined}>
              <FieldLabel htmlFor="step-reference">
                {t('step.bankReference')}
              </FieldLabel>
              <Input
                id="step-reference"
                maxLength={128}
                value={values.reference ?? ''}
                onChange={(e) => set({ reference: e.target.value })}
                className="font-mono"
              />
              {show('reference') ? (
                <FieldError>{t('payments.refRequired')}</FieldError>
              ) : (
                <FieldDescription>{t('payments.refHint')}</FieldDescription>
              )}
            </Field>
          )}
          {asks('reason') && (
            <Field data-invalid={show('reason') || undefined}>
              <FieldLabel htmlFor="step-reason">
                {labels.reason ?? t('step.reason')}
              </FieldLabel>
              <Textarea
                id="step-reason"
                rows={3}
                maxLength={300}
                value={values.reason ?? ''}
                onChange={(e) => set({ reason: e.target.value })}
              />
              {show('reason') && (
                <FieldError>
                  {t('people.actions.reasonShort', { min: 3 })}
                </FieldError>
              )}
            </Field>
          )}
          {asks('note') && (
            <Field>
              <FieldLabel htmlFor="step-note">
                {labels.note ?? t('step.note')}
              </FieldLabel>
              <Textarea
                id="step-note"
                rows={3}
                maxLength={500}
                value={values.note ?? ''}
                onChange={(e) => set({ note: e.target.value })}
              />
            </Field>
          )}
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button
              type="submit"
              variant={destructive ? 'destructive' : 'default'}
              disabled={busy}
            >
              {busy ? t('people.actions.working') : confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
