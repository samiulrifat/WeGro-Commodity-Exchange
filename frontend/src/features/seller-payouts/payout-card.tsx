import { Link } from '@tanstack/react-router';
import { Banknote, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type PayoutDto,
  usePayoutsAddCostMutation,
  usePayoutsPayMutation,
  usePayoutsRemoveCostMutation,
} from '@/api/generated/payouts';
import { actsAs } from '@/app/navigation';
import { Amount } from '@/components/payments/payment-parts';
import { StatusPill } from '@/components/status-pill';
import { StepDialog } from '@/components/step-dialog';
import { Button } from '@/components/ui/button';
import { useNamed } from '@/features/exchange/exchange-utils';
import { useFormat } from '@/i18n/use-format';
import { useAppSelector } from '@/store/hooks';
import { percentOf } from './payout-parts';

type Step = 'pay' | 'cost';

/**
 * What a paid trade's seller is owed and, once paid, what they got: the
 * trade's price (the Realized Payable), WeGro's commission at the rate the
 * trade was realized at, any Other Costs, and the Final Payable left, paid
 * into the seller's verified bank account. Accounts adds or takes off Other
 * Costs until it pays, and records the payment here with its reference.
 */
export function PayoutCard({
  payout: p,
  office,
}: {
  payout: PayoutDto;
  /** Headed by the seller and their trade, for the office's lists. */
  office: boolean;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const role = useAppSelector((s) => s.session.user!.role);
  const [step, setStep] = useState<Step | null>(null);
  const [pay] = usePayoutsPayMutation();
  const [addCost] = usePayoutsAddCostMutation();
  const [removeCost] = usePayoutsRemoveCostMutation();
  const payer = actsAs(role, 'accounts') && p.status === 'to_pay';
  const account = p.bankAccount;
  // Other Costs must come to less than what is left to pay.
  const most = fmt.taka(p.finalPayable);
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          {office ? (
            <>
              <span className="font-semibold">{p.seller.fullName}</span>
              <Link
                to="/exchange/trades/$tradeId"
                params={{ tradeId: String(p.tradeId) }}
                className="inline-flex min-h-11 items-center text-sm font-medium underline"
              >
                {t('payouts.forTrade', {
                  id: p.tradeId,
                  quantity: fmt.number(p.quantity),
                  product: named(p.product),
                })}
              </Link>
            </>
          ) : (
            <span className="font-semibold">{t('payouts.card')}</span>
          )}
          <span className="text-sm text-muted-foreground">
            {t('payouts.realizedOn', { at: p.realizedAt })}
          </span>
        </div>
        <StatusPill
          tone={p.status === 'paid' ? 'success' : 'warning'}
          appearance="soft"
        >
          {t(`payouts.status.${p.status}`)}
        </StatusPill>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Amount label={t('payouts.realized')} value={fmt.taka(p.realized)} />
        <Amount
          label={t('payouts.commissionAt', {
            rate: percentOf(fmt, p.commissionBps),
          })}
          value={`−${fmt.taka(p.commission)}`}
        />
        <Amount
          label={t('payouts.otherCosts')}
          value={`−${fmt.taka(p.costsTotal)}`}
        />
        <Amount
          label={t('payouts.finalPayable')}
          value={fmt.taka(p.finalPayable)}
          tone="text-success"
        />
      </dl>
      {p.costs.length > 0 && (
        <ul className="grid gap-1 text-sm">
          {p.costs.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{fmt.taka(c.amount)}</span>
              <span>{c.description}</span>
              <span className="text-muted-foreground">
                {t('payouts.addedBy', {
                  name: c.addedBy.fullName,
                  at: c.addedAt,
                })}
              </span>
              {payer && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-11"
                  aria-label={t('payouts.removeCost', {
                    description: c.description,
                  })}
                  onClick={() =>
                    void removeCost({ id: p.tradeId, costId: c.id })
                  }
                >
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm">
        {account
          ? t(p.status === 'paid' ? 'payouts.paidInto' : 'payouts.payInto', {
              holder: account.holderName,
              bank: account.bankName,
              branch: account.branchName,
              account: account.accountNumber,
            })
          : t('payouts.noAccount')}
      </p>
      {p.status === 'paid' && p.paidOutAt && (
        <p className="text-sm text-muted-foreground">
          {p.paidOutBy
            ? t('payouts.paidBy', {
                name: p.paidOutBy.fullName,
                at: p.paidOutAt,
              })
            : t('payouts.paidOn', { at: p.paidOutAt })}
          {p.reference && (
            <>
              {' · '}
              {t('payouts.reference')}:{' '}
              <span className="font-mono">{p.reference}</span>
            </>
          )}
        </p>
      )}
      {payer && (
        <div className="flex flex-wrap gap-2">
          <Button
            className="min-h-11"
            disabled={!account}
            onClick={() => setStep('pay')}
          >
            <Banknote /> {t('payouts.pay')}
          </Button>
          <Button
            className="min-h-11"
            variant="outline"
            onClick={() => setStep('cost')}
          >
            <Plus /> {t('payouts.addCost')}
          </Button>
        </div>
      )}
      {step === 'pay' && account && (
        <StepDialog
          title={t('payouts.payTitle')}
          text={t('payouts.payText', {
            amount: fmt.taka(p.finalPayable),
            holder: account.holderName,
            bank: account.bankName,
            account: account.accountNumber,
          })}
          fields={['reference']}
          confirm={t('payouts.pay')}
          done={t('payouts.paid')}
          onSubmit={(v) =>
            pay({
              id: p.tradeId,
              paySellerDto: { paymentReference: v.reference! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {step === 'cost' && (
        <StepDialog
          title={t('payouts.costTitle')}
          text={t('payouts.costText', { most })}
          fields={['amount', 'reason']}
          labels={{ reason: t('payouts.costDescription') }}
          confirm={t('payouts.addCost')}
          done={t('payouts.costAdded')}
          onSubmit={(v) =>
            addCost({
              id: p.tradeId,
              addTradeCostDto: { description: v.reason!, amount: v.amount! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
    </article>
  );
}
