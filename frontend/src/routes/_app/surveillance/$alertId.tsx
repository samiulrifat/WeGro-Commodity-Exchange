import { createFileRoute } from '@tanstack/react-router';
import { AlertPage } from '@/features/surveillance/alert-page';

export const Route = createFileRoute('/_app/surveillance/$alertId')({
  staticData: { area: 'surveillance', page: '/surveillance' },
  component: function Alert() {
    return <AlertPage id={Route.useParams().alertId} />;
  },
});
