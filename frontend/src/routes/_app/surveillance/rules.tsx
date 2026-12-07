import { createFileRoute } from '@tanstack/react-router';
import { RulesPage } from '@/features/surveillance/rules-page';
import { parseSurveillanceSearch } from '@/features/surveillance/surveillance-utils';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/surveillance/rules')({
  staticData: { area: 'surveillance', page: '/surveillance/rules' },
  validateSearch: onlyChecked(parseSurveillanceSearch),
  component: function Rules() {
    return <RulesPage search={Route.useSearch()} />;
  },
});
