import { createFileRoute } from '@tanstack/react-router';
import { TradePage } from '@/features/exchange/trades-page';

export const Route = createFileRoute('/_app/exchange/trades/$tradeId')({
  staticData: { area: 'exchange' },
  component: function Trade() {
    return <TradePage id={Route.useParams().tradeId} />;
  },
});
