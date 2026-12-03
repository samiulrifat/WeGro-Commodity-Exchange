import { createFileRoute } from '@tanstack/react-router';
import { parseCashSearch } from '@/features/cash/cash-search';
import { TradesPage } from '@/features/exchange/trades-page';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/exchange/trades/')({
  staticData: { area: 'exchange', page: '/exchange/trades' },
  validateSearch: onlyChecked(parseCashSearch),
  component: function Trades() {
    return <TradesPage search={Route.useSearch()} />;
  },
});
