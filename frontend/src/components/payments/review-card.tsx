import { BadgeCheck, FileText, X } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import type { DealProofDto } from '@/api/generated/marketplace';
import { FormError } from '@/app/auth/form-error';
import { actsAs } from '@/app/navigation';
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
import { useFormat } from '@/i18n/use-format';
import { useAppSelector } from '@/store/hooks';
import { ProofFileLink } from './proof-file-link';

const TONE = {
  pending: 'warning',
  accepted: 'success',
  rejected: 'danger',
} as const;

/** What Accounts checks on a proof, of a deal. */
export type ReviewedProof = Pick<
  DealProofDto,
  | 'id'
  | 'amount'
  | 'status'
  | 'method'
  | 'bankName'
  | 'branchName'
  | 'districtName'
  | 'routingNumber'
  | 'transferredOn'
  | 'reference'
  | 'note'
  | 'files'
  | 'submittedAt'
  | 'decided'
  | 'verifiedReference'
  | 'rejectionReason'
>;

interface ReviewActions {
  /** The words that differ between what the proof pays for. */
  text: { accept: string; reject: string; rejected: string };
  onAccept: (paymentReference: string) => Promise<unknown>;
  onReject: (reason: string) => Promise<unknown>;
}

/** One proof: how it was sent, the files, the decision and the moves on it. */
export function ReviewCard({
  proof: p,
  heading,
  total,
  ...actions
}: {
  proof: ReviewedProof;
  /** Whose it is and what it pays for. */
  heading: ReactNode;
  /** What the deal costs in all. */
  total: string;
} & ReviewActions) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const role = useAppSelector((s) => s.session.user!.role);
  const [open, setOpen] = useState<'accept' | 'reject' | null>(null);
  const decides = actsAs(role, 'accounts') && p.status === 'pending';
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">{heading}</div>
        <StatusPill tone={TONE[p.status]} appearance="soft">
          {t(`booking.proofStatus.${p.status}`)}
        </StatusPill>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="grid gap-0.5">
          <dt className="text-sm text-muted-foreground">
            {t('booking.amount')}
          </dt>
          <dd className="text-lg font-bold">{fmt.taka(p.amount)}</dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-sm text-muted-foreground">
            {t('booking.total')}
          </dt>
          <dd className="font-medium">{fmt.taka(total)}</dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-sm text-muted-foreground">
            {t('booking.methodLabel')}
          </dt>
          <dd className="font-medium">
            {t(`booking.method.${p.method}`)}
            {p.bankName && (
              <span className="block text-sm font-normal text-muted-foreground">
                {p.bankName}
                {p.branchName && (
                  <>
                    <br />
                    {[p.branchName, p.districtName].filter(Boolean).join(', ')}
                  </>
                )}
                {p.routingNumber && (
                  <>
                    <br />
                    {t('bank.routing')}:{' '}
                    <span className="font-mono">{p.routingNumber}</span>
                  </>
                )}
              </span>
            )}
          </dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-sm text-muted-foreground">{t('booking.date')}</dt>
          <dd className="font-medium">{fmt.date(p.transferredOn)}</dd>
        </div>
      </dl>
      {(p.reference || p.note) && (
        <p translate="no" className="text-sm">
          {p.reference && <span className="font-mono">{p.reference}</span>}
          {p.reference && p.note && ' · '}
          {p.note}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {p.files.map((f, i) => (
          <ProofFileLink key={f.id} file={f} index={i}>
            <FileText /> {t('booking.file', { n: i + 1 })}
          </ProofFileLink>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        {t('payments.submitted', { at: p.submittedAt })}
        {p.decided.by &&
          p.decided.at &&
          ` · ${t(p.status === 'rejected' ? 'payments.rejectedBy' : 'payments.acceptedBy', { name: p.decided.by.fullName, at: p.decided.at })}`}
      </p>
      {p.verifiedReference && (
        <p className="text-sm">
          {t('payments.statementRef')}:{' '}
          <span className="font-mono">{p.verifiedReference}</span>
        </p>
      )}
      {p.rejectionReason && (
        <p className="text-sm text-danger">
          {t('bank.reason', { reason: p.rejectionReason })}
        </p>
      )}
      {decides && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setOpen('accept')}>
            <BadgeCheck /> {t('payments.accept')}
          </Button>
          <Button variant="destructive" onClick={() => setOpen('reject')}>
            <X /> {t('payments.reject')}
          </Button>
        </div>
      )}
      {open === 'accept' && (
        <AcceptDialog proof={p} {...actions} onClose={() => setOpen(null)} />
      )}
      {open === 'reject' && (
        <RejectDialog {...actions} onClose={() => setOpen(null)} />
      )}
    </article>
  );
}

function AcceptDialog({
  proof: p,
  text,
  onAccept,
  onClose,
}: {
  proof: ReviewedProof;
  onClose: () => void;
} & Pick<ReviewActions, 'text' | 'onAccept'>) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [busy, setBusy] = useState(false);
  const [ref, setRef] = useState(p.reference ?? '');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const empty = ref.trim() === '';
  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (empty) return;
    setError(null);
    setBusy(true);
    try {
      await onAccept(ref.trim());
      toast.success(t('payments.accepted', { amount: fmt.taka(p.amount) }));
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
          <DialogTitle>
            {t('payments.acceptTitle', { amount: fmt.taka(p.amount) })}
          </DialogTitle>
          <DialogDescription>{text.accept}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <Field data-invalid={(tried && empty) || undefined}>
            <FieldLabel htmlFor="accept-ref">
              {t('payments.statementRef')}
            </FieldLabel>
            <Input
              id="accept-ref"
              maxLength={128}
              value={ref}
              onChange={(e) => setRef(e.target.value)}
              className="font-mono"
            />
            {tried && empty ? (
              <FieldError>{t('payments.refRequired')}</FieldError>
            ) : (
              <FieldDescription>{t('payments.refHint')}</FieldDescription>
            )}
          </Field>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t('people.actions.working') : t('payments.accept')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({
  text,
  onReject,
  onClose,
}: {
  onClose: () => void;
} & Pick<ReviewActions, 'text' | 'onReject'>) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const short = reason.trim().length < 3;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (short) return;
    setError(null);
    setBusy(true);
    try {
      await onReject(reason.trim());
      toast.success(text.rejected);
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
          <DialogTitle>{t('payments.rejectTitle')}</DialogTitle>
          <DialogDescription>{text.reject}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <Field data-invalid={(tried && short) || undefined}>
            <FieldLabel htmlFor="reject-proof-reason">
              {t('bank.rejectReason')}
            </FieldLabel>
            <Textarea
              id="reject-proof-reason"
              rows={3}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            {tried && short && (
              <FieldError>
                {t('people.actions.reasonShort', { min: 3 })}
              </FieldError>
            )}
          </Field>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" variant="destructive" disabled={busy}>
              {busy ? t('people.actions.working') : t('bank.rejectConfirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
