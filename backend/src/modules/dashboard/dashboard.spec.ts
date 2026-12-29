import { Role } from '../users/roles';
import { queuesFor } from './dashboard-queues';
import { lastMonths, monthAfter } from './dashboard.service';

describe('dashboard maths', () => {
  it('counts twelve months back across the year end', () => {
    expect(lastMonths('2026-02', 12)).toEqual([
      '2025-03',
      '2025-04',
      '2025-05',
      '2025-06',
      '2025-07',
      '2025-08',
      '2025-09',
      '2025-10',
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
    expect(monthAfter('2026-12')).toBe('2027-01');
  });
});

describe('queues by role', () => {
  const keys = (role: Role) => queuesFor(role).map((q) => q.key);

  it('gives the super admin and the auditor every queue', () => {
    const all = keys(Role.SUPER_ADMIN);
    expect(all).toEqual([
      'participants.pending',
      'trade-proofs.pending',
      'trade-proofs.refund-due',
      'payouts.to-pay',
      'loans.to-record',
      'loans.to-recommend',
      'loans.to-disburse',
      'settlements.to-offer',
      'settlements.to-answer',
      'settlements.to-confirm',
      'settlement-payouts.to-pay',
      'bank-accounts.pending',
      'sites.no-inspector',
      'releases.disputed',
      'surveillance.open',
    ]);
    expect(keys(Role.AUDITOR)).toEqual(all);
  });

  it('gives Accounts the buyer payments to check and refund, the sellers to pay (trades and settlements) and WeGro’s loans to disburse', () => {
    expect(keys(Role.ACCOUNTS)).toEqual([
      'trade-proofs.pending',
      'trade-proofs.refund-due',
      'payouts.to-pay',
      'loans.to-disburse',
      'settlement-payouts.to-pay',
    ]);
  });

  it('gives Operations WeGro’s new applications to record, and CRM the recorded ones to set terms for', () => {
    expect(keys(Role.OPERATIONS)).toEqual(['loans.to-record']);
    expect(keys(Role.CRM)).toEqual(['loans.to-recommend']);
  });

  it('gives Output the Loan Settlement receipts to offer terms for, prices to answer and terms to confirm', () => {
    expect(keys(Role.OUTPUT)).toEqual([
      'settlements.to-offer',
      'settlements.to-answer',
      'settlements.to-confirm',
    ]);
  });

  it('shows an admin only the non-staff registrations they can verify', () => {
    const [participants] = queuesFor(Role.ADMIN);
    expect(participants.key).toBe('participants.pending');
    expect(participants.count).toContain('NOT IN');
    expect(queuesFor(Role.SUPER_ADMIN)[0].count).not.toContain('NOT IN');
    expect(keys(Role.ADMIN)).toHaveLength(4);
    expect(keys(Role.BUYER)).toEqual([]);
    expect(keys(Role.INSPECTOR)).toEqual([]);
  });
});
