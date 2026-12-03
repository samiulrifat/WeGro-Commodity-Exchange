import { ordersApi } from '@/api/generated/orders';

/**
 * Orders hold money and kilograms, and trades move them: placing or
 * cancelling one refreshes the balance, the statement and the receipts too.
 */
const exchangeApi = ordersApi.enhanceEndpoints({
  addTagTypes: ['Cash', 'Warehouse'],
  endpoints: {
    ordersPlaceBid: { invalidatesTags: ['Orders', 'Cash', 'Warehouse'] },
    ordersPlaceAsk: { invalidatesTags: ['Orders', 'Cash', 'Warehouse'] },
    ordersCancel: { invalidatesTags: ['Orders', 'Cash', 'Warehouse'] },
  },
});

export const {
  useOrdersPlaceBidMutation,
  useOrdersPlaceAskMutation,
  useOrdersCancelMutation,
} = exchangeApi;
