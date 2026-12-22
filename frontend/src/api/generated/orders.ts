import { baseApi as api } from '../base-api';
export const addTagTypes = ['Orders'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      ordersMarkets: build.query<OrdersMarketsApiResponse, OrdersMarketsApiArg>(
        {
          query: (queryArg) => ({
            url: `/api/markets`,
            params: {
              page: queryArg.page,
              limit: queryArg.limit,
              q: queryArg.q,
            },
          }),
          providesTags: ['Orders'],
        },
      ),
      ordersBook: build.query<OrdersBookApiResponse, OrdersBookApiArg>({
        query: (queryArg) => ({
          url: `/api/products/${queryArg.code}/book`,
          params: {
            levels: queryArg.levels,
          },
        }),
        providesTags: ['Orders'],
      }),
      ordersHistory: build.query<OrdersHistoryApiResponse, OrdersHistoryApiArg>(
        {
          query: (queryArg) => ({
            url: `/api/products/${queryArg.code}/history`,
            params: {
              range: queryArg.range,
            },
          }),
          providesTags: ['Orders'],
        },
      ),
      ordersSetOpeningPrice: build.mutation<
        OrdersSetOpeningPriceApiResponse,
        OrdersSetOpeningPriceApiArg
      >({
        query: (queryArg) => ({
          url: `/api/products/${queryArg.code}/opening-price`,
          method: 'PUT',
          body: queryArg.setOpeningPriceDto,
        }),
        invalidatesTags: ['Orders'],
      }),
      ordersPlaceBid: build.mutation<
        OrdersPlaceBidApiResponse,
        OrdersPlaceBidApiArg
      >({
        query: (queryArg) => ({
          url: `/api/orders/bids`,
          method: 'POST',
          body: queryArg.placeBidDto,
        }),
        invalidatesTags: ['Orders'],
      }),
      ordersPlaceAsk: build.mutation<
        OrdersPlaceAskApiResponse,
        OrdersPlaceAskApiArg
      >({
        query: (queryArg) => ({
          url: `/api/orders/asks`,
          method: 'POST',
          body: queryArg.placeAskDto,
        }),
        invalidatesTags: ['Orders'],
      }),
      ordersList: build.query<OrdersListApiResponse, OrdersListApiArg>({
        query: (queryArg) => ({
          url: `/api/orders`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            status: queryArg.status,
            side: queryArg.side,
            q: queryArg.q,
          },
        }),
        providesTags: ['Orders'],
      }),
      ordersOne: build.query<OrdersOneApiResponse, OrdersOneApiArg>({
        query: (queryArg) => ({ url: `/api/orders/${queryArg.id}` }),
        providesTags: ['Orders'],
      }),
      ordersOrderTrades: build.query<
        OrdersOrderTradesApiResponse,
        OrdersOrderTradesApiArg
      >({
        query: (queryArg) => ({ url: `/api/orders/${queryArg.id}/trades` }),
        providesTags: ['Orders'],
      }),
      ordersCancel: build.mutation<OrdersCancelApiResponse, OrdersCancelApiArg>(
        {
          query: (queryArg) => ({
            url: `/api/orders/${queryArg.id}/cancel`,
            method: 'POST',
          }),
          invalidatesTags: ['Orders'],
        },
      ),
      ordersTrades: build.query<OrdersTradesApiResponse, OrdersTradesApiArg>({
        query: (queryArg) => ({
          url: `/api/trades`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            q: queryArg.q,
            status: queryArg.status,
          },
        }),
        providesTags: ['Orders'],
      }),
      ordersTrade: build.query<OrdersTradeApiResponse, OrdersTradeApiArg>({
        query: (queryArg) => ({ url: `/api/trades/${queryArg.id}` }),
        providesTags: ['Orders'],
      }),
      ordersConfirmPayment: build.mutation<
        OrdersConfirmPaymentApiResponse,
        OrdersConfirmPaymentApiArg
      >({
        query: (queryArg) => ({
          url: `/api/trades/${queryArg.id}/confirm-payment`,
          method: 'POST',
          body: queryArg.confirmTradePaymentDto,
        }),
        invalidatesTags: ['Orders'],
      }),
      tradeProofsSubmit: build.mutation<
        TradeProofsSubmitApiResponse,
        TradeProofsSubmitApiArg
      >({
        query: (queryArg) => ({
          url: `/api/trades/${queryArg.id}/proofs`,
          method: 'POST',
          body: queryArg.body,
        }),
        invalidatesTags: ['Orders'],
      }),
      tradeProofsForTrade: build.query<
        TradeProofsForTradeApiResponse,
        TradeProofsForTradeApiArg
      >({
        query: (queryArg) => ({ url: `/api/trades/${queryArg.id}/proofs` }),
        providesTags: ['Orders'],
      }),
      tradeProofsList: build.query<
        TradeProofsListApiResponse,
        TradeProofsListApiArg
      >({
        query: (queryArg) => ({
          url: `/api/trade-proofs`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            status: queryArg.status,
            refund: queryArg.refund,
            q: queryArg.q,
          },
        }),
        providesTags: ['Orders'],
      }),
      tradeProofsAccept: build.mutation<
        TradeProofsAcceptApiResponse,
        TradeProofsAcceptApiArg
      >({
        query: (queryArg) => ({
          url: `/api/trade-proofs/${queryArg.id}/accept`,
          method: 'POST',
          body: queryArg.acceptProofDto,
        }),
        invalidatesTags: ['Orders'],
      }),
      tradeProofsReject: build.mutation<
        TradeProofsRejectApiResponse,
        TradeProofsRejectApiArg
      >({
        query: (queryArg) => ({
          url: `/api/trade-proofs/${queryArg.id}/reject`,
          method: 'POST',
          body: queryArg.rejectProofDto,
        }),
        invalidatesTags: ['Orders'],
      }),
      tradeProofsRefund: build.mutation<
        TradeProofsRefundApiResponse,
        TradeProofsRefundApiArg
      >({
        query: (queryArg) => ({
          url: `/api/trade-proofs/${queryArg.id}/refund`,
          method: 'POST',
          body: queryArg.proofRefundDto,
        }),
        invalidatesTags: ['Orders'],
      }),
      tradeProofsFile: build.query<
        TradeProofsFileApiResponse,
        TradeProofsFileApiArg
      >({
        query: (queryArg) => ({
          url: `/api/trade-proofs/files/${queryArg.fileId}`,
        }),
        providesTags: ['Orders'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as ordersApi };
export type OrdersMarketsApiResponse =
  /** status 200 The products on the ledger, in catalog order, with their prices and the best bid and ask; open to all */ {
    data: MarketDto[];
    meta: PageMetaDto;
  };
export type OrdersMarketsApiArg = {
  page?: number;
  limit?: number;
  /** A product's code or whole words of its name or variety */
  q?: string;
};
export type OrdersBookApiResponse =
  /** status 200 The best prices on each side with the kilograms waiting at each (never who), and today's price limit; open to all */ {
    data: OrderBookDto;
  };
export type OrdersBookApiArg = {
  code: string;
  /** Prices shown on each side */
  levels?: number;
};
export type OrdersHistoryApiResponse =
  /** status 200 The product's trading by day (Dhaka time): open, high, low, close and kilograms, from trades on the ledger; open to all */ {
    data: PriceHistoryDto;
  };
export type OrdersHistoryApiArg = {
  code: string;
  /** How far back: 30 days, 90 days, 365 days, or every day */
  range?: '1m' | '3m' | '1y' | 'all';
};
export type OrdersSetOpeningPriceApiResponse =
  /** status 200 Until the product first trades, its daily limit is measured from this; no order is taken before one is set */ {
    data: OrderBookDto;
  };
export type OrdersSetOpeningPriceApiArg = {
  code: string;
  setOpeningPriceDto: SetOpeningPriceDto;
};
export type OrdersPlaceBidApiResponse =
  /** status 201 On the ledger; it trades at once with any asks it meets, and the rest waits. The buyer pays WeGro for each trade */ {
    data: OrderDto;
  };
export type OrdersPlaceBidApiArg = {
  placeBidDto: PlaceBidDto;
};
export type OrdersPlaceAskApiResponse =
  /** status 201 On the ledger, its kilograms held on the receipt; it trades at once with any bids it meets, and the rest waits */ {
    data: OrderDto;
  };
export type OrdersPlaceAskApiArg = {
  placeAskDto: PlaceAskDto;
};
export type OrdersListApiResponse =
  /** status 200 A trader’s own orders, newest first; the office sees all */ {
    data: OrderDto[];
    meta: PageMetaDto;
  };
export type OrdersListApiArg = {
  page?: number;
  limit?: number;
  status?: OrderListStatus;
  side?: OrderSide;
  /** A product's code or whole words of its name; for the office, also a trader */
  q?: string;
};
export type OrdersOneApiResponse = /** status 200  */ {
  data: OrderDto;
};
export type OrdersOneApiArg = {
  id: string;
};
export type OrdersOrderTradesApiResponse = /** status 200 Oldest first */ {
  data: TradeDto[];
};
export type OrdersOrderTradesApiArg = {
  id: string;
};
export type OrdersCancelApiResponse =
  /** status 200 What was left is released */ {
    data: OrderDto;
  };
export type OrdersCancelApiArg = {
  id: string;
};
export type OrdersTradesApiResponse =
  /** status 200 A trader’s own trades, newest first, each their side only; the office sees all, with both sides */ {
    data: TradeDto[];
    meta: PageMetaDto;
  };
export type OrdersTradesApiArg = {
  page?: number;
  limit?: number;
  /** A product's code or whole words of its name, or an amount in taka; for the office, also a trader */
  q?: string;
  status?: TradeStatus;
};
export type OrdersTradeApiResponse = /** status 200  */ {
  data: TradeDto;
};
export type OrdersTradeApiArg = {
  id: number;
};
export type OrdersConfirmPaymentApiResponse =
  /** status 200 Accounts saw the buyer pay WeGro: the crop becomes the buyer's and the price counts */ {
    data: TradeDto;
  };
export type OrdersConfirmPaymentApiArg = {
  id: number;
  confirmTradePaymentDto: ConfirmTradePaymentDto;
};
export type TradeProofsSubmitApiResponse =
  /** status 201 Under review; the trade’s clock stops until Accounts decides */ {
    data: TradeProofDto;
  };
export type TradeProofsSubmitApiArg = {
  id: number;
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
export type TradeProofsForTradeApiResponse = /** status 200 Newest first */ {
  data: TradeProofDto[];
};
export type TradeProofsForTradeApiArg = {
  id: number;
};
export type TradeProofsListApiResponse =
  /** status 200 Waiting ones oldest first; or refunds */ {
    data: TradeProofDto[];
    meta: PageMetaDto;
  };
export type TradeProofsListApiArg = {
  page?: number;
  limit?: number;
  status?: ProofStatus;
  /** Money accepted for a payment that ended unconfirmed */
  refund?: 'due' | 'refunded';
  /** Whose: a mobile number, an NID, or whole words of their name */
  q?: string;
};
export type TradeProofsAcceptApiResponse =
  /** status 200 When accepted proofs cover the trade’s total, the trade is confirmed on the ledger */ {
    data: TradeProofDto;
  };
export type TradeProofsAcceptApiArg = {
  id: string;
  acceptProofDto: AcceptProofDto;
};
export type TradeProofsRejectApiResponse = /** status 200  */ {
  data: TradeProofDto;
};
export type TradeProofsRejectApiArg = {
  id: string;
  rejectProofDto: RejectProofDto;
};
export type TradeProofsRefundApiResponse =
  /** status 200 Money accepted for a trade that lapsed unpaid, paid back */ {
    data: TradeProofDto;
  };
export type TradeProofsRefundApiArg = {
  id: string;
  proofRefundDto: ProofRefundDto;
};
export type TradeProofsFileApiResponse = unknown;
export type TradeProofsFileApiArg = {
  fileId: string;
};
export type NamedCodeDto = {
  code: string;
  name: string;
  nameBn?: string;
};
export type DayPricesDto = {
  /** The last price less the previous close (referencePrice), signed; none until a price is set */
  change?: string | null;
  /** The change as a percentage of the previous close, signed */
  changePercent?: string | null;
  /** Today's highest trade price; none before today's first trade */
  high?: string | null;
  /** Today's lowest trade price */
  low?: string | null;
  /** Kilograms traded today */
  volume: number;
  /** Trades today */
  trades: number;
};
export type MarketDto = {
  product: NamedCodeDto;
  /** The price unit's catalog code */
  priceUnit: string;
  /** The price unit's symbol */
  priceUnitSymbol: string;
  /** The price unit's Bengali symbol */
  priceUnitSymbolBn: string;
  priceUnitSize: number;
  /** Whether it takes orders */
  active: boolean;
  /** What today's limit is measured from; none until set */
  referencePrice?: string | null;
  lastPrice?: string | null;
  /** The highest bid waiting */
  bestBid?: string | null;
  /** The lowest ask waiting */
  bestAsk?: string | null;
  traded: boolean;
  /** Today so far; referencePrice is the previous close */
  day: DayPricesDto;
};
export type PageMetaDto = {
  page: number;
  limit: number;
  /** Matching items on all pages */
  total: number;
  totalPages: number;
};
export type BookLevelDto = {
  /** Taka per the price unit */
  price: string;
  /** Kilograms waiting at it */
  quantity: number;
  /** Orders waiting at it */
  orders: number;
};
export type OrderBookDto = {
  product: NamedCodeDto;
  /** The price unit's catalog code */
  priceUnit: string;
  /** The price unit's symbol */
  priceUnitSymbol: string;
  /** The price unit's Bengali symbol */
  priceUnitSymbolBn: string;
  priceUnitSize: number;
  /** The smallest price step */
  tick: string;
  /** Whether it takes orders */
  active: boolean;
  /** Today's limit is measured from it: the last price before today, or the opening price; none until an admin sets one */
  referencePrice?: string | null;
  /** Today's lowest price */
  low?: string | null;
  /** Today's highest price */
  high?: string | null;
  lastPrice?: string | null;
  /** Whether it has traded; until then an admin may change the opening price */
  traded: boolean;
  /** Today so far; referencePrice is the previous close */
  day: DayPricesDto;
  /** Best (highest) first */
  bids: BookLevelDto[];
  /** Best (lowest) first */
  asks: BookLevelDto[];
};
export type DailyPriceDto = {
  /** The day, Dhaka time */
  day: string;
  /** The day's first trade price */
  open: string;
  high: string;
  low: string;
  /** The day's last trade price */
  close: string;
  /** Kilograms traded */
  volume: number;
  trades: number;
};
export type PriceHistoryDto = {
  product: NamedCodeDto;
  /** The price unit's catalog code */
  priceUnit: string;
  /** The price unit's symbol */
  priceUnitSymbol: string;
  /** The price unit's Bengali symbol */
  priceUnitSymbolBn: string;
  priceUnitSize: number;
  range: '1m' | '3m' | '1y' | 'all';
  /** The first day covered; none for every day */
  from?: string | null;
  /** Days with a trade, oldest first; days without are left out */
  days: DailyPriceDto[];
};
export type SetOpeningPriceDto = {
  /** Taka per the product's price unit, on its tick */
  price: string;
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
export type PlaceBidDto = {
  /** Kilograms: a bid any whole number from 10 (each fill is whole units of the seller's receipt, never more than asked); an ask whole units of its receipt */
  quantity: number;
  /** Taka per the product's price unit: a bid's most, an ask's least */
  price: string;
  /** The last day it stands (Dhaka time): today to 29 days ahead; an ask no later than its receipt’s term */
  endsOn: string;
  productCode: string;
};
export type PlaceAskDto = {
  /** Kilograms: a bid any whole number from 10 (each fill is whole units of the seller's receipt, never more than asked); an ask whole units of its receipt */
  quantity: number;
  /** Taka per the product's price unit: a bid's most, an ask's least */
  price: string;
  /** The last day it stands (Dhaka time): today to 29 days ahead; an ask no later than its receipt’s term */
  endsOn: string;
  /** The receipt whose kilograms are sold */
  receiptId: string;
  /** The least kilograms to any one buyer, in whole units of the receipt, at most the quantity; when less is left, a buyer may take all of it */
  minQuantity: number;
};
export type OrderListStatus = 'open' | 'closed';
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
export type ConfirmTradePaymentDto = {
  /** The bank's reference for the buyer's payment; kept encrypted, only its fingerprint goes on the ledger */
  reference: string;
};
export type ProofAccountDto = {
  id: string;
  bankName: string;
  accountNumber: string;
};
export type PaymentMethod = 'bank_deposit' | 'cash' | 'cheque';
export type ProofFileDto = {
  id: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
};
export type ProofStatus = 'pending' | 'accepted' | 'rejected';
export type ProofDecisionDto = {
  by?: PersonRefDto | null;
  at?: string | null;
};
export type TradeProofDto = {
  id: string;
  tradeId: number;
  product: NamedCodeDto;
  quantity: number;
  buyer: PersonRefDto;
  paymentAccount: ProofAccountDto;
  amount: string;
  /** What the buyer pays in all */
  tradeTotal: string;
  tradeStatus: TradeStatus;
  transferredOn: string;
  method: PaymentMethod;
  bankName?: string | null;
  branchName?: string | null;
  districtName?: string | null;
  routingNumber?: string | null;
  /** As the buyer typed it */
  reference?: string | null;
  note?: string | null;
  files: ProofFileDto[];
  status: ProofStatus;
  submittedAt: string;
  decided: ProofDecisionDto;
  rejectionReason?: string | null;
  /** The statement reference Accounts verified (the office only) */
  verifiedReference?: string | null;
  /** Accepted money for a trade that lapsed unpaid is refunded */
  refund: 'none' | 'due' | 'refunded';
  /** The office only */
  refundReference?: string | null;
  refundedAt?: string | null;
};
export type AcceptProofDto = {
  /** The reference on the bank statement; used once */
  paymentReference: string;
};
export type RejectProofDto = {
  /** The payer reads this */
  reason: string;
};
export type ProofRefundDto = {
  /** The reference of the transfer back */
  paymentReference: string;
};
export const {
  useOrdersMarketsQuery,
  useLazyOrdersMarketsQuery,
  useOrdersBookQuery,
  useLazyOrdersBookQuery,
  useOrdersHistoryQuery,
  useLazyOrdersHistoryQuery,
  useOrdersSetOpeningPriceMutation,
  useOrdersPlaceBidMutation,
  useOrdersPlaceAskMutation,
  useOrdersListQuery,
  useLazyOrdersListQuery,
  useOrdersOneQuery,
  useLazyOrdersOneQuery,
  useOrdersOrderTradesQuery,
  useLazyOrdersOrderTradesQuery,
  useOrdersCancelMutation,
  useOrdersTradesQuery,
  useLazyOrdersTradesQuery,
  useOrdersTradeQuery,
  useLazyOrdersTradeQuery,
  useOrdersConfirmPaymentMutation,
  useTradeProofsSubmitMutation,
  useTradeProofsForTradeQuery,
  useLazyTradeProofsForTradeQuery,
  useTradeProofsListQuery,
  useLazyTradeProofsListQuery,
  useTradeProofsAcceptMutation,
  useTradeProofsRejectMutation,
  useTradeProofsRefundMutation,
  useTradeProofsFileQuery,
  useLazyTradeProofsFileQuery,
} = injectedRtkApi;
