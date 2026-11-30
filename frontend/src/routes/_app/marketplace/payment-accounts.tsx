import { createFileRoute } from '@tanstack/react-router';
import { parseMarketSearch } from '@/features/marketplace/market-utils';
import { PaymentAccountsPage } from '@/features/marketplace/payment-accounts-page';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/marketplace/payment-accounts')({
  staticData: { area: 'marketplace', page: '/marketplace/payment-accounts' },
  validateSearch: onlyChecked(parseMarketSearch),
  component: function PaymentAccounts() {
    return <PaymentAccountsPage search={Route.useSearch()} />;
  },
});
