import type { NotificationDto } from '@/api/generated/notifications';
import { mayOpen } from '@/app/navigation';
import type { SessionState } from '@/store/session-slice';

type User = NonNullable<SessionState['user']>;

/** Pages everyone signed in may open, outside any section. */
const OPEN = new Set(['/account']);

/**
 * Where a notification's record is, for this reader: the first of its
 * places they may open (a trader sees their pay-in in My Money, Accounts
 * in Cash; a warehouse operator their own site). Null when none.
 */
export function recordLink(
  n: Pick<NotificationDto, 'kind' | 'subject'>,
  user: User,
): string | null {
  const s = n.subject;
  const own = s?.id === user.id;
  const places: string[] = !s
    ? n.kind.startsWith('system.')
      ? ['/system']
      : []
    : ((
        {
          participant: own ? ['/account'] : [`/people/${s.id}`],
          // Staff review a requested change; its owner hears the decision.
          'detail-change':
            n.kind === 'details.change-requested'
              ? [`/people/changes/${s.id}`]
              : ['/account'],
          receipt: [`/warehouse/receipts/${s.id}`],
          'quality-check': [`/warehouse/quality-checks/${s.id}`],
          site: ['/warehouse/sites', '/warehouse'],
          // Accounts works it in Cash; the trader sees their own.
          'pay-in': [`/cash/pay-ins/${s.id}`, `/money/pay-ins/${s.id}`],
          withdrawal: [
            `/cash/withdrawals/${s.id}`,
            `/money/withdrawals/${s.id}`,
          ],
          reconciliation: [`/cash/reconciliation/${s.id}`],
          order: [`/exchange/orders/${s.id}`],
          release: [`/warehouse/collections/${s.id}`],
          'surveillance-alert': [`/surveillance/${s.id}`],
        } as Record<string, string[]>
      )[s.type] ?? []);
  return places.find((p) => OPEN.has(p) || mayOpen(user, p)) ?? null;
}
