import { baseApi as api } from '../base-api';
export const addTagTypes = ['Loans'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      loansList: build.query<LoansListApiResponse, LoansListApiArg>({
        query: (queryArg) => ({
          url: `/api/loans`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            tab: queryArg.tab,
            q: queryArg.q,
            lenderId: queryArg.lenderId,
            receiptId: queryArg.receiptId,
          },
        }),
        providesTags: ['Loans'],
      }),
      loansApply: build.mutation<LoansApplyApiResponse, LoansApplyApiArg>({
        query: (queryArg) => ({
          url: `/api/loans`,
          method: 'POST',
          body: queryArg.applyLoanDto,
        }),
        invalidatesTags: ['Loans'],
      }),
      loansLenders: build.query<LoansLendersApiResponse, LoansLendersApiArg>({
        query: () => ({ url: `/api/loans/lenders` }),
        providesTags: ['Loans'],
      }),
      loansOne: build.query<LoansOneApiResponse, LoansOneApiArg>({
        query: (queryArg) => ({ url: `/api/loans/${queryArg.id}` }),
        providesTags: ['Loans'],
      }),
      loansWithdraw: build.mutation<
        LoansWithdrawApiResponse,
        LoansWithdrawApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loans/${queryArg.id}/withdraw`,
          method: 'POST',
        }),
        invalidatesTags: ['Loans'],
      }),
      loansAccept: build.mutation<LoansAcceptApiResponse, LoansAcceptApiArg>({
        query: (queryArg) => ({
          url: `/api/loans/${queryArg.id}/accept`,
          method: 'POST',
        }),
        invalidatesTags: ['Loans'],
      }),
      loansRecord: build.mutation<LoansRecordApiResponse, LoansRecordApiArg>({
        query: (queryArg) => ({
          url: `/api/loans/${queryArg.id}/record`,
          method: 'POST',
          body: queryArg.recordLoanDto,
        }),
        invalidatesTags: ['Loans'],
      }),
      loansRecommend: build.mutation<
        LoansRecommendApiResponse,
        LoansRecommendApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loans/${queryArg.id}/recommend`,
          method: 'POST',
          body: queryArg.recommendLoanDto,
        }),
        invalidatesTags: ['Loans'],
      }),
      loansSendBack: build.mutation<
        LoansSendBackApiResponse,
        LoansSendBackApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loans/${queryArg.id}/send-back`,
          method: 'POST',
          body: queryArg.sendBackLoanDto,
        }),
        invalidatesTags: ['Loans'],
      }),
      loansDisburse: build.mutation<
        LoansDisburseApiResponse,
        LoansDisburseApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loans/${queryArg.id}/disburse`,
          method: 'POST',
          body: queryArg.disburseLoanDto,
        }),
        invalidatesTags: ['Loans'],
      }),
      loansDecline: build.mutation<LoansDeclineApiResponse, LoansDeclineApiArg>(
        {
          query: (queryArg) => ({
            url: `/api/loans/${queryArg.id}/decline`,
            method: 'POST',
            body: queryArg.declineLoanDto,
          }),
          invalidatesTags: ['Loans'],
        },
      ),
      loansApprove: build.mutation<LoansApproveApiResponse, LoansApproveApiArg>(
        {
          query: (queryArg) => ({
            url: `/api/loans/${queryArg.id}/approve`,
            method: 'POST',
            body: queryArg.approveLoanDto,
          }),
          invalidatesTags: ['Loans'],
        },
      ),
      loansMarkRepaid: build.mutation<
        LoansMarkRepaidApiResponse,
        LoansMarkRepaidApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loans/${queryArg.id}/repaid`,
          method: 'POST',
        }),
        invalidatesTags: ['Loans'],
      }),
      loansClaimDefault: build.mutation<
        LoansClaimDefaultApiResponse,
        LoansClaimDefaultApiArg
      >({
        query: (queryArg) => ({
          url: `/api/loans/${queryArg.id}/default`,
          method: 'POST',
        }),
        invalidatesTags: ['Loans'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as loansApi };
export type LoansListApiResponse = /** status 200 Newest first */ {
  data: LoanDto[];
  meta: PageMetaDto;
};
export type LoansListApiArg = {
  page?: number;
  limit?: number;
  tab?: 'waiting' | 'active' | 'closed';
  /** The borrower (a mobile number, an NID, or whole words of their name), or words of the lender’s or the crop’s name */
  q?: string;
  /** One lender’s loans */
  lenderId?: string;
  /** One receipt’s loans, of every tab */
  receiptId?: string;
};
export type LoansApplyApiResponse =
  /** status 201 Waiting for the lender; the receipt is held for it */ {
    data: LoanDto;
  };
export type LoansApplyApiArg = {
  applyLoanDto: ApplyLoanDto;
};
export type LoansLendersApiResponse =
  /** status 200 Who takes applications now: WeGro first, then the banks by name */ {
    data: LoanLenderDto[];
  };
export type LoansLendersApiArg = void;
export type LoansOneApiResponse = /** status 200  */ {
  data: LoanDto;
};
export type LoansOneApiArg = {
  id: string;
};
export type LoansWithdrawApiResponse = /** status 200  */ {
  data: LoanDto;
};
export type LoansWithdrawApiArg = {
  id: string;
};
export type LoansAcceptApiResponse =
  /** status 200 The seller takes CRM’s lower amount: it goes to Accounts */ {
    data: LoanDto;
  };
export type LoansAcceptApiArg = {
  id: string;
};
export type LoansRecordApiResponse =
  /** status 200 Operations recorded a WeGro application: it goes to CRM */ {
    data: LoanDto;
  };
export type LoansRecordApiArg = {
  id: string;
  recordLoanDto: RecordLoanDto;
};
export type LoansRecommendApiResponse =
  /** status 200 CRM’s terms: all that was asked goes to Accounts, less to the seller */ {
    data: LoanDto;
  };
export type LoansRecommendApiArg = {
  id: string;
  recommendLoanDto: RecommendLoanDto;
};
export type LoansSendBackApiResponse =
  /** status 200 Accounts sent the terms back: CRM recommends again */ {
    data: LoanDto;
  };
export type LoansSendBackApiArg = {
  id: string;
  sendBackLoanDto: SendBackLoanDto;
};
export type LoansDisburseApiResponse = /** status 200 The loan is running */ {
  data: LoanDto;
};
export type LoansDisburseApiArg = {
  id: string;
  disburseLoanDto: DisburseLoanDto;
};
export type LoansDeclineApiResponse = /** status 200  */ {
  data: LoanDto;
};
export type LoansDeclineApiArg = {
  id: string;
  declineLoanDto: DeclineLoanDto;
};
export type LoansApproveApiResponse = /** status 200 The loan is running */ {
  data: LoanDto;
};
export type LoansApproveApiArg = {
  id: string;
  approveLoanDto: ApproveLoanDto;
};
export type LoansMarkRepaidApiResponse =
  /** status 200 The receipt is For Sale again */ {
    data: LoanDto;
  };
export type LoansMarkRepaidApiArg = {
  id: string;
};
export type LoansClaimDefaultApiResponse =
  /** status 200 The lender holds the receipt */ {
    data: LoanDto;
  };
export type LoansClaimDefaultApiArg = {
  id: string;
};
export type LoanStatus =
  | 'submitted'
  | 'applied'
  | 'recorded'
  | 'recommended'
  | 'accepted'
  | 'withdrawn'
  | 'declined'
  | 'active'
  | 'repaid'
  | 'defaulted';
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
export type LenderKind = 'wegro' | 'bank';
export type LoanLenderDto = {
  id: string;
  kind: LenderKind;
  name: string;
  nameBn: string;
};
export type PersonRefDto = {
  id: string;
  fullName: string;
};
export type BorrowerDetailsDto = {
  phone: string;
  district?: string | null;
  nid?: string | null;
  dateOfBirth?: string | null;
  address?: string | null;
};
export type RecommendedTermsDto = {
  amount: string;
  ratePercent: string;
  dueOn: string;
  /** All that was asked */
  full: boolean;
};
export type LoanDto = {
  id: string;
  status: LoanStatus;
  receipt: LoanReceiptDto;
  lender: LoanLenderDto;
  borrower: PersonRefDto;
  /** For the lender’s side only */
  borrowerDetails?: BorrowerDetailsDto | null;
  /** Taka asked for */
  amountAsked: string;
  termMonths: number;
  note?: string | null;
  appliedAt: string;
  decidedBy?: PersonRefDto | null;
  decidedAt?: string | null;
  declineReason?: string | null;
  amount?: string | null;
  ratePercent?: string | null;
  dueOn?: string | null;
  /** Simple interest from the day it was lent to the due date, as a guide */
  interest?: string | null;
  /** The amount lent and its interest, at the due date */
  amountDue?: string | null;
  /** For the lender’s side only */
  paymentReference?: string | null;
  closedBy?: PersonRefDto | null;
  closedAt?: string | null;
  /** Past its due date and not repaid: the lender may claim it */
  defaultClaimable: boolean;
  /** The caller decides it, for the lender */
  lenderSide: boolean;
  /** A WeGro application: whose step it waits for (null when none, or a bank’s) */
  waitingFor?: ('operations' | 'crm' | 'seller' | 'accounts') | null;
  /** The step it waits for is the caller’s */
  myStep: boolean;
  recordedBy?: PersonRefDto | null;
  recordedAt?: string | null;
  /** Operations’ note; not for the seller */
  recordNote?: string | null;
  recommendedBy?: PersonRefDto | null;
  recommendedAt?: string | null;
  acceptedAt?: string | null;
  /** CRM’s terms, until Accounts disburses them */
  recommended?: RecommendedTermsDto | null;
  /** Why Accounts last sent the terms back; office only */
  sentBackReason?: string | null;
  sentBackBy?: PersonRefDto | null;
  sentBackAt?: string | null;
};
export type PageMetaDto = {
  page: number;
  limit: number;
  /** Matching items on all pages */
  total: number;
  totalPages: number;
};
export type ApplyLoanDto = {
  /** A New Loan receipt of yours */
  receiptId: string;
  /** WeGro or a partner bank */
  lenderId: string;
  /** Taka asked for */
  amount: string;
  termMonths: number;
  note?: string;
};
export type RecordLoanDto = {
  note?: string;
};
export type RecommendLoanDto = {
  /** Taka lent */
  amount: string;
  /** Interest, percent a year, 0 to 100, up to two places */
  ratePercent: string;
  /** Repaid by the end of this day; a default may be claimed from the next */
  dueDate: string;
};
export type SendBackLoanDto = {
  reason: string;
};
export type DisburseLoanDto = {
  /** The reference of the payment to the seller; used once */
  paymentReference: string;
};
export type DeclineLoanDto = {
  reason: string;
};
export type ApproveLoanDto = {
  /** Taka lent */
  amount: string;
  /** Interest, percent a year, 0 to 100, up to two places */
  ratePercent: string;
  /** Repaid by the end of this day; a default may be claimed from the next */
  dueDate: string;
  /** The reference of the payment to the seller; used once */
  paymentReference: string;
};
export const {
  useLoansListQuery,
  useLazyLoansListQuery,
  useLoansApplyMutation,
  useLoansLendersQuery,
  useLazyLoansLendersQuery,
  useLoansOneQuery,
  useLazyLoansOneQuery,
  useLoansWithdrawMutation,
  useLoansAcceptMutation,
  useLoansRecordMutation,
  useLoansRecommendMutation,
  useLoansSendBackMutation,
  useLoansDisburseMutation,
  useLoansDeclineMutation,
  useLoansApproveMutation,
  useLoansMarkRepaidMutation,
  useLoansClaimDefaultMutation,
} = injectedRtkApi;
