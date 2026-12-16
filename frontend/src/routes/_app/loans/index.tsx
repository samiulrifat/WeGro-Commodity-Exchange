import { createFileRoute } from '@tanstack/react-router';
import { LoansPage } from '@/features/loans/loans-page';
import { parseListSearch } from '@/lib/list-search';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/loans/')({
  staticData: { area: 'loans' },
  validateSearch: onlyChecked(parseListSearch),
  component: function Loans() {
    return <LoansPage search={Route.useSearch()} />;
  },
});
