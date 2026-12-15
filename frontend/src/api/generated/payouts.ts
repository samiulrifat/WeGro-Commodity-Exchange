import { baseApi as api } from '../base-api';
export const addTagTypes = ['Payouts'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      payoutsCommission: build.query<
        PayoutsCommissionApiResponse,
        PayoutsCommissionApiArg
      >({
        query: () => ({ url: `/api/payouts/commission` }),
        providesTags: ['Payouts'],
      }),
      payoutsSetCommission: build.mutation<
        PayoutsSetCommissionApiResponse,
        PayoutsSetCommissionApiArg
      >({
        query: (queryArg) => ({
          url: `/api/payouts/commission`,
          method: 'PUT',
          body: queryArg.setCommissionDto,
        }),
        invalidatesTags: ['Payouts'],
      }),
      payoutsList: build.query<PayoutsListApiResponse, PayoutsListApiArg>({
        query: (queryArg) => ({
          url: `/api/payouts`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            tab: queryArg.tab,
            q: queryArg.q,
          },
        }),
        providesTags: ['Payouts'],
      }),
      payoutsForTrade: build.query<
        PayoutsForTradeApiResponse,
        PayoutsForTradeApiArg
      >({
        query: (queryArg) => ({ url: `/api/trades/${queryArg.id}/payout` }),
        providesTags: ['Payouts'],
      }),
      payoutsPay: build.mutation<PayoutsPayApiResponse, PayoutsPayApiArg>({
        query: (queryArg) => ({
          url: `/api/trades/${queryArg.id}/payout`,
          method: 'POST',
          body: queryArg.paySellerDto,
        }),
        invalidatesTags: ['Payouts'],
      }),
      payoutsAddCost: build.mutation<
        PayoutsAddCostApiResponse,
        PayoutsAddCostApiArg
      >({
        query: (queryArg) => ({
          url: `/api/trades/${queryArg.id}/costs`,
          method: 'POST',
          body: queryArg.addTradeCostDto,
        }),
        invalidatesTags: ['Payouts'],
      }),
      payoutsRemoveCost: build.mutation<
        PayoutsRemoveCostApiResponse,
        PayoutsRemoveCostApiArg
      >({
        query: (queryArg) => ({
          url: `/api/trades/${queryArg.id}/costs/${queryArg.costId}`,
          method: 'DELETE',
        }),
        invalidatesTags: ['Payouts'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as payoutsApi };
export type PayoutsCommissionApiResponse = /** status 200  */ {
  data: CommissionDto;
};
export type PayoutsCommissionApiArg = void;
export type PayoutsSetCommissionApiResponse =
  /** status 200 Set on the ledger, for trades paid from now on */ {
    data: CommissionDto;
  };
export type PayoutsSetCommissionApiArg = {
  setCommissionDto: SetCommissionDto;
};
export type PayoutsListApiResponse =
  /** status 200 To pay, longest waiting first; or paid, latest first */ {
    data: PayoutDto[];
    meta: PageMetaDto;
  };
export type PayoutsListApiArg = {
  page?: number;
  limit?: number;
  tab?: 'to-pay' | 'paid';
  /** Which seller: a mobile number, an NID, or whole words of their name */
  q?: string;
};
export type PayoutsForTradeApiResponse = /** status 200  */ {
  data: PayoutDto;
};
export type PayoutsForTradeApiArg = {
  id: number;
};
export type PayoutsPayApiResponse =
  /** status 200 Accounts paid the seller’s Final Payable into their verified bank account */ {
    data: PayoutDto;
  };
export type PayoutsPayApiArg = {
  id: number;
  paySellerDto: PaySellerDto;
};
export type PayoutsAddCostApiResponse =
  /** status 201 The payout with the cost taken off */ {
    data: PayoutDto;
  };
export type PayoutsAddCostApiArg = {
  id: number;
  addTradeCostDto: AddTradeCostDto;
};
export type PayoutsRemoveCostApiResponse = /** status 200  */ {
  data: PayoutDto;
};
export type PayoutsRemoveCostApiArg = {
  id: number;
  costId: string;
};
export type CommissionDto = {
  /** Percent taken from each trade paid from now on */
  percent: string;
  basisPoints: number;
};
export type SetCommissionDto = {
  /** Percent of each trade, 0 to 10, up to two decimal places */
  percent: string;
};
export type NamedCodeDto = {
  code: string;
  name: string;
  nameBn?: string;
};
export type PersonRefDto = {
  id: string;
  fullName: string;
};
export type TradeCostDto = {
  id: string;
  description: string;
  amount: string;
  addedBy: PersonRefDto;
  addedAt: string;
};
export type PayoutAccountDto = {
  id: string;
  holderName: string;
  bankName: string;
  branchName: string;
  districtName?: string | null;
  /** In full for the seller and those who pay them */
  accountNumber: string;
  routingNumber: string;
};
export type PayoutDto = {
  tradeId: number;
  product: NamedCodeDto;
  quantity: number;
  seller: PersonRefDto;
  /** When Accounts confirmed the buyer paid */
  realizedAt: string;
  /** The trade’s price */
  realized: string;
  commissionBps: number;
  commission: string;
  costs: TradeCostDto[];
  costsTotal: string;
  /** Realized, less commission and Other Costs */
  finalPayable: string;
  status: 'to_pay' | 'paid';
  /** The verified account it is paid into (once paid, the one it went to); null until the seller has one */
  bankAccount?: PayoutAccountDto | null;
  paidOutAt?: string | null;
  paidOutBy?: PersonRefDto | null;
  /** The transfer’s reference (the office only) */
  reference?: string | null;
};
export type PageMetaDto = {
  page: number;
  limit: number;
  /** Matching items on all pages */
  total: number;
  totalPages: number;
};
export type PaySellerDto = {
  /** The reference of the transfer to the seller; used once */
  paymentReference: string;
};
export type AddTradeCostDto = {
  description: string;
  /** Taka */
  amount: string;
};
export const {
  usePayoutsCommissionQuery,
  useLazyPayoutsCommissionQuery,
  usePayoutsSetCommissionMutation,
  usePayoutsListQuery,
  useLazyPayoutsListQuery,
  usePayoutsForTradeQuery,
  useLazyPayoutsForTradeQuery,
  usePayoutsPayMutation,
  usePayoutsAddCostMutation,
  usePayoutsRemoveCostMutation,
} = injectedRtkApi;
