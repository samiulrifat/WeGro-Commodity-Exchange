import {
  type CashSubmitPayInApiArg,
  type CashSubmitPayInApiResponse,
  cashApi,
} from '@/api/generated/cash';

/** What the generated cash endpoints need besides: a pay-in's proof sent as multipart. */
const payIns = cashApi.injectEndpoints({
  overrideExisting: true,
  endpoints: (build) => ({
    cashSubmitPayIn: build.mutation<
      CashSubmitPayInApiResponse,
      CashSubmitPayInApiArg
    >({
      query: ({ body }) => {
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
        return { url: '/api/pay-ins', method: 'POST', body: form };
      },
      invalidatesTags: ['Cash'],
    }),
  }),
});

export const { useCashSubmitPayInMutation } = payIns;
