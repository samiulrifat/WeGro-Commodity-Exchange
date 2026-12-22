import { Link } from '@tanstack/react-router';
import { Flag, KeyRound, PackageCheck, Scale, Undo2 } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type ReleaseDto,
  useReleasesDisputeMutation,
  useReleasesNewCodeMutation,
} from '@/api/generated/releases';
import { FormError } from '@/app/auth/form-error';
import { actsAs, holdsRole } from '@/app/navigation';
import { StatusPill } from '@/components/status-pill';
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
import { StepDialog } from '@/components/step-dialog';
import { useFormat } from '@/i18n/use-format';
import { latinDigits, localDigits } from '@/lib/format';
import { useAppSelector } from '@/store/hooks';
import {
  useReleasesCancelMutation,
  useReleasesHandOverMutation,
  useReleasesResolveMutation,
} from './collections-api';
import { receiptNumber } from './receipt-utils';
import { RELEASE_TONE, unitsKg, useReleaseWords } from './release-utils';

type Step = 'code' | 'cancel' | 'dispute' | 'handOver' | 'settle';

/**
 * One collection: how much of what, from which receipt and site, who
 * collects, and the next step. The holder sees the gate code, asks for a
 * new one, or takes the request back; an operator of the site hands the
 * crop over with the collector's code; either disputes; an admin settles.
 */
