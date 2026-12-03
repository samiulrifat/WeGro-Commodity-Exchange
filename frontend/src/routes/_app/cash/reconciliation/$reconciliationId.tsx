import { createFileRoute } from '@tanstack/react-router';
import { ReconciliationPage } from '@/features/cash/reconciliation-pages';

export const Route = createFileRoute(
  '/_app/cash/reconciliation/$reconciliationId',
)({
  staticData: { area: 'cash', page: '/cash/reconciliation' },
  component: function Count() {
    return <ReconciliationPage id={Route.useParams().reconciliationId} />;
  },
});
