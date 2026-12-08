// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/app/navigation';
import { balanceAccount, payIn, withdrawal } from '@/test/cash-fixtures';
import {
  fakeServer,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import { parseCashSearch, tabOf } from './cash-search';
import { expectedOf, payInPath, withdrawalPath } from './cash-utils';
import { PayInsQueue, WithdrawalsQueue } from './office-queues';
import { ReconciliationList, ReconciliationPage } from './reconciliation-pages';
import { PayInPage, WithdrawalPage } from './record-pages';

const toasts = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => toasts);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const trader = { id: 't1', fullName: 'Rahim Uddin' };
const other = { id: 'o1', fullName: 'Karim Accounts' };
const me = { id: 'me', fullName: 'Me' };

const paged = (data: unknown[]) => ({
  body: {
    data,
    meta: { page: 1, limit: 20, total: data.length, totalPages: 1 },
  },
});

const count = (over: object = {}) => ({
  id: 'r1',
  day: '2026-12-03',
  bankTotal: '60000.00',
  ledgerTotal: '40000.00',
  pendingPayIns: '20000.00',
  unconfirmedPayouts: '0.00',
  difference: '0.00',
  status: 'matched',
  note: 'Morning count',
  recordedBy: other,
  recordedAt: '2026-12-03T04:00:00Z',
  lines: [{ paymentAccount: balanceAccount, balance: '60000.00' }],
  ...over,
});

/** The office's pages over a fake API: GETs by path, writes to `write`. */
async function office(
  role: Role,
  page: React.ReactNode,
  path: string,
  answers: Record<string, () => Reply> = {},
  write: (s: Sent) => Reply | undefined = () => ({ body: { data: {} } }),
) {
  await signedInAs(role);
  const sent = fakeServer((s) =>
    s.method === 'GET' ? answers[s.url.pathname]?.() : write(s),
  );
  const view = await renderPage(page, path);
  return { sent, ...view };
}

const posted = (sent: Sent[], path: string) =>
  sent.filter((s) => s.method === 'POST' && s.url.pathname === path);

