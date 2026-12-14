import { createFileRoute } from '@tanstack/react-router';
import { parseListSearch } from '@/lib/list-search';
import { TradesPage } from '@/features/exchange/trades-page';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/exchange/trades/')({
  staticData: { area: 'exchange', page: '/exchange/trades' },
  validateSearch: onlyChecked(parseListSearch),
  component: function Trades() {
    return <TradesPage search={Route.useSearch()} />;
  },
});
