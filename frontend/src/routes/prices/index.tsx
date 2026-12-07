import { createFileRoute } from '@tanstack/react-router';
import { parseCashSearch } from '@/features/cash/cash-search';
import { PricesPage } from '@/features/prices/prices-page';
import { onlyChecked } from '@/lib/search';

/** Public: every product's prices, without signing in. */
export const Route = createFileRoute('/prices/')({
  validateSearch: onlyChecked(parseCashSearch),
  component: function Prices() {
    return <PricesPage search={Route.useSearch()} />;
  },
});
