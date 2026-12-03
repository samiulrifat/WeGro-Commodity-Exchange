import type {
  PayInStatus,
  ReconciliationDto,
  WithdrawalStatus,
} from '@/api/generated/cash';
import { mayOpen } from '@/app/navigation';
import { toPoisha, toTaka } from '@/lib/money';

type Tone = 'success' | 'neutral' | 'warning' | 'danger';

export const PAY_IN_TONE: Record<PayInStatus, Tone> = {
  submitted: 'warning',
  recorded: 'warning',
  approved: 'success',
  rejected: 'danger',
};

export const WITHDRAWAL_TONE: Record<WithdrawalStatus, Tone> = {
  submitted: 'neutral',
  requested: 'warning',
  paid: 'warning',
  confirmed: 'success',
  refused: 'danger',
  cancelled: 'neutral',
};

/** Where a pay-in's own page is, for this reader. */
export function payInPath(
  user: Parameters<typeof mayOpen>[0],
  id: string,
): string {
  return mayOpen(user, `/cash/pay-ins/${id}`)
    ? `/cash/pay-ins/${id}`
    : `/money/pay-ins/${id}`;
}

/** Where a withdrawal's own page is, for this reader. */
export function withdrawalPath(
  user: Parameters<typeof mayOpen>[0],
  id: string,
): string {
  return mayOpen(user, `/cash/withdrawals/${id}`)
    ? `/cash/withdrawals/${id}`
    : `/money/withdrawals/${id}`;
}

/** What the bank should hold: the ledger, plus pay-ins in the bank not yet credited, less payouts gone not yet confirmed. */
export function expectedOf(r: ReconciliationDto): string {
  return toTaka(
    toPoisha(r.ledgerTotal) +
      toPoisha(r.pendingPayIns) -
      toPoisha(r.unconfirmedPayouts),
  );
}
