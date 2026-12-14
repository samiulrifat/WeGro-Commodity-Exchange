import { createFileRoute } from '@tanstack/react-router';
import { parseListSearch } from '@/lib/list-search';
import { OrdersPage } from '@/features/exchange/orders-page';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/exchange/orders/')({
  staticData: { area: 'exchange', page: '/exchange/orders' },
  validateSearch: onlyChecked(parseListSearch),
  component: function Orders() {
    return <OrdersPage search={Route.useSearch()} />;
  },
});
