import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import type { ReceiptDetailDto } from '@/api/generated/warehouse';
import { FormError } from '@/app/auth/form-error';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { useReleasesRequestMutation } from './collections-api';
import { receiptNumber } from './receipt-utils';
import { unitsKg } from './release-utils';

/**
 * The holder asks to take crop out: whole units of the receipt, of what is free, by
 * themselves or someone they name. The gate code goes to whoever collects.
 */
export function CollectDialog({
  receipt: r,
  free,
  onClose,
}: {
  receipt: ReceiptDetailDto;
  /** Kilograms not held for sell orders. */
  free: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const navigate = useNavigate();
  const [request] = useReleasesRequestMutation();
  const [quantity, setQuantity] = useState(String(free));
  // A lender's crop has no one of its own at the gate: someone is named.
  const forLender = r.owner.kind === 'lender';
  const [someoneElse, setSomeoneElse] = useState(forLender);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const kg = unitsKg(quantity, r.unitKg, free);
  const problems = {
    quantity: kg === null,
    name: someoneElse && name.trim().length < 2,
    phone: someoneElse && !phone.trim(),
  };
  const show = (k: keyof typeof problems) => tried && problems[k];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    setError(null);
    setBusy(true);
    try {
      const done = await request({
        requestReleaseDto: {
          receiptId: r.id,
          quantity: kg!,
          ...(someoneElse && {
            collector: { name: name.trim(), phone: phone.trim() },
          }),
        },
      }).unwrap();
      toast.success(t('collect.asked'));
      onClose();
      void navigate({
        to: '/warehouse/collections/$releaseId',
        params: { releaseId: done.data.id },
      });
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
            {t('collect.title', { number: receiptNumber(r.id) })}
          </DialogTitle>
          <DialogDescription>
            {t('collect.text', { site: r.site.name })}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <Field data-invalid={show('quantity') || undefined}>
            <FieldLabel htmlFor="collect-quantity">
              {t('collect.quantity')}
            </FieldLabel>
            <Input
              id="collect-quantity"
              inputMode="numeric"
              value={quantity}
              aria-invalid={show('quantity') || undefined}
              onChange={(e) => setQuantity(e.target.value)}
              className="text-lg font-bold"
            />
            {show('quantity') ? (
              <FieldError>
                {t('collect.quantityRule', {
                  free: fmt.number(free),
                  unit: fmt.number(r.unitKg),
                })}
              </FieldError>
            ) : (
              <FieldDescription>
                {t('collect.quantityHint', {
                  free: fmt.number(free),
                  unit: fmt.number(r.unitKg),
                })}
              </FieldDescription>
            )}
          </Field>
          {forLender ? (
            <p className="text-sm text-muted-foreground">
              {t('collect.lenderCollector')}
            </p>
          ) : (
            <Field orientation="horizontal">
              <Checkbox
                id="collect-someone"
                checked={someoneElse}
                onCheckedChange={(v) => setSomeoneElse(v)}
              />
              <FieldLabel htmlFor="collect-someone" className="font-normal">
                {t('collect.someoneElse')}
              </FieldLabel>
            </Field>
          )}
          {someoneElse && (
            <>
              <Field data-invalid={show('name') || undefined}>
                <FieldLabel htmlFor="collect-name">
                  {t('collect.name')}
                </FieldLabel>
                <Input
                  id="collect-name"
                  maxLength={200}
                  value={name}
                  aria-invalid={show('name') || undefined}
                  onChange={(e) => setName(e.target.value)}
                />
                {show('name') && (
                  <FieldError>{t('collect.nameRule')}</FieldError>
                )}
              </Field>
              <Field data-invalid={show('phone') || undefined}>
                <FieldLabel htmlFor="collect-phone">
                  {t('collect.phone')}
                </FieldLabel>
                <Input
                  id="collect-phone"
                  type="tel"
                  inputMode="tel"
                  maxLength={32}
                  value={phone}
                  aria-invalid={show('phone') || undefined}
                  onChange={(e) => setPhone(e.target.value)}
                />
                {show('phone') ? (
                  <FieldError>{t('collect.phoneRule')}</FieldError>
                ) : (
                  <FieldDescription>{t('collect.phoneHint')}</FieldDescription>
                )}
              </Field>
            </>
          )}
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t('people.actions.working') : t('collect.ask')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
