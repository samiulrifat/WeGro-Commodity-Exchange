import { createFileRoute } from '@tanstack/react-router';
import { SettlementPage } from '@/features/loans/settlements-page';

export const Route = createFileRoute('/_app/loans/settlements/$settlementId')({
  staticData: { area: 'loans' },
  component: function Settlement() {
    return <SettlementPage id={Route.useParams().settlementId} />;
  },
});
