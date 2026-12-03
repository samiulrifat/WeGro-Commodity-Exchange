import { createFileRoute } from '@tanstack/react-router';
import { parseCashSearch } from '@/features/cash/cash-search';
import { MoneyPage } from '@/features/cash/money-page';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/money/')({
  staticData: { area: 'money' },
  validateSearch: onlyChecked(parseCashSearch),
  component: function Money() {
    return <MoneyPage search={Route.useSearch()} />;
  },
});
