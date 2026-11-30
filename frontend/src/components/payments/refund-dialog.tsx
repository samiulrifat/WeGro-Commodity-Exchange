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
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useFormat } from '@/i18n/use-format';

/** Accounts records paying back money accepted for a deal that ended unpaid. */
export function RefundDialog({
  amount,
  name,
  onClose,
  onRecord,
}: {
  amount: string;
  name: string;
  onClose: () => void;
  onRecord: (ref: string) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [busy, setBusy] = useState(false);
  const [ref, setRef] = useState('');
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
      await onRecord(ref.trim());
      toast.success(t('refunds.recorded'));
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
            {t('refunds.recordTitle', { amount: fmt.taka(amount), name })}
          </DialogTitle>
          <DialogDescription>{t('refunds.recordText')}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <Field data-invalid={(tried && empty) || undefined}>
            <FieldLabel htmlFor="refund-ref">
              {t('refunds.reference')}
            </FieldLabel>
            <Input
              id="refund-ref"
              maxLength={128}
              value={ref}
              onChange={(e) => setRef(e.target.value)}
              className="font-mono"
            />
            {tried && empty && (
              <FieldError>{t('payments.refRequired')}</FieldError>
            )}
          </Field>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t('people.actions.working') : t('refunds.record')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
