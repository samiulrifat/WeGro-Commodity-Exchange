import { createFileRoute } from '@tanstack/react-router';
import { parseCashSearch } from '@/features/cash/cash-search';
import { PayInsQueue } from '@/features/cash/office-queues';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/cash/')({
  staticData: { area: 'cash', page: '/cash' },
  validateSearch: onlyChecked(parseCashSearch),
  component: function PayIns() {
    return <PayInsQueue search={Route.useSearch()} />;
  },
});
