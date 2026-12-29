import { createFileRoute } from '@tanstack/react-router';
import { SettlementPayoutsPage } from '@/features/settlement-payouts/settlement-payouts-page';
import { parseListSearch } from '@/lib/list-search';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/payments/settlement-payouts')({
  staticData: { area: 'payments', page: '/payments/settlement-payouts' },
  validateSearch: onlyChecked(parseListSearch),
  component: function SettlementPayouts() {
    return <SettlementPayoutsPage search={Route.useSearch()} />;
  },
});
