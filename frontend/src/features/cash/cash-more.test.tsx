// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cashApi } from '@/api/generated/cash';
import type { Role } from '@/app/navigation';
import { balanceAccount, payIn, withdrawal } from '@/test/cash-fixtures';
import {
  fakeServer,
  recordForms,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import { store } from '@/store/store';
import './api';
import { MoneyPage } from './money-page';
import { PayInsQueue, WithdrawalsQueue } from './office-queues';
import { ReconciliationList, ReconciliationPage } from './reconciliation-pages';
import { PayInPage, WithdrawalPage } from './record-pages';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const count = {
  id: 'r1',
  day: '2026-12-03',
  bankTotal: '60000.00',
  ledgerTotal: '40000.00',
  pendingPayIns: '20000.00',
  unconfirmedPayouts: '0.00',
  difference: '0.00',
  status: 'matched',
  note: 'Morning count',
  recordedBy: { id: 'o1', fullName: 'Karim Accounts' },
  recordedAt: '2026-12-03T04:00:00Z',
  lines: [{ paymentAccount: balanceAccount, balance: '60000.00' }],
};

const entry = {
  kind: 'pay-in',
  at: '2026-12-02T06:00:00Z',
  recordType: 'pay-in',
  recordId: 'p1',
  amount: '5000.00',
  available: '5000.00',
  locked: '0.00',
  availableAfter: '5000.00',
  lockedAfter: '0.00',
  txHash: '0xabc',
};

/** A page of a list that has a second page. */
const firstOfTwo = (row: unknown) => ({
  body: { data: [row], meta: { page: 1, limit: 20, total: 21, totalPages: 2 } },
});

/** What every page asks besides its own list. */
const around: Record<string, () => Reply> = {
  '/api/me/balance': () => ({
    body: { data: { available: '4000.00', locked: '0.00', awaiting: '0.00' } },
  }),
  '/api/me/bank-account': () => ({
    body: { data: { verified: null, pending: null } },
  }),
  '/api/payment-accounts': () => ({ body: { data: [balanceAccount] } }),
  '/api/payment-accounts/all': () => ({ body: { data: [balanceAccount] } }),
};

async function show(
  role: Role,
  page: ReactNode,
  path: string,
  answers: Record<string, () => Reply>,
) {
  await signedInAs(role);
  const sent = fakeServer((s: Sent) =>
    s.method === 'GET'
      ? (answers[s.url.pathname] ?? around[s.url.pathname])?.()
      : { body: { data: {} } },
  );
  const view = await renderPage(page, path);
  return { sent, ...view };
}

/** Fails the first time, then answers. */
const failsOnce = (then: () => Reply) => {
  let failed = false;
  return () => {
    if (failed) return then();
    failed = true;
    return { status: 500, body: { code: 'INTERNAL', message: 'down' } };
  };
};

describe('every cash page tries again after a failed load', () => {
  const cases: Array<[string, Role, () => ReactNode, string, string, Reply]> = [
    [
      'the pay-ins queue',
      'accounts',
      () => <PayInsQueue search={{}} />,
      '/cash',
      '/api/pay-ins',
      firstOfTwo(payIn()),
    ],
    [
      'the withdrawals queue',
      'accounts',
      () => <WithdrawalsQueue search={{}} />,
      '/cash/withdrawals',
      '/api/withdrawals',
      firstOfTwo(withdrawal()),
    ],
    [
      'the reconciliation list',
      'auditor',
      () => <ReconciliationList search={{}} />,
      '/cash/reconciliation',
      '/api/reconciliations',
      firstOfTwo(count),
    ],
    [
      'one count',
      'auditor',
      () => <ReconciliationPage id="r1" />,
      '/cash/reconciliation/r1',
      '/api/reconciliations/r1',
      { body: { data: count } },
    ],
    [
      'one pay-in',
      'buyer',
      () => <PayInPage id="p1" />,
      '/money/pay-ins/p1',
      '/api/pay-ins/p1',
      { body: { data: payIn() } },
    ],
    [
      'one withdrawal',
      'buyer',
      () => <WithdrawalPage id="w1" />,
      '/money/withdrawals/w1',
      '/api/withdrawals/w1',
      { body: { data: withdrawal() } },
    ],
    [
      'my statement',
      'buyer',
      () => <MoneyPage search={{}} />,
      '/money',
      '/api/me/statement',
      firstOfTwo(entry),
    ],
    [
      'my pay-ins',
      'seller',
      () => <MoneyPage search={{ tab: 'pay-ins' }} />,
      '/money',
      '/api/pay-ins',
      firstOfTwo(payIn()),
    ],
    [
      'my withdrawals',
      'seller',
      () => <MoneyPage search={{ tab: 'withdrawals' }} />,
      '/money',
      '/api/withdrawals',
      firstOfTwo(withdrawal()),
    ],
  ];

  it.each(cases)('%s', async (_name, role, page, path, api, answer) => {
    const { sent } = await show(role, page(), path, {
      [api]: failsOnce(() => answer),
    });
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Try Again/ })).toBeNull(),
    );
    expect(sent.filter((s) => s.url.pathname === api)).toHaveLength(2);
  });
});

