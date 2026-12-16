import { createFileRoute } from '@tanstack/react-router';
import { LenderPage } from '@/features/lenders/lenders-page';

export const Route = createFileRoute('/_app/people/lenders/$lenderId')({
  staticData: { area: 'people', page: '/people/lenders' },
  component: function Lender() {
    return <LenderPage id={Route.useParams().lenderId} />;
  },
});
