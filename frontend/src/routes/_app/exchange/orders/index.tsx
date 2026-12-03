import { createFileRoute } from '@tanstack/react-router';
import { parseCashSearch } from '@/features/cash/cash-search';
import { OrdersPage } from '@/features/exchange/orders-page';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/exchange/orders/')({
  staticData: { area: 'exchange', page: '/exchange/orders' },
  validateSearch: onlyChecked(parseCashSearch),
  component: function Orders() {
    return <OrdersPage search={Route.useSearch()} />;
  },
});
