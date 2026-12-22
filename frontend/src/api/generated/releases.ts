import { baseApi as api } from '../base-api';
export const addTagTypes = ['Collection'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      releasesRequest: build.mutation<
        ReleasesRequestApiResponse,
        ReleasesRequestApiArg
      >({
        query: (queryArg) => ({
          url: `/api/releases`,
          method: 'POST',
          body: queryArg.requestReleaseDto,
        }),
        invalidatesTags: ['Collection'],
      }),
      releasesList: build.query<ReleasesListApiResponse, ReleasesListApiArg>({
        query: (queryArg) => ({
          url: `/api/releases`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            status: queryArg.status,
            q: queryArg.q,
          },
        }),
        providesTags: ['Collection'],
      }),
      releasesOne: build.query<ReleasesOneApiResponse, ReleasesOneApiArg>({
        query: (queryArg) => ({ url: `/api/releases/${queryArg.id}` }),
        providesTags: ['Collection'],
      }),
      releasesCancel: build.mutation<
        ReleasesCancelApiResponse,
        ReleasesCancelApiArg
      >({
        query: (queryArg) => ({
          url: `/api/releases/${queryArg.id}/cancel`,
          method: 'POST',
        }),
        invalidatesTags: ['Collection'],
      }),
      releasesNewCode: build.mutation<
        ReleasesNewCodeApiResponse,
        ReleasesNewCodeApiArg
      >({
        query: (queryArg) => ({
          url: `/api/releases/${queryArg.id}/code`,
          method: 'POST',
        }),
        invalidatesTags: ['Collection'],
      }),
      releasesHandOver: build.mutation<
        ReleasesHandOverApiResponse,
        ReleasesHandOverApiArg
      >({
        query: (queryArg) => ({
          url: `/api/releases/${queryArg.id}/hand-over`,
          method: 'POST',
          body: queryArg.handOverDto,
        }),
        invalidatesTags: ['Collection'],
      }),
      releasesDispute: build.mutation<
        ReleasesDisputeApiResponse,
        ReleasesDisputeApiArg
      >({
        query: (queryArg) => ({
          url: `/api/releases/${queryArg.id}/dispute`,
          method: 'POST',
          body: queryArg.disputeReleaseDto,
        }),
        invalidatesTags: ['Collection'],
      }),
      releasesResolve: build.mutation<
        ReleasesResolveApiResponse,
        ReleasesResolveApiArg
      >({
        query: (queryArg) => ({
          url: `/api/releases/${queryArg.id}/resolve`,
          method: 'POST',
          body: queryArg.resolveReleaseDto,
        }),
        invalidatesTags: ['Collection'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as releasesApi };
export type ReleasesRequestApiResponse =
  /** status 201 On the ledger, its kilograms set aside; the gate code goes by SMS to whoever collects, and the holder sees it here */ {
    data: ReleaseDto;
  };
export type ReleasesRequestApiArg = {
  requestReleaseDto: RequestReleaseDto;
};
export type ReleasesListApiResponse =
  /** status 200 Open ones oldest first, the rest newest first */ {
    data: ReleaseDto[];
    meta: PageMetaDto;
  };
export type ReleasesListApiArg = {
  page?: number;
  limit?: number;
  /** open: requested, handed over and disputed */
  status?:
    'open' | 'requested' | 'handed_over' | 'disputed' | 'closed' | 'cancelled';
  /** A receipt number (WR-…), or a product's code or whole words of its name; for the office and operators, also the holder */
  q?: string;
};
export type ReleasesOneApiResponse = /** status 200  */ {
  data: ReleaseDto;
};
export type ReleasesOneApiArg = {
  id: string;
};
export type ReleasesCancelApiResponse =
  /** status 200 Until the crop is handed over; its kilograms are free again */ {
    data: ReleaseDto;
  };
export type ReleasesCancelApiArg = {
  id: string;
};
export type ReleasesNewCodeApiResponse =
  /** status 200 A new gate code, sent again to whoever collects; the old one stops working */ {
    data: ReleaseDto;
  };
export type ReleasesNewCodeApiArg = {
  id: string;
};
export type ReleasesHandOverApiResponse =
  /** status 200 An operator of the site records what was handed over with the collector's code: the kilograms leave the receipt */ {
    data: ReleaseDto;
  };
export type ReleasesHandOverApiArg = {
  id: string;
  handOverDto: HandOverDto;
};
export type ReleasesDisputeApiResponse =
  /** status 200 The holder or an operator of the site; an admin settles it */ {
    data: ReleaseDto;
  };
export type ReleasesDisputeApiArg = {
  id: string;
  disputeReleaseDto: DisputeReleaseDto;
};
export type ReleasesResolveApiResponse =
  /** status 200 What left the warehouse closes it; 0 cancels it, its kilograms free again */ {
    data: ReleaseDto;
  };
export type ReleasesResolveApiArg = {
  id: string;
  resolveReleaseDto: ResolveReleaseDto;
};
export type ReleaseReceiptDto = {
  id: string;
  /** Kilograms the receipt holds now */
  quantity: number;
  /** Kilograms in one of its units: collected in whole units */
  unitKg: number;
  expiresOn: string;
};
export type ReleaseProductDto = {
  code: string;
  name: string;
  nameBn: string;
};
export type ReleaseSiteDto = {
  id: string;
  name: string;
};
export type PersonRefDto = {
  id: string;
  fullName: string;
};
export type CollectorViewDto = {
  name: string;
  phone: string;
};
export type ReleaseDto = {
  id: string;
  receipt: ReleaseReceiptDto;
  product?: ReleaseProductDto | null;
  site: ReleaseSiteDto;
  /** The holder: for the holder, the office and the site */
  holder?: PersonRefDto | null;
  /** Someone the holder named; null when the holder collects */
  collector?: CollectorViewDto | null;
  /** Kilograms asked for */
  quantity: number;
  /** Kilograms the operator recorded; once closed, what left the receipt */
  handedOver?: number | null;
  status:
    | 'submitted'
    | 'requested'
    | 'handed_over'
    | 'disputed'
    | 'closed'
    | 'cancelled';
  /** The gate code: for the holder only, while open */
  code?: string | null;
  /** Too many wrong codes were entered: the holder must send a new one */
  codeLocked: boolean;
  /** When the code was last sent */
  codeSentAt: string;
  handoverNotes?: string | null;
  handedOverAt?: string | null;
  /** The operator who handed it over: for the office and the site */
  operator?: PersonRefDto | null;
  disputeReason?: string | null;
  /** Who raised the dispute */
  disputedBy?: ('holder' | 'operator') | null;
  disputedAt?: string | null;
  /** The admin's reason when settling a dispute */
  resolutionReason?: string | null;
  requestedAt?: string | null;
  closedAt?: string | null;
  txHash?: string | null;
  createdAt: string;
};
export type CollectorDto = {
  name: string;
  /** Their mobile number: the gate code goes to it by SMS */
  phone: string;
};
export type RequestReleaseDto = {
  /** The receipt to collect from */
  receiptId: string;
  /** Kilograms, whole units of the receipt (its unitKg), out of what is not held for sell orders */
  quantity: number;
  /** Someone else who will collect; leave out when the holder collects */
  collector?: CollectorDto | null;
};
export type PageMetaDto = {
  page: number;
  limit: number;
  /** Matching items on all pages */
  total: number;
  totalPages: number;
};
export type HandOverDto = {
  /** Kilograms handed over: whole units of the receipt, at most what was asked for */
  quantity: number;
  /** The gate code the collector was sent */
  code: string;
  notes: string;
};
export type DisputeReleaseDto = {
  reason: string;
};
export type ResolveReleaseDto = {
  /** Kilograms that left the warehouse (whole units of the receipt, at most what was asked for); 0 for none: the request is cancelled */
  quantity: number;
  reason: string;
};
export const {
  useReleasesRequestMutation,
  useReleasesListQuery,
  useLazyReleasesListQuery,
  useReleasesOneQuery,
  useLazyReleasesOneQuery,
  useReleasesCancelMutation,
  useReleasesNewCodeMutation,
  useReleasesHandOverMutation,
  useReleasesDisputeMutation,
  useReleasesResolveMutation,
} = injectedRtkApi;
