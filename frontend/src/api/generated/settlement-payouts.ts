import { baseApi as api } from '../base-api';
export const addTagTypes = ['Settlement Payouts'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      settlementPayoutsList: build.query<
        SettlementPayoutsListApiResponse,
        SettlementPayoutsListApiArg
      >({
        query: (queryArg) => ({
          url: `/api/settlement-payouts`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            q: queryArg.q,
            tab: queryArg.tab,
          },
        }),
        providesTags: ['Settlement Payouts'],
      }),
      settlementPayoutsOne: build.query<
        SettlementPayoutsOneApiResponse,
        SettlementPayoutsOneApiArg
      >({
        query: (queryArg) => ({
          url: `/api/settlement-payouts/${queryArg.id}`,
        }),
        providesTags: ['Settlement Payouts'],
      }),
      settlementPayoutsAddCost: build.mutation<
        SettlementPayoutsAddCostApiResponse,
        SettlementPayoutsAddCostApiArg
      >({
        query: (queryArg) => ({
          url: `/api/settlement-payouts/${queryArg.id}/costs`,
          method: 'POST',
          body: queryArg.addTradeCostDto,
        }),
        invalidatesTags: ['Settlement Payouts'],
      }),
      settlementPayoutsRemoveCost: build.mutation<
        SettlementPayoutsRemoveCostApiResponse,
        SettlementPayoutsRemoveCostApiArg
      >({
        query: (queryArg) => ({
          url: `/api/settlement-payouts/${queryArg.id}/costs/${queryArg.costId}`,
          method: 'DELETE',
        }),
        invalidatesTags: ['Settlement Payouts'],
      }),
      settlementPayoutsPay: build.mutation<
        SettlementPayoutsPayApiResponse,
        SettlementPayoutsPayApiArg
      >({
        query: (queryArg) => ({
          url: `/api/settlement-payouts/${queryArg.id}/pay`,
          method: 'POST',
          body: queryArg.paySellerDto,
        }),
        invalidatesTags: ['Settlement Payouts'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as settlementPayoutsApi };
export type SettlementPayoutsListApiResponse =
  /** status 200 To pay, longest waiting first; or paid, latest first */ {
    data: SettlementPayoutDto[];
    meta: PageMetaDto;
  };
export type SettlementPayoutsListApiArg = {
  page?: number;
  limit?: number;
  /** The seller (a mobile number, an NID, or whole words of their name), or words of the crop’s name */
  q?: string;
  tab?: 'to-pay' | 'paid';
};
export type SettlementPayoutsOneApiResponse = /** status 200  */ {
  data: SettlementPayoutDto;
};
export type SettlementPayoutsOneApiArg = {
  id: string;
};
export type SettlementPayoutsAddCostApiResponse =
  /** status 201 The payout with the cost taken off */ {
    data: SettlementPayoutDto;
  };
export type SettlementPayoutsAddCostApiArg = {
  id: string;
  addTradeCostDto: AddTradeCostDto;
};
export type SettlementPayoutsRemoveCostApiResponse = /** status 200  */ {
  data: SettlementPayoutDto;
};
export type SettlementPayoutsRemoveCostApiArg = {
  id: string;
  costId: string;
};
export type SettlementPayoutsPayApiResponse =
  /** status 200 Accounts paid the seller’s Final Payable into their verified bank account */ {
    data: SettlementPayoutDto;
  };
export type SettlementPayoutsPayApiArg = {
  id: string;
  paySellerDto: PaySellerDto;
};
export type NamedCodeDto = {
  code: string;
  name: string;
  nameBn?: string;
};
export type LoanReceiptDto = {
  id: string;
  product: NamedCodeDto;
  /** Kilograms under it */
  kg: number;
  /** Kilograms in each of its units: it moves in whole units */
  unitKg: number;
  site: string;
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
export type SettlementPayoutDto = {
  settlementId: string;
  /** The seller’s receipt */
  receipt: LoanReceiptDto;
  seller: PersonRefDto;
  /** When Output confirmed it */
  settledAt: string;
  /** Kilograms WeGro took */
  quantityTaken: number;
  pricePerKg: string;
  worth: string;
  commissionBps: number;
  commission: string;
  /** The loan it paid */
  amountOwed: string;
  /** Worth, less commission and the loan */
  extra: string;
  costs: TradeCostDto[];
  costsTotal: string;
  /** What is over, less Other Costs */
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
export type AddTradeCostDto = {
  description: string;
  /** Taka */
  amount: string;
};
export type PaySellerDto = {
  /** The reference of the transfer to the seller; used once */
  paymentReference: string;
};
export const {
  useSettlementPayoutsListQuery,
  useLazySettlementPayoutsListQuery,
  useSettlementPayoutsOneQuery,
  useLazySettlementPayoutsOneQuery,
  useSettlementPayoutsAddCostMutation,
  useSettlementPayoutsRemoveCostMutation,
  useSettlementPayoutsPayMutation,
} = injectedRtkApi;
