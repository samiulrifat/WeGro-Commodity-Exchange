import { createFileRoute } from '@tanstack/react-router';
import { parseCashSearch } from '@/features/cash/cash-search';
import { PaymentAccountsPage } from '@/features/cash/payment-accounts-page';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/cash/payment-accounts')({
  staticData: { area: 'cash', page: '/cash/payment-accounts' },
  validateSearch: onlyChecked(parseCashSearch),
  component: function PaymentAccounts() {
    return <PaymentAccountsPage search={Route.useSearch()} />;
  },
});
