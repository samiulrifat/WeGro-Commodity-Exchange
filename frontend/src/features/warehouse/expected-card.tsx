import { useTranslation } from 'react-i18next';
import type { ReceiptDetailDto } from '@/api/generated/warehouse';
import { Amount } from '@/components/payments/payment-parts';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { percentOf } from '@/features/seller-payouts/payout-parts';
import { useFormat } from '@/i18n/use-format';

/**
 * What crop put up For Sale is expected to fetch: worked out then, from the
 * product's recent paid trades (else its last close, else its reference
 * price), shown with WeGro's commission off too. What is paid comes from
 * the trade's own price.
 */
export function ExpectedCard({ receipt: r }: { receipt: ReceiptDetailDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const e = r.expected;
  if (!e || r.status !== 'issued') return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('payouts.expected.card')}</CardTitle>
        <CardDescription>
          {t(`payouts.expected.basis.${e.basis}`)}{' '}
          {t('payouts.expected.at', { at: e.at })}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-2 gap-3">
          <Amount
            label={t('payouts.expected.payable')}
            value={fmt.taka(e.payable)}
          />
          <Amount
            label={t('payouts.commissionAt', {
              rate: percentOf(fmt, e.commissionBps),
            })}
            value={`−${fmt.taka(e.commission)}`}
          />
          <Amount
            label={t('payouts.expected.afterCommission')}
            value={fmt.taka(e.afterCommission)}
            tone="text-success"
          />
        </dl>
      </CardContent>
    </Card>
  );
}
