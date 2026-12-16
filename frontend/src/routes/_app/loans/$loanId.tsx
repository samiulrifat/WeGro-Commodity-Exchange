import { createFileRoute } from '@tanstack/react-router';
import { LoanPage } from '@/features/loans/loans-page';

export const Route = createFileRoute('/_app/loans/$loanId')({
  staticData: { area: 'loans' },
  component: function Loan() {
    return <LoanPage id={Route.useParams().loanId} />;
  },
});
