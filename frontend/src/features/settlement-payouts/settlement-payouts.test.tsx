// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { useSearch } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/app/navigation';
import {
  fakeServer,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import { SettlementPayoutsPage } from './settlement-payouts-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ACCOUNT = {
  id: 'b1',
  holderName: 'Karim Mia',
  bankName: 'SONALI BANK LTD.',
  branchName: 'BOGRA BAZAR',
  accountNumber: '1234567890123',
  routingNumber: '200100405',
};

/** 400 kg at 30 a kg: 12,000, less 120 commission and the 10,000 loan; 1,880 over, 80 of costs. */
const payout = (over: object = {}) => ({
  settlementId: 'set-1',
  receipt: {
    id: `0x${'ab'.repeat(32)}`,
    product: { code: 'MAIZE-BOG', name: 'Maize, Bogura', nameBn: 'ভুট্টা' },
    kg: 1000,
    unitKg: 100,
    site: 'Bogura Central',
  },
  seller: { id: 'u-seller', fullName: 'Karim Mia' },
  settledAt: '2026-12-16T06:00:00Z',
  quantityTaken: 400,
  pricePerKg: '30.00',
  worth: '12000.00',
  commissionBps: 100,
  commission: '120.00',
  amountOwed: '10000.00',
  extra: '1880.00',
  costs: [
    {
      id: 'c1',
      description: 'Bank charge',
      amount: '80.00',
      addedBy: { id: 'acc', fullName: 'Accounts Afsana' },
      addedAt: '2026-12-16T07:00:00Z',
    },
  ],
  costsTotal: '80.00',
  finalPayable: '1800.00',
  status: 'to_pay',
  bankAccount: ACCOUNT,
  paidOutAt: null,
  paidOutBy: null,
  reference: null,
  ...over,
});

const paged = (data: unknown[], totalPages = 1) => ({
  body: { data, meta: { page: 1, limit: 20, total: data.length, totalPages } },
});

/** The page fed the address's search, as its route does. */
function Live() {
  return <SettlementPayoutsPage search={useSearch({ strict: false })} />;
}

async function serve(
  role: Role,
  list: (s: Sent) => Reply,
  write: (s: Sent) => Reply = () => ({ body: { data: payout() } }),
) {
  await signedInAs(role);
  return fakeServer((s) =>
    s.method === 'GET'
      ? s.url.pathname === '/api/settlement-payouts'
        ? list(s)
        : undefined
      : write(s),
  );
}

describe('settlement payouts', () => {
  it('lists sellers to pay with each settlement’s figures, by tab and seller', async () => {
    const asked: URLSearchParams[] = [];
    await serve('accounts', (s) => {
      asked.push(s.url.searchParams);
      return paged([payout()], 2);
    });
    const { router } = await renderPage(
      <Live />,
      '/payments/settlement-payouts',
    );
    expect(await screen.findByText('Karim Mia')).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: /^400 kg of Maize, Bogura at ৳\s?30 a kg$/ })
        .getAttribute('href'),
    ).toBe('/loans/settlements/set-1');
    expect(screen.getByText('Commission (1.00%)')).toBeTruthy();
    expect(screen.getByText('Loan Paid')).toBeTruthy();
    expect(screen.getByText(/1,800/)).toBeTruthy();
    expect(screen.getByText('Bank charge')).toBeTruthy();
    expect(asked[0]!.get('tab')).toBe('to-pay');
    await userEvent.click(screen.getByRole('tab', { name: 'Paid' }));
    expect(router.state.location.search).toEqual({ tab: 'paid' });
    await userEvent.click(screen.getByRole('tab', { name: 'To Pay' }));
    expect(router.state.location.search).toEqual({});
    await userEvent.type(screen.getByRole('searchbox'), 'karim');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: 'karim' });
    await userEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(router.state.location.search).toEqual({ q: 'karim', page: 2 });
  });

  it('lets Accounts add and take off Other Costs, then pay with a reference', async () => {
    const sent = await serve('accounts', () => paged([payout()]));
    await renderPage(<Live />, '/payments/settlement-payouts');
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Remove the cost “Bank charge”',
      }),
    );
    await waitFor(() =>
      expect(
        sent.some(
          (s) =>
            s.method === 'DELETE' &&
            s.url.pathname === '/api/settlement-payouts/set-1/costs/c1',
        ),
      ).toBe(true),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Add Other Cost' }),
    );
    let dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Amount/), '50');
    await userEvent.type(
      within(dialog).getByLabelText('What It Was For'),
      'Transfer fee',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Add Other Cost' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      sent.find((s) => s.url.pathname === '/api/settlement-payouts/set-1/costs')
        ?.body,
    ).toEqual({ description: 'Transfer fee', amount: '50' });
    await userEvent.click(screen.getByRole('button', { name: 'Pay Seller' }));
    dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Bank Reference'),
      'TRX-9',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Pay Seller' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      sent.find((s) => s.url.pathname === '/api/settlement-payouts/set-1/pay')
        ?.body,
    ).toEqual({ paymentReference: 'TRX-9' });
  });

  it('shows the paid with who paid and the reference, and waits for a bank account', async () => {
    await serve('auditor', () =>
      paged([
        payout({
          status: 'paid',
          costs: [],
          paidOutAt: '2026-12-17T06:00:00Z',
          paidOutBy: { id: 'acc', fullName: 'Accounts Afsana' },
          reference: 'TRX-9',
        }),
        payout({
          settlementId: 'set-2',
          status: 'paid',
          costs: [],
          paidOutAt: '2026-12-17T06:00:00Z',
        }),
        payout({ settlementId: 'set-3', bankAccount: null }),
      ]),
    );
    await renderPage(<Live />, '/payments/settlement-payouts?tab=paid');
    expect(
      (await screen.findAllByText(/Accounts Afsana/)).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('TRX-9')).toBeTruthy();
    expect(screen.getAllByText('Paid').length).toBeGreaterThan(1);
    // An auditor only looks.
    expect(screen.queryByRole('button', { name: 'Pay Seller' })).toBeNull();
  });

  it('says when no one waits or matches, and when the list fails', async () => {
    await serve('accounts', () => paged([]));
    await renderPage(<Live />, '/payments/settlement-payouts');
    expect(
      await screen.findByText('No sellers waiting to be paid for a settlement'),
    ).toBeTruthy();
    cleanup();
    await serve('accounts', () => paged([]));
    await renderPage(<Live />, '/payments/settlement-payouts?q=nobody');
    expect(await screen.findByText(/No .*match/)).toBeTruthy();
    cleanup();
    let fail = true;
    await serve('accounts', () =>
      fail
        ? {
            status: 500,
            body: { statusCode: 500, code: 'INTERNAL', message: 'x' },
          }
        : paged([]),
    );
    await renderPage(<Live />, '/payments/settlement-payouts');
    const retry = await screen.findByRole('button', { name: /Try Again/i });
    fail = false;
    await userEvent.click(retry);
    expect(
      await screen.findByText('No sellers waiting to be paid for a settlement'),
    ).toBeTruthy();
  });
});