describe('pay-ins for Accounts', () => {
  it('records a pay-in from the statement, checking the amount and reference first', async () => {
    const { sent } = await office(
      'accounts',
      <PayInsQueue search={{}} />,
      '/cash',
      { '/api/pay-ins': () => paged([payIn({ trader })]) },
    );
    expect(
      (await screen.findByRole('link', { name: 'Rahim Uddin' })).getAttribute(
        'href',
      ),
    ).toBe('/cash/pay-ins/p1');
    expect(sent[0]!.url.searchParams.get('status')).toBe('submitted');
    await userEvent.click(screen.getByRole('button', { name: /Record/ }));
    const dialog = await screen.findByRole('dialog');
    const amount = within(dialog).getByLabelText('Amount');
    expect((amount as HTMLInputElement).value).toBe('5000');
    const ref = within(dialog).getByLabelText('Bank Reference');
    expect((ref as HTMLInputElement).value).toBe('TRX 77');
    await userEvent.clear(amount);
    await userEvent.clear(ref);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Record' }),
    );
    expect(within(dialog).getByText('Enter the reference.')).toBeTruthy();
    expect(
      within(dialog).getByText(
        'Enter an amount above zero, and no more than allowed.',
      ),
    ).toBeTruthy();
    await userEvent.type(amount, '4,990');
    await userEvent.type(ref, ' STMT-1 ');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Record' }),
    );
    await waitFor(() =>
      expect(posted(sent, '/api/pay-ins/p1/record')[0]?.body).toEqual({
        amount: '4990',
        statementReference: 'STMT-1',
      }),
    );
  });

  it('credits a pay-in as it is recorded: one person, one step', async () => {
    const { router } = await office(
      'super_admin',
      <PayInsQueue search={{ tab: 'approved' }} />,
      '/cash?tab=approved',
      {
        '/api/pay-ins': () =>
          paged([
            payIn({
              trader,
              status: 'approved',
              creditedAmount: '4990.00',
              statementReference: 'STMT-1',
              recordedBy: other,
              recordedAt: '2026-12-02T05:00:00Z',
              decidedBy: other,
              decidedAt: '2026-12-02T05:00:00Z',
            }),
            // One left half-way before the single step: nothing more to do.
            payIn({
              id: 'p2',
              trader,
              status: 'recorded',
              recordedBy: me,
              recordedAt: '2026-12-02T05:00:00Z',
            }),
          ]),
      },
    );
    // What the statement showed differs from what was sent.
    expect(await screen.findByText('Found on the Statement')).toBeTruthy();
    expect(screen.getByText(/recorded by Karim Accounts/)).toBeTruthy();
    // The recorder credited it: no second name.
    expect(screen.queryByText(/approved by/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Record/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Reject/ })).toBeNull();
    // No "To Approve" tab any more.
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'To Record',
      'Approved',
      'Rejected',
    ]);
    await userEvent.click(screen.getByRole('tab', { name: 'To Record' }));
    expect(router.state.location.search).toEqual({});
    await userEvent.click(screen.getByRole('tab', { name: 'Rejected' }));
    expect(router.state.location.search).toEqual({ tab: 'rejected' });
  });

  it('rejects with a reason, and shows the decision', async () => {
    const { sent } = await office(
      'accounts',
      <PayInsQueue search={{}} />,
      '/cash',
      { '/api/pay-ins': () => paged([payIn({ trader })]) },
      (s) =>
        s.url.pathname.endsWith('/reject')
          ? {
              status: 409,
              body: {
                code: 'PAY_IN_WRONG_STATUS',
                message: 'x',
                details: { status: 'approved' },
              },
            }
          : undefined,
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Reject/ }),
    );
    const dialog = await screen.findByRole('dialog');
    const reason = within(dialog).getByLabelText('Reason');
    await userEvent.type(reason, 'no');
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Reject/ }),
    );
    expect(within(dialog).getByText(/at least 3/)).toBeTruthy();
    await userEvent.type(reason, 't on the statement');
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Reject/ }),
    );
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(posted(sent, '/api/pay-ins/p1/reject')[0]!.body).toEqual({
      reason: 'not on the statement',
    });
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    cleanup();
    await office(
      'auditor',
      <PayInsQueue search={{ tab: 'rejected' }} />,
      '/cash',
      {
        '/api/pay-ins': () =>
          paged([
            payIn({
              trader,
              status: 'rejected',
              decidedBy: other,
              decidedAt: '2026-12-02T06:00:00Z',
              rejectionReason: 'Not on the statement',
              reference: null,
              note: null,
              bankName: null,
              files: [],
            }),
            payIn({
              id: 'p3',
              trader,
              status: 'approved',
              creditedAmount: '5000.00',
              recordedBy: other,
              recordedAt: '2026-12-02T05:00:00Z',
              decidedBy: me,
              decidedAt: '2026-12-02T06:00:00Z',
              note: null,
            }),
          ]),
      },
    );
    expect(await screen.findByText(/Not on the statement/)).toBeTruthy();
    expect(screen.getByText(/rejected by Karim Accounts/)).toBeTruthy();
    expect(screen.getByText(/approved by Me/)).toBeTruthy();
    // An auditor reads; only Accounts acts.
    expect(screen.queryByRole('button', { name: /Reject/ })).toBeNull();
  });

  it('finds pay-ins, and says when nothing is waiting or the list fails', async () => {
    const { router } = await office(
      'accounts',
      <PayInsQueue search={{}} />,
      '/cash',
      { '/api/pay-ins': () => paged([]) },
    );
    expect(await screen.findByText('No pay-ins to record')).toBeTruthy();
    await userEvent.type(screen.getByRole('searchbox'), '5000');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: '5000' });
    cleanup();
    await office('accounts', <PayInsQueue search={{ q: 'x' }} />, '/cash', {
      '/api/pay-ins': () => paged([]),
    });
    expect(await screen.findByText('Nothing matches')).toBeTruthy();
    cleanup();
    await office('accounts', <PayInsQueue search={{}} />, '/cash', {
      '/api/pay-ins': () => ({
        status: 500,
        body: { code: 'X', message: 'down' },
      }),
    });
    expect(
      await screen.findByRole('button', { name: /Try Again/ }),
    ).toBeTruthy();
  });
});

