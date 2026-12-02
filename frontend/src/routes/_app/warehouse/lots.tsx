import { createFileRoute } from '@tanstack/react-router';
import { LotsPage } from '@/features/warehouse/lots-page';
import { parseLotSearch } from '@/features/warehouse/receipt-utils';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/warehouse/lots')({
  staticData: { area: 'warehouse', page: '/warehouse/lots' },
  validateSearch: onlyChecked(parseLotSearch),
  component: function Lots() {
    return <LotsPage search={Route.useSearch()} />;
  },
});
