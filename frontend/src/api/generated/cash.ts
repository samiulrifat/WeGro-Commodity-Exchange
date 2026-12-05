import { baseApi as api } from '../base-api';
export const addTagTypes = ['Cash'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      cashBalance: build.query<CashBalanceApiResponse, CashBalanceApiArg>({
        query: () => ({ url: `/api/me/balance` }),
        providesTags: ['Cash'],
      }),
      cashStatement: build.query<CashStatementApiResponse, CashStatementApiArg>(
        {
          query: (queryArg) => ({
            url: `/api/me/statement`,
            params: {
              page: queryArg.page,
              limit: queryArg.limit,
              q: queryArg.q,
            },
          }),
          providesTags: ['Cash'],
        },
      ),
      cashSubmitPayIn: build.mutation<
        CashSubmitPayInApiResponse,
        CashSubmitPayInApiArg
      >({
        query: (queryArg) => ({
          url: `/api/pay-ins`,
          method: 'POST',
          body: queryArg.body,
        }),
        invalidatesTags: ['Cash'],
      }),
      cashListPayIns: build.query<
        CashListPayInsApiResponse,
        CashListPayInsApiArg
      >({
        query: (queryArg) => ({
          url: `/api/pay-ins`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            status: queryArg.status,
            q: queryArg.q,
          },
        }),
        providesTags: ['Cash'],
      }),
      cashPayIn: build.query<CashPayInApiResponse, CashPayInApiArg>({
        query: (queryArg) => ({ url: `/api/pay-ins/${queryArg.id}` }),
        providesTags: ['Cash'],
      }),
      cashRecordPayIn: build.mutation<
        CashRecordPayInApiResponse,
        CashRecordPayInApiArg
      >({
        query: (queryArg) => ({
          url: `/api/pay-ins/${queryArg.id}/record`,
          method: 'POST',
          body: queryArg.recordPayInDto,
        }),
        invalidatesTags: ['Cash'],
      }),
      cashApprovePayIn: build.mutation<
        CashApprovePayInApiResponse,
        CashApprovePayInApiArg
      >({
        query: (queryArg) => ({
          url: `/api/pay-ins/${queryArg.id}/approve`,
          method: 'POST',
        }),
        invalidatesTags: ['Cash'],
      }),
      cashRejectPayIn: build.mutation<
        CashRejectPayInApiResponse,
        CashRejectPayInApiArg
      >({
        query: (queryArg) => ({
          url: `/api/pay-ins/${queryArg.id}/reject`,
          method: 'POST',
          body: queryArg.rejectProofDto,
        }),
        invalidatesTags: ['Cash'],
      }),
      cashRequestWithdrawal: build.mutation<
        CashRequestWithdrawalApiResponse,
        CashRequestWithdrawalApiArg
      >({
        query: (queryArg) => ({
          url: `/api/withdrawals`,
          method: 'POST',
          body: queryArg.requestWithdrawalDto,
        }),
        invalidatesTags: ['Cash'],
      }),
      cashListWithdrawals: build.query<
        CashListWithdrawalsApiResponse,
        CashListWithdrawalsApiArg
      >({
        query: (queryArg) => ({
          url: `/api/withdrawals`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            status: queryArg.status,
            q: queryArg.q,
          },
        }),
        providesTags: ['Cash'],
      }),
      cashWithdrawal: build.query<
        CashWithdrawalApiResponse,
        CashWithdrawalApiArg
      >({
        query: (queryArg) => ({ url: `/api/withdrawals/${queryArg.id}` }),
        providesTags: ['Cash'],
      }),
      cashCancelWithdrawal: build.mutation<
        CashCancelWithdrawalApiResponse,
        CashCancelWithdrawalApiArg
      >({
        query: (queryArg) => ({
          url: `/api/withdrawals/${queryArg.id}/cancel`,
          method: 'POST',
        }),
        invalidatesTags: ['Cash'],
      }),
      cashPayWithdrawal: build.mutation<
        CashPayWithdrawalApiResponse,
        CashPayWithdrawalApiArg
      >({
        query: (queryArg) => ({
          url: `/api/withdrawals/${queryArg.id}/pay`,
          method: 'POST',
          body: queryArg.payWithdrawalDto,
        }),
        invalidatesTags: ['Cash'],
      }),
      cashConfirmWithdrawal: build.mutation<
        CashConfirmWithdrawalApiResponse,
        CashConfirmWithdrawalApiArg
      >({
        query: (queryArg) => ({
          url: `/api/withdrawals/${queryArg.id}/confirm`,
          method: 'POST',
        }),
        invalidatesTags: ['Cash'],
      }),
      cashRefuseWithdrawal: build.mutation<
        CashRefuseWithdrawalApiResponse,
        CashRefuseWithdrawalApiArg
      >({
        query: (queryArg) => ({
          url: `/api/withdrawals/${queryArg.id}/refuse`,
          method: 'POST',
          body: queryArg.rejectProofDto,
        }),
        invalidatesTags: ['Cash'],
      }),
      cashReturnWithdrawal: build.mutation<
        CashReturnWithdrawalApiResponse,
        CashReturnWithdrawalApiArg
      >({
        query: (queryArg) => ({
          url: `/api/withdrawals/${queryArg.id}/return`,
          method: 'POST',
          body: queryArg.rejectProofDto,
        }),
        invalidatesTags: ['Cash'],
      }),
      cashRecordReconciliation: build.mutation<
        CashRecordReconciliationApiResponse,
        CashRecordReconciliationApiArg
      >({
        query: (queryArg) => ({
          url: `/api/reconciliations`,
          method: 'POST',
          body: queryArg.recordReconciliationDto,
        }),
        invalidatesTags: ['Cash'],
      }),
      cashReconciliations: build.query<
        CashReconciliationsApiResponse,
        CashReconciliationsApiArg
      >({
        query: (queryArg) => ({
          url: `/api/reconciliations`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            status: queryArg.status,
            q: queryArg.q,
          },
        }),
        providesTags: ['Cash'],
      }),
      cashReconciliationOne: build.query<
        CashReconciliationOneApiResponse,
        CashReconciliationOneApiArg
      >({
        query: (queryArg) => ({ url: `/api/reconciliations/${queryArg.id}` }),
        providesTags: ['Cash'],
      }),
      cashPayInFile: build.query<CashPayInFileApiResponse, CashPayInFileApiArg>(
        {
          query: (queryArg) => ({
            url: `/api/pay-ins/files/${queryArg.fileId}`,
          }),
          providesTags: ['Cash'],
        },
      ),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as cashApi };
