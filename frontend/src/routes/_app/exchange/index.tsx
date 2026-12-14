import { createFileRoute } from '@tanstack/react-router';
import { parseListSearch } from '@/lib/list-search';
import { MarketsPage } from '@/features/exchange/markets-page';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/exchange/')({
  staticData: { area: 'exchange', page: '/exchange' },
  validateSearch: onlyChecked(parseListSearch),
  component: function Markets() {
    return <MarketsPage search={Route.useSearch()} />;
  },
});
