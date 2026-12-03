import { createFileRoute } from '@tanstack/react-router';
import { PayInPage } from '@/features/cash/record-pages';

export const Route = createFileRoute('/_app/cash/pay-ins/$payInId')({
  staticData: { area: 'cash' },
  component: function PayIn() {
    return <PayInPage id={Route.useParams().payInId} />;
  },
});