export type CashBalanceApiResponse = /** status 200  */ {
  data: BalanceDto;
};
export type CashBalanceApiArg = void;
export type CashStatementApiResponse =
  /** status 200 Every move of the balance on the ledger, newest first, with the balance after it; q finds an amount */ {
    data: StatementEntryDto[];
    meta: PageMetaDto;
  };
export type CashStatementApiArg = {
  page?: number;
  limit?: number;
  /** An amount in taka, e.g. "5000" or "5,000.50" */
  q?: string;
};
export type CashSubmitPayInApiResponse =
  /** status 201 Waits for Accounts to check it against the bank statement */ {
    data: PayInDto;
  };
export type CashSubmitPayInApiArg = {
  body: {
    /** 1 to 3 photos or PDFs, up to 10 MB each */
    files: Blob[];
    paymentAccountId: string;
    amount: string;
    transferredOn: string;
    method: 'bank_deposit' | 'cash' | 'cheque';
    /** The branch paid from (deposit or cheque) */
    routingNumber?: string;
    reference?: string;
    note?: string;
  };
};
export type CashListPayInsApiResponse =
  /** status 200 A trader’s own; the office sees all (waiting ones oldest first) */ {
    data: PayInDto[];
    meta: PageMetaDto;
  };
export type CashListPayInsApiArg = {
  page?: number;
  limit?: number;
  status?: PayInStatus;
  /** The trader (a mobile number, an NID or whole words of their name) or an amount in taka */
  q?: string;
};
export type CashPayInApiResponse = /** status 200  */ {
  data: PayInDto;
};
export type CashPayInApiArg = {
  id: string;
};
export type CashRecordPayInApiResponse =
  /** status 200 Matched to the bank statement and on the ledger, waiting for a second Accounts person */ {
    data: PayInDto;
  };
export type CashRecordPayInApiArg = {
  id: string;
  recordPayInDto: RecordPayInDto;
};
export type CashApprovePayInApiResponse =
  /** status 200 By a second Accounts person: the balance goes up */ {
    data: PayInDto;
  };
export type CashApprovePayInApiArg = {
  id: string;
};
export type CashRejectPayInApiResponse = /** status 200  */ {
  data: PayInDto;
};
export type CashRejectPayInApiArg = {
  id: string;
  rejectProofDto: RejectProofDto;
};
export type CashRequestWithdrawalApiResponse =
  /** status 201 Asked for on the ledger: the amount is locked until paid, refused or cancelled */ {
    data: WithdrawalDto;
  };
export type CashRequestWithdrawalApiArg = {
  requestWithdrawalDto: RequestWithdrawalDto;
};
export type CashListWithdrawalsApiResponse =
  /** status 200 A trader’s own; the office sees all (waiting ones oldest first) */ {
    data: WithdrawalDto[];
    meta: PageMetaDto;
  };
