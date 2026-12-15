import { createFileRoute } from '@tanstack/react-router';
import { BuyerPaymentsPage } from '@/features/buyer-payments/buyer-payments-page';
import { parseListSearch } from '@/lib/list-search';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/payments/buyer-payments')({
  staticData: { area: 'payments', page: '/payments/buyer-payments' },
  validateSearch: onlyChecked(parseListSearch),
  component: function BuyerPayments() {
    return <BuyerPaymentsPage search={Route.useSearch()} />;
  },
});
