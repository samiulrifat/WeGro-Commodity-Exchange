import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type LoanDto,
  useLoansApproveMutation,
  useLoansRecommendMutation,
} from '@/api/generated/loans';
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
import { useFormat } from '@/i18n/use-format';
import { toPoisha, typedTaka } from '@/lib/money';
import { typedRate } from './loan-parts';

/**
 * A bank approves an application: the amount lent (paid to the seller
 * outside the exchange, with its reference), the rate a year and the due
 * date. For WeGro, CRM sets the same terms without paying (`recommend`), no
 * more than was asked for. Starts from what the seller asked for.
 */
export function ApproveDialog({
  loan,
  recommend = false,
  onClose,
}: {
  loan: LoanDto;
  recommend?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [approve, approving] = useLoansApproveMutation();
  const [offer, offering] = useLoansRecommendMutation();
  const busy = approving.isLoading || offering.isLoading;
  const [amount, setAmount] = useState(loan.amountAsked.replace(/\.00$/, ''));
  const [rate, setRate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [reference, setReference] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const taka = typedTaka(amount);
  const percent = typedRate(rate);
  const problems = {
    amount:
      taka === null ||
      toPoisha(taka) <= 0n ||
      (recommend && toPoisha(taka) > toPoisha(loan.amountAsked)),
    rate: percent === null,
    dueDate: !/^\d{4}-\d{2}-\d{2}$/.test(dueDate),
    reference: !recommend && !reference.trim(),
  };
  const show = (k: keyof typeof problems) => tried && problems[k];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (Object.values(problems).some(Boolean)) return;
    const terms = { amount: taka!, ratePercent: percent!, dueDate };
    try {
      if (recommend) {
        await offer({ id: loan.id, recommendLoanDto: terms }).unwrap();
      } else {
        await approve({
          id: loan.id,
          approveLoanDto: { ...terms, paymentReference: reference.trim() },
        }).unwrap();
      }
      toast.success(t(recommend ? 'loans.recommendedDone' : 'loans.approved'));
      onClose();
    } catch (err) {
      setError(toApiError(err as never));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          onSubmit={(e) => void submit(e)}
          noValidate
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>
              {t(recommend ? 'loans.recommendTitle' : 'loans.approveTitle')}
            </DialogTitle>
            <DialogDescription>
              {t(recommend ? 'loans.recommendText' : 'loans.approveText', {
                amount: fmt.taka(loan.amountAsked),
                months: fmt.number(loan.termMonths),
              })}
            </DialogDescription>
          </DialogHeader>
          <Field data-invalid={show('amount') || undefined}>
            <FieldLabel htmlFor="approve-amount">
              {t(recommend ? 'loans.amountOffered' : 'loans.amountLent')}
            </FieldLabel>
            <Input
              id="approve-amount"
              inputMode="decimal"
              value={amount}
              aria-invalid={show('amount') || undefined}
              onChange={(e) => setAmount(e.target.value)}
              className="text-lg font-bold"
            />
            {show('amount') && (
              <FieldError>
                {recommend
                  ? t('loans.aboveAsked', {
                      amount: fmt.taka(loan.amountAsked),
                    })
                  : t('step.amountRule')}
              </FieldError>
            )}
          </Field>
          <Field data-invalid={show('rate') || undefined}>
            <FieldLabel htmlFor="approve-rate">
              {t('loans.ratePercent')}
            </FieldLabel>
            <Input
              id="approve-rate"
              inputMode="decimal"
              value={rate}
              aria-invalid={show('rate') || undefined}
              onChange={(e) => setRate(e.target.value)}
            />
            {show('rate') ? (
              <FieldError>{t('loans.rateRule')}</FieldError>
            ) : (
              <FieldDescription>{t('loans.rateHint')}</FieldDescription>
            )}
          </Field>
          <Field data-invalid={show('dueDate') || undefined}>
            <FieldLabel htmlFor="approve-due">{t('loans.dueDate')}</FieldLabel>
            <Input
              id="approve-due"
              type="date"
              value={dueDate}
              aria-invalid={show('dueDate') || undefined}
              onChange={(e) => setDueDate(e.target.value)}
            />
            {show('dueDate') ? (
              <FieldError>{t('loans.dueDateNeeded')}</FieldError>
            ) : (
              <FieldDescription>{t('loans.dueDateHint')}</FieldDescription>
            )}
          </Field>
          {!recommend && (
            <Field data-invalid={show('reference') || undefined}>
              <FieldLabel htmlFor="approve-reference">
                {t('loans.paymentReference')}
              </FieldLabel>
              <Input
                id="approve-reference"
                maxLength={128}
                value={reference}
                aria-invalid={show('reference') || undefined}
                onChange={(e) => setReference(e.target.value)}
                className="font-mono"
              />
              {show('reference') ? (
                <FieldError>{t('payments.refRequired')}</FieldError>
              ) : (
                <FieldDescription>{t('loans.referenceHint')}</FieldDescription>
              )}
            </Field>
          )}
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy
                ? t('people.actions.working')
                : t(recommend ? 'loans.recommend' : 'loans.approve')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
