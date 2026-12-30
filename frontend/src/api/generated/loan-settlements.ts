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
      settlementsOffer: build.mutation<
        SettlementsOfferApiResponse,
        SettlementsOfferApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loan-settlements/offer`,
          method: 'POST',
          body: queryArg.offerSettlementDto,
        }),
        invalidatesTags: ['Loan Settlements'],
      }),
      settlementsCounter: build.mutation<
        SettlementsCounterApiResponse,
        SettlementsCounterApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loan-settlements/${queryArg.id}/counter`,
          method: 'POST',
          body: queryArg.counterSettlementDto,
        }),
        invalidatesTags: ['Loan Settlements'],
      }),
      settlementsAccept: build.mutation<
        SettlementsAcceptApiResponse,
        SettlementsAcceptApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loan-settlements/${queryArg.id}/accept`,
          method: 'POST',
        }),
        invalidatesTags: ['Loan Settlements'],
      }),
      settlementsReject: build.mutation<
        SettlementsRejectApiResponse,
        SettlementsRejectApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loan-settlements/${queryArg.id}/reject`,
          method: 'POST',
        }),
        invalidatesTags: ['Loan Settlements'],
      }),
      settlementsConfirm: build.mutation<
        SettlementsConfirmApiResponse,
        SettlementsConfirmApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loan-settlements/${queryArg.id}/confirm`,
          method: 'POST',
        }),
        invalidatesTags: ['Loan Settlements'],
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
  /** status 200 Loan Settlement receipts held by sellers, nothing being agreed, oldest first */ {
    data: SettlementWaitingDto[];
    meta: PageMetaDto;
  };
export type SettlementsWaitingApiArg = {
  page?: number;
  limit?: number;
  /** The seller (a mobile number, an NID, or whole words of their name), or words of the crop’s name */
  q?: string;
};
export type SettlementsListApiResponse =
  /** status 200 Being agreed, waiting longest first; else newest first */ {
    data: SettlementDto[];
    meta: PageMetaDto;
  };
export type SettlementsListApiArg = {
  page?: number;
  limit?: number;
  /** The seller (a mobile number, an NID, or whole words of their name), or words of the crop’s name */
  q?: string;
  tab?: 'open' | 'settled' | 'returned';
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
export type SettlementsOfferApiResponse =
  /** status 201 Terms for the seller to answer: a first offer, or new terms in answer to their price */ {
    data: SettlementDto;
  };
export type SettlementsOfferApiArg = {
  offerSettlementDto: OfferSettlementDto;
};
export type SettlementsCounterApiResponse =
  /** status 200 The seller asks a higher price; Output answers */ {
    data: SettlementDto;
  };
export type SettlementsCounterApiArg = {
  id: string;
  counterSettlementDto: CounterSettlementDto;
};
export type SettlementsAcceptApiResponse =
  /** status 200 The seller accepts Output’s terms, or Output the seller’s price; Output then confirms */ {
    data: SettlementDto;
  };
export type SettlementsAcceptApiArg = {
  id: string;
};
export type SettlementsRejectApiResponse =
  /** status 200 The seller turns the terms down: the receipt is theirs, Not Chosen */ {
    data: SettlementDto;
  };
export type SettlementsRejectApiArg = {
  id: string;
};
export type SettlementsConfirmApiResponse =
  /** status 200 WeGro takes the whole units the loan and its commission need; what is over is the seller’s */ {
    data: SettlementDto;
  };
export type SettlementsConfirmApiArg = {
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
export type SettlementStatus =
  | 'submitted'
  | 'offered'
  | 'countered'
  | 'agreed'
  | 'settled'
  | 'returned'
  | 'rejected';
export type SettlementStep = 'offered' | 'countered' | 'agreed' | 'rejected';
export type SettlementStepDto = {
  step: SettlementStep;
  side: 'output' | 'seller';
  by?: PersonRefDto | null;
  pricePerKg?: string | null;
  /** An offer’s amount owed */
  amountOwed?: string | null;
  at: string;
};
export type SettlementPayoutStateDto = {
  status: 'to_pay' | 'paid';
  /** What is over, less Other Costs (once paid, what was paid) */
  finalPayable: string;
  paidOutAt?: string | null;
};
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
  /** Kilograms WeGro took; while it is being agreed, what it would take at today’s commission rate */
  quantityTaken?: number | null;
  /** What the crop taken was (or would be) worth at the price */
  worth?: string | null;
  commissionBps?: number | null;
  /** WeGro’s commission on the value taken, as on trades */
  commission?: string | null;
  /** Still owed after the crop taken */
  stillOwed?: string | null;
  /** What the crop taken is worth beyond the commission and the loan: paid to the seller by Accounts */
  extra?: string | null;
  /** Each offer and answer, oldest first */
  steps: SettlementStepDto[];
  /** Settled with something over for the seller */
  payout?: SettlementPayoutStateDto | null;
  /** The receipt WeGro holds now; the seller’s own if all was taken */
  takenReceiptId?: string | null;
  reason?: string | null;
  /** Who in Output started it */
  decidedBy: PersonRefDto;
  confirmedBy?: PersonRefDto | null;
  decidedAt?: string | null;
  createdAt: string;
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
  /** Owed today: what an earlier settlement left owed, else the amount lent with simple interest to today. Filled in for Output, who may change it */
  amountOwed: string;
  /** Whether an earlier settlement paid part of it already */
  partlySettled: boolean;
};
export type ReceiptSettlementDto = {
  receipt: LoanReceiptDto;
  seller?: PersonRefDto | null;
  /** Issued, Loan Settlement, held by a seller and nothing being agreed: Output may offer terms or return it */
  settleable: boolean;
  /** WeGro’s commission rate now, in basis points: what a settlement confirmed now takes */
  commissionBps: number;
  guide?: PriceGuideDto | null;
  /** For the office while Output may offer terms: the seller’s running WeGro loans on the exchange, oldest first */
  loans: SettleableLoanDto[];
  /** Newest first, those it was taken by among them */
  settlements: SettlementDto[];
};
export type OfferSettlementDto = {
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
export type CounterSettlementDto = {
  /** Taka a kilogram */
  pricePerKg: string;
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
  useSettlementsForReceiptQuery,
  useLazySettlementsForReceiptQuery,
  useSettlementsOneQuery,
  useLazySettlementsOneQuery,
  useSettlementsOfferMutation,
  useSettlementsCounterMutation,
  useSettlementsAcceptMutation,
  useSettlementsRejectMutation,
  useSettlementsConfirmMutation,
  useSettlementsReturnReceiptMutation,
} = injectedRtkApi;
