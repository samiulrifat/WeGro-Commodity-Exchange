import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  useLoansApplyMutation,
  useLoansLendersQuery,
} from '@/api/generated/loans';
import { FormError } from '@/app/auth/form-error';
import { LoadingState } from '@/components/states';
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { useFormat } from '@/i18n/use-format';
import { toPoisha, typedTaka } from '@/lib/money';
import { typedMonths } from './loan-parts';

/**
 * A seller applies for a loan against their New Loan receipt: to WeGro or
 * a partner bank, how much, for how many months, with a note. The receipt
 * is held for it until the lender decides or the seller withdraws it.
 */
export function ApplyDialog({
  receiptId,
  onClose,
}: {
  receiptId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const lenders = useLoansLendersQuery();
  const [apply, applying] = useLoansApplyMutation();
  const [lenderId, setLenderId] = useState('');
  const [amount, setAmount] = useState('');
  const [months, setMonths] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const taka = typedTaka(amount);
  const term = typedMonths(months);
  const problems = {
    lender: !lenderId,
    amount: taka === null || toPoisha(taka) <= 0n,
    months: term === null,
  };
  const show = (k: keyof typeof problems) => tried && problems[k];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (Object.values(problems).some(Boolean)) return;
    try {
      await apply({
        applyLoanDto: {
          receiptId,
          lenderId,
          amount: taka!,
          termMonths: term!,
          ...(note.trim() && { note: note.trim() }),
        },
      }).unwrap();
      toast.success(t('loans.applied'));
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
            <DialogTitle>{t('loans.applyTitle')}</DialogTitle>
            <DialogDescription>{t('loans.applyText')}</DialogDescription>
          </DialogHeader>
          {lenders.isLoading ? (
            <LoadingState />
          ) : (
            <Field data-invalid={show('lender') || undefined}>
              <FieldLabel>{t('loans.lender')}</FieldLabel>
              <RadioGroup
                value={lenderId}
                onValueChange={setLenderId}
                aria-label={t('loans.lender')}
                className="grid gap-2"
              >
                {(lenders.data?.data ?? []).map((l) => (
                  <Field
                    key={l.id}
                    orientation="horizontal"
                    className="min-h-11 rounded-lg border px-3 py-2"
                  >
                    <RadioGroupItem id={`lender-${l.id}`} value={l.id} />
                    <FieldLabel
                      htmlFor={`lender-${l.id}`}
                      className="font-normal"
                    >
                      {fmt.lang === 'bn' ? l.nameBn : l.name}
                    </FieldLabel>
                  </Field>
                ))}
              </RadioGroup>
              {show('lender') && (
                <FieldError>{t('loans.lenderNeeded')}</FieldError>
              )}
            </Field>
          )}
          <Field data-invalid={show('amount') || undefined}>
            <FieldLabel htmlFor="loan-amount">
              {t('loans.amountAsked')}
            </FieldLabel>
            <Input
              id="loan-amount"
              inputMode="decimal"
              value={amount}
              aria-invalid={show('amount') || undefined}
              onChange={(e) => setAmount(e.target.value)}
              className="text-lg font-bold"
            />
            {show('amount') && <FieldError>{t('step.amountRule')}</FieldError>}
          </Field>
          <Field data-invalid={show('months') || undefined}>
            <FieldLabel htmlFor="loan-months">
              {t('loans.termMonths')}
            </FieldLabel>
            <Input
              id="loan-months"
              inputMode="numeric"
              value={months}
              aria-invalid={show('months') || undefined}
              onChange={(e) => setMonths(e.target.value)}
            />
            {show('months') ? (
              <FieldError>{t('loans.monthsRule')}</FieldError>
            ) : (
              <FieldDescription>{t('loans.monthsHint')}</FieldDescription>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor="loan-note">{t('loans.note')}</FieldLabel>
            <Textarea
              id="loan-note"
              rows={3}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={applying.isLoading}>
              {applying.isLoading
                ? t('people.actions.working')
                : t('loans.apply')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
