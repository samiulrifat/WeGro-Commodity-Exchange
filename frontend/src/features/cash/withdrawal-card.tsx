import { Link } from '@tanstack/react-router';
import { BadgeCheck, Banknote, Undo2, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type WithdrawalDto,
  useCashCancelWithdrawalMutation,
  useCashConfirmWithdrawalMutation,
  useCashPayWithdrawalMutation,
  useCashRefuseWithdrawalMutation,
  useCashReturnWithdrawalMutation,
} from '@/api/generated/cash';
import { actsAs } from '@/app/navigation';
import { Amount } from '@/components/payments/payment-parts';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { useFormat } from '@/i18n/use-format';
import { useAppSelector } from '@/store/hooks';
import { StepDialog } from './cash-parts';
import { WITHDRAWAL_TONE, withdrawalPath } from './cash-utils';

type Step = 'cancel' | 'pay' | 'refuse' | 'confirm' | 'return';

/**
 * One withdrawal: the amount set aside, the bank account it goes to (as it
 * was when asked), and the next step: the trader may take it back until it
 * is paid; one Accounts person pays it or refuses it, another confirms the
 * payment or sends it back to be paid again.
 */
export function WithdrawalCard({
  withdrawal: w,
  link = true,
}: {
  withdrawal: WithdrawalDto;
  link?: boolean;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const user = useAppSelector((s) => s.session.user!);
  const [step, setStep] = useState<Step | null>(null);
  const [cancel] = useCashCancelWithdrawalMutation();
  const [pay] = useCashPayWithdrawalMutation();
  const [refuse] = useCashRefuseWithdrawalMutation();
  const [confirm] = useCashConfirmWithdrawalMutation();
  const [sendBack] = useCashReturnWithdrawalMutation();
  const mine = user.id === w.trader.id;
  const accounts = actsAs(user.role, 'accounts');
  const paidByMe = w.paidBy?.id === user.id;
  const title = mine
    ? t('cash.withdrawalOf', { amount: fmt.taka(w.amount) })
    : w.trader.fullName;
  const a = w.account;
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          {link ? (
            <Link
              to={withdrawalPath(user, w.id) as never}
              className="inline-flex min-h-11 items-center font-semibold hover:underline"
            >
              {title}
            </Link>
          ) : (
            <span className="font-semibold">{title}</span>
          )}
          <span className="text-sm text-muted-foreground">
            {t('cash.asked', { at: w.requestedAt })}
          </span>
        </div>
        <StatusPill tone={WITHDRAWAL_TONE[w.status]} appearance="soft">
          {t(`cash.withdrawalStatus.${w.status}`)}
        </StatusPill>
      </div>
      <dl className="grid gap-3 sm:grid-cols-[auto_1fr]">
        <Amount label={t('cash.amount')} value={fmt.taka(w.amount)} />
        <div className="grid gap-0.5">
          <dt className="text-sm text-muted-foreground">{t('cash.payTo')}</dt>
          <dd className="font-medium">
            {a.holderName}
            <span className="block text-sm font-normal text-muted-foreground">
              {a.bankName},{' '}
              {[a.branchName, a.districtName].filter(Boolean).join(', ')}
              <br />
              {t('bank.account')}:{' '}
              <span className="font-mono">{a.accountNumber}</span> ·{' '}
              {t('bank.routing')}:{' '}
              <span className="font-mono">{a.routingNumber}</span>
            </span>
          </dd>
        </div>
      </dl>
      {(w.paidBy || w.decidedBy) && (
        <p className="text-sm text-muted-foreground">
          {w.paidBy &&
            w.paidAt &&
            t('cash.paidBy', { name: w.paidBy.fullName, at: w.paidAt })}
          {w.paidBy && w.decidedBy && ' · '}
          {w.decidedBy &&
            w.decidedAt &&
            t(`cash.decidedBy.${w.status}`, {
              name: w.decidedBy.fullName,
              at: w.decidedAt,
              defaultValue: '',
            })}
        </p>
      )}
      {w.paymentReference && (
        <p className="text-sm">
          {t('cash.bankReference')}:{' '}
          <span className="font-mono">{w.paymentReference}</span>
        </p>
      )}
      {w.refusalReason && (
        <p className="text-sm text-danger">
          {t('bank.reason', { reason: w.refusalReason })}
        </p>
      )}
      {w.returnReason && w.status !== 'confirmed' && (
        <p className="text-sm text-danger">
          {t('cash.returnedBecause', { reason: w.returnReason })}
        </p>
      )}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {mine && w.status === 'requested' && (
          <Button variant="outline" onClick={() => setStep('cancel')}>
            <Undo2 /> {t('cash.takeBack')}
          </Button>
        )}
        {accounts && !mine && w.status === 'requested' && (
          <>
            <Button onClick={() => setStep('pay')}>
              <Banknote /> {t('cash.pay')}
            </Button>
            <Button variant="destructive" onClick={() => setStep('refuse')}>
              <X /> {t('cash.refuse')}
            </Button>
          </>
        )}
        {accounts &&
          !mine &&
          w.status === 'paid' &&
          (paidByMe ? (
            <p className="text-sm text-muted-foreground">
              {t('cash.secondPerson')}
            </p>
          ) : (
            <>
              <Button onClick={() => setStep('confirm')}>
                <BadgeCheck /> {t('cash.confirm')}
              </Button>
              <Button variant="outline" onClick={() => setStep('return')}>
                <Undo2 /> {t('cash.sendBack')}
              </Button>
            </>
          ))}
      </div>
      {step === 'cancel' && (
        <StepDialog
          title={t('cash.takeBackTitle', { amount: fmt.taka(w.amount) })}
          text={t('cash.takeBackText')}
          confirm={t('cash.takeBack')}
          done={t('cash.takenBack')}
          onSubmit={() => cancel({ id: w.id }).unwrap()}
          onClose={() => setStep(null)}
        />
      )}
      {step === 'pay' && (
        <StepDialog
          title={t('cash.payTitle', {
            amount: fmt.taka(w.amount),
            name: a.holderName,
          })}
          text={t('cash.payText')}
          fields={['reference']}
          confirm={t('cash.pay')}
          done={t('cash.paid')}
          onSubmit={(v) =>
            pay({
              id: w.id,
              payWithdrawalDto: { paymentReference: v.reference! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {step === 'refuse' && (
        <StepDialog
          title={t('cash.refuseTitle')}
          text={t('cash.refuseText')}
          fields={['reason']}
          confirm={t('cash.refuse')}
          destructive
          done={t('cash.refused')}
          onSubmit={(v) =>
            refuse({ id: w.id, rejectProofDto: { reason: v.reason! } }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {step === 'confirm' && (
        <StepDialog
          title={t('cash.confirmTitle', { amount: fmt.taka(w.amount) })}
          text={t('cash.confirmText')}
          confirm={t('cash.confirm')}
          done={t('cash.confirmed')}
          onSubmit={() => confirm({ id: w.id }).unwrap()}
          onClose={() => setStep(null)}
        />
      )}
      {step === 'return' && (
        <StepDialog
          title={t('cash.sendBackTitle')}
          text={t('cash.sendBackText')}
          fields={['reason']}
          confirm={t('cash.sendBack')}
          done={t('cash.sentBack')}
          onSubmit={(v) =>
            sendBack({
              id: w.id,
              rejectProofDto: { reason: v.reason! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
    </article>
  );
}