describe('withdrawals for Accounts', () => {
  it('pays a withdrawal with its reference, or refuses it with a reason', async () => {
    const { sent, router } = await office(
      'accounts',
      <WithdrawalsQueue search={{}} />,
      '/cash/withdrawals',
      { '/api/withdrawals': () => paged([withdrawal({ trader })]) },
    );
    expect(
      (await screen.findByRole('link', { name: 'Rahim Uddin' })).getAttribute(
        'href',
      ),
    ).toBe('/cash/withdrawals/w1');
    expect(screen.getByText('0987654321')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Take Back/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^Pay$/ }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Pay ৳.1,000 to Demo Buyer/)).toBeTruthy();
    await userEvent.type(
      within(dialog).getByLabelText('Bank Reference'),
      'OUT-1',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Pay' }));
    await waitFor(() =>
      expect(posted(sent, '/api/withdrawals/w1/pay')[0]?.body).toEqual({
        paymentReference: 'OUT-1',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: /Refuse/ }));
    dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Reason'),
      'Account closed',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Refuse' }),
    );
    await waitFor(() =>
      expect(posted(sent, '/api/withdrawals/w1/refuse')[0]?.body).toEqual({
        reason: 'Account closed',
      }),
    );
    // No "To Confirm" tab any more.
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'To Pay',
      'Confirmed',
      'Refused',
      'Taken Back',
    ]);
    await userEvent.click(screen.getByRole('tab', { name: 'Confirmed' }));
    expect(router.state.location.search).toEqual({ tab: 'confirmed' });
    await userEvent.click(screen.getByRole('tab', { name: 'To Pay' }));
    expect(router.state.location.search).toEqual({});
  });

  it('settles a payout as it is paid: one person, one step', async () => {
    await office(
      'accounts',
      <WithdrawalsQueue search={{ tab: 'confirmed' }} />,
      '/cash/withdrawals',
      {
        '/api/withdrawals': () =>
          paged([
            withdrawal({
              trader,
              status: 'confirmed',
              paymentReference: 'OUT-1',
              paidBy: other,
              paidAt: '2026-12-02T06:00:00Z',
              decidedBy: other,
              decidedAt: '2026-12-02T06:00:00Z',
              account: { ...withdrawal().account, districtName: null },
            }),
            // One left half-way before the single step: nothing more to do.
            withdrawal({
              id: 'w2',
              trader,
              status: 'paid',
              paymentReference: 'OUT-2',
              paidBy: me,
              paidAt: '2026-12-02T06:00:00Z',
              returnReason: 'Bounced once',
            }),
          ]),
      },
    );
    expect(await screen.findAllByText(/paid by/)).toHaveLength(2);
    // The payer settled it: no second name.
    expect(screen.queryByText(/confirmed by/)).toBeNull();
    expect(
      screen.getByText(/Sent back to be paid again: Bounced once/),
    ).toBeTruthy();
    for (const name of [/Confirm/, /Send Back/, /^Pay$/, /Refuse/]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('shows how each ended, and an empty or failed list', async () => {
    await office(
      'auditor',
      <WithdrawalsQueue search={{ tab: 'confirmed' }} />,
      '/cash/withdrawals',
      {
        '/api/withdrawals': () =>
          paged([
            withdrawal({
              trader,
              status: 'confirmed',
              paymentReference: 'OUT-9',
              paidBy: other,
              paidAt: '2026-12-02T06:00:00Z',
              decidedBy: me,
              decidedAt: '2026-12-02T07:00:00Z',
              returnReason: 'Earlier bounce',
            }),
            withdrawal({
              id: 'w2',
              trader,
              status: 'refused',
              decidedBy: other,
              decidedAt: '2026-12-02T07:00:00Z',
              refusalReason: 'Account closed',
            }),
          ]),
      },
    );
    expect(await screen.findByText(/confirmed by Me/)).toBeTruthy();
    expect(screen.getByText(/paid by Karim Accounts/)).toBeTruthy();
    expect(screen.getByText('OUT-9')).toBeTruthy();
    expect(screen.getByText(/refused by Karim Accounts/)).toBeTruthy();
    expect(screen.getByText(/Account closed/)).toBeTruthy();
    // A confirmed payout no longer shows an old return.
    expect(screen.queryByText(/Earlier bounce/)).toBeNull();
    cleanup();
    await office(
      'accounts',
      <WithdrawalsQueue search={{ tab: 'cancelled' }} />,
      '/cash/withdrawals',
      { '/api/withdrawals': () => paged([]) },
    );
    expect(await screen.findByText('No withdrawals taken back')).toBeTruthy();
    cleanup();
    await office(
      'accounts',
      <WithdrawalsQueue search={{ q: 'zz' }} />,
      '/cash/withdrawals',
      { '/api/withdrawals': () => paged([]) },
    );
    expect(await screen.findByText('Nothing matches')).toBeTruthy();
    cleanup();
    const failed = await office(
      'accounts',
      <WithdrawalsQueue search={{}} />,
      '/cash/withdrawals',
      {
        '/api/withdrawals': () => ({
          status: 500,
          body: { code: 'X', message: 'down' },
        }),
      },
    );
    expect(
      await screen.findByRole('button', { name: /Try Again/ }),
    ).toBeTruthy();
    await userEvent.type(screen.getByRole('searchbox'), 'Rahim');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(failed.router.state.location.search).toEqual({ q: 'Rahim' });
  });
});

describe('a pay-in’s or withdrawal’s own page', () => {
  it('goes back to the office queue, with its history, for Accounts', async () => {
    await office('super_admin', <PayInPage id="p1" />, '/cash/pay-ins/p1', {
      '/api/pay-ins/p1': () => ({ body: { data: payIn({ trader }) } }),
    });
    expect(
      (await screen.findByRole('link', { name: 'Pay-Ins' })).getAttribute(
        'href',
      ),
    ).toBe('/cash');
    // Its heading is not a link to itself.
    expect((await screen.findByText('Rahim Uddin')).closest('a')).toBeNull();
    expect(screen.getByRole('link', { name: /History/ })).toBeTruthy();
    cleanup();
    await office(
      'accounts',
      <WithdrawalPage id="w1" />,
      '/cash/withdrawals/w1',
      {
        '/api/withdrawals/w1': () => ({
          body: { data: withdrawal({ trader }) },
        }),
      },
    );
    expect(
      (await screen.findByRole('link', { name: 'Withdrawals' })).getAttribute(
        'href',
      ),
    ).toBe('/cash/withdrawals');
  });

  it('goes back to My Money for the trader, and says when it is not there', async () => {
    await office('buyer', <PayInPage id="p1" />, '/money/pay-ins/p1', {
      '/api/pay-ins/p1': () => ({ body: { data: payIn() } }),
    });
    expect(
      (await screen.findByRole('link', { name: 'Pay-Ins' })).getAttribute(
        'href',
      ),
    ).toBe('/money?tab=pay-ins');
    expect(screen.queryByRole('link', { name: /History/ })).toBeNull();
    cleanup();
    await office(
      'seller',
      <WithdrawalPage id="w1" />,
      '/money/withdrawals/w1',
      {
        '/api/withdrawals/w1': () => ({ body: { data: withdrawal() } }),
      },
    );
    expect(
      (await screen.findByRole('link', { name: 'Withdrawals' })).getAttribute(
        'href',
      ),
    ).toBe('/money?tab=withdrawals');
    expect(await screen.findByText(/Withdrawal of ৳.1,000/)).toBeTruthy();
    cleanup();
    await office('buyer', <PayInPage id="p9" />, '/money/pay-ins/p9');
    expect(
      await screen.findByRole('button', { name: /Try Again/ }),
    ).toBeTruthy();
    cleanup();
    await office('buyer', <WithdrawalPage id="w9" />, '/money/withdrawals/w9');
    expect(
      await screen.findByRole('button', { name: /Try Again/ }),
    ).toBeTruthy();
  });
});

describe('the reconciliation', () => {
  it('lists each count, newest first, found by day or note', async () => {
    const { router, sent } = await office(
      'auditor',
      <ReconciliationList search={{}} />,
      '/cash/reconciliation',
      {
        '/api/reconciliations': () =>
          paged([
            count(),
            count({
              id: 'r2',
              status: 'mismatch',
              bankTotal: '59999.50',
              difference: '-0.50',
            }),
          ]),
      },
    );
    expect(
      (
        await screen.findAllByRole('link', { name: '3 Dec 2026' })
      )[0]!.getAttribute('href'),
    ).toBe('/cash/reconciliation/r1');
    expect(screen.getAllByText('৳ 60,000')).toHaveLength(3);
    expect(screen.getByText('-৳ 0.50')).toBeTruthy();
    // Only Accounts counts.
    expect(screen.queryByRole('button', { name: /Record a Count/ })).toBeNull();
    await userEvent.type(screen.getByRole('searchbox'), '২০২৬-১২-০৩');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: '2026-12-03' });
    await userEvent.click(screen.getByRole('tab', { name: 'Mismatch' }));
    expect(router.state.location.search).toEqual({ tab: 'mismatch' });
    await userEvent.click(screen.getByRole('tab', { name: 'All' }));
    expect(router.state.location.search).toEqual({});
    expect(sent[0]!.url.searchParams.get('status')).toBeNull();
    cleanup();
    const filtered = await office(
      'admin',
      <ReconciliationList search={{ tab: 'mismatch', q: 'lunch' }} />,
      '/cash/reconciliation',
      { '/api/reconciliations': () => paged([]) },
    );
    expect(await screen.findByText('Nothing matches')).toBeTruthy();
    expect(filtered.sent[0]!.url.searchParams.get('status')).toBe('mismatch');
    cleanup();
    await office(
      'admin',
      <ReconciliationList search={{}} />,
      '/cash/reconciliation',
      {
        '/api/reconciliations': () => paged([]),
      },
    );
    expect(await screen.findByText('No counts yet')).toBeTruthy();
    cleanup();
    await office(
      'admin',
      <ReconciliationList search={{}} />,
      '/cash/reconciliation',
      {
        '/api/reconciliations': () => ({
          status: 500,
          body: { code: 'X', message: 'down' },
        }),
      },
    );
    expect(
      await screen.findByRole('button', { name: /Try Again/ }),
    ).toBeTruthy();
  });

  it('has Accounts count each balance account, then opens the result', async () => {
    const second = { ...balanceAccount, id: 'acc2', accountNumber: '777' };
    let status = 'mismatch';
    const { sent, router } = await office(
      'accounts',
      <ReconciliationList search={{}} />,
      '/cash/reconciliation',
      {
        '/api/reconciliations': () => paged([]),
        '/api/payment-accounts': () => ({
          body: { data: [balanceAccount, second] },
        }),
      },
      () => ({
        body: { data: count({ id: 'r9', status, difference: '-1.00' }) },
      }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Record a Count/ }),
    );
    const dialog = await screen.findByRole('dialog');
    const first = await within(dialog).findByLabelText(/2042112000000333/);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Compare With the Ledger' }),
    );
    expect(
      within(dialog).getAllByText(
        'Enter the balance in taka, e.g. 1250000.50.',
      ),
    ).toHaveLength(2);
    await userEvent.type(first, '59,999');
    await userEvent.type(within(dialog).getByLabelText(/777/), '0');
    await userEvent.type(
      within(dialog).getByLabelText('Note'),
      ' Before lunch ',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Compare With the Ledger' }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/cash/reconciliation/r9'),
    );
    expect(posted(sent, '/api/reconciliations')[0]!.body).toEqual({
      balances: [
        { paymentAccountId: 'acc1', balance: '59999' },
        { paymentAccountId: 'acc2', balance: '0' },
      ],
      note: 'Before lunch',
    });
    expect(toasts.toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/differ by -৳.1; admins have been told/),
    );
    cleanup();
    status = 'matched';
    const again = await office(
      'accounts',
      <ReconciliationList search={{}} />,
      '/cash/reconciliation',
      {
        '/api/reconciliations': () => paged([]),
        '/api/payment-accounts': () => ({ body: { data: [balanceAccount] } }),
      },
      () => ({ body: { data: count({ id: 'r9' }) } }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Record a Count/ }),
    );
    const d2 = await screen.findByRole('dialog');
    await userEvent.type(
      await within(d2).findByLabelText(/2042112000000333/),
      '60000',
    );
    await userEvent.click(
      within(d2).getByRole('button', { name: 'Compare With the Ledger' }),
    );
    await waitFor(() =>
      expect(toasts.toast.success).toHaveBeenCalledWith(
        'The bank matches the ledger.',
      ),
    );
    expect(posted(again.sent, '/api/reconciliations')[0]!.body).toEqual({
      balances: [{ paymentAccountId: 'acc1', balance: '60000' }],
    });
  });

  it('cannot count with no balance account, and shows a refusal', async () => {
    await office(
      'accounts',
      <ReconciliationList search={{}} />,
      '/cash/reconciliation',
      {
        '/api/reconciliations': () => paged([]),
        '/api/payment-accounts': () => ({ body: { data: [] } }),
      },
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Record a Count/ }),
    );
    const dialog = await screen.findByRole('dialog');
    const compare = within(dialog).getByRole('button', {
      name: 'Compare With the Ledger',
    });
    expect(compare.hasAttribute('disabled')).toBe(true);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    cleanup();
    await office(
      'accounts',
      <ReconciliationList search={{}} />,
      '/cash/reconciliation',
      {
        '/api/reconciliations': () => paged([]),
        '/api/payment-accounts': () => ({ body: { data: [balanceAccount] } }),
      },
      () => ({
        status: 422,
        body: {
          statusCode: 422,
          code: 'RECONCILIATION_ACCOUNTS_MISMATCH',
          message: 'x',
          details: { missing: [], unknown: [] },
        },
      }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Record a Count/ }),
    );
    const d2 = await screen.findByRole('dialog');
    await userEvent.type(
      await within(d2).findByLabelText(/2042112000000333/),
      '1',
    );
    await userEvent.click(
      within(d2).getByRole('button', { name: 'Compare With the Ledger' }),
    );
    expect((await within(d2).findByRole('alert')).textContent).toBe(
      'Give one balance for each balance account in use, and only those.',
    );
  });

  it('shows one count: each account, and how the ledger’s figure is made up', async () => {
    await office(
      'auditor',
      <ReconciliationPage id="r1" />,
      '/cash/reconciliation/r1',
      {
        '/api/reconciliations/r1': () => ({
          body: {
            data: count({
              status: 'mismatch',
              bankTotal: '59000.00',
              unconfirmedPayouts: '500.00',
              difference: '-500.00',
            }),
          },
        }),
      },
    );
    expect(await screen.findByText('Count of 3 Dec 2026')).toBeTruthy();
    expect(screen.getByText('Mismatch')).toBeTruthy();
    expect(screen.getByText('৳ 40,000')).toBeTruthy();
    expect(screen.getByText('+ ৳ 20,000')).toBeTruthy();
    expect(screen.getByText('− ৳ 500')).toBeTruthy();
    expect(screen.getByText('= ৳ 59,500')).toBeTruthy();
    expect(screen.getByText('-৳ 500')).toBeTruthy();
    expect(screen.getByText('Morning count')).toBeTruthy();
    // Back to the list (the section's page tabs link there too).
    for (const link of screen.getAllByRole('link', { name: 'Reconciliation' }))
      expect(link.getAttribute('href')).toBe('/cash/reconciliation');
    cleanup();
    await office(
      'auditor',
      <ReconciliationPage id="r1" />,
      '/cash/reconciliation/r1',
      {
        '/api/reconciliations/r1': () => ({
          body: { data: count({ note: null }) },
        }),
      },
    );
    expect(await screen.findByText('Matched')).toBeTruthy();
    cleanup();
    await office(
      'auditor',
      <ReconciliationPage id="r9" />,
      '/cash/reconciliation/r9',
    );
    expect(
      await screen.findByRole('button', { name: /Try Again/ }),
    ).toBeTruthy();
  });
});

