import { createFileRoute } from '@tanstack/react-router';
import { QcListPage } from '@/features/warehouse/qc-pages';
import { parseQcSearch } from '@/features/warehouse/qc-utils';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/warehouse/quality-checks/')({
  staticData: { area: 'warehouse', page: '/warehouse/quality-checks' },
  validateSearch: onlyChecked(parseQcSearch),
  component: function QualityChecks() {
    return <QcListPage search={Route.useSearch()} />;
  },
});
