import {
  type TradeProofsSubmitApiArg,
  type TradeProofsSubmitApiResponse,
  ordersApi,
} from '@/api/generated/orders';

/**
 * Orders hold kilograms, and paid trades move them: placing or cancelling
 * one, or confirming a trade's payment (directly or by accepting the
 * proof that completes it), refreshes the receipts too. A buyer's proof
 * goes as multipart: the generated endpoint would send JSON.
 */
const exchangeApi = ordersApi
  .enhanceEndpoints({
    addTagTypes: ['Warehouse'],
    endpoints: {
      ordersPlaceBid: { invalidatesTags: ['Orders', 'Warehouse'] },
      ordersPlaceAsk: { invalidatesTags: ['Orders', 'Warehouse'] },
      ordersCancel: { invalidatesTags: ['Orders', 'Warehouse'] },
      ordersConfirmPayment: { invalidatesTags: ['Orders', 'Warehouse'] },
      tradeProofsAccept: { invalidatesTags: ['Orders', 'Warehouse'] },
    },
  })
  .injectEndpoints({
    overrideExisting: true,
    endpoints: (build) => ({
      tradeProofsSubmit: build.mutation<
        TradeProofsSubmitApiResponse,
        TradeProofsSubmitApiArg
      >({
        query: ({ id, body }) => {
          const form = new FormData();
          form.append('paymentAccountId', body.paymentAccountId);
          form.append('amount', body.amount);
          form.append('transferredOn', body.transferredOn);
          form.append('method', body.method);
          if (body.routingNumber !== undefined) {
            form.append('routingNumber', body.routingNumber);
          }
          if (body.reference) form.append('reference', body.reference);
          if (body.note) form.append('note', body.note);
          for (const file of body.files) form.append('files', file);
          return {
            url: `/api/trades/${id}/proofs`,
            method: 'POST',
            body: form,
          };
        },
        invalidatesTags: ['Orders'],
      }),
    }),
  });

export const {
  useOrdersPlaceBidMutation,
  useOrdersPlaceAskMutation,
  useOrdersCancelMutation,
  useOrdersConfirmPaymentMutation,
  useTradeProofsAcceptMutation,
  useTradeProofsRejectMutation,
  useTradeProofsRefundMutation,
  useTradeProofsSubmitMutation,
} = exchangeApi;
