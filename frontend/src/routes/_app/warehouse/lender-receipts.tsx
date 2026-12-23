import { createFileRoute } from '@tanstack/react-router';
import { parseReceiptSearch } from '@/features/warehouse/receipt-utils';
import { ReceiptsList } from '@/features/warehouse/receipts-list';
import { onlyChecked } from '@/lib/search';

/** A lender's own section: WeGro's receipts for the office, a bank's for its staff. */
export const Route = createFileRoute('/_app/warehouse/lender-receipts')({
  staticData: { area: 'warehouse', page: '/warehouse/lender-receipts' },
  validateSearch: onlyChecked(parseReceiptSearch),
  component: function LenderReceipts() {
    return <ReceiptsList search={Route.useSearch()} lender />;
  },
});
