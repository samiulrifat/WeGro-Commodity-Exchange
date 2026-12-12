import { useTranslation } from 'react-i18next';
import type { ReceiptDto } from '@/api/generated/warehouse';
import { StatusPill } from '@/components/status-pill';
import { expiringSoon } from './receipt-utils';

const TONE = {
  submitted: 'neutral',
  issued: 'success',
  pending_handover: 'warning',
  collected: 'neutral',
  sold_out: 'neutral',
} as const;

/** What the holder chose the crop for: only For Sale crop can be sold. */
const PURPOSE_TONE = {
  not_chosen: 'warning',
  for_sale: 'success',
  new_loan: 'neutral',
  loan_settlement: 'neutral',
} as const;

/**
 * Where a receipt stands and what its crop is for, flagged when it has
 * expired or soon will.
 */
export function ReceiptStatus({
  receipt: r,
}: {
  receipt: Pick<ReceiptDto, 'status' | 'purpose' | 'expiresOn' | 'expired'>;
}) {
  const { t } = useTranslation();
  // Only a receipt still held can run out (not one on its way, nor what has left).
  const held = !['collected', 'sold_out', 'submitted'].includes(r.status);
  return (
    <span className="flex flex-wrap gap-1.5">
      <StatusPill tone={TONE[r.status]} appearance="soft">
        {t(`warehouse.status.${r.status}`)}
      </StatusPill>
      {r.status === 'issued' && (
        <StatusPill tone={PURPOSE_TONE[r.purpose]} appearance="soft">
          {t(`purpose.name.${r.purpose}`)}
        </StatusPill>
      )}
      {held && r.expired && (
        <StatusPill tone="danger" appearance="soft">
          {t('warehouse.expired')}
        </StatusPill>
      )}
      {expiringSoon(r) && (
        <StatusPill tone="warning" appearance="soft">
          {t('warehouse.expiringSoon')}
        </StatusPill>
      )}
    </span>
  );
}
