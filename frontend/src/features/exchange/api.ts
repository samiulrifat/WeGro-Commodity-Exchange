import { ordersApi } from '@/api/generated/orders';

/**
 * Orders hold kilograms, and paid trades move them: placing or cancelling
 * one, or confirming a trade's payment, refreshes the receipts too.
 */
const exchangeApi = ordersApi.enhanceEndpoints({
  addTagTypes: ['Warehouse'],
  endpoints: {
    ordersPlaceBid: { invalidatesTags: ['Orders', 'Warehouse'] },
    ordersPlaceAsk: { invalidatesTags: ['Orders', 'Warehouse'] },
    ordersCancel: { invalidatesTags: ['Orders', 'Warehouse'] },
    ordersConfirmPayment: { invalidatesTags: ['Orders', 'Warehouse'] },
  },
});

export const {
  useOrdersPlaceBidMutation,
  useOrdersPlaceAskMutation,
  useOrdersCancelMutation,
  useOrdersConfirmPaymentMutation,
} = exchangeApi;
