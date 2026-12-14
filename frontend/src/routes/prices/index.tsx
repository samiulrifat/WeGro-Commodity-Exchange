import { createFileRoute } from '@tanstack/react-router';
import { parseListSearch } from '@/lib/list-search';
import { PricesPage } from '@/features/prices/prices-page';
import { onlyChecked } from '@/lib/search';

/** Public: every product's prices, without signing in. */
export const Route = createFileRoute('/prices/')({
  validateSearch: onlyChecked(parseListSearch),
  component: function Prices() {
    return <PricesPage search={Route.useSearch()} />;
  },
});
