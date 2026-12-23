import { baseApi as api } from '../base-api';
export const addTagTypes = ['Dashboard'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      dashboardGet: build.query<DashboardGetApiResponse, DashboardGetApiArg>({
        query: () => ({ url: `/api/dashboard` }),
        providesTags: ['Dashboard'],
      }),
      dashboardMine: build.query<DashboardMineApiResponse, DashboardMineApiArg>(
        {
          query: () => ({ url: `/api/dashboard/mine` }),
          providesTags: ['Dashboard'],
        },
      ),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as dashboardApi };
export type DashboardGetApiResponse =
  /** status 200 The queues your role acts on, marketplace figures and 12-month trends */ {
    data: DashboardDto;
  };
export type DashboardGetApiArg = void;
export type DashboardMineApiResponse =
  /** status 200 What waits for you or at your sites; for a buyer or seller also their balance, open orders, latest trades and receipts; for an operator or inspector their sites */ {
    data: MyDashboardDto;
  };
export type DashboardMineApiArg = void;
export type DashRefDto = {
  id: string;
  name: string;
};
export type QueueItemDto = {
  /** The record id, for linking */
  id: string;
  title: string;
  detail?: string | null;
  /** Who it concerns */
  person?: DashRefDto | null;
  /** Waiting since */
  since: string;
  /** The item's values, by queue key, for wording it in any language (money in taka) */
  params: {
    [key: string]:
      ((string | null) | (number | null) | (boolean | null)) | null;
  };
};
export type QueueDto = {
  key: string;
  title: string;
  /** Who acts on it */
  actionBy: string;
  count: number;
  /** The 5 waiting longest */
  oldest: QueueItemDto[];
};
export type FiguresDto = {
  /** The value of every trade, all time */
  traded: string;
  /** Receipts whose goods are still stored */
  receiptsStored: number;
  /** Verified participants by role */
  participants: {
    [key: string]: number;
  };
};
export type TrendsDto = {
  /** Bangladesh calendar months */
  months: string[];
  traded: string[];
  receiptsIssued: number[];
};
export type DashboardDto = {
  /** The ledger's time the live parts were computed at */
  asOf: string;
  /** The queues your role acts on or oversees */
  queues: QueueDto[];
  figures: FiguresDto;
  /** Last 12 months, oldest first */
  trends: TrendsDto;
  /** When figures and trends were computed (cached up to 60 s) */
  figuresAsOf: string;
};
export type NamedCodeDto = {
  code: string;
  name: string;
  nameBn?: string;
};
export type OrderSide = 'bid' | 'ask';
export type OrderStatus =
  'submitted' | 'open' | 'filled' | 'cancelled' | 'expired' | 'stopped';
export type PersonRefDto = {
  id: string;
  fullName: string;
};
export type OrderDto = {
  id: string;
  product: NamedCodeDto;
  side: OrderSide;
  /** open, filled, cancelled, expired (its end passed) or stopped */
  status: OrderStatus;
  stopReason?: 'owner_not_verified' | null;
  /** An ask's receipt */
  receiptId?: string | null;
  /** Taka per the price unit */
  price: string;
  /** What the price is per: the unit's catalog code */
  priceUnit: string;
  /** The price unit's symbol */
  priceUnitSymbol: string;
  /** The price unit's Bengali symbol */
  priceUnitSymbolBn: string;
  /** Kilograms in the price unit */
  priceUnitSize: number;
  /** Kilograms */
  quantity: number;
  /** Kilograms traded */
  filled: number;
  /** Kilograms still to trade */
  remaining: number;
  /** An ask's least to one buyer; 0 for a bid */
  minQuantity: number;
  /** Its last day */
  endsOn: string;
  /** When it ends */
  expiresAt: string;
  placedAt?: string | null;
  closedAt?: string | null;
  txHash?: string | null;
  /** Whose it is: shown to the office only */
  owner?: PersonRefDto | null;
};
export type OpenOrdersDto = {
  /** Your open orders, all of them */
  total: number;
  /** The 5 placed last */
  latest: OrderDto[];
};
export type TradeStatus = 'awaiting_payment' | 'paid' | 'expired';
export type TradePaymentDto = {
  /** Accepted by Accounts */
  paid: string;
  /** Sent, still under review */
  underReview: string;
  /** Still to send */
  remaining: string;
};
export type TradeSideDto = {
  orderId: string;
  /** The receipt: the seller's the kg came from, or the buyer's new one (none until paid) */
  receiptId: string | null;
  /** Shown to the office only */
  person?: PersonRefDto;
};
export type TradeDto = {
  /** The ledger's trade number */
  id: number;
  product: NamedCodeDto;
  /** Kilograms */
  quantity: number;
  /** Taka per the price unit */
  price: string;
  /** The price unit's catalog code */
  priceUnit: string;
  /** The price unit's symbol */
  priceUnitSymbol: string;
  /** The price unit's Bengali symbol */
  priceUnitSymbolBn: string;
  priceUnitSize: number;
  /** Taka: the kg at the price */
  total: string;
  tradedAt: string;
  status: TradeStatus;
  /** The buyer pays WeGro before this; past it, unpaid, the crop goes back to the seller */
  dueAt: string;
  /** When Accounts confirmed the payment */
  paidAt: string | null;
  /** When it went back to the seller, unpaid */
  expiredAt: string | null;
  /** The payment clock stands still while a proof is under review */
  onHold: boolean;
  /** Seconds left to pay, kept while the clock stands still */
  pausedRemainingSeconds: number | null;
  /** For the buyer and the office only */
  payment?: TradePaymentDto;
  txHash: string;
  /** A trader's side of it. The other side is the exchange: never who */
  mySide?: 'bought' | 'sold';
  /** A trader sees their own side only */
  buy?: TradeSideDto;
  sell?: TradeSideDto;
};
export type RecentTradesDto = {
  /** Your trades, all time */
  total: number;
  /** The 5 latest, your side only */
  latest: TradeDto[];
};
export type NamedDto = {
  id: string;
  name: string;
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
export type ProductRefDto = {
  code: string;
  name: string;
  nameBn: string;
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
export type HeldReceiptsDto = {
  /** Receipts you hold with crop in store */
  total: number;
  /** Kilograms on them */
  kg: number;
  /** The 5 whose storage term ends first */
  endingFirst: ReceiptDto[];
};
export type TradingDto = {
  openOrders: OpenOrdersDto;
  recentTrades: RecentTradesDto;
  receipts: HeldReceiptsDto;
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
export type SiteStockDto = {
  site: SiteDto;
  /** Receipts with crop in store there */
  receipts: number;
  /** Kilograms in store there */
  kg: number;
};
export type MyDashboardDto = {
  /** The ledger's time it was worked out at */
  asOf: string;
  /** What waits for you or at your sites, each with the 5 waiting longest (or ending first) */
  queues: QueueDto[];
  /** Keys of the queues whose items' `since` is when they end, not when they started waiting */
  deadlines: string[];
  /** For buyers and sellers */
  trading?: TradingDto | null;
  /** For warehouse operators (their site) and inspectors */
  sites?: SiteStockDto[] | null;
};
export const {
  useDashboardGetQuery,
  useLazyDashboardGetQuery,
  useDashboardMineQuery,
  useLazyDashboardMineQuery,
} = injectedRtkApi;
