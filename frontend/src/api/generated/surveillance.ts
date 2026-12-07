import { baseApi as api } from '../base-api';
export const addTagTypes = ['Surveillance'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      surveillanceGetSettings: build.query<
        SurveillanceGetSettingsApiResponse,
        SurveillanceGetSettingsApiArg
      >({
        query: () => ({ url: `/api/surveillance/settings` }),
        providesTags: ['Surveillance'],
      }),
      surveillanceSetSettings: build.mutation<
        SurveillanceSetSettingsApiResponse,
        SurveillanceSetSettingsApiArg
      >({
        query: (queryArg) => ({
          url: `/api/surveillance/settings`,
          method: 'PUT',
          body: queryArg.surveillanceSettingsBody,
        }),
        invalidatesTags: ['Surveillance'],
      }),
      surveillanceSettingsChanges: build.query<
        SurveillanceSettingsChangesApiResponse,
        SurveillanceSettingsChangesApiArg
      >({
        query: (queryArg) => ({
          url: `/api/surveillance/settings/changes`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            q: queryArg.q,
          },
        }),
        providesTags: ['Surveillance'],
      }),
      surveillanceList: build.query<
        SurveillanceListApiResponse,
        SurveillanceListApiArg
      >({
        query: (queryArg) => ({
          url: `/api/surveillance/alerts`,
          params: {
            page: queryArg.page,
            limit: queryArg.limit,
            status: queryArg.status,
            rule: queryArg.rule,
            q: queryArg.q,
          },
        }),
        providesTags: ['Surveillance'],
      }),
      surveillanceOne: build.query<
        SurveillanceOneApiResponse,
        SurveillanceOneApiArg
      >({
        query: (queryArg) => ({
          url: `/api/surveillance/alerts/${queryArg.id}`,
        }),
        providesTags: ['Surveillance'],
      }),
      surveillanceClose: build.mutation<
        SurveillanceCloseApiResponse,
        SurveillanceCloseApiArg
      >({
        query: (queryArg) => ({
          url: `/api/surveillance/alerts/${queryArg.id}/close`,
          method: 'POST',
          body: queryArg.closeAlertDto,
        }),
        invalidatesTags: ['Surveillance'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as surveillanceApi };
export type SurveillanceGetSettingsApiResponse = /** status 200  */ {
  data: SurveillanceSettingsDto;
};
export type SurveillanceGetSettingsApiArg = void;
export type SurveillanceSetSettingsApiResponse =
  /** status 200 Every threshold at once; a change is kept in the history */ {
    data: SurveillanceSettingsDto;
  };
export type SurveillanceSetSettingsApiArg = {
  surveillanceSettingsBody: SurveillanceSettingsBody;
};
export type SurveillanceSettingsChangesApiResponse =
  /** status 200 Newest first */ {
    data: SettingsChangeDto[];
    meta: PageMetaDto;
  };
export type SurveillanceSettingsChangesApiArg = {
  page?: number;
  limit?: number;
  /** Who made the change: a word of the name, phone or NID */
  q?: string;
};
export type SurveillanceListApiResponse = /** status 200 Latest seen first */ {
  data: AlertDto[];
  meta: PageMetaDto;
};
export type SurveillanceListApiArg = {
  page?: number;
  limit?: number;
  status?: AlertStatus;
  rule?: AlertRule;
  /** A product (code or name), a person (a word of the name, phone or NID) or a trade number */
  q?: string;
};
export type SurveillanceOneApiResponse = /** status 200  */ {
  data: AlertDetailDto;
};
export type SurveillanceOneApiArg = {
  id: string;
};
export type SurveillanceCloseApiResponse =
  /** status 200 Closed with what the auditor found */ {
    data: AlertDetailDto;
  };
export type SurveillanceCloseApiArg = {
  id: string;
  closeAlertDto: CloseAlertDto;
};
export type PersonRefDto = {
  id: string;
  fullName: string;
};
export type SurveillanceSettingsDto = {
  /** Watch for trades far from the recent price */
  priceFarEnabled: boolean;
  /** How far from the average, in % (0.01 to 100) */
  priceFarPercent: string;
  /** Hours of trades the average is taken over (1 to 720) */
  priceFarHours: number;
  /** Watch for two accounts that keep trading together */
  pairEnabled: boolean;
  /** Trades between the same two accounts (2 to 1000) */
  pairTrades: number;
  /** Within days (1 to 365) */
  pairDays: number;
  /** Watch for sudden price moves */
  moveEnabled: boolean;
  /** A move of more than, in % (0.01 to 100) */
  movePercent: string;
  /** Within minutes (1 to 1440) */
  moveMinutes: number;
  /** Watch for one account holding most of a product */
  holdingEnabled: boolean;
  /** Share of a product’s kg in receipts, bids or asks, in % (0.01 to 100) */
  holdingPercent: string;
  /** Only once the product has this many kg there (0 to 100,000,000) */
  holdingMinKg: number;
  updatedBy?: PersonRefDto | null;
  updatedAt: string;
};
export type SurveillanceSettingsBody = {
  /** Watch for trades far from the recent price */
  priceFarEnabled: boolean;
  /** How far from the average, in % (0.01 to 100) */
  priceFarPercent: string;
  /** Hours of trades the average is taken over (1 to 720) */
  priceFarHours: number;
  /** Watch for two accounts that keep trading together */
  pairEnabled: boolean;
  /** Trades between the same two accounts (2 to 1000) */
  pairTrades: number;
  /** Within days (1 to 365) */
  pairDays: number;
  /** Watch for sudden price moves */
  moveEnabled: boolean;
  /** A move of more than, in % (0.01 to 100) */
  movePercent: string;
  /** Within minutes (1 to 1440) */
  moveMinutes: number;
  /** Watch for one account holding most of a product */
  holdingEnabled: boolean;
  /** Share of a product’s kg in receipts, bids or asks, in % (0.01 to 100) */
  holdingPercent: string;
  /** Only once the product has this many kg there (0 to 100,000,000) */
  holdingMinKg: number;
};
export type SettingsValuesDto = {
  /** Watch for trades far from the recent price */
  priceFarEnabled: boolean;
  /** How far from the average, in % (0.01 to 100) */
  priceFarPercent: string;
  /** Hours of trades the average is taken over (1 to 720) */
  priceFarHours: number;
  /** Watch for two accounts that keep trading together */
  pairEnabled: boolean;
  /** Trades between the same two accounts (2 to 1000) */
  pairTrades: number;
  /** Within days (1 to 365) */
  pairDays: number;
  /** Watch for sudden price moves */
  moveEnabled: boolean;
  /** A move of more than, in % (0.01 to 100) */
  movePercent: string;
  /** Within minutes (1 to 1440) */
  moveMinutes: number;
  /** Watch for one account holding most of a product */
  holdingEnabled: boolean;
  /** Share of a product’s kg in receipts, bids or asks, in % (0.01 to 100) */
  holdingPercent: string;
  /** Only once the product has this many kg there (0 to 100,000,000) */
  holdingMinKg: number;
};
export type SettingsChangeDto = {
  id: number;
  changedBy: PersonRefDto;
  changedAt: string;
  before: SettingsValuesDto;
  after: SettingsValuesDto;
};
export type PageMetaDto = {
  page: number;
  limit: number;
  /** Matching items on all pages */
  total: number;
  totalPages: number;
};
export type AlertRule = 'price-far' | 'pair-trading' | 'price-move' | 'holding';
export type AlertStatus = 'open' | 'closed';
export type NamedCodeDto = {
  code: string;
  name: string;
  nameBn?: string;
};
export type PriceBasis = 'average' | 'last' | 'opening';
export type HoldingMeasure = 'receipts' | 'bids' | 'asks';
export type AlertFiguresDto = {
  /** The trade’s price */
  price?: string;
  /** Compared with: the average, last or opening price, or where the move started */
  reference?: string;
  basis?: PriceBasis;
  direction?: 'up' | 'down';
  /** How far it went, or the share held, in % */
  percent?: string;
  /** The threshold, in % */
  limit?: string;
  hours?: number;
  minutes?: number;
  days?: number;
  /** Trades between the two in the window */
  trades?: number;
  /** The pair threshold */
  limitTrades?: number;
  /** Kg traded */
  quantity?: number;
  /** Kg the account holds */
  held?: number;
  /** All the product’s kg there */
  total?: number;
  measure?: HoldingMeasure;
};
export type AlertOutcome = 'no-issue' | 'referred';
export type AlertDto = {
  id: string;
  rule: AlertRule;
  status: AlertStatus;
  product?: NamedCodeDto | null;
  /** The account it is about, or the two of the pair */
  accounts: PersonRefDto[];
  /** The latest figures */
  figures: AlertFiguresDto;
  /** Trades that set it off */
  hits: number;
  raisedAt: string;
  lastSeenAt: string;
  /** Holding: when the account no longer held that much */
  endedAt?: string | null;
  outcome?: AlertOutcome | null;
  note?: string | null;
  closedBy?: PersonRefDto | null;
  closedAt?: string | null;
};
export type AlertTradeDto = {
  tradeId: number;
  tradedAt: string;
  product: NamedCodeDto;
  buyer: PersonRefDto;
  seller: PersonRefDto;
  figures: AlertFiguresDto;
};
export type AlertDetailDto = {
  id: string;
  rule: AlertRule;
  status: AlertStatus;
  product?: NamedCodeDto | null;
  /** The account it is about, or the two of the pair */
  accounts: PersonRefDto[];
  /** The latest figures */
  figures: AlertFiguresDto;
  /** Trades that set it off */
  hits: number;
  raisedAt: string;
  lastSeenAt: string;
  /** Holding: when the account no longer held that much */
  endedAt?: string | null;
  outcome?: AlertOutcome | null;
  note?: string | null;
  closedBy?: PersonRefDto | null;
  closedAt?: string | null;
  /** The trades that set it off, newest first (at most 100) */
  trades: AlertTradeDto[];
};
export type CloseAlertDto = {
  outcome: AlertOutcome;
  /** What was looked at and found */
  note: string;
};
export const {
  useSurveillanceGetSettingsQuery,
  useLazySurveillanceGetSettingsQuery,
  useSurveillanceSetSettingsMutation,
  useSurveillanceSettingsChangesQuery,
  useLazySurveillanceSettingsChangesQuery,
  useSurveillanceListQuery,
  useLazySurveillanceListQuery,
  useSurveillanceOneQuery,
  useLazySurveillanceOneQuery,
  useSurveillanceCloseMutation,
} = injectedRtkApi;
