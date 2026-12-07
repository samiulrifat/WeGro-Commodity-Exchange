import { createFileRoute } from '@tanstack/react-router';
import { AlertsPage } from '@/features/surveillance/alerts-page';
import { parseSurveillanceSearch } from '@/features/surveillance/surveillance-utils';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/surveillance/')({
  staticData: { area: 'surveillance', page: '/surveillance' },
  validateSearch: onlyChecked(parseSurveillanceSearch),
  component: function Alerts() {
    return <AlertsPage search={Route.useSearch()} />;
  },
});
