import { createFileRoute } from '@tanstack/react-router';
import { QcPage } from '@/features/warehouse/qc-pages';

export const Route = createFileRoute('/_app/warehouse/quality-checks/$qcId')({
  staticData: { area: 'warehouse' },
  component: function QualityCheck() {
    return <QcPage id={Route.useParams().qcId} />;
  },
});
