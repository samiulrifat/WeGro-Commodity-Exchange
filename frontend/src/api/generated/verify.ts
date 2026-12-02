import { baseApi as api } from '../base-api';
export const addTagTypes = ['Verify'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      receiptVerifyVerify: build.query<
        ReceiptVerifyVerifyApiResponse,
        ReceiptVerifyVerifyApiArg
      >({
        query: (queryArg) => ({ url: `/api/verify/receipts/${queryArg.id}` }),
        providesTags: ['Verify'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as verifyApi };
export type ReceiptVerifyVerifyApiResponse = /** status 200  */ {
  data: ReceiptVerificationDto;
};
export type ReceiptVerifyVerifyApiArg = {
  id: string;
};
export type ProduceRefDto = {
  code: string;
  name: string;
  nameBn?: string;
  unit: string;
  unitBn: string;
};
export type ProductRefDto = {
  code: string;
  name: string;
  nameBn: string;
};
export type ReceiptSiteDto = {
  name: string;
  district: string;
};
export type ReceiptVerificationDto = {
  /** On the ledger, and its intake record here still matches */
  genuine: boolean;
  produce?: ProduceRefDto | null;
  /** The standard product (its quality and warehouse) */
  product?: ProductRefDto | null;
  quantity?: number | null;
  site?: ReceiptSiteDto | null;
  status?:
    | (
        | 'submitted'
        | 'pending'
        | 'rejected'
        | 'issued'
        | 'listed'
        | 'sold'
        | 'collected'
        | 'sold_out'
      )
    | null;
  expiresOn?: string | null;
  expired: boolean;
  issuedAt?: string | null;
  /** A part sold off a larger receipt */
  partOfLargerReceipt: boolean;
};
export const { useReceiptVerifyVerifyQuery, useLazyReceiptVerifyVerifyQuery } =
  injectedRtkApi;
