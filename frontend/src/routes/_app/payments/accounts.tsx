import { createFileRoute } from '@tanstack/react-router';
import { PaymentAccountsPage } from '@/features/payment-accounts/payment-accounts-page';
import { parseListSearch } from '@/lib/list-search';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/payments/accounts')({
  staticData: { area: 'payments', page: '/payments/accounts' },
  validateSearch: onlyChecked(parseListSearch),
  component: function PaymentAccounts() {
    return <PaymentAccountsPage search={Route.useSearch()} />;
  },
});
