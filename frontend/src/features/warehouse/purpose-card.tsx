import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type ReceiptDetailDto,
  useWarehouseChoosePurposeMutation,
} from '@/api/generated/warehouse';
import { holdsRole } from '@/app/navigation';
import { FormError } from '@/app/auth/form-error';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useFormat } from '@/i18n/use-format';
import { useAppSelector } from '@/store/hooks';
import { type Choice, nextChoices, receiptNumber } from './receipt-utils';

/** The holder's card: what the crop is for, and the choice to change it. */
export function PurposeCard({ receipt: r }: { receipt: ReceiptDetailDto }) {
  const { t } = useTranslation();
  const user = useAppSelector((s) => s.session.user!);
  const [choosing, setChoosing] = useState(false);
  if (r.owner.id !== user.id || r.status !== 'issued') return null;
  const choices = nextChoices(r.purpose, holdsRole(user, 'seller'));
  const action =
    r.purpose === 'not_chosen'
      ? t('purpose.choose')
      : r.purpose === 'for_sale'
        ? t('purpose.pledge')
        : t('purpose.backToSale');
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('purpose.card')}</CardTitle>
        <CardDescription>{t(`purpose.current.${r.purpose}`)}</CardDescription>
      </CardHeader>
      {choices.length > 0 && (
        <CardContent className="grid gap-2">
          <Button
            variant={r.purpose === 'not_chosen' ? 'default' : 'outline'}
            onClick={() => setChoosing(true)}
          >
            {action}
          </Button>
        </CardContent>
      )}
      {choosing && (
        <PurposeDialog
          receipt={r}
          choices={choices}
          onClose={() => setChoosing(false)}
        />
      )}
    </Card>
  );
}

function PurposeDialog({
  receipt: r,
  choices,
  onClose,
}: {
  receipt: ReceiptDetailDto;
  choices: readonly Choice[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [choose, choosing] = useWarehouseChoosePurposeMutation();
  // One choice needs no picking.
  const [picked, setPicked] = useState<Choice | ''>(
    choices.length === 1 ? choices[0]! : '',
  );
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const held = r.heldForOrders + r.awaitingPayment + r.releasing;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (!picked) return;
    try {
      await choose({
        id: r.id,
        choosePurposeDto: { purpose: picked },
      }).unwrap();
      toast.success(
        t('purpose.saved', { purpose: t(`purpose.name.${picked}`) }),
      );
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
              {t('purpose.title', { number: receiptNumber(r.id) })}
            </DialogTitle>
            <DialogDescription>{t('purpose.text')}</DialogDescription>
          </DialogHeader>
          {held > 0 && (
            <p className="text-sm font-medium text-warning-strong">
              {t('purpose.held', {
                quantity: t('warehouse.quantityOf', {
                  quantity: fmt.number(held),
                  unit: r.produce.unit,
                }),
              })}
            </p>
          )}
          <Field data-invalid={(tried && !picked) || undefined}>
            <RadioGroup
              value={picked}
              onValueChange={(v) => setPicked(v as Choice)}
              aria-label={t('purpose.card')}
              className="grid gap-2"
            >
              {choices.map((c) => (
                <Field
                  key={c}
                  orientation="horizontal"
                  className="rounded-lg border px-3 py-2"
                >
                  <RadioGroupItem
                    id={`purpose-${c}`}
                    value={c}
                    className="mt-0.5"
                  />
                  <FieldLabel
                    htmlFor={`purpose-${c}`}
                    className="grid gap-0.5 font-normal"
                  >
                    <span className="font-semibold">
                      {t(`purpose.name.${c}`)}
                    </span>
                    <span className="text-muted-foreground">
                      {t(`purpose.hint.${c}`)}
                    </span>
                  </FieldLabel>
                </Field>
              ))}
            </RadioGroup>
            {tried && !picked && <FieldError>{t('purpose.rule')}</FieldError>}
          </Field>
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={choosing.isLoading}>
              {choosing.isLoading
                ? t('people.actions.working')
                : t('purpose.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
