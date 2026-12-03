import { Link } from '@tanstack/react-router';
import { BadgeCheck, FileText, NotebookPen, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type PayInDto,
  useCashApprovePayInMutation,
  useCashRecordPayInMutation,
  useCashRejectPayInMutation,
} from '@/api/generated/cash';
import { actsAs } from '@/app/navigation';
import { Amount } from '@/components/payments/payment-parts';
import { ProofFileLink } from '@/components/payments/proof-file-link';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { useFormat } from '@/i18n/use-format';
import { useAppSelector } from '@/store/hooks';
import { StepDialog } from './cash-parts';
import { PAY_IN_TONE, payInPath } from './cash-utils';

type Step = 'record' | 'approve' | 'reject';

/**
 * One pay-in: what the trader says they sent and its proof, what Accounts
 * found on the statement, and the next step for Accounts: record it (one
 * person), then approve it (another), or reject it.
 */
export function PayInCard({
  payIn: p,
  link = true,
}: {
  payIn: PayInDto;
  /** Its heading opens its own page. */
  link?: boolean;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const user = useAppSelector((s) => s.session.user!);
  const [step, setStep] = useState<Step | null>(null);
  const [record] = useCashRecordPayInMutation();
  const [approve] = useCashApprovePayInMutation();
  const [reject] = useCashRejectPayInMutation();
  const accounts = actsAs(user.role, 'accounts');
  const office = user.id !== p.trader.id;
  const open = p.status === 'submitted' || p.status === 'recorded';
  const recordedByMe = p.recordedBy?.id === user.id;
  const title = office
    ? p.trader.fullName
    : t('cash.payInOf', { amount: fmt.taka(p.amount) });
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          {link ? (
            <Link
              to={payInPath(user, p.id) as never}
              className="inline-flex min-h-11 items-center font-semibold hover:underline"
            >
              {title}
            </Link>
          ) : (
            <span className="font-semibold">{title}</span>
          )}
          <span className="text-sm text-muted-foreground">
            {t('cash.into', {
              bank: p.paymentAccount.bankName,
              account: p.paymentAccount.accountNumber,
            })}
          </span>
        </div>
        <StatusPill tone={PAY_IN_TONE[p.status]} appearance="soft">
          {t(`cash.payInStatus.${p.status}`)}
        </StatusPill>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Amount label={t('cash.sent')} value={fmt.taka(p.amount)} />
        {p.creditedAmount && (
          <Amount
            label={t('cash.credited')}
            value={fmt.taka(p.creditedAmount)}
            tone={p.creditedAmount !== p.amount ? 'text-danger' : 'text-brand'}
          />
        )}
        <div className="grid gap-0.5">
          <dt className="text-sm text-muted-foreground">
            {t('booking.methodLabel')}
          </dt>
          <dd className="font-medium">
            {t(`booking.method.${p.method}`)}
            {p.bankName && (
              <span className="block text-sm font-normal text-muted-foreground">
                {[p.bankName, p.branchName, p.districtName]
                  .filter(Boolean)
                  .join(', ')}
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
      {p.files.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {p.files.map((f, i) => (
            <ProofFileLink key={f.id} file={f} index={i}>
              <FileText /> {t('booking.file', { n: i + 1 })}
            </ProofFileLink>
          ))}
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        {t('payments.submitted', { at: p.submittedAt })}
        {p.recordedBy &&
          p.recordedAt &&
          ` · ${t('cash.recordedBy', { name: p.recordedBy.fullName, at: p.recordedAt })}`}
        {p.decidedBy &&
          p.decidedAt &&
          ` · ${t(p.status === 'rejected' ? 'payments.rejectedBy' : 'cash.approvedBy', { name: p.decidedBy.fullName, at: p.decidedAt })}`}
      </p>
      {p.statementReference && (
        <p className="text-sm">
          {t('payments.statementRef')}:{' '}
          <span className="font-mono">{p.statementReference}</span>
        </p>
      )}
      {p.rejectionReason && (
        <p className="text-sm text-danger">
          {t('bank.reason', { reason: p.rejectionReason })}
        </p>
      )}
      {accounts && open && (
        <div className="flex flex-wrap gap-2">
          {p.status === 'submitted' && (
            <Button onClick={() => setStep('record')}>
              <NotebookPen /> {t('cash.record')}
            </Button>
          )}
          {p.status === 'recorded' &&
            (recordedByMe ? (
              <p className="text-sm text-muted-foreground">
                {t('cash.secondPerson')}
              </p>
            ) : (
              <Button onClick={() => setStep('approve')}>
                <BadgeCheck /> {t('cash.approve')}
              </Button>
            ))}
          <Button variant="destructive" onClick={() => setStep('reject')}>
            <X /> {t('payments.reject')}
          </Button>
        </div>
      )}
      {step === 'record' && (
        <StepDialog
          title={t('cash.recordTitle')}
          text={t('cash.recordText')}
          fields={['amount', 'reference']}
          initial={{
            amount: p.amount.replace(/\.00$/, ''),
            reference: p.reference ?? '',
          }}
          confirm={t('cash.record')}
          done={t('cash.recorded')}
          onSubmit={(v) =>
            record({
              id: p.id,
              recordPayInDto: {
                amount: v.amount!,
                statementReference: v.reference!,
              },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {step === 'approve' && (
        <StepDialog
          title={t('cash.approveTitle', {
            amount: fmt.taka(p.creditedAmount ?? p.amount),
          })}
          text={t('cash.approveText')}
          confirm={t('cash.approve')}
          done={t('cash.approved')}
          onSubmit={() => approve({ id: p.id }).unwrap()}
          onClose={() => setStep(null)}
        />
      )}
      {step === 'reject' && (
        <StepDialog
          title={t('cash.rejectTitle')}
          text={t('cash.rejectText')}
          fields={['reason']}
          confirm={t('bank.rejectConfirm')}
          destructive
          done={t('cash.rejected')}
          onSubmit={(v) =>
            reject({ id: p.id, rejectProofDto: { reason: v.reason! } }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
    </article>
  );
}
