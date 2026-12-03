import { createFileRoute } from '@tanstack/react-router';
import { parseCashSearch } from '@/features/cash/cash-search';
import { MarketsPage } from '@/features/exchange/markets-page';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/exchange/')({
  staticData: { area: 'exchange', page: '/exchange' },
  validateSearch: onlyChecked(parseCashSearch),
  component: function Markets() {
    return <MarketsPage search={Route.useSearch()} />;
  },
});
