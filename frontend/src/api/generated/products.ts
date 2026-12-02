import { baseApi as api } from '../base-api';
export const addTagTypes = ['Products'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      productsList: build.query<ProductsListApiResponse, ProductsListApiArg>({
        query: (queryArg) => ({
          url: `/api/products`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            q: queryArg.q,
            produceCode: queryArg.produceCode,
            siteId: queryArg.siteId,
            status: queryArg.status,
          },
        }),
        providesTags: ['Products'],
      }),
      productsCreate: build.mutation<
        ProductsCreateApiResponse,
        ProductsCreateApiArg
      >({
        query: (queryArg) => ({
          url: `/api/products`,
          method: 'POST',
          body: queryArg.createProductDto,
        }),
        invalidatesTags: ['Products'],
      }),
      productsOne: build.query<ProductsOneApiResponse, ProductsOneApiArg>({
        query: (queryArg) => ({ url: `/api/products/${queryArg.code}` }),
        providesTags: ['Products'],
      }),
      productsUpdate: build.mutation<
        ProductsUpdateApiResponse,
        ProductsUpdateApiArg
      >({
        query: (queryArg) => ({
          url: `/api/products/${queryArg.code}`,
          method: 'PATCH',
          body: queryArg.updateProductDto,
        }),
        invalidatesTags: ['Products'],
      }),
      productsVersions: build.query<
        ProductsVersionsApiResponse,
        ProductsVersionsApiArg
      >({
        query: (queryArg) => ({
          url: `/api/products/${queryArg.code}/versions`,
        }),
        providesTags: ['Products'],
      }),
      productsPause: build.mutation<
        ProductsPauseApiResponse,
        ProductsPauseApiArg
      >({
        query: (queryArg) => ({
          url: `/api/products/${queryArg.code}/pause`,
          method: 'POST',
        }),
        invalidatesTags: ['Products'],
      }),
      productsResume: build.mutation<
        ProductsResumeApiResponse,
        ProductsResumeApiArg
      >({
        query: (queryArg) => ({
          url: `/api/products/${queryArg.code}/resume`,
          method: 'POST',
        }),
        invalidatesTags: ['Products'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as productsApi };
export type ProductsListApiResponse = /** status 200  */ {
  data: ProductDto[];
  meta: PageMetaDto;
};
export type ProductsListApiArg = {
  page?: number;
  limit?: number;
  /** Words of the name, the variety, the crop or the site */
  q?: string;
  produceCode?: string;
  siteId?: string;
  status?: ProductStatus;
};
export type ProductsCreateApiResponse =
  /** status 201 Kept here and registered on the ledger as version 1 */ {
    data: ProductDto;
  };
export type ProductsCreateApiArg = {
  createProductDto: CreateProductDto;
};
export type ProductsOneApiResponse = /** status 200  */ {
  data: ProductDto;
};
export type ProductsOneApiArg = {
  code: string;
};
export type ProductsUpdateApiResponse =
  /** status 200 New names or terms: a new version on the ledger; the crop, quality and site never change */ {
    data: ProductDto;
  };
export type ProductsUpdateApiArg = {
  code: string;
  updateProductDto: UpdateProductDto;
};
export type ProductsVersionsApiResponse =
  /** status 200 The ledger’s versions of the terms, newest first */ {
    data: ProductVersionDto[];
  };
export type ProductsVersionsApiArg = {
  code: string;
};
export type ProductsPauseApiResponse =
  /** status 200 No new orders until resumed */ {
    data: ProductDto;
  };
export type ProductsPauseApiArg = {
  code: string;
};
export type ProductsResumeApiResponse = /** status 200  */ {
  data: ProductDto;
};
export type ProductsResumeApiArg = {
  code: string;
};
export type QualityMeasure =
  | 'MOISTURE'
  | 'FOREIGN_MATTER'
  | 'BROKEN_GRAINS'
  | 'DAMAGED_GRAINS'
  | 'IMMATURE_GRAINS'
  | 'OTHER_VARIETIES'
  | 'AFLATOXIN';
export type QualityLimitDto = {
  measure: QualityMeasure;
  /** The most a deposit may have, in the measure’s unit (% or ppb) */
  max: string;
};
export type ProductSiteDto = {
  id: string;
  name: string;
  districtCode: string;
};
export type ProductStatus = 'active' | 'paused';
export type ProductDto = {
  code: string;
  name: string;
  nameBn: string;
  produceCode: string;
  variety?: string | null;
  varietyBn?: string | null;
  qualityLimits: QualityLimitDto[];
  lotSize: number;
  priceUnitCode: string;
  priceUnitSize: number;
  tick: string;
  priceLimitPercent: string;
  site: ProductSiteDto;
  status: ProductStatus;
  sortOrder: number;
  /** Registered once the ledger has it */
  chainState: 'submitted' | 'registered';
  /** The ledger’s latest version of the terms (0 until registered) */
  version: number;
  createdAt: string;
  updatedAt: string;
};
export type PageMetaDto = {
  page: number;
  limit: number;
  /** Matching items on all pages */
  total: number;
  totalPages: number;
};
export type CreateProductDto = {
  code: string;
  name: string;
  nameBn: string;
  /** A storable crop or spice */
  produceCode: string;
  variety?: string;
  varietyBn?: string;
  /** At most one per measure */
  qualityLimits: QualityLimitDto[];
  /** Always 1,000 kg: one warehouse lot (the default) */
  lotSize?: number;
  priceUnitCode: string;
  priceUnitSize: number;
  tick: string;
  priceLimitPercent: string;
  /** The warehouse site, registered and open */
  siteId: string;
  sortOrder?: number;
};
export type UpdateProductDto = {
  name?: string;
  nameBn?: string;
  /** Always 1,000 kg: one warehouse lot */
  lotSize?: number;
  /** The unit prices are quoted in */
  priceUnitCode?: string;
  /** How many crop units the price unit is (a kg of a kg crop: 1) */
  priceUnitSize?: number;
  /** Smallest price step, in taka */
  tick?: string;
  /** Daily price limit, % of the previous day’s close (0.01 to 100) */
  priceLimitPercent?: string;
  sortOrder?: number;
};
export type ProductVersionDto = {
  version: number;
  lotSize: number;
  priceUnitSize: number;
  tick: string;
  priceLimitPercent: string;
  active: boolean;
  setAt: string;
};
export const {
  useProductsListQuery,
  useLazyProductsListQuery,
  useProductsCreateMutation,
  useProductsOneQuery,
  useLazyProductsOneQuery,
  useProductsUpdateMutation,
  useProductsVersionsQuery,
  useLazyProductsVersionsQuery,
  useProductsPauseMutation,
  useProductsResumeMutation,
} = injectedRtkApi;