export function ReleaseCard({
  release: r,
  link = true,
}: {
  release: ReleaseDto;
  link?: boolean;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const user = useAppSelector((s) => s.session.user!);
  const { kg, what } = useReleaseWords();
  const [step, setStep] = useState<Step | null>(null);
  const [newCode] = useReleasesNewCodeMutation();
  const [cancel] = useReleasesCancelMutation();
  const [dispute] = useReleasesDisputeMutation();
  const mine = r.holder?.id === user.id;
  const atGate = holdsRole(user, 'warehouse');
  const admin = actsAs(user.role, 'admin');
  const waiting = r.status === 'requested' || r.status === 'handed_over';
  const title = `${what(r)} · ${kg(r.quantity)}`;
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          {link ? (
            <Link
              to="/warehouse/collections/$releaseId"
              params={{ releaseId: r.id }}
              className="inline-flex min-h-11 items-center font-semibold hover:underline"
            >
              {title}
            </Link>
          ) : (
            <h1 className="text-xl font-bold">{title}</h1>
          )}
          <span className="text-sm text-muted-foreground">
            {r.site.name} ·{' '}
            <Link
              to="/warehouse/receipts/$receiptId"
              params={{ receiptId: r.receipt.id }}
              className="hover:underline"
            >
              {receiptNumber(r.receipt.id)}
            </Link>
          </span>
        </div>
        <StatusPill tone={RELEASE_TONE[r.status]} appearance="soft">
          {t(`collect.status.${r.status}`)}
        </StatusPill>
      </div>

      {r.code && (
        <div className="grid gap-1 rounded-xl bg-muted p-4">
          <span className="text-sm font-medium text-muted-foreground">
            {t('collect.code')}
          </span>
          <span className="font-mono text-3xl font-bold tracking-[0.3em]">
            {localDigits(r.code, fmt.lang)}
          </span>
          <span className="text-sm text-muted-foreground">
            {r.collector
              ? t('collect.codeSentTo', { name: r.collector.name })
              : t('collect.codeSentToYou')}
          </span>
        </div>
      )}
      {mine && r.codeLocked && waiting && (
        <p className="text-sm font-medium text-danger">
          {t('collect.codeLocked')}
        </p>
      )}

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {r.holder && !mine && (
          <Item label={t('collect.holder')}>{r.holder.fullName}</Item>
        )}
        <Item label={t('collect.collector')}>
          {r.collector ? (
            <>
              {r.collector.name}{' '}
              <span className="text-muted-foreground">
                {localDigits(r.collector.phone, fmt.lang)}
              </span>
            </>
          ) : (
            t('collect.holderCollects')
          )}
        </Item>
        {r.requestedAt && (
          <Item label={t('collect.askedOn')}>
            {fmt.dateTime(r.requestedAt)}
          </Item>
        )}
        {r.handedOver !== null && r.handedOver !== undefined && (
          <Item label={t('collect.handedOver')}>
            {kg(r.handedOver)}
            {r.handedOverAt && (
              <span className="text-muted-foreground">
                {' '}
                · {fmt.dateTime(r.handedOverAt)}
              </span>
            )}
          </Item>
        )}
        {r.operator && (
          <Item label={t('collect.operator')}>{r.operator.fullName}</Item>
        )}
        {r.closedAt && (
          <Item label={t('collect.closedOn')}>{fmt.dateTime(r.closedAt)}</Item>
        )}
      </dl>
      {r.handoverNotes && (
        <p className="text-sm">
          {t('collect.notesAre')}:{' '}
          <span translate="no" className="whitespace-pre-line">
            {r.handoverNotes}
          </span>
        </p>
      )}
      {r.disputeReason && (
        <p className="text-sm text-danger">
          {t(`collect.disputedBy.${r.disputedBy ?? 'operator'}`)}:{' '}
          <span translate="no" className="whitespace-pre-line">
            {r.disputeReason}
          </span>
        </p>
      )}
      {r.resolutionReason && (
        <p className="text-sm">
          {t('collect.settledBecause')}:{' '}
          <span translate="no" className="whitespace-pre-line">
            {r.resolutionReason}
          </span>
        </p>
      )}

      <div className="flex flex-wrap gap-2 empty:hidden">
        {atGate && waiting && (
          <Button onClick={() => setStep('handOver')}>
            <PackageCheck /> {t('collect.handOver')}
          </Button>
        )}
        {admin && r.status === 'disputed' && (
          <Button onClick={() => setStep('settle')}>
            <Scale /> {t('collect.settle')}
          </Button>
        )}
        {mine && waiting && (
          <Button variant="outline" onClick={() => setStep('code')}>
            <KeyRound /> {t('collect.newCode')}
          </Button>
        )}
        {mine && r.status === 'requested' && (
          <Button variant="outline" onClick={() => setStep('cancel')}>
            <Undo2 /> {t('collect.takeBack')}
          </Button>
        )}
        {(mine || atGate) && waiting && (
          <Button variant="outline" onClick={() => setStep('dispute')}>
            <Flag /> {t('collect.dispute')}
          </Button>
        )}
      </div>
      {r.status === 'disputed' && !admin && (
        <p className="text-sm text-muted-foreground">
          {t('collect.awaitsAdmin')}
        </p>
      )}

      {step === 'code' && (
        <StepDialog
          title={t('collect.newCodeTitle')}
          text={t('collect.newCodeText')}
          confirm={t('collect.newCode')}
          done={t('collect.codeSent')}
          onSubmit={() => newCode({ id: r.id }).unwrap()}
          onClose={() => setStep(null)}
        />
      )}
      {step === 'cancel' && (
        <StepDialog
          title={t('collect.takeBackTitle', { quantity: kg(r.quantity) })}
          text={t('collect.takeBackText')}
          confirm={t('collect.takeBack')}
          done={t('collect.takenBack')}
          onSubmit={() => cancel({ id: r.id }).unwrap()}
          onClose={() => setStep(null)}
        />
      )}
      {step === 'dispute' && (
        <StepDialog
          title={t('collect.disputeTitle')}
          text={t('collect.disputeText')}
          fields={['reason']}
          confirm={t('collect.dispute')}
          destructive
          done={t('collect.disputed')}
          onSubmit={(v) =>
            dispute({
              id: r.id,
              disputeReleaseDto: { reason: v.reason! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {step === 'handOver' && (
        <HandOverDialog release={r} onClose={() => setStep(null)} />
      )}
      {step === 'settle' && (
        <SettleDialog release={r} onClose={() => setStep(null)} />
      )}
    </article>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

/** A dialog with a form: checked here first, then the API's answer. */
function FormDialog({
  title,
  text,
  confirm,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  text: string;
  confirm: string;
  /** False when a field needs fixing first. */
  onSubmit: () => Promise<boolean>;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (await onSubmit()) onClose();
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
          {children}
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t('people.actions.working') : confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * At the gate: what left (at most what was asked), the code the collector
 * brings, and what went out on. The holder's confirmation goes with it.
 */
function HandOverDialog({
  release: r,
  onClose,
}: {
  release: ReleaseDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const { kg } = useReleaseWords();
  const [handOver] = useReleasesHandOverMutation();
  // Already recorded (its confirmation did not go through): the same again.
  const recorded = r.status === 'handed_over' ? r.handedOver : null;
  const [quantity, setQuantity] = useState(String(recorded ?? r.quantity));
  const [code, setCode] = useState('');
  const [notes, setNotes] = useState(r.handoverNotes ?? '');
  const [tried, setTried] = useState(false);
  const amount = unitsKg(quantity, r.receipt.unitKg, r.quantity);
  const typedCode = latinDigits(code).replace(/\s/g, '');
  const problems = {
    quantity: amount === null,
    code: !/^\d{6}$/.test(typedCode),
    notes: notes.trim().length < 3,
  };
  const show = (k: keyof typeof problems) => tried && problems[k];
  return (
    <FormDialog
      title={t('collect.handOverTitle', { quantity: kg(r.quantity) })}
      text={t('collect.handOverText', {
        name: r.collector?.name ?? r.holder?.fullName ?? '',
      })}
      confirm={t('collect.handOver')}
      onClose={onClose}
      onSubmit={async () => {
        setTried(true);
        if (Object.values(problems).some(Boolean)) return false;
        await handOver({
          id: r.id,
          handOverDto: {
            quantity: amount!,
            code: typedCode,
            notes: notes.trim(),
          },
        }).unwrap();
        toast.success(t('collect.handedOverDone', { quantity: kg(amount!) }));
        return true;
      }}
    >
      <Field data-invalid={show('quantity') || undefined}>
        <FieldLabel htmlFor="handover-quantity">
          {t('collect.handedOverQuantity')}
        </FieldLabel>
        <Input
          id="handover-quantity"
          inputMode="numeric"
          value={quantity}
          readOnly={recorded !== null}
          aria-invalid={show('quantity') || undefined}
          onChange={(e) => setQuantity(e.target.value)}
          className="text-lg font-bold"
        />
        {show('quantity') ? (
          <FieldError>
            {t('collect.quantityRule', {
              free: fmt.number(r.quantity),
              unit: fmt.number(r.receipt.unitKg),
            })}
          </FieldError>
        ) : (
          <FieldDescription>
            {t('collect.partHint', { unit: fmt.number(r.receipt.unitKg) })}
          </FieldDescription>
        )}
      </Field>
      <Field data-invalid={show('code') || undefined}>
        <FieldLabel htmlFor="handover-code">{t('collect.code')}</FieldLabel>
        <Input
          id="handover-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          value={code}
          aria-invalid={show('code') || undefined}
          onChange={(e) => setCode(e.target.value)}
          className="font-mono text-lg tracking-[0.3em]"
        />
        {show('code') ? (
          <FieldError>{t('collect.codeRule')}</FieldError>
        ) : (
          <FieldDescription>{t('collect.codeHint')}</FieldDescription>
        )}
      </Field>
      <Field data-invalid={show('notes') || undefined}>
        <FieldLabel htmlFor="handover-notes">{t('collect.notes')}</FieldLabel>
        <Textarea
          id="handover-notes"
          rows={3}
          maxLength={500}
          value={notes}
          readOnly={recorded !== null}
          aria-invalid={show('notes') || undefined}
          onChange={(e) => setNotes(e.target.value)}
        />
        {show('notes') ? (
          <FieldError>{t('people.actions.reasonShort', { min: 3 })}</FieldError>
        ) : (
          <FieldDescription>{t('collect.notesHint')}</FieldDescription>
        )}
      </Field>
    </FormDialog>
  );
}

/** An admin settles a dispute: what left the warehouse (0: nothing), and why. */
function SettleDialog({
  release: r,
  onClose,
}: {
  release: ReleaseDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const { kg } = useReleaseWords();
  const [resolve] = useReleasesResolveMutation();
  const [quantity, setQuantity] = useState(String(r.handedOver ?? ''));
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const amount = unitsKg(quantity, r.receipt.unitKg, r.quantity, 0);
  const problems = {
    quantity: amount === null,
    reason: reason.trim().length < 3,
  };
  const show = (k: keyof typeof problems) => tried && problems[k];
  return (
    <FormDialog
      title={t('collect.settleTitle', { quantity: kg(r.quantity) })}
      text={t('collect.settleText')}
      confirm={t('collect.settle')}
      onClose={onClose}
      onSubmit={async () => {
        setTried(true);
        if (Object.values(problems).some(Boolean)) return false;
        await resolve({
          id: r.id,
          resolveReleaseDto: { quantity: amount!, reason: reason.trim() },
        }).unwrap();
        toast.success(
          amount === 0
            ? t('collect.settledNone')
            : t('collect.settled', { quantity: kg(amount!) }),
        );
        return true;
      }}
    >
      <Field data-invalid={show('quantity') || undefined}>
        <FieldLabel htmlFor="settle-quantity">
          {t('collect.leftQuantity')}
        </FieldLabel>
        <Input
          id="settle-quantity"
          inputMode="numeric"
          value={quantity}
          aria-invalid={show('quantity') || undefined}
          onChange={(e) => setQuantity(e.target.value)}
          className="text-lg font-bold"
        />
        {show('quantity') ? (
          <FieldError>
            {t('collect.settleRule', {
              most: fmt.number(r.quantity),
              unit: fmt.number(r.receipt.unitKg),
            })}
          </FieldError>
        ) : (
          <FieldDescription>
            {t('collect.settleHint', { unit: fmt.number(r.receipt.unitKg) })}
          </FieldDescription>
        )}
      </Field>
      <Field data-invalid={show('reason') || undefined}>
        <FieldLabel htmlFor="settle-reason">{t('step.reason')}</FieldLabel>
        <Textarea
          id="settle-reason"
          rows={3}
          maxLength={500}
          value={reason}
          aria-invalid={show('reason') || undefined}
          onChange={(e) => setReason(e.target.value)}
        />
        {show('reason') && (
          <FieldError>{t('people.actions.reasonShort', { min: 3 })}</FieldError>
        )}
      </Field>
    </FormDialog>
  );
}