export type CashListWithdrawalsApiArg = {
  page?: number;
  limit?: number;
  status?: WithdrawalStatus;
  /** The trader (a mobile number, an NID or whole words of their name) or an amount in taka */
  q?: string;
};
export type CashWithdrawalApiResponse = /** status 200  */ {
  data: WithdrawalDto;
};
export type CashWithdrawalApiArg = {
  id: string;
};
export type CashCancelWithdrawalApiResponse =
  /** status 200 By the trader, before it is paid: unlocked */ {
    data: WithdrawalDto;
  };
export type CashCancelWithdrawalApiArg = {
  id: string;
};
export type CashPayWithdrawalApiResponse =
  /** status 200 Paid, waiting for a second Accounts person to confirm */ {
    data: WithdrawalDto;
  };
export type CashPayWithdrawalApiArg = {
  id: string;
  payWithdrawalDto: PayWithdrawalDto;
};
export type CashConfirmWithdrawalApiResponse =
  /** status 200 By a second Accounts person: the money leaves the balance */ {
    data: WithdrawalDto;
  };
export type CashConfirmWithdrawalApiArg = {
  id: string;
};
export type CashRefuseWithdrawalApiResponse =
  /** status 200 Before it is paid, with a reason the trader reads: unlocked */ {
    data: WithdrawalDto;
  };
export type CashRefuseWithdrawalApiArg = {
  id: string;
  rejectProofDto: RejectProofDto;
};
export type CashReturnWithdrawalApiResponse =
  /** status 200 By a second Accounts person: the payout did not stand; it waits to be paid again */ {
    data: WithdrawalDto;
  };
export type CashReturnWithdrawalApiArg = {
  id: string;
  rejectProofDto: RejectProofDto;
};
export type CashRecordReconciliationApiResponse =
  /** status 201 The balance accounts’ balances now, compared with the cash ledger; a mismatch alerts admins */ {
    data: ReconciliationDto;
  };
export type CashRecordReconciliationApiArg = {
  recordReconciliationDto: RecordReconciliationDto;
};
export type CashReconciliationsApiResponse = /** status 200 Newest first */ {
  data: ReconciliationDto[];
  meta: PageMetaDto;
};
export type CashReconciliationsApiArg = {
  page?: number;
  limit?: number;
  status?: 'matched' | 'mismatch';
  /** A day (YYYY-MM-DD) or words from the note */
  q?: string;
};
export type CashReconciliationOneApiResponse = /** status 200  */ {
  data: ReconciliationDto;
};
export type CashReconciliationOneApiArg = {
  id: string;
};
export type CashPayInFileApiResponse = unknown;
export type CashPayInFileApiArg = {
  fileId: string;
};
export type BalanceDto = {
  /** Taka to spend or take out */
  available: string;
  /** Taka asked to be taken out, not yet paid */
  locked: string;
  /** Taka paid in and waiting for Accounts (not in the balance yet) */
  awaiting: string;
};
export type StatementKind =
  | 'pay-in'
  | 'withdrawal-requested'
  | 'withdrawal-cancelled'
  | 'withdrawal-refused'
  | 'payout-confirmed'
  | 'order-held'
  | 'order-released'
  | 'trade-paid'
  | 'trade-credited';
