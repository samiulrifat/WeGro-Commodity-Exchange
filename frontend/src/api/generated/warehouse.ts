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
      warehouseLots: build.query<WarehouseLotsApiResponse, WarehouseLotsApiArg>(
        {
          query: (queryArg) => ({
            url: `/api/warehouse-sites/${queryArg.id}/lots`,
            params: {
              page: queryArg.page,
              limit: queryArg.limit,
              q: queryArg.q,
              productCode: queryArg.productCode,
            },
          }),
          providesTags: ['Warehouse'],
        },
      ),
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
              purpose: queryArg.purpose,
              recheckPending: queryArg.recheckPending,
              lenderHeld: queryArg.lenderHeld,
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
      warehouseChoosePurpose: build.mutation<
        WarehouseChoosePurposeApiResponse,
        WarehouseChoosePurposeApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-receipts/${queryArg.id}/purpose`,
          method: 'POST',
          body: queryArg.choosePurposeDto,
        }),
        invalidatesTags: ['Warehouse'],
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
      warehouseConfirmRecheck: build.mutation<
        WarehouseConfirmRecheckApiResponse,
        WarehouseConfirmRecheckApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-receipts/${queryArg.id}/recheck/confirm`,
          method: 'POST',
        }),
        invalidatesTags: ['Warehouse'],
      }),
      warehouseRejectRecheck: build.mutation<
        WarehouseRejectRecheckApiResponse,
        WarehouseRejectRecheckApiArg
      >({
        query: (queryArg) => ({
          url: `/api/warehouse-receipts/${queryArg.id}/recheck/reject`,
          method: 'POST',
          body: queryArg.reasonDto,
        }),
        invalidatesTags: ['Warehouse'],
      }),
      qualityChecksIssue: build.mutation<
        QualityChecksIssueApiResponse,
        QualityChecksIssueApiArg
      >({
        query: (queryArg) => ({
          url: `/api/quality-checks`,
          method: 'POST',
          body: queryArg.issueQualityCheckDto,
        }),
        invalidatesTags: ['Warehouse'],
      }),
      qualityChecksList: build.query<
        QualityChecksListApiResponse,
        QualityChecksListApiArg
      >({
        query: (queryArg) => ({
          url: `/api/quality-checks`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            status: queryArg.status,
            siteId: queryArg.siteId,
            sellerId: queryArg.sellerId,
            q: queryArg.q,
          },
        }),
        providesTags: ['Warehouse'],
      }),
      qualityChecksFindOne: build.query<
        QualityChecksFindOneApiResponse,
        QualityChecksFindOneApiArg
      >({
        query: (queryArg) => ({ url: `/api/quality-checks/${queryArg.id}` }),
        providesTags: ['Warehouse'],
      }),
      qualityChecksWithdraw: build.mutation<
        QualityChecksWithdrawApiResponse,
        QualityChecksWithdrawApiArg
      >({
        query: (queryArg) => ({
          url: `/api/quality-checks/${queryArg.id}/withdraw`,
          method: 'POST',
          body: queryArg.reasonDto,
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
export type WarehouseLotsApiResponse =
  /** status 200 The site’s lot register, lot by lot */ {
    data: LotDto[];
    meta: PageMetaDto;
  };
export type WarehouseLotsApiArg = {
  id: string;
  page?: number;
  limit?: number;
  /** Whole words of a holder’s name, a mobile number or NID, a receipt number, or words of a product’s name or its code */
  q?: string;
  productCode?: string;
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
  /** status 201 The crop taken in against an inspector’s QC of your site: the receipt is issued to the seller at once */ {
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
  status?: 'submitted' | 'issued' | 'collected' | 'sold_out';
  /** Only receipts whose holder chose this */
  purpose?: ReceiptPurpose;
  /** Only receipts with a re-check waiting for an inspector */
  recheckPending?: 'true';
  /** Only the receipts held by the lender the caller acts for (or, for an auditor, WeGro’s) */
  lenderHeld?: 'true';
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
export type WarehouseChoosePurposeApiResponse =
  /** status 200 The holder chose what the crop is for: For Sale, New Loan or Loan Settlement */ {
    data: ReceiptDetailDto;
  };
export type WarehouseChoosePurposeApiArg = {
  id: string;
  choosePurposeDto: ChoosePurposeDto;
};
export type WarehouseExtendApiResponse =
  /** status 200 A quality re-check at the issuing site, waiting for an inspector of the site to extend the term */ {
    data: ReceiptDetailDto;
  };
export type WarehouseExtendApiArg = {
  id: string;
  recheckDto: RecheckDto;
};
export type WarehouseConfirmRecheckApiResponse =
  /** status 200 An inspector of the site confirmed the re-check: extended */ {
    data: ReceiptDetailDto;
  };
export type WarehouseConfirmRecheckApiArg = {
  id: string;
};
export type WarehouseRejectRecheckApiResponse =
  /** status 200 An inspector of the site rejected the re-check; the term stays */ {
    data: ReceiptDetailDto;
  };
export type WarehouseRejectRecheckApiArg = {
  id: string;
  reasonDto: ReasonDto;
};
export type QualityChecksIssueApiResponse =
  /** status 201 A QC on the ledger, for the seller to present to an operator of the site */ {
    data: QualityCheckDto;
  };
export type QualityChecksIssueApiArg = {
  issueQualityCheckDto: IssueQualityCheckDto;
};
export type QualityChecksListApiResponse = /** status 200  */ {
  data: QualityCheckDto[];
  meta: PageMetaDto;
};
export type QualityChecksListApiArg = {
  page?: number;
  limit?: number;
  status?: QcStatus;
  siteId?: string;
  /** Only this seller’s (an operator finding the QC they bring) */
  sellerId?: string;
  /** The seller: a mobile number, an NID or whole words of their name; or the QC number */
  q?: string;
};
export type QualityChecksFindOneApiResponse = /** status 200  */ {
  data: QualityCheckDto;
};
export type QualityChecksFindOneApiArg = {
  id: string;
};
export type QualityChecksWithdrawApiResponse =
  /** status 200 An inspector of the site took back an unused QC. Final. */ {
    data: QualityCheckDto;
  };
export type QualityChecksWithdrawApiArg = {
  id: string;
  reasonDto: ReasonDto;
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
  /** Nominal: lots × 1,000 kg. What fits depends on each crop’s unit size. */
  capacityKg?: number | null;
  /** Lots of 10 units each */
  lotCount: number;
  /** Units holding crop now (of lotCount × 10) */
  unitsUsed: number;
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
  /** Its size: lots of 10 units, each unit a fixed floor space. How many kg a unit holds depends on the crop (set at each QC); the nominal capacity is lots × 1,000 kg. */
  lotCount: number;
};
export type ProductRefDto = {
  code: string;
  name: string;
  nameBn: string;
};
export type LotUnitDto = {
  /** 1-10 */
  unit: number;
  /** The receipt this unit’s crop is held on */
  receiptId: string;
  /** Kilograms it holds */
  kg: number;
  product: ProductRefDto;
  /** Its holder */
  owner: NamedDto;
  /** Its receipt is being taken in: not on the ledger yet */
  pending: boolean;
};
export type LotDto = {
  lot: number;
  /** Its filled units; the rest of its 10 are free */
  units: LotUnitDto[];
};
export type PageMetaDto = {
  page: number;
  limit: number;
  /** Matching items on all pages */
  total: number;
  totalPages: number;
};
export type UpdateSiteDto = {
  name?: string;
  districtCode?: District;
  address?: string;
  storageType?: 'warehouse' | 'cold_storage';
  /** Lots of 1 tonne; never fewer than the highest lot holding crop */
  lotCount?: number;
};
export type AssignOperatorDto = {
  /** null removes them from their site */
  siteId: string | null;
};
export type OwnerDto = {
  /** The depositing seller, a buyer of a part, or a lender holding its own crop (WeGro from a loan settlement, a bank from a default) */
  kind: 'seller' | 'buyer' | 'lender';
  id: string;
  name: string;
  /** A lender’s Bengali name */
  nameBn?: string;
};
export type ProduceRefDto = {
  code: string;
  name: string;
  nameBn?: string;
  unit: string;
  unitBn: string;
};
export type ReceiptPurpose =
  'not_chosen' | 'for_sale' | 'new_loan' | 'loan_settlement';
export type QualityMeasure =
  | 'MOISTURE'
  | 'FOREIGN_MATTER'
  | 'BROKEN_GRAINS'
  | 'DAMAGED_GRAINS'
  | 'IMMATURE_GRAINS'
  | 'OTHER_VARIETIES'
  | 'AFLATOXIN';
export type ReadingViewDto = {
  measure: QualityMeasure;
  value: string;
};
export type PlacementDto = {
  /** Lot number at the site */
  lot: number;
  /** Its units (1-10, each holding the receipt’s unitKg) */
  units: number[];
};
export type QcRefDto = {
  /** The QC’s ledger id */
  id: string;
  checkedOn: string;
  /** The inspector who issued it */
  inspector: NamedDto;
};
export type IntakeDto = {
  readings: ReadingViewDto[];
  placements: PlacementDto[];
  /** The QC it was taken in against; null on receipts from before QCs */
  qualityCheck?: QcRefDto | null;
  bagCount?: number | null;
  moisturePercent?: string | null;
  intakeDate: string;
  notes?: string | null;
};
export type ExpectedBasis = 'average' | 'last' | 'reference';
export type ExpectedPayableDto = {
  /** The kg at the price worked out, in taka */
  payable: string;
  /** The price used: the 7-day average of paid trades weighted by kg, else the last close, else the product's reference price */
  basis: ExpectedBasis;
  /** The commission rate then */
  commissionBps: number;
  commission: string;
  /** With the commission off */
  afterCommission: string;
  at: string;
};
export type RecheckViewDto = {
  checkedOn: string;
  newExpiresOn: string;
  bagCount?: number | null;
  moisturePercent?: string | null;
  notes?: string | null;
  readings: ReadingViewDto[];
  /** Sent; waiting for an inspector; confirmed (the term was extended); rejected */
  status: 'submitted' | 'pending' | 'recorded' | 'rejected';
  /** The inspector who confirmed or rejected it */
  decidedBy?: NamedDto | null;
  decidedAt?: string | null;
  rejectionReason?: string | null;
};
export type ReceiptDetailDto = {
  /** Ledger id; what the QR encodes */
  id: string;
  site: NamedDto;
  owner: OwnerDto;
  produce: ProduceRefDto;
  /** The standard product; null on receipts from before products */
  product?: ProductRefDto | null;
  /** Still held under this receipt */
  quantity: number;
  /** Kilograms one warehouse unit of it holds (set at the QC): it is sold, collected and settled in whole units of this */
  unitKg: number;
  originalQuantity: number;
  status: 'submitted' | 'issued' | 'collected' | 'sold_out';
  /** What the holder chose the crop for; only For Sale crop can be sold or collected */
  purpose: ReceiptPurpose;
  /** Split off from this receipt by a sale */
  parentId?: string | null;
  intake: IntakeDto;
  /** The lot units holding its crop now (a part sold moves its units to the new receipt) */
  heldIn: PlacementDto[];
  /** Kilograms held for open sell orders */
  heldForOrders: number;
  /** Kilograms sold, held until the buyer's payment is confirmed (or it lapses) */
  awaitingPayment: number;
  /** Kilograms set aside for an open collection request */
  releasing: number;
  /** The open collection request, if any */
  openReleaseId?: string | null;
  expiresOn: string;
  /** A re-check waits for an inspector to extend the term */
  recheckPending: boolean;
  /** Past the last valid day, by the ledger clock */
  expired: boolean;
  issuedAt?: string | null;
  collectedAt?: string | null;
  /** For Sale crop: what the seller can expect, worked out when it was put up */
  expected?: ExpectedPayableDto | null;
  detailsHash: string;
  verifyUrl: string;
  rechecks: RecheckViewDto[];
  /** Receipts split off to buyers */
  children: string[];
  /** The caller holds it, or acts for the lender holding it: may sell and collect it */
  actsForHolder: boolean;
};
export type IssueReceiptDto = {
  /** The QC the seller presents: issued by an inspector of your site, not yet used */
  qualityCheckId: string;
  /** Day the goods came in */
  intakeDate: string;
  /** Valid through this day */
  expiresOn: string;
  notes?: string;
};
export type ReceiptDto = {
  /** Ledger id; what the QR encodes */
  id: string;
  site: NamedDto;
  owner: OwnerDto;
  produce: ProduceRefDto;
  /** The standard product; null on receipts from before products */
  product?: ProductRefDto | null;
  /** Still held under this receipt */
  quantity: number;
  /** Kilograms one warehouse unit of it holds (set at the QC): it is sold, collected and settled in whole units of this */
  unitKg: number;
  originalQuantity: number;
  status: 'submitted' | 'issued' | 'collected' | 'sold_out';
  /** What the holder chose the crop for; only For Sale crop can be sold or collected */
  purpose: ReceiptPurpose;
  /** Split off from this receipt by a sale */
  parentId?: string | null;
  intake: IntakeDto;
  /** The lot units holding its crop now (a part sold moves its units to the new receipt) */
  heldIn: PlacementDto[];
  /** Kilograms held for open sell orders */
  heldForOrders: number;
  /** Kilograms sold, held until the buyer's payment is confirmed (or it lapses) */
  awaitingPayment: number;
  /** Kilograms set aside for an open collection request */
  releasing: number;
  /** The open collection request, if any */
  openReleaseId?: string | null;
  expiresOn: string;
  /** A re-check waits for an inspector to extend the term */
  recheckPending: boolean;
  /** Past the last valid day, by the ledger clock */
  expired: boolean;
  issuedAt?: string | null;
  collectedAt?: string | null;
  /** For Sale crop: what the seller can expect, worked out when it was put up */
  expected?: ExpectedPayableDto | null;
  detailsHash: string;
  verifyUrl: string;
};
export type PersonRefDto = {
  id: string;
  fullName: string;
};
export type ChoosePurposeDto = {
  purpose: ReceiptPurpose;
};
export type QualityReadingDto = {
  measure: QualityMeasure;
  /** In the measure’s unit (% or ppb) */
  value: string | number;
};
export type RecheckDto = {
  bagCount?: number;
  /** Moisture %, one decimal place */
  moisturePercent?: string | number;
  notes?: string;
  /** Day of the quality re-check */
  checkedOn: string;
  /** New last valid day; must be later than now */
  newExpiresOn: string;
  /** One reading for each of the product’s quality limits; the crop must still meet them */
  readings?: QualityReadingDto[];
};
export type ReasonDto = {
  reason: string;
};
export type QcStatus = 'submitted' | 'issued' | 'used' | 'withdrawn';
export type QualityCheckDto = {
  /** Ledger id */
  id: string;
  site: NamedDto;
  /** The seller who brought it */
  seller: NamedDto;
  produce: ProduceRefDto;
  product: ProductRefDto;
  /** Kilograms weighed */
  quantity: number;
  /** Kilograms one warehouse unit holds */
  unitKg: number;
  /** Warehouse units it takes: quantity ÷ unitKg */
  units: number;
  readings: ReadingViewDto[];
  bagCount?: number | null;
  moisturePercent?: string | null;
  notes?: string | null;
  checkedOn: string;
  /** Last day it can be taken in */
  validUntil: string;
  /** Issued, but past its last day: it can no longer be used */
  expired: boolean;
  /** The inspector who issued it */
  inspector: NamedDto;
  status: QcStatus;
  /** The receipt it was taken in under */
  receiptId?: string | null;
  issuedAt?: string | null;
  usedAt?: string | null;
  withdrawnAt?: string | null;
  withdrawalReason?: string | null;
  detailsHash: string;
};
export type IssueQualityCheckDto = {
  /** A site you inspect at, where the crop will be stored */
  siteId: string;
  /** The verified seller who brought the crop */
  sellerId: string;
  /** The standard product the crop meets, kept at that site */
  productCode: string;
  /** The product’s crop; when given, it must be that crop */
  produceCode?: string;
  /** Kilograms taken in: a whole number of units of unitKg (any extra goes back to the seller) */
  quantity: number;
  /** Kilograms of this crop one warehouse unit (a fixed floor space) holds, as the inspector decides. The receipt is sold, collected and settled in whole units of it. */
  unitKg: number;
  /** One reading for each of the product’s quality limits */
  readings: QualityReadingDto[];
  /** Day of the check */
  checkedOn: string;
  bagCount?: number;
  /** Moisture %, one decimal place */
  moisturePercent?: string | number;
  notes?: string;
};
export const {
  useWarehouseCreateSiteMutation,
  useWarehouseListSitesQuery,
  useLazyWarehouseListSitesQuery,
  useWarehouseLotsQuery,
  useLazyWarehouseLotsQuery,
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
  useWarehouseChoosePurposeMutation,
  useWarehouseExtendMutation,
  useWarehouseConfirmRecheckMutation,
  useWarehouseRejectRecheckMutation,
  useQualityChecksIssueMutation,
  useQualityChecksListQuery,
  useLazyQualityChecksListQuery,
  useQualityChecksFindOneQuery,
  useLazyQualityChecksFindOneQuery,
  useQualityChecksWithdrawMutation,
} = injectedRtkApi;
