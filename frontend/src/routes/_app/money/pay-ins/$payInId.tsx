import { createFileRoute } from '@tanstack/react-router';
import { PayInPage } from '@/features/cash/record-pages';

export const Route = createFileRoute('/_app/money/pay-ins/$payInId')({
  staticData: { area: 'money' },
  component: function MyPayIn() {
    return <PayInPage id={Route.useParams().payInId} />;
  },
});
