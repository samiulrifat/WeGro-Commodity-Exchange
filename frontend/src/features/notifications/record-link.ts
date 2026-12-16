import type { NotificationDto } from '@/api/generated/notifications';
import { mayOpen } from '@/app/navigation';
import type { SessionState } from '@/store/session-slice';

type User = NonNullable<SessionState['user']>;

/** Pages everyone signed in may open, outside any section. */
const OPEN = new Set(['/account']);

/**
 * Where a notification's record is, for this reader: the first of its
 * places they may open (a warehouse operator sees their own site, the
 * office every site). Null when none.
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
          order: [`/exchange/orders/${s.id}`],
          trade: [`/exchange/trades/${s.id}`],
          release: [`/warehouse/collections/${s.id}`],
          'surveillance-alert': [`/surveillance/${s.id}`],
          loan: [`/loans/${s.id}`],
        } as Record<string, string[]>
      )[s.type] ?? []);
  return places.find((p) => OPEN.has(p) || mayOpen(user, p)) ?? null;
}
