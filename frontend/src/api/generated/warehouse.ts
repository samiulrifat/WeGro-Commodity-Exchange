import { baseApi as api } from '../base-api';
export const addTagTypes = ['Warehouse'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      warehouseCreateSite: build.mutation<
        WarehouseCreateSiteApiResponse,
        WarehouseCreateSiteApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-sites`,
          method: 'POST',
          body: queryArg.createSiteDto,
        }),
        invalidatesTags: ['Warehouse'],
      }),
      warehouseListSites: build.query<
        WarehouseListSitesApiResponse,
        WarehouseListSitesApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-sites`,
          params: {
            q: queryArg.q,
            state: queryArg.state,
          },
        }),
        providesTags: ['Warehouse'],
      }),
      warehouseSite: build.query<WarehouseSiteApiResponse, WarehouseSiteApiArg>(
        {
          query: (queryArg) => ({ url: `/api/warehouse-sites/${queryArg.id}` }),
          providesTags: ['Warehouse'],
        },
      ),
      warehouseUpdateSite: build.mutation<
        WarehouseUpdateSiteApiResponse,
        WarehouseUpdateSiteApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-sites/${queryArg.id}`,
          method: 'PATCH',
          body: queryArg.updateSiteDto,
        }),
        invalidatesTags: ['Warehouse'],
      }),
      warehouseCloseSite: build.mutation<
        WarehouseCloseSiteApiResponse,
        WarehouseCloseSiteApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-sites/${queryArg.id}/close`,
          method: 'POST',
        }),
        invalidatesTags: ['Warehouse'],
      }),
      warehouseReopenSite: build.mutation<
        WarehouseReopenSiteApiResponse,
        WarehouseReopenSiteApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-sites/${queryArg.id}/reopen`,
          method: 'POST',
        }),
        invalidatesTags: ['Warehouse'],
      }),
      warehouseAssignOperator: build.mutation<
        WarehouseAssignOperatorApiResponse,
        WarehouseAssignOperatorApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-operators/${queryArg.operatorId}`,
          method: 'PUT',
          body: queryArg.assignOperatorDto,
        }),
        invalidatesTags: ['Warehouse'],
      }),
      warehouseAddInspector: build.mutation<
        WarehouseAddInspectorApiResponse,
        WarehouseAddInspectorApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-sites/${queryArg.id}/inspectors/${queryArg.inspectorId}`,
          method: 'PUT',
        }),
        invalidatesTags: ['Warehouse'],
      }),
      warehouseRemoveInspector: build.mutation<
        WarehouseRemoveInspectorApiResponse,
        WarehouseRemoveInspectorApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-sites/${queryArg.id}/inspectors/${queryArg.inspectorId}`,
          method: 'DELETE',
        }),
        invalidatesTags: ['Warehouse'],
      }),
      warehouseIssue: build.mutation<
        WarehouseIssueApiResponse,
        WarehouseIssueApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-receipts`,
          method: 'POST',
          body: queryArg.issueReceiptDto,
        }),
        invalidatesTags: ['Warehouse'],
      }),
      warehouseList: build.query<WarehouseListApiResponse, WarehouseListApiArg>(
        {
          query: (queryArg) => ({
            url: `/api/warehouse-receipts`,
            params: {
              page: queryArg.page,
              limit: queryArg.limit,
              siteId: queryArg.siteId,
              status: queryArg.status,
              expiresBy: queryArg.expiresBy,
              q: queryArg.q,
            },
          }),
          providesTags: ['Warehouse'],
        },
      ),
      warehouseDepositor: build.query<
        WarehouseDepositorApiResponse,
        WarehouseDepositorApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-receipts/depositor`,
          params: {
            phone: queryArg.phone,
          },
        }),
        providesTags: ['Warehouse'],
      }),
      warehouseFindOne: build.query<
        WarehouseFindOneApiResponse,
        WarehouseFindOneApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-receipts/${queryArg.id}`,
        }),
        providesTags: ['Warehouse'],
      }),
      warehouseExtend: build.mutation<
        WarehouseExtendApiResponse,
        WarehouseExtendApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-receipts/${queryArg.id}/extend`,
          method: 'POST',
          body: queryArg.recheckDto,
        }),
        invalidatesTags: ['Warehouse'],
      }),
      warehouseCollect: build.mutation<
        WarehouseCollectApiResponse,
        WarehouseCollectApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-receipts/${queryArg.id}/collect`,
          method: 'POST',
        }),
        invalidatesTags: ['Warehouse'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as warehouseApi };
export type WarehouseCreateSiteApiResponse = /** status 201  */ {
  data: SiteDto;
};
export type WarehouseCreateSiteApiArg = {
  createSiteDto: CreateSiteDto;
};
export type WarehouseListSitesApiResponse = /** status 200  */ {
  data: SiteDto[];
};
export type WarehouseListSitesApiArg = {
  /** Words of the name, the address or the district */
  q?: string;
  state?: 'open' | 'closed';
};
export type WarehouseSiteApiResponse = /** status 200  */ {
  data: SiteDto;
};
export type WarehouseSiteApiArg = {
  id: string;
};
export type WarehouseUpdateSiteApiResponse =
  /** status 200 New details; their fingerprint goes to the ledger */ {
    data: SiteDto;
  };
export type WarehouseUpdateSiteApiArg = {
  id: string;
  updateSiteDto: UpdateSiteDto;
};
export type WarehouseCloseSiteApiResponse =
  /** status 200 No new goods or operators; its receipts stay valid and are still re-checked and released there */ {
    data: SiteDto;
  };
export type WarehouseCloseSiteApiArg = {
  id: string;
};
export type WarehouseReopenSiteApiResponse = /** status 200  */ {
  data: SiteDto;
};
export type WarehouseReopenSiteApiArg = {
  id: string;
};
export type WarehouseAssignOperatorApiResponse =
  /** status 200 The site they now work at, or null */ {
    data: SiteDto;
  };
export type WarehouseAssignOperatorApiArg = {
  operatorId: string;
  assignOperatorDto: AssignOperatorDto;
};
export type WarehouseAddInspectorApiResponse =
  /** status 200 A verified quality inspector covers this open site too; nothing changes if they already do */ {
    data: SiteDto;
  };
export type WarehouseAddInspectorApiArg = {
  id: string;
  inspectorId: string;
};
export type WarehouseRemoveInspectorApiResponse =
  /** status 200 The inspector no longer covers this site, open or closed */ {
    data: SiteDto;
  };
export type WarehouseRemoveInspectorApiArg = {
  id: string;
  inspectorId: string;
};
export type WarehouseIssueApiResponse =
  /** status 201 Issued to the seller who deposited the goods */ {
    data: ReceiptDetailDto;
  };
export type WarehouseIssueApiArg = {
  issueReceiptDto: IssueReceiptDto;
};
export type WarehouseListApiResponse = /** status 200  */ {
  data: ReceiptDto[];
  meta: PageMetaDto;
};
export type WarehouseListApiArg = {
  page?: number;
  limit?: number;
  siteId?: string;
  status?:
    'submitted' | 'issued' | 'listed' | 'sold' | 'collected' | 'sold_out';
  /** Only receipts still held that expire on or before this day (a re-check is due) */
  expiresBy?: string;
  /** The owner: a mobile number, an NID or whole words of their name; or the receipt number */
  q?: string;
};
export type WarehouseDepositorApiResponse =
  /** status 200 The verified seller with exactly this phone number */ {
    data: PersonRefDto;
  };
export type WarehouseDepositorApiArg = {
  /** The seller's phone number, as they give it */
  phone: string;
};
export type WarehouseFindOneApiResponse = /** status 200  */ {
  data: ReceiptDetailDto;
};
export type WarehouseFindOneApiArg = {
  id: string;
};
export type WarehouseExtendApiResponse =
  /** status 200 After a quality re-check at the issuing site */ {
    data: ReceiptDetailDto;
  };
export type WarehouseExtendApiArg = {
  id: string;
  recheckDto: RecheckDto;
};
export type WarehouseCollectApiResponse =
  /** status 200 Unsold goods left the warehouse. Final. */ {
    data: ReceiptDetailDto;
  };
export type WarehouseCollectApiArg = {
  id: string;
};
export type NamedDto = {
  id: string;
  name: string;
};
export type SiteDto = {
  id: string;
  name: string;
  districtCode: string;
  districtName: string;
  address: string;
  storageType: 'warehouse' | 'cold_storage';
  capacityKg?: number | null;
  status: 'submitted' | 'registered';
  /** Takes no new goods or operators */
  closed: boolean;
  closedAt?: string | null;
  operators: NamedDto[];
  /** Quality inspectors assigned to it */
  inspectors: NamedDto[];
};
export type District =
  | 'BARGUNA'
  | 'BARISHAL'
  | 'BHOLA'
  | 'JHALOKATI'
  | 'PATUAKHALI'
  | 'PIROJPUR'
  | 'BANDARBAN'
  | 'BRAHMANBARIA'
  | 'CHANDPUR'
  | 'CHATTOGRAM'
  | 'CUMILLA'
  | 'COXS_BAZAR'
  | 'FENI'
  | 'KHAGRACHHARI'
  | 'LAKSHMIPUR'
  | 'NOAKHALI'
  | 'RANGAMATI'
  | 'DHAKA'
  | 'FARIDPUR'
  | 'GAZIPUR'
  | 'GOPALGANJ'
  | 'KISHOREGANJ'
  | 'MADARIPUR'
  | 'MANIKGANJ'
  | 'MUNSHIGANJ'
  | 'NARAYANGANJ'
  | 'NARSINGDI'
  | 'RAJBARI'
  | 'SHARIATPUR'
  | 'TANGAIL'
  | 'BAGERHAT'
  | 'CHUADANGA'
  | 'JASHORE'
  | 'JHENAIDAH'
  | 'KHULNA'
  | 'KUSHTIA'
  | 'MAGURA'
  | 'MEHERPUR'
  | 'NARAIL'
  | 'SATKHIRA'
  | 'JAMALPUR'
  | 'MYMENSINGH'
  | 'NETROKONA'
  | 'SHERPUR'
  | 'BOGURA'
  | 'JOYPURHAT'
  | 'NAOGAON'
  | 'NATORE'
  | 'CHAPAI_NAWABGANJ'
  | 'PABNA'
  | 'RAJSHAHI'
  | 'SIRAJGANJ'
  | 'DINAJPUR'
  | 'GAIBANDHA'
  | 'KURIGRAM'
  | 'LALMONIRHAT'
  | 'NILPHAMARI'
  | 'PANCHAGARH'
  | 'RANGPUR'
  | 'THAKURGAON'
  | 'HABIGANJ'
  | 'MOULVIBAZAR'
  | 'SUNAMGANJ'
  | 'SYLHET';
export type CreateSiteDto = {
  name: string;
  districtCode: District;
  address: string;
  storageType: 'warehouse' | 'cold_storage';
  /** Capacity in kg */
  capacityKg?: number;
};
export type UpdateSiteDto = {
  name?: string;
  districtCode?: District;
  address?: string;
  storageType?: 'warehouse' | 'cold_storage';
  /** Capacity in kg; null removes it */
  capacityKg?: number | null;
};
export type AssignOperatorDto = {
  /** null removes them from their site */
  siteId: string | null;
};
export type OwnerDto = {
  /** The depositing seller, or a buyer of a part */
  kind: 'seller' | 'buyer';
  id: string;
  name: string;
};
export type ProduceRefDto = {
  code: string;
  name: string;
  nameBn?: string;
  unit: string;
  unitBn: string;
};
export type IntakeDto = {
  bagCount?: number | null;
  moisturePercent?: string | null;
  storageBay?: string | null;
  intakeDate: string;
  notes?: string | null;
};
export type RecheckViewDto = {
  checkedOn: string;
  newExpiresOn: string;
  bagCount?: number | null;
  moisturePercent?: string | null;
  storageBay?: string | null;
  notes?: string | null;
  status: 'submitted' | 'recorded';
};
export type ReceiptDetailDto = {
  /** Ledger id; what the QR encodes */
  id: string;
  site: NamedDto;
  owner: OwnerDto;
  produce: ProduceRefDto;
  /** Still held under this receipt */
  quantity: number;
  originalQuantity: number;
  status: 'submitted' | 'issued' | 'listed' | 'sold' | 'collected' | 'sold_out';
  /** Split off from this receipt by a sale */
  parentId?: string | null;
  intake: IntakeDto;
  expiresOn: string;
  /** Past the last valid day, by the ledger clock */
  expired: boolean;
  issuedAt?: string | null;
  collectedAt?: string | null;
  detailsHash: string;
  verifyUrl: string;
  rechecks: RecheckViewDto[];
  /** Receipts split off to buyers */
  children: string[];
};
export type IssueReceiptDto = {
  bagCount?: number;
  /** Moisture %, one decimal place */
  moisturePercent?: string | number;
  storageBay?: string;
  notes?: string;
  /** The verified seller who deposited the goods */
  sellerId: string;
  /** Catalog produce; perishables are not stored */
  produceCode: string;
  /** Whole units of the produce (its catalog unit) */
  quantity: number;
  /** Day the goods came in */
  intakeDate: string;
  /** Valid through this day */
  expiresOn: string;
};
export type ReceiptDto = {
  /** Ledger id; what the QR encodes */
  id: string;
  site: NamedDto;
  owner: OwnerDto;
  produce: ProduceRefDto;
  /** Still held under this receipt */
  quantity: number;
  originalQuantity: number;
  status: 'submitted' | 'issued' | 'listed' | 'sold' | 'collected' | 'sold_out';
  /** Split off from this receipt by a sale */
  parentId?: string | null;
  intake: IntakeDto;
  expiresOn: string;
  /** Past the last valid day, by the ledger clock */
  expired: boolean;
  issuedAt?: string | null;
  collectedAt?: string | null;
  detailsHash: string;
  verifyUrl: string;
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
export type RecheckDto = {
  bagCount?: number;
  /** Moisture %, one decimal place */
  moisturePercent?: string | number;
  storageBay?: string;
  notes?: string;
  /** Day of the quality re-check */
  checkedOn: string;
  /** New last valid day; must be later than now */
  newExpiresOn: string;
};
export const {
  useWarehouseCreateSiteMutation,
  useWarehouseListSitesQuery,
  useLazyWarehouseListSitesQuery,
  useWarehouseSiteQuery,
  useLazyWarehouseSiteQuery,
  useWarehouseUpdateSiteMutation,
  useWarehouseCloseSiteMutation,
  useWarehouseReopenSiteMutation,
  useWarehouseAssignOperatorMutation,
  useWarehouseAddInspectorMutation,
  useWarehouseRemoveInspectorMutation,
  useWarehouseIssueMutation,
  useWarehouseListQuery,
  useLazyWarehouseListQuery,
  useWarehouseDepositorQuery,
  useLazyWarehouseDepositorQuery,
  useWarehouseFindOneQuery,
  useLazyWarehouseFindOneQuery,
  useWarehouseExtendMutation,
  useWarehouseCollectMutation,
} = injectedRtkApi;
