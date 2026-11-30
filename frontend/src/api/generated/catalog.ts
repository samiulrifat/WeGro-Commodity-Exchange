import { baseApi as api } from '../base-api';
export const addTagTypes = ['Catalog'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      catalogGet: build.query<CatalogGetApiResponse, CatalogGetApiArg>({
        query: (queryArg) => ({
          url: `/api/catalog`,
          params: {
            includeInactive: queryArg.includeInactive,
          },
        }),
        providesTags: ['Catalog'],
      }),
      catalogCreateUnit: build.mutation<
        CatalogCreateUnitApiResponse,
        CatalogCreateUnitApiArg
      >({
        query: (queryArg) => ({
          url: `/api/catalog/units`,
          method: 'POST',
          body: queryArg.createUnitDto,
        }),
        invalidatesTags: ['Catalog'],
      }),
      catalogUpdateUnit: build.mutation<
        CatalogUpdateUnitApiResponse,
        CatalogUpdateUnitApiArg
      >({
        query: (queryArg) => ({
          url: `/api/catalog/units/${queryArg.code}`,
          method: 'PATCH',
          body: queryArg.updateUnitDto,
        }),
        invalidatesTags: ['Catalog'],
      }),
      catalogCreateProduceType: build.mutation<
        CatalogCreateProduceTypeApiResponse,
        CatalogCreateProduceTypeApiArg
      >({
        query: (queryArg) => ({
          url: `/api/catalog/produce-types`,
          method: 'POST',
          body: queryArg.createProduceTypeDto,
        }),
        invalidatesTags: ['Catalog'],
      }),
      catalogUpdateProduceType: build.mutation<
        CatalogUpdateProduceTypeApiResponse,
        CatalogUpdateProduceTypeApiArg
      >({
        query: (queryArg) => ({
          url: `/api/catalog/produce-types/${queryArg.code}`,
          method: 'PATCH',
          body: queryArg.updateProduceTypeDto,
        }),
        invalidatesTags: ['Catalog'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as catalogApi };
export type CatalogGetApiResponse = /** status 200  */ {
  data: CatalogDto;
};
export type CatalogGetApiArg = {
  /** Include deactivated entries */
  includeInactive?: boolean;
};
export type CatalogCreateUnitApiResponse = /** status 201  */ {
  data: UnitDto;
};
export type CatalogCreateUnitApiArg = {
  createUnitDto: CreateUnitDto;
};
export type CatalogUpdateUnitApiResponse = /** status 200  */ {
  data: UnitDto;
};
export type CatalogUpdateUnitApiArg = {
  code: string;
  updateUnitDto: UpdateUnitDto;
};
export type CatalogCreateProduceTypeApiResponse = /** status 201  */ {
  data: ProduceTypeDto;
};
export type CatalogCreateProduceTypeApiArg = {
  createProduceTypeDto: CreateProduceTypeDto;
};
export type CatalogUpdateProduceTypeApiResponse = /** status 200  */ {
  data: ProduceTypeDto;
};
export type CatalogUpdateProduceTypeApiArg = {
  code: string;
  updateProduceTypeDto: UpdateProduceTypeDto;
};
export type UnitDto = {
  code: string;
  name: string;
  nameBn: string;
  active: boolean;
  sortOrder: number;
  kind: 'mass' | 'volume' | 'count';
  symbol: string;
  symbolBn: string;
};
export type ProduceTypeDto = {
  code: string;
  name: string;
  nameBn: string;
  active: boolean;
  sortOrder: number;
  category: 'storable_crop' | 'spice' | 'perishable';
  unitCode: string;
  typicalDurationMonths?: number | null;
  description?: string | null;
  descriptionBn?: string | null;
};
export type DistrictDto = {
  code: string;
  name: string;
  division: string;
};
export type CatalogDto = {
  /** Changes whenever any entry changes; also sent as the ETag */
  version: string;
  units: UnitDto[];
  produceTypes: ProduceTypeDto[];
  districts: DistrictDto[];
};
export type CreateUnitDto = {
  /** Written to the ledger; cannot be changed later */
  code: string;
  name: string;
  nameBn: string;
  sortOrder?: number;
  /** Fixed once created */
  kind: 'mass' | 'volume' | 'count';
  symbol: string;
  symbolBn: string;
};
export type UpdateUnitDto = {
  name?: string;
  nameBn?: string;
  sortOrder?: number;
  /** false hides it from dropdowns; it can never be deleted */
  active?: boolean;
  symbol?: string;
  symbolBn?: string;
};
export type CreateProduceTypeDto = {
  /** Written to the ledger; cannot be changed later */
  code: string;
  name: string;
  nameBn: string;
  sortOrder?: number;
  /** Fixed once created */
  category: 'storable_crop' | 'spice' | 'perishable';
  /** Fixed once created */
  unitCode: string;
  typicalDurationMonths?: number;
  description?: string;
  descriptionBn?: string;
};
export type UpdateProduceTypeDto = {
  name?: string;
  nameBn?: string;
  sortOrder?: number;
  /** false hides it from dropdowns; it can never be deleted */
  active?: boolean;
  typicalDurationMonths?: number | null;
  description?: string | null;
  descriptionBn?: string | null;
};
export const {
  useCatalogGetQuery,
  useLazyCatalogGetQuery,
  useCatalogCreateUnitMutation,
  useCatalogUpdateUnitMutation,
  useCatalogCreateProduceTypeMutation,
  useCatalogUpdateProduceTypeMutation,
} = injectedRtkApi;
