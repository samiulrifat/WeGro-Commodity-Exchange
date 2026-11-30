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
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as dashboardApi };
export type DashboardGetApiResponse =
  /** status 200 The queues your role acts on, marketplace figures and 12-month trends */ {
    data: DashboardDto;
  };
export type DashboardGetApiArg = void;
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
  /** Waiting since (or due at, for deadlines) */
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
  /** Urgent subsets: overdue, expiringSoon (24 h) */
  urgent?: {
    [key: string]: number;
  };
  /** The 5 waiting longest */
  oldest: QueueItemDto[];
};
export type FiguresDto = {
  /** Delivered deals, all time */
  salesDelivered: string;
  /** Platform fees: buyers’ on payment, sellers’ on payout */
  feesEarned: string;
  /** Paid to sellers, less their fees */
  sellerPayouts: string;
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
  salesDelivered: string[];
  sellerPayouts: string[];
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
export const { useDashboardGetQuery, useLazyDashboardGetQuery } =
  injectedRtkApi;
