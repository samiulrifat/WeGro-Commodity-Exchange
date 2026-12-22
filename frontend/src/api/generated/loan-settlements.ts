import { baseApi as api } from '../base-api';
export const addTagTypes = ['Loan Settlements'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      settlementsWaiting: build.query<
        SettlementsWaitingApiResponse,
        SettlementsWaitingApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loan-settlements/waiting`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            q: queryArg.q,
          },
        }),
        providesTags: ['Loan Settlements'],
      }),
      settlementsList: build.query<
        SettlementsListApiResponse,
        SettlementsListApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loan-settlements`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            q: queryArg.q,
            tab: queryArg.tab,
          },
        }),
        providesTags: ['Loan Settlements'],
      }),
      settlementsSettle: build.mutation<
        SettlementsSettleApiResponse,
        SettlementsSettleApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loan-settlements`,
          method: 'POST',
          body: queryArg.settleLoanDto,
        }),
        invalidatesTags: ['Loan Settlements'],
      }),
      settlementsForReceipt: build.query<
        SettlementsForReceiptApiResponse,
        SettlementsForReceiptApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loan-settlements/receipt/${queryArg.receiptId}`,
        }),
        providesTags: ['Loan Settlements'],
      }),
      settlementsOne: build.query<
        SettlementsOneApiResponse,
        SettlementsOneApiArg
      >({
        query: (queryArg) => ({ url: `/api/loan-settlements/${queryArg.id}` }),
        providesTags: ['Loan Settlements'],
      }),
      settlementsReturnReceipt: build.mutation<
        SettlementsReturnReceiptApiResponse,
        SettlementsReturnReceiptApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loan-settlements/return`,
          method: 'POST',
          body: queryArg.returnReceiptDto,
        }),
        invalidatesTags: ['Loan Settlements'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as loanSettlementsApi };
export type SettlementsWaitingApiResponse =
  /** status 200 Loan Settlement receipts held by sellers, oldest first */ {
    data: SettlementWaitingDto[];
    meta: PageMetaDto;
  };
export type SettlementsWaitingApiArg = {
  page?: number;
  limit?: number;
  /** The seller (a mobile number, an NID, or whole words of their name), or words of the crop’s name */
  q?: string;
};
export type SettlementsListApiResponse = /** status 200 Newest first */ {
  data: SettlementDto[];
  meta: PageMetaDto;
};
export type SettlementsListApiArg = {
  page?: number;
  limit?: number;
  /** The seller (a mobile number, an NID, or whole words of their name), or words of the crop’s name */
  q?: string;
  tab?: 'settled' | 'returned';
};
export type SettlementsSettleApiResponse =
  /** status 201 WeGro takes the whole units the loan needs */ {
    data: SettlementDto;
  };
export type SettlementsSettleApiArg = {
  settleLoanDto: SettleLoanDto;
};
export type SettlementsForReceiptApiResponse = /** status 200  */ {
  data: ReceiptSettlementDto;
};
export type SettlementsForReceiptApiArg = {
  receiptId: string;
};
export type SettlementsOneApiResponse = /** status 200  */ {
  data: SettlementDto;
};
export type SettlementsOneApiArg = {
  id: string;
};
export type SettlementsReturnReceiptApiResponse =
  /** status 201 The receipt goes back to the seller, Not Chosen */ {
    data: SettlementDto;
  };
export type SettlementsReturnReceiptApiArg = {
  returnReceiptDto: ReturnReceiptDto;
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
export type SettlementWaitingDto = {
  receipt: LoanReceiptDto;
  seller: PersonRefDto;
  /** When the receipt was issued */
  issuedAt: string;
};
export type PageMetaDto = {
  page: number;
  limit: number;
  /** Matching items on all pages */
  total: number;
  totalPages: number;
};
export type SettlementStatus = 'submitted' | 'settled' | 'returned';
export type SettlementDto = {
  id: string;
  status: SettlementStatus;
  /** The seller’s receipt */
  receipt: LoanReceiptDto;
  seller: PersonRefDto;
  /** For the office (not auditors) and the seller */
  loanReference?: string | null;
  /** The WeGro loan on the exchange it paid towards */
  loanId?: string | null;
  amountOwed?: string | null;
  pricePerKg?: string | null;
  /** Kilograms WeGro took */
  quantityTaken?: number | null;
  /** What the crop taken was worth at the price */
  worth?: string | null;
  /** Still owed after the crop taken */
  stillOwed?: string | null;
  /** The receipt WeGro holds now; the seller’s own if all was taken */
  takenReceiptId?: string | null;
  reason?: string | null;
  decidedBy: PersonRefDto;
  decidedAt?: string | null;
  createdAt: string;
};
export type SettleLoanDto = {
  /** A Loan Settlement receipt */
  receiptId: string;
  /** The seller’s running WeGro loan on the exchange it pays; covered, the loan closes and its receipt is For Sale again. Leave out for a loan made outside the exchange */
  loanId?: string;
  /** A WeGro loan made outside the exchange: its reference, kept only as a fingerprint. Needed when no loanId is given */
  loanReference?: string;
  /** Taka owed */
  amountOwed: string;
  /** Taka a kilogram */
  pricePerKg: string;
};
export type PriceGuideDto = {
  /** Taka a kilogram */
  pricePerKg: string;
  /** The last trade’s price, or the product’s reference price before any */
  basis: 'last' | 'reference';
};
export type SettleableLoanDto = {
  id: string;
  /** The receipt held for it */
  receipt: LoanReceiptDto;
  /** Taka lent */
  amount: string;
  dueOn: string;
  /** Owed today: what an earlier settlement left owed, else the amount lent with simple interest to today. Filled in for Accounts, who may change it */
  amountOwed: string;
  /** Whether an earlier settlement paid part of it already */
  partlySettled: boolean;
};
export type ReceiptSettlementDto = {
  receipt: LoanReceiptDto;
  seller?: PersonRefDto | null;
  /** Issued, Loan Settlement, held by a seller and nothing on its way: Accounts may settle or return it */
  settleable: boolean;
  guide?: PriceGuideDto | null;
  /** For the office while it may be settled: the seller’s running WeGro loans on the exchange, oldest first */
  loans: SettleableLoanDto[];
  /** Newest first, those it was taken by among them */
  settlements: SettlementDto[];
};
export type ReturnReceiptDto = {
  /** A Loan Settlement receipt */
  receiptId: string;
  reason: string;
};
export const {
  useSettlementsWaitingQuery,
  useLazySettlementsWaitingQuery,
  useSettlementsListQuery,
  useLazySettlementsListQuery,
  useSettlementsSettleMutation,
  useSettlementsForReceiptQuery,
  useLazySettlementsForReceiptQuery,
  useSettlementsOneQuery,
  useLazySettlementsOneQuery,
  useSettlementsReturnReceiptMutation,
} = injectedRtkApi;
