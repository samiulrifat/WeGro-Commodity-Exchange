import { createFileRoute } from '@tanstack/react-router';
import { CollectionsPage } from '@/features/warehouse/collections-page';
import { parseReleaseSearch } from '@/features/warehouse/release-utils';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/warehouse/collections/')({
  staticData: { area: 'warehouse', page: '/warehouse/collections' },
  validateSearch: onlyChecked(parseReleaseSearch),
  component: function Collections() {
    return <CollectionsPage search={Route.useSearch()} />;
  },
});
