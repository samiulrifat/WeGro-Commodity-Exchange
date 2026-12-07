import { createFileRoute } from '@tanstack/react-router';
import { ReleasePage } from '@/features/warehouse/collections-page';

export const Route = createFileRoute('/_app/warehouse/collections/$releaseId')({
  staticData: { area: 'warehouse' },
  component: function Release() {
    return <ReleasePage id={Route.useParams().releaseId} />;
  },
});
