import { useTranslation } from 'react-i18next';
import type { ProductDto } from '@/api/generated/products';
import { StatusPill } from '@/components/status-pill';

/** Trading or paused, and whether the ledger has it yet. */
export function ProductStatusPill({ product: p }: { product: ProductDto }) {
  const { t } = useTranslation();
  if (p.chainState !== 'registered') {
    return (
      <StatusPill tone="warning" appearance="soft">
        {t('products.awaitingLedger')}
      </StatusPill>
    );
  }
  return (
    <StatusPill
      tone={p.status === 'active' ? 'success' : 'neutral'}
      appearance="soft"
    >
      {t(`products.status.${p.status}`)}
    </StatusPill>
  );
}
