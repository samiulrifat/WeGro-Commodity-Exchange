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
 * WeGro's accounts holding traders' balances, with copy buttons: any amount
 * may be paid in, and the payer says which account they used.
 */
export function PayTo({
  onPaid,
}: {
  /** The payer sent money into this account: they send proof next. */
  onPaid: (account: PaymentAccountDto) => void;
}) {
  const { t } = useTranslation();
  const accounts =
    usePaymentAccountsInUseQuery({ for: 'balances' }).data?.data ?? [];
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex items-center gap-2 bg-ink px-5 py-4 text-white">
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
            <Button className="min-h-12" onClick={() => onPaid(a)}>
              <Upload /> {t('cash.paidInto')}
            </Button>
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
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="grid min-w-0 gap-0.5">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd
          className={`font-semibold break-all ${mono ? 'font-mono tracking-wide' : ''}`}
        >
          {value}
        </dd>
      </div>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        aria-label={t('booking.copyWhat', { what: label })}
        onClick={() => void copy()}
      >
        <Copy /> {t('booking.copy')}
      </Button>
    </div>
  );
}
