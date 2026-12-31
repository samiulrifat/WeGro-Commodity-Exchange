import { Copy, Landmark, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  type PaymentAccountDto,
  usePaymentAccountsInUseQuery,
} from '@/api/generated/payment-accounts';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

/**
 * The parts of paying WeGro that money screens share: a figure, and WeGro's
 * accounts to pay into.
 */

export function Amount({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={`text-lg font-bold ${tone ?? ''}`}>{value}</dd>
    </div>
  );
}

/**
 * WeGro's accounts taking buyers' payments, with copy buttons; the payer
 * says which account they used.
 */
export function PayTo({
  onPaid,
}: {
  /** The payer sent money into this account: they send proof next. */
  onPaid?: (account: PaymentAccountDto) => void;
}) {
  const { t } = useTranslation();
  const accounts =
    usePaymentAccountsInUseQuery({ for: 'balances' }).data?.data ?? [];
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex items-center gap-2 bg-banner px-5 py-4 text-banner-foreground">
        <Landmark aria-hidden className="size-5" />
        <h2 className="font-semibold">{t('booking.payTo')}</h2>
      </div>
      <CardContent className="grid gap-5 py-5">
        {accounts.length === 0 && (
          <p className="text-muted-foreground">{t('booking.noAccounts')}</p>
        )}
        {accounts.map((a) => (
          <div key={a.id} className="grid gap-3">
            <dl className="grid divide-y rounded-lg border">
              <CopyRow label={t('bank.bank')} value={a.bankName} />
              <CopyRow label={t('bank.holder')} value={a.accountName} />
              <CopyRow label={t('bank.account')} value={a.accountNumber} mono />
              <CopyRow label={t('bank.routing')} value={a.routingNumber} mono />
              <CopyRow label={t('bank.branch')} value={a.branchName} />
            </dl>
            {onPaid && (
              <Button className="min-h-12" onClick={() => onPaid(a)}>
                <Upload /> {t('payments.paidInto')}
              </Button>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function CopyRow({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  const { t } = useTranslation();
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t('booking.copied', { what: label }));
    } catch {
      toast.error(t('booking.copyFailed'));
    }
  }
  return (
    // A list row holds only its term and descriptions: the copy button is
    // the value's second description, beside it.
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd
        className={`col-start-1 font-semibold break-all ${mono ? 'font-mono tracking-wide' : ''}`}
      >
        {value}
      </dd>
      <dd className="col-start-2 row-span-2 row-start-1">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-label={t('booking.copyWhat', { what: label })}
          onClick={() => void copy()}
        >
          <Copy /> {t('booking.copy')}
        </Button>
      </dd>
    </div>
  );
}
