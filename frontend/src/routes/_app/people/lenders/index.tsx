import { createFileRoute } from '@tanstack/react-router';
import { LendersPage } from '@/features/lenders/lenders-page';
import { parseListSearch } from '@/lib/list-search';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/people/lenders/')({
  staticData: { area: 'people', page: '/people/lenders' },
  validateSearch: onlyChecked(parseListSearch),
  component: function Lenders() {
    return <LendersPage search={Route.useSearch()} />;
  },
});