export type StatementEntryDto = {
  kind: StatementKind;
  /** When the ledger recorded it */
  at: string;
  recordType: 'pay-in' | 'withdrawal' | 'order' | 'trade';
  /** The record's id: a uuid, or a trade's number */
  recordId: string;
  /** Taka moved */
  amount: string;
  /** Change to the available balance, signed */
  available: string;
  /** Change to the amount set aside, signed */
  locked: string;
  /** Available after it */
  availableAfter: string;
  /** Set aside after it */
  lockedAfter: string;
  /** The ledger transaction */
  txHash: string;
};
export type PageMetaDto = {
  page: number;
  limit: number;
  /** Matching items on all pages */
  total: number;
  totalPages: number;
};
export type PersonRefDto = {
  id: string;
  fullName: string;
};
export type PaymentAccountDto = {
  id: string;
  bankName: string;
  branchName: string;
  districtName?: string | null;
  routingNumber: string;
  accountName: string;
  accountNumber: string;
  active: boolean;
  sortOrder: number;
  /** Holds traders’ balances (pay-ins); otherwise one of the exchange’s own */
  holdsBalances: boolean;
  updatedAt: string;
};
export type PaymentMethod = 'bank_deposit' | 'cash' | 'cheque';
export type PayInFileDto = {
  id: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
};
export type PayInStatus = 'submitted' | 'recorded' | 'approved' | 'rejected';
export type PayInDto = {
  id: string;
  trader: PersonRefDto;
  paymentAccount: PaymentAccountDto;
  /** Taka, as the trader says */
  amount: string;
  transferredOn: string;
  method: PaymentMethod;
  bankName?: string | null;
  branchName?: string | null;
  districtName?: string | null;
  reference?: string | null;
  note?: string | null;
  files: PayInFileDto[];
  status: PayInStatus;
  submittedAt: string;
  /** Taka found on the statement: credited once approved */
  creditedAmount?: string | null;
  /** The bank statement’s reference (Accounts and auditors only) */
  statementReference?: string | null;
  recordedBy?: PersonRefDto | null;
  recordedAt?: string | null;
  /** Who approved or rejected it */
  decidedBy?: PersonRefDto | null;
  decidedAt?: string | null;
  rejectionReason?: string | null;
};
export type RecordPayInDto = {
  /** The reference on the bank statement; used once */
  statementReference: string;
  /** Taka seen on the bank statement: what will be credited */
  amount: string;
};
export type RejectProofDto = {
  /** The payer reads this */
  reason: string;
};
export type PayeeAccountDto = {
  holderName: string;
  bankName: string;
  branchName: string;
  districtName?: string | null;
  routingNumber: string;
  /** In full for the trader and Accounts; others see the last four digits */
  accountNumber: string;
};
export type WithdrawalStatus =
  'submitted' | 'requested' | 'paid' | 'confirmed' | 'refused' | 'cancelled';
export type WithdrawalDto = {
  id: string;
  trader: PersonRefDto;
  amount: string;
  /** The verified account when asked: where the money goes */
  account: PayeeAccountDto;
  status: WithdrawalStatus;
  requestedAt: string;
  /** The payment’s reference (the office and the trader) */
  paymentReference?: string | null;
  paidBy?: PersonRefDto | null;
  paidAt?: string | null;
  /** Who confirmed or refused it, or the trader who cancelled it */
  decidedBy?: PersonRefDto | null;
  decidedAt?: string | null;
  refusalReason?: string | null;
  /** Why a payout was sent back to be paid again */
  returnReason?: string | null;
};
export type RequestWithdrawalDto = {
  /** Taka to take out, at most the available balance */
  amount: string;
};
export type PayWithdrawalDto = {
  /** The reference of the transfer to the trader; used once */
  paymentReference: string;
};
export type ReconciliationLineDto = {
  paymentAccount: PaymentAccountDto;
  balance: string;
};
export type ReconciliationDto = {
  id: string;
  day: string;
  /** In the bank: the accounts added up */
  bankTotal: string;
  /** Every trader’s balance on the ledger, added up */
  ledgerTotal: string;
  /** Pay-ins recorded but not yet approved: in the bank, not yet in balances */
  pendingPayIns: string;
  /** Payouts paid but not yet confirmed: gone from the bank, still in balances */
  unconfirmedPayouts: string;
  /** What is left unexplained: the bank total less what it should hold */
  difference: string;
  status: 'matched' | 'mismatch';
  note?: string | null;
  recordedBy: PersonRefDto;
  recordedAt: string;
  lines: ReconciliationLineDto[];
};
export type AccountBalanceDto = {
  /** A balance account */
  paymentAccountId: string;
  /** Taka in it now, as the bank shows it */
  balance: string;
};
export type RecordReconciliationDto = {
  /** One for each balance account in use */
  balances: AccountBalanceDto[];
  note?: string;
};
export const {
  useCashBalanceQuery,
  useLazyCashBalanceQuery,
  useCashStatementQuery,
  useLazyCashStatementQuery,
  useCashSubmitPayInMutation,
  useCashListPayInsQuery,
  useLazyCashListPayInsQuery,
  useCashPayInQuery,
  useLazyCashPayInQuery,
  useCashRecordPayInMutation,
  useCashApprovePayInMutation,
  useCashRejectPayInMutation,
  useCashRequestWithdrawalMutation,
  useCashListWithdrawalsQuery,
  useLazyCashListWithdrawalsQuery,
  useCashWithdrawalQuery,
  useLazyCashWithdrawalQuery,
  useCashCancelWithdrawalMutation,
  useCashPayWithdrawalMutation,
  useCashConfirmWithdrawalMutation,
  useCashRefuseWithdrawalMutation,
  useCashReturnWithdrawalMutation,
  useCashRecordReconciliationMutation,
  useCashReconciliationsQuery,
  useLazyCashReconciliationsQuery,
  useCashReconciliationOneQuery,
  useLazyCashReconciliationOneQuery,
  useCashPayInFileQuery,
  useLazyCashPayInFileQuery,
} = injectedRtkApi;
