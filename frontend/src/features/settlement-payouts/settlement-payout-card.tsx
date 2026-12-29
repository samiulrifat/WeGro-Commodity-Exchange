import { Link } from '@tanstack/react-router';
import { Banknote, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type SettlementPayoutDto,
  useSettlementPayoutsAddCostMutation,
  useSettlementPayoutsPayMutation,
  useSettlementPayoutsRemoveCostMutation,
} from '@/api/generated/settlement-payouts';
import { actsAs } from '@/app/navigation';
import { Amount } from '@/components/payments/payment-parts';
import { StatusPill } from '@/components/status-pill';
import { StepDialog } from '@/components/step-dialog';
import { Button } from '@/components/ui/button';
import { useNamed } from '@/features/exchange/exchange-utils';
import { percentOf } from '@/features/seller-payouts/payout-parts';
import { useFormat } from '@/i18n/use-format';
import { useAppSelector } from '@/store/hooks';

type Step = 'pay' | 'cost';

/**
 * What a seller is owed from a settled Loan Settlement and, once paid, what
 * they got: the worth of the crop WeGro took, WeGro's commission, the loan
 * it paid, any Other Costs, and the Final Payable left, paid into the
 * seller's verified bank account. Accounts adds or takes off Other Costs
 * until it pays, and records the payment here with its reference.
 */
export function SettlementPayoutCard({
  payout: p,
}: {
  payout: SettlementPayoutDto;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const role = useAppSelector((s) => s.session.user!.role);
  const [step, setStep] = useState<Step | null>(null);
  const [pay] = useSettlementPayoutsPayMutation();
  const [addCost] = useSettlementPayoutsAddCostMutation();
  const [removeCost] = useSettlementPayoutsRemoveCostMutation();
  const payer = actsAs(role, 'accounts') && p.status === 'to_pay';
  const account = p.bankAccount;
  const id = p.settlementId;
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <span className="font-semibold" translate="no">
            {p.seller.fullName}
          </span>
          <Link
            to="/loans/settlements/$settlementId"
            params={{ settlementId: id }}
            className="inline-flex min-h-11 items-center text-sm font-medium underline"
          >
            {t('settlementPayouts.forSettlement', {
              quantity: fmt.number(p.quantityTaken),
              product: named(p.receipt.product),
              price: fmt.taka(p.pricePerKg),
            })}
          </Link>
          <span className="text-sm text-muted-foreground">
            {t('settlementPayouts.settledOn', {
              at: fmt.dateTime(p.settledAt),
            })}
          </span>
        </div>
        <StatusPill
          tone={p.status === 'paid' ? 'success' : 'warning'}
          appearance="soft"
        >
          {t(`payouts.status.${p.status}`)}
        </StatusPill>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Amount label={t('settlements.worth')} value={fmt.taka(p.worth)} />
        <Amount
          label={t('payouts.commissionAt', {
            rate: percentOf(fmt, p.commissionBps),
          })}
          value={`−${fmt.taka(p.commission)}`}
        />
        <Amount
          label={t('settlementPayouts.loanPaid')}
          value={`−${fmt.taka(p.amountOwed)}`}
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
              <span translate="no">{c.description}</span>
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
                  onClick={() => void removeCost({ id, costId: c.id })}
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
              <span className="font-mono" translate="no">
                {p.reference}
              </span>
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
              id,
              paySellerDto: { paymentReference: v.reference! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {step === 'cost' && (
        <StepDialog
          title={t('payouts.costTitle')}
          text={t('payouts.costText', { most: fmt.taka(p.finalPayable) })}
          fields={['amount', 'reason']}
          labels={{ reason: t('payouts.costDescription') }}
          confirm={t('payouts.addCost')}
          done={t('payouts.costAdded')}
          onSubmit={(v) =>
            addCost({
              id,
              addTradeCostDto: { description: v.reason!, amount: v.amount! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
    </article>
  );
}
