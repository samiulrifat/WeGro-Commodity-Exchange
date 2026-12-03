import { createFileRoute } from '@tanstack/react-router';
import { parseCashSearch } from '@/features/cash/cash-search';
import { ReconciliationList } from '@/features/cash/reconciliation-pages';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/cash/reconciliation/')({
  staticData: { area: 'cash', page: '/cash/reconciliation' },
  validateSearch: onlyChecked(parseCashSearch),
  component: function Reconciliation() {
    return <ReconciliationList search={Route.useSearch()} />;
  },
});
