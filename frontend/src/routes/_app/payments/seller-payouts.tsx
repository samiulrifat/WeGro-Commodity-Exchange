import { createFileRoute } from '@tanstack/react-router';
import { SellerPayoutsPage } from '@/features/seller-payouts/seller-payouts-page';
import { parseListSearch } from '@/lib/list-search';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/payments/seller-payouts')({
  staticData: { area: 'payments', page: '/payments/seller-payouts' },
  validateSearch: onlyChecked(parseListSearch),
  component: function SellerPayouts() {
    return <SellerPayoutsPage search={Route.useSearch()} />;
  },
});
