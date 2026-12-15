import { Link } from '@tanstack/react-router';
import { Check, FileText, Undo2, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProofStatus, TradeProofDto } from '@/api/generated/orders';
import { actsAs } from '@/app/navigation';
import { Amount } from '@/components/payments/payment-parts';
import { ProofFileLink } from '@/components/payments/proof-file-link';
import { StatusPill } from '@/components/status-pill';
import { StepDialog } from '@/components/step-dialog';
import { Button } from '@/components/ui/button';
import {
  useTradeProofsAcceptMutation,
  useTradeProofsRefundMutation,
  useTradeProofsRejectMutation,
} from '@/features/exchange/api';
import { useNamed } from '@/features/exchange/exchange-utils';
import { useFormat } from '@/i18n/use-format';
import { useAppSelector } from '@/store/hooks';

const TONE = {
  pending: 'warning',
  accepted: 'success',
  rejected: 'danger',
} as const satisfies Record<ProofStatus, string>;

type Step = 'accept' | 'reject' | 'refund';

/**
 * One proof a buyer sent of paying WeGro for a trade: how much, into which
 * account, how, and its photos; what Accounts decided and, for money kept
 * from a trade that lapsed, whether it went back. Accounts accepts it with
 * the statement's reference, rejects it with a reason, or records the
 * refund here.
 */
export function TradeProofCard({
  proof: p,
  office,
}: {
  proof: TradeProofDto;
  /** Headed by the buyer and their trade, for the office's lists. */
  office: boolean;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const role = useAppSelector((s) => s.session.user!.role);
  const [step, setStep] = useState<Step | null>(null);
  const [accept] = useTradeProofsAcceptMutation();
  const [reject] = useTradeProofsRejectMutation();
  const [refund] = useTradeProofsRefundMutation();
  const accounts = actsAs(role, 'accounts');
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          {office ? (
            <>
              <span className="font-semibold">{p.buyer.fullName}</span>
              <Link
                to="/exchange/trades/$tradeId"
                params={{ tradeId: String(p.tradeId) }}
                className="inline-flex min-h-11 items-center text-sm font-medium underline"
              >
                {t('tradePay.forTrade', {
                  id: p.tradeId,
                  quantity: fmt.number(p.quantity),
                  product: named(p.product),
                  total: fmt.taka(p.tradeTotal),
                })}
              </Link>
            </>
          ) : (
            <span className="font-semibold">
              {t('tradePay.paymentOf', { amount: fmt.taka(p.amount) })}
            </span>
          )}
          <span className="text-sm text-muted-foreground">
            {t('tradePay.into', {
              bank: p.paymentAccount.bankName,
              account: p.paymentAccount.accountNumber,
            })}
          </span>
        </div>
        <StatusPill tone={TONE[p.status]} appearance="soft">
          {t(`tradePay.status.${p.status}`)}
        </StatusPill>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Amount label={t('tradePay.amount')} value={fmt.taka(p.amount)} />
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
          ` · ${t(p.status === 'rejected' ? 'payments.rejectedBy' : 'tradePay.acceptedBy', { name: p.decided.by.fullName, at: p.decided.at })}`}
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
      {p.refund === 'due' && (
        <p className="text-sm font-medium text-danger">
          {t('tradePay.refundDue')}
        </p>
      )}
      {p.refund === 'refunded' && (
        <p className="text-sm">
          {t('tradePay.refundedOn', { at: p.refundedAt })}
          {p.refundReference && (
            <>
              {' · '}
              {t('tradePay.refundRef')}:{' '}
              <span className="font-mono">{p.refundReference}</span>
            </>
          )}
        </p>
      )}
      {accounts && p.status === 'pending' && (
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-11" onClick={() => setStep('accept')}>
            <Check /> {t('tradePay.accept')}
          </Button>
          <Button
            className="min-h-11"
            variant="destructive"
            onClick={() => setStep('reject')}
          >
            <X /> {t('payments.reject')}
          </Button>
        </div>
      )}
      {accounts && p.refund === 'due' && (
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-11" onClick={() => setStep('refund')}>
            <Undo2 /> {t('tradePay.recordRefund')}
          </Button>
        </div>
      )}
      {step === 'accept' && (
        <StepDialog
          title={t('tradePay.acceptTitle')}
          text={t('tradePay.acceptText', { amount: fmt.taka(p.amount) })}
          fields={['reference']}
          initial={{ reference: p.reference ?? '' }}
          confirm={t('tradePay.accept')}
          done={t('tradePay.accepted')}
          onSubmit={(v) =>
            accept({
              id: p.id,
              acceptProofDto: { paymentReference: v.reference! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {step === 'reject' && (
        <StepDialog
          title={t('tradePay.rejectTitle')}
          text={t('tradePay.rejectText')}
          fields={['reason']}
          confirm={t('bank.rejectConfirm')}
          destructive
          done={t('tradePay.rejected')}
          onSubmit={(v) =>
            reject({ id: p.id, rejectProofDto: { reason: v.reason! } }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {step === 'refund' && (
        <StepDialog
          title={t('tradePay.refundTitle')}
          text={t('tradePay.refundText', { amount: fmt.taka(p.amount) })}
          fields={['reference']}
          confirm={t('tradePay.recordRefund')}
          done={t('tradePay.refunded')}
          onSubmit={(v) =>
            refund({
              id: p.id,
              proofRefundDto: { paymentReference: v.reference! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
    </article>
  );
}
