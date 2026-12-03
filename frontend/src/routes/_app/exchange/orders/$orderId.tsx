import { createFileRoute } from '@tanstack/react-router';
import { OrderPage } from '@/features/exchange/orders-page';

export const Route = createFileRoute('/_app/exchange/orders/$orderId')({
  staticData: { area: 'exchange' },
  component: function Order() {
    return <OrderPage id={Route.useParams().orderId} />;
  },
});