describe('the cash lists move between pages', () => {
  const cases: Array<[string, Role, () => ReactNode, string, string, unknown]> =
    [
      [
        'the pay-ins queue',
        'accounts',
        () => <PayInsQueue search={{ tab: 'recorded' }} />,
        '/cash',
        '/api/pay-ins',
        payIn(),
      ],
      [
        'the withdrawals queue',
        'accounts',
        () => <WithdrawalsQueue search={{}} />,
        '/cash/withdrawals',
        '/api/withdrawals',
        withdrawal(),
      ],
      [
        'the reconciliation list',
        'auditor',
        () => <ReconciliationList search={{ tab: 'mismatch' }} />,
        '/cash/reconciliation',
        '/api/reconciliations',
        count,
      ],
      [
        'my statement',
        'buyer',
        () => <MoneyPage search={{}} />,
        '/money',
        '/api/me/statement',
        entry,
      ],
    ];

  it.each(cases)('%s', async (_name, role, page, path, api, row) => {
    const { router } = await show(role, page(), path, {
      [api]: () => firstOfTwo(row),
    });
    await userEvent.click(await screen.findByRole('button', { name: /Next/ }));
    expect(router.state.location.search).toMatchObject({ page: 2 });
  });
});

describe('cash dialogs close with Escape, sending nothing', () => {
  it('a step on a pay-in', async () => {
    const { sent } = await show(
      'accounts',
      <PayInsQueue search={{}} />,
      '/cash',
      {
        '/api/pay-ins': () => firstOfTwo(payIn()),
      },
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Record/ }),
    );
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.some((s) => s.method === 'POST')).toBe(false);
  });

  it('choosing the account to pay into', async () => {
    const { sent } = await show('buyer', <MoneyPage search={{}} />, '/money', {
      '/api/me/statement': () => firstOfTwo(entry),
    });
    await userEvent.click(
      await screen.findByRole('button', { name: /Pay In/ }),
    );
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.some((s) => s.method === 'POST')).toBe(false);
  });

  it('a count of the balance accounts', async () => {
    const { sent } = await show(
      'accounts',
      <ReconciliationList search={{}} />,
      '/cash/reconciliation',
      { '/api/reconciliations': () => firstOfTwo(count) },
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Record a Count/ }),
    );
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.some((s) => s.method === 'POST')).toBe(false);
  });
});

describe('sending a pay-in', () => {
  it('names the branch paid from, the reference and a note when given', async () => {
    const forms = recordForms();
    await signedInAs('buyer');
    fakeServer(() => ({ status: 201, body: { data: payIn() } }));
    await store.dispatch(
      cashApi.endpoints.cashSubmitPayIn.initiate({
        body: {
          paymentAccountId: 'acc1',
          amount: '2500',
          transferredOn: '2026-12-03',
          method: 'bank_deposit',
          routingNumber: '200010074',
          reference: 'DEP-1',
          note: 'From the Bagerhat branch',
          files: [new File(['%PDF-1.4'], 'slip.pdf')],
        },
      }),
    );
    expect(Object.fromEntries(forms.at(-1)!)).toMatchObject({
      routingNumber: '200010074',
      reference: 'DEP-1',
      note: 'From the Bagerhat branch',
      files: 'slip.pdf',
    });
  });
});
