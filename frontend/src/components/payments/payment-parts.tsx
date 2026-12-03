import { Copy, FileText, Landmark, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { DealProofDto } from '@/api/generated/marketplace';
import {
  type PaymentAccountDto,
  usePaymentAccountsInUseQuery,
} from '@/api/generated/payment-accounts';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useFormat } from '@/i18n/use-format';
import { ProofFileLink } from './proof-file-link';

/**
 * The parts of paying WeGro that every payment screen shares: a figure, a
 * banner, WeGro's accounts to pay into, and the proofs a payer sent.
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

export function Banner({
  tone,
  icon,
  title,
  text,
}: {
  tone: 'warning' | 'success' | 'neutral';
  icon: React.ReactNode;
  title: string;
  text: string;
}) {
  const style = {
    warning: 'bg-wegro-amber text-white',
    success: 'bg-success-soft text-success',
    neutral: 'bg-muted text-foreground',
  }[tone];
  return (
    <output
      className={`flex gap-3 rounded-2xl p-4 [&_svg]:size-5 [&_svg]:shrink-0 ${style}`}
    >
      {icon}
      <div className="grid gap-0.5">
        <p className="font-semibold">{title}</p>
        <p className="text-sm opacity-90">{text}</p>
      </div>
    </output>
  );
}

/**
 * WeGro's accounts with copy buttons, and the exact amount to send: those
 * for deal payments, or those holding traders' balances (pay-ins, where
 * any amount may be sent, and the payer says which account they used).
 */
export function PayTo({
  amount,
  use = 'deals',
  onPaid,
}: {
  amount?: string;
  use?: 'deals' | 'balances';
  /** The payer sent money into this account: they send proof next. */
  onPaid?: (account: PaymentAccountDto) => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const accounts = usePaymentAccountsInUseQuery({ for: use }).data?.data ?? [];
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
            {onPaid && (
              <Button className="min-h-12" onClick={() => onPaid(a)}>
                <Upload /> {t('cash.paidInto')}
              </Button>
            )}
          </div>
        ))}
        {amount !== undefined && (
          <div className="flex items-baseline justify-between rounded-lg bg-success-soft px-4 py-3 text-success">
            <span className="font-semibold">{t('booking.exactAmount')}</span>
            <span className="text-xl font-bold">{fmt.taka(amount)}</span>
          </div>
        )}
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

const PROOF_TONE = {
  pending: 'warning',
  accepted: 'success',
  rejected: 'danger',
} as const;

/** What the payer sent, and what Accounts decided. */
export function Proofs({
  loading,
  proofs,
}: {
  loading: boolean;
  proofs: Pick<
    DealProofDto,
    | 'id'
    | 'amount'
    | 'status'
    | 'method'
    | 'bankName'
    | 'branchName'
    | 'transferredOn'
    | 'reference'
    | 'rejectionReason'
    | 'files'
    | 'refund'
  >[];
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  if (loading || proofs.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('booking.proofs')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-4">
          {proofs.map((p) => (
            <li key={p.id} className="grid gap-2 rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-lg font-bold">{fmt.taka(p.amount)}</span>
                <StatusPill tone={PROOF_TONE[p.status]} appearance="soft">
                  {t(`booking.proofStatus.${p.status}`)}
                </StatusPill>
              </div>
              <p className="text-sm text-muted-foreground">
                {t(`booking.method.${p.method}`)}
                {p.bankName && ` · ${p.bankName}`}
                {p.branchName && `, ${p.branchName}`}
                {' · '}
                {fmt.date(p.transferredOn)}
                {p.reference && ` · ${p.reference}`}
              </p>
              {p.rejectionReason && (
                <p className="text-sm text-danger">
                  {t('bank.reason', { reason: p.rejectionReason })}
                </p>
              )}
              {p.refund !== 'none' && (
                <p className="text-sm">{t(`booking.refund.${p.refund}`)}</p>
              )}
              <div className="flex flex-wrap gap-2">
                {p.files.map((f, i) => (
                  <ProofFileLink key={f.id} file={f} index={i}>
                    <FileText /> {t('booking.file', { n: i + 1 })}
                  </ProofFileLink>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
