import { baseApi as api } from '../base-api';
export const addTagTypes = ['Lenders'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      lendersList: build.query<LendersListApiResponse, LendersListApiArg>({
        query: (queryArg) => ({
          url: `/api/lenders`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            q: queryArg.q,
          },
        }),
        providesTags: ['Lenders'],
      }),
      lendersAdd: build.mutation<LendersAddApiResponse, LendersAddApiArg>({
        query: (queryArg) => ({
          url: `/api/lenders`,
          method: 'POST',
          body: queryArg.addLenderDto,
        }),
        invalidatesTags: ['Lenders'],
      }),
      lendersMine: build.query<LendersMineApiResponse, LendersMineApiArg>({
        query: () => ({ url: `/api/lenders/mine` }),
        providesTags: ['Lenders'],
      }),
      lendersOne: build.query<LendersOneApiResponse, LendersOneApiArg>({
        query: (queryArg) => ({ url: `/api/lenders/${queryArg.id}` }),
        providesTags: ['Lenders'],
      }),
      lendersRename: build.mutation<
        LendersRenameApiResponse,
        LendersRenameApiArg
      >({
        query: (queryArg) => ({
          url: `/api/lenders/${queryArg.id}`,
          method: 'PATCH',
          body: queryArg.renameLenderDto,
        }),
        invalidatesTags: ['Lenders'],
      }),
      lendersSetActive: build.mutation<
        LendersSetActiveApiResponse,
        LendersSetActiveApiArg
      >({
        query: (queryArg) => ({
          url: `/api/lenders/${queryArg.id}/active`,
          method: 'POST',
          body: queryArg.setLenderActiveDto,
        }),
        invalidatesTags: ['Lenders'],
      }),
      lendersPlaceStaff: build.mutation<
        LendersPlaceStaffApiResponse,
        LendersPlaceStaffApiArg
      >({
        query: (queryArg) => ({
          url: `/api/lenders/${queryArg.id}/staff`,
          method: 'POST',
          body: queryArg.placeStaffDto,
        }),
        invalidatesTags: ['Lenders'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as lendersApi };
export type LendersListApiResponse =
  /** status 200 WeGro first, then the banks by name */ {
    data: LenderDto[];
    meta: PageMetaDto;
  };
export type LendersListApiArg = {
  page?: number;
  limit?: number;
  /** Words of the name, in either language */
  q?: string;
};
export type LendersAddApiResponse =
  /** status 201 A partner bank, taking applications */ {
    data: LenderDto;
  };
export type LendersAddApiArg = {
  addLenderDto: AddLenderDto;
};
export type LendersMineApiResponse = /** status 200 The bank you work for */ {
  data: LenderDto;
};
export type LendersMineApiArg = void;
export type LendersOneApiResponse = /** status 200  */ {
  data: LenderDto;
};
export type LendersOneApiArg = {
  id: string;
};
export type LendersRenameApiResponse = /** status 200  */ {
  data: LenderDto;
};
export type LendersRenameApiArg = {
  id: string;
  renameLenderDto: RenameLenderDto;
};
export type LendersSetActiveApiResponse = /** status 200  */ {
  data: LenderDto;
};
export type LendersSetActiveApiArg = {
  id: string;
  setLenderActiveDto: SetLenderActiveDto;
};
export type LendersPlaceStaffApiResponse =
  /** status 200 Placed at the bank for good */ {
    data: LenderDto;
  };
export type LendersPlaceStaffApiArg = {
  id: string;
  placeStaffDto: PlaceStaffDto;
};
export type LenderKind = 'wegro' | 'bank';
export type LenderHoldingsDto = {
  /** Receipts the lender holds */
  receipts: number;
  /** Kilograms under them */
  kg: number;
};
export type PersonRefDto = {
  id: string;
  fullName: string;
};
export type LenderDto = {
  /** Also its ledger account */
  id: string;
  kind: LenderKind;
  bankCode?: number | null;
  name: string;
  nameBn: string;
  /** Takes new loan applications */
  active: boolean;
  /** Confirmed on the ledger */
  onLedger: boolean;
  holdings: LenderHoldingsDto;
  /** Its staff; WeGro has none (Accounts acts for it) */
  staff: PersonRefDto[];
};
export type PageMetaDto = {
  page: number;
  limit: number;
  /** Matching items on all pages */
  total: number;
  totalPages: number;
};
export type AddLenderDto = {
  /** The bank’s code in the bank list (its routing numbers’ first three digits) */
  bankCode: number;
  nameBn: string;
};
export type RenameLenderDto = {
  nameBn: string;
};
export type SetLenderActiveDto = {
  /** Takes new loan applications; loans already made carry on */
  active: boolean;
};
export type PlaceStaffDto = {
  /** Someone registered as lender staff */
  staffId: string;
};
export const {
  useLendersListQuery,
  useLazyLendersListQuery,
  useLendersAddMutation,
  useLendersMineQuery,
  useLazyLendersMineQuery,
  useLendersOneQuery,
  useLazyLendersOneQuery,
  useLendersRenameMutation,
  useLendersSetActiveMutation,
  useLendersPlaceStaffMutation,
} = injectedRtkApi;
