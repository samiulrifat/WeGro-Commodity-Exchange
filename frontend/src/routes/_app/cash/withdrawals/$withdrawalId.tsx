import { createFileRoute } from '@tanstack/react-router';
import { WithdrawalPage } from '@/features/cash/record-pages';

export const Route = createFileRoute('/_app/cash/withdrawals/$withdrawalId')({
  staticData: { area: 'cash' },
  component: function Withdrawal() {
    return <WithdrawalPage id={Route.useParams().withdrawalId} />;
  },
});
