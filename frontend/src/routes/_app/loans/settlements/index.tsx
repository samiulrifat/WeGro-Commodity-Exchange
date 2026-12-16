import { createFileRoute } from '@tanstack/react-router';
import { SettlementsPage } from '@/features/loans/settlements-page';
import { parseListSearch } from '@/lib/list-search';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/loans/settlements/')({
  staticData: { area: 'loans' },
  validateSearch: onlyChecked(parseListSearch),
  component: function Settlements() {
    return <SettlementsPage search={Route.useSearch()} />;
  },
});
