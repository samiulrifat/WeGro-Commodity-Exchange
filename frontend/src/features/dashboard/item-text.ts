import { useTranslation } from 'react-i18next';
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
 * "৳5,000.00 paid in".
 */
export function useItemText() {
  const { t, i18n } = useTranslation();
  const bengali = i18n.resolvedLanguage === 'bn';
  const fmt = useFormat();
  const district = useDistrictName();
  const districtName = (code: string) => district({ code, name: code });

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
      case 'releases.disputed':
        return t('dashboard.item.releaseDisputed', {
          quantity: t('collect.kg', {
            quantity: fmt.number(str(p, 'quantity')),
          }),
          site: str(p, 'site'),
        });
      case 'surveillance.open': {
        const rule = t(`surveillance.rule.${str(p, 'rule')}` as never, {
          defaultValue: str(p, 'rule'),
        });
        const product = bengali
          ? str(p, 'productBn') || str(p, 'product')
          : str(p, 'product');
        return product ? t('dashboard.item.alertOn', { rule, product }) : rule;
      }
      // A trade waiting for payment, a payment for one, or the seller's
      // payout of one: how much of what, for how much.
      case 'trade-proofs.pending':
      case 'trade-proofs.refund-due':
      case 'payouts.to-pay':
      case 'settlement-payouts.to-pay':
      case 'my-trades.to-pay':
        return t('dashboard.item.trade', {
          quantity: t('collect.kg', {
            quantity: fmt.number(str(p, 'quantity')),
          }),
          product: bengali
            ? str(p, 'productBn') || str(p, 'product')
            : str(p, 'product'),
          amount: fmt.taka(str(p, 'amount')),
        });
      // An application: how much is asked against how much of what.
      case 'loans.to-record':
      case 'loans.to-recommend':
      case 'loans.to-disburse':
        return t('dashboard.item.loan', {
          amount: fmt.taka(str(p, 'amount')),
          quantity: t('collect.kg', {
            quantity: fmt.number(str(p, 'quantity')),
          }),
          product: bengali
            ? str(p, 'productBn') || str(p, 'product')
            : str(p, 'product'),
        });
      // Crop being agreed for a loan: how much of what, at what price a kg.
      case 'settlements.to-answer':
      case 'settlements.to-confirm':
        return t('dashboard.item.settlement', {
          quantity: t('collect.kg', {
            quantity: fmt.number(str(p, 'quantity')),
          }),
          product: bengali
            ? str(p, 'productBn') || str(p, 'product')
            : str(p, 'product'),
          price: fmt.taka(str(p, 'amount')),
        });
      // A running loan: how much, from whom.
      case 'my-loans.due':
        return t('dashboard.item.loanDue', {
          amount: fmt.taka(str(p, 'amount')),
          lender: bengali
            ? str(p, 'lenderBn') || str(p, 'lender')
            : str(p, 'lender'),
        });
      // Crop at a site: how much of which product, and where.
      default:
        return t('dashboard.item.crop', {
          quantity: t('collect.kg', {
            quantity: fmt.number(str(p, 'quantity')),
          }),
          product: bengali
            ? str(p, 'productBn') || str(p, 'product')
            : str(p, 'product'),
          site: str(p, 'site'),
        });
    }
  };
}
