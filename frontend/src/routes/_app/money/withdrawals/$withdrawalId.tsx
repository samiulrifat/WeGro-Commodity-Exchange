import { createFileRoute } from '@tanstack/react-router';
import { WithdrawalPage } from '@/features/cash/record-pages';

export const Route = createFileRoute('/_app/money/withdrawals/$withdrawalId')({
  staticData: { area: 'money' },
  component: function MyWithdrawal() {
    return <WithdrawalPage id={Route.useParams().withdrawalId} />;
  },
});
