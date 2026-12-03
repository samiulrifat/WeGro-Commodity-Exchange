import { useTranslation } from 'react-i18next';
import { useCatalogGetQuery } from '@/api/generated/catalog';
import type { QueueItemDto } from '@/api/generated/dashboard';
import { useFormat } from '@/i18n/use-format';
import { useDistrictName } from '@/i18n/use-names';
import type { QueueKey } from './queues';

type Params = QueueItemDto['params'];

const str = (p: Params, k: string) => {
  const v = p[k];
  return v === null || v === undefined ? '' : String(v);
};

/**
 * One waiting item in the reader's language, from its queue and values:
 * "Offer #12: 2,000 kg Maize at ৳31.00/kg". Crop names and their units
 * come from the catalog; a code stands in until it has loaded.
 */
export function useItemText() {
  const { t, i18n } = useTranslation();
  const fmt = useFormat();
  const catalog = useCatalogGetQuery({}).data?.data;
  const bengali = i18n.resolvedLanguage === 'bn';
  const district = useDistrictName();
  const districtName = (code: string) => district({ code, name: code });

  const unitOf = (code: string) =>
    ((u) => (u ? (bengali ? u.symbolBn : u.symbol) : ''))(
      catalog?.units.find((u) => u.code === code),
    );
  const produce = (code: string) => {
    const p = catalog?.produceTypes.find((x) => x.code === code);
    return {
      name: p ? (bengali ? p.nameBn : p.name) : code,
      unit: p ? unitOf(p.unitCode) : '',
    };
  };
  const amount = (value: string, unit: string) =>
    unit ? `${fmt.number(value)} ${unit}` : fmt.number(value);

  return (key: QueueKey, p: Params): string => {
    switch (key) {
      case 'participants.pending': {
        const role = str(p, 'role');
        return t('dashboard.item.registration', {
          role: t(`roles.${role}` as 'roles.seller', { defaultValue: role }),
        });
      }
      case 'bank-accounts.pending':
        return p.change
          ? t('dashboard.item.bankChange')
          : t('dashboard.item.bankNew');
      case 'sites.no-inspector':
        return t('dashboard.item.siteNoInspector', {
          site: str(p, 'site'),
          district: districtName(str(p, 'district')),
        });
      case 'listings.pending': {
        const c = produce(str(p, 'produce'));
        const price = fmt.taka(str(p, 'unitPrice'));
        return t('dashboard.item.listing', {
          id: str(p, 'id'),
          quantity: amount(str(p, 'quantity'), c.unit),
          produce: c.name,
          price: c.unit ? `${price}/${c.unit}` : price,
        });
      }
      case 'deal-proofs.pending':
        return t('dashboard.item.dealProof', {
          id: str(p, 'id'),
          amount: fmt.taka(str(p, 'amount')),
        });
      case 'deals.awaiting-payment': {
        const c = produce(str(p, 'produce'));
        return t('dashboard.item.dealUnpaid', {
          id: str(p, 'id'),
          quantity: amount(str(p, 'quantity'), c.unit),
          produce: c.name,
        });
      }
      case 'deliveries.discrepancy': {
        const c = produce(str(p, 'produce'));
        const side = (k: string) =>
          p[k] === null || p[k] === undefined
            ? t('dashboard.item.notYet')
            : amount(str(p, k), c.unit);
        return t('dashboard.item.delivery', {
          id: str(p, 'id'),
          quantity: amount(str(p, 'quantity'), c.unit),
          buyer: side('buyer'),
          handler: side('handler'),
        });
      }
      case 'payouts.due': {
        const c = produce(str(p, 'produce'));
        return t('dashboard.item.payout', {
          id: str(p, 'id'),
          quantity: amount(str(p, 'quantity'), c.unit),
          produce: c.name,
          amount: fmt.taka(str(p, 'amount')),
        });
      }
      case 'pay-ins.to-record':
      case 'pay-ins.to-approve':
        return t('dashboard.item.payIn', {
          amount: fmt.taka(str(p, 'amount')),
        });
      case 'withdrawals.to-pay':
      case 'withdrawals.to-confirm':
        return t('dashboard.item.withdrawal', {
          amount: fmt.taka(str(p, 'amount')),
        });
    }
  };
}
