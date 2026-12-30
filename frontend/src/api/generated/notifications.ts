import { baseApi as api } from '../base-api';
export const addTagTypes = ['Notifications'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      notificationsList: build.query<
        NotificationsListApiResponse,
        NotificationsListApiArg
      >({
        query: (queryArg) => ({
          url: `/api/notifications`,
          params: {
            unread: queryArg.unread,
            before: queryArg.before,
            limit: queryArg.limit,
          },
        }),
        providesTags: ['Notifications'],
      }),
      notificationsUnread: build.query<
        NotificationsUnreadApiResponse,
        NotificationsUnreadApiArg
      >({
        query: () => ({ url: `/api/notifications/unread-count` }),
        providesTags: ['Notifications'],
      }),
      notificationsReadAll: build.mutation<
        NotificationsReadAllApiResponse,
        NotificationsReadAllApiArg
      >({
        query: () => ({ url: `/api/notifications/read-all`, method: 'POST' }),
        invalidatesTags: ['Notifications'],
      }),
      notificationsRead: build.mutation<
        NotificationsReadApiResponse,
        NotificationsReadApiArg
      >({
        query: (queryArg) => ({
          url: `/api/notifications/${queryArg.id}/read`,
          method: 'POST',
        }),
        invalidatesTags: ['Notifications'],
      }),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as notificationsApi };
export type NotificationsListApiResponse = /** status 200  */ {
  data: NotificationPageDto;
};
export type NotificationsListApiArg = {
  /** Only unread ones */
  unread?: boolean;
  /** Older than this id: pass nextBefore from the previous page */
  before?: number;
  limit?: number;
};
export type NotificationsUnreadApiResponse =
  /** status 200 For the badge; cheap to poll */ {
    data: UnreadCountDto;
  };
export type NotificationsUnreadApiArg = void;
export type NotificationsReadAllApiResponse = /** status 200  */ {
  data: MarkedReadDto;
};
export type NotificationsReadAllApiArg = void;
export type NotificationsReadApiResponse = /** status 200  */ {
  data: NotificationDto;
};
export type NotificationsReadApiArg = {
  id: number;
};
export type NotificationKind =
  | 'participant.registered'
  | 'participant.verified'
  | 'participant.rejected'
  | 'participant.access-revoked'
  | 'qc.issued'
  | 'qc.awaiting-intake'
  | 'qc.withdrawn'
  | 'qc.used'
  | 'receipt.issued'
  | 'receipt.received'
  | 'receipt.expiring'
  | 'receipt.extended'
  | 'recheck.awaiting-inspection'
  | 'recheck.confirmed'
  | 'recheck.rejected'
  | 'receipt.collected'
  | 'release.requested'
  | 'release.cancelled'
  | 'release.disputed'
  | 'release.closed'
  | 'release.settled'
  | 'site.assigned'
  | 'site.inspection-assigned'
  | 'site.inspection-ended'
  | 'order.part-filled'
  | 'order.filled'
  | 'order.expired'
  | 'order.stopped'
  | 'trade.to-pay'
  | 'trade.paid'
  | 'trade.expired'
  | 'trade-proof.submitted'
  | 'trade-proof.accepted'
  | 'trade-proof.rejected'
  | 'trade-proof.refunded'
  | 'payout.paid'
  | 'payout.cost-added'
  | 'loan.applied'
  | 'loan.withdrawn'
  | 'loan.declined'
  | 'loan.approved'
  | 'loan.recorded'
  | 'loan.recommended'
  | 'loan.terms-agreed'
  | 'loan.sent-back'
  | 'loan.disbursed'
  | 'loan.repaid'
  | 'loan.defaulted'
  | 'loan.settled'
  | 'loan.settlement-returned'
  | 'loan.settlement-offered'
  | 'loan.settlement-countered'
  | 'loan.settlement-agreed'
  | 'loan.settlement-rejected'
  | 'loan.settlement-cost-added'
  | 'loan.settlement-paid-out'
  | 'commission.rate-set'
  | 'surveillance.alert'
  | 'bank-account.submitted'
  | 'bank-account.verified'
  | 'bank-account.rejected'
  | 'details.change-requested'
  | 'details.change-approved'
  | 'details.change-rejected'
  | 'system.node-unreachable'
  | 'system.indexer-behind'
  | 'system.indexer-failing'
  | 'system.resolved'
  | 'system.trade-proof-file-altered';
export type RecordLinkDto = {
  type: string;
  id: string;
};
export type NotificationDto = {
  id: number;
  category: 'reminder' | 'action' | 'outcome';
  kind: NotificationKind;
  title: string;
  body?: string | null;
  /** Values in the text, for wording it in the reader’s language (amounts as taka strings, dates as ISO); title and body are the English wording */
  params?: {
    [key: string]:
      ((string | null) | (number | null) | (boolean | null)) | null;
  } | null;
  /** What it is about */
  subject?: RecordLinkDto | null;
  createdAt: string;
  readAt?: string | null;
};
export type NotificationPageDto = {
  /** Newest first */
  items: NotificationDto[];
  /** Pass as before= for the next page; null at the end */
  nextBefore?: number | null;
};
export type UnreadCountDto = {
  unread: number;
};
export type MarkedReadDto = {
  /** How many were marked read */
  marked: number;
};
export const {
  useNotificationsListQuery,
  useLazyNotificationsListQuery,
  useNotificationsUnreadQuery,
  useLazyNotificationsUnreadQuery,
  useNotificationsReadAllMutation,
  useNotificationsReadMutation,
} = injectedRtkApi;