describe('cash helpers', () => {
  it('reads the address and works out what the bank should hold', () => {
    expect(parseCashSearch({ page: '2', q: ' 5000 ', tab: 'pay-ins' })).toEqual(
      {
        page: 2,
        q: '5000',
        tab: 'pay-ins',
      },
    );
    expect(parseCashSearch({ page: '1', q: 3, tab: 'Bad Tab!' })).toEqual({});
    expect(tabOf(['a', 'b'] as const, 'b')).toBe('b');
    expect(tabOf(['a', 'b'] as const, 'zz')).toBe('a');
    expect(
      expectedOf(
        count({
          ledgerTotal: '100.00',
          pendingPayIns: '0.50',
          unconfirmedPayouts: '20.25',
        }) as never,
      ),
    ).toBe('80.25');
    const verified = { status: 'verified' as const, language: 'en' as const };
    const accounts = { id: 'a', role: 'accounts' as const, ...verified };
    const buyer = { id: 'b', role: 'buyer' as const, ...verified };
    expect(payInPath(accounts, 'x')).toBe('/cash/pay-ins/x');
    expect(payInPath(buyer, 'x')).toBe('/money/pay-ins/x');
    expect(withdrawalPath(accounts, 'x')).toBe('/cash/withdrawals/x');
    expect(withdrawalPath(buyer, 'x')).toBe('/money/withdrawals/x');
  });
});
