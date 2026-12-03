import { createFileRoute } from '@tanstack/react-router';
import { parseCashSearch } from '@/features/cash/cash-search';
import { WithdrawalsQueue } from '@/features/cash/office-queues';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/cash/withdrawals/')({
  staticData: { area: 'cash', page: '/cash/withdrawals' },
  validateSearch: onlyChecked(parseCashSearch),
  component: function Withdrawals() {
    return <WithdrawalsQueue search={Route.useSearch()} />;
  },
});
