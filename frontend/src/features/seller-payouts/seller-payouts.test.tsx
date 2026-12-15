// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { useSearch } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReceiptDetailDto } from '@/api/generated/warehouse';
import type { Role } from '@/app/navigation';
import { ExpectedCard } from '@/features/warehouse/expected-card';
import { applyLanguage } from '@/i18n';
import {
  fakeServer,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import { SellerPayoutsPage } from './seller-payouts-page';

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await applyLanguage('en');
});

const ACCOUNT = {
  id: 'b1',
  holderName: 'Karim Mia',
  bankName: 'SONALI BANK LTD.',
  branchName: 'BOGRA BAZAR',
  accountNumber: '1234567890123',
  routingNumber: '200100405',
};

const payout = (over: object = {}) => ({
  tradeId: 21,
  product: { code: 'MAIZE-BOG', name: 'Maize, Bogura', nameBn: 'ভুট্টা' },
  quantity: 1000,
  seller: { id: 'u-seller', fullName: 'Karim Mia' },
  realizedAt: '2026-12-10T06:00:00Z',
  realized: '30000.00',
  commissionBps: 100,
  commission: '300.00',
  costs: [
    {
      id: 'c1',
      description: 'Transport to the warehouse',
      amount: '500.00',
      addedBy: { id: 'acc', fullName: 'Accounts Afsana' },
      addedAt: '2026-12-11T06:00:00Z',
    },
  ],
  costsTotal: '500.00',
  finalPayable: '29200.00',
  status: 'to_pay',
  bankAccount: ACCOUNT,
  paidOutAt: null,
  paidOutBy: null,
  reference: null,
  ...over,
});

const paged = (data: unknown[], totalPages = 1) => ({
  body: {
    data,
    meta: { page: 1, limit: 20, total: data.length, totalPages },
  },
});

const COMMISSION = { body: { data: { percent: '1.00', basisPoints: 100 } } };

/** The page fed the address's search, as its route does. */
function Live() {
  return <SellerPayoutsPage search={useSearch({ strict: false })} />;
}

async function serve(
  role: Role,
  list: (s: Sent) => Reply,
  write: (s: Sent) => Reply = () => ({ body: { data: payout() } }),
) {
  await signedInAs(role);
  return fakeServer((s) =>
    s.method === 'GET'
      ? s.url.pathname === '/api/payouts'
        ? list(s)
        : s.url.pathname === '/api/payouts/commission'
          ? COMMISSION
          : undefined
      : write(s),
  );
}

describe('seller payouts', () => {
  it('lists sellers to pay with each trade’s figures, by tab and seller', async () => {
    const asked: URLSearchParams[] = [];
    await serve('accounts', (s) => {
      asked.push(s.url.searchParams);
      return paged([payout()], 2);
    });
    const { router } = await renderPage(<Live />, '/payments/seller-payouts');
    expect(await screen.findByText('Karim Mia')).toBeTruthy();
    expect(
      screen.getByRole('link', {
        name: 'Trade #21: 1,000 kg of Maize, Bogura',
      }),
    ).toBeTruthy();
    expect(screen.getByText('Commission (1.00%)')).toBeTruthy();
    expect(screen.getByText(/29,200/)).toBeTruthy();
    expect(screen.getByText('Transport to the warehouse')).toBeTruthy();
    expect(screen.getByText(/added by Accounts Afsana/)).toBeTruthy();
    expect(
      screen.getByText(
        'To be paid into Karim Mia’s account 1234567890123, SONALI BANK LTD., BOGRA BAZAR',
      ),
    ).toBeTruthy();
    // The rate, which only the super admin changes.
    expect(screen.getByText('1.00%')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Change Rate/ })).toBeNull();
    expect(asked[0]!.get('tab')).toBe('to-pay');
    await userEvent.click(screen.getByRole('tab', { name: 'Paid' }));
    expect(router.state.location.search).toEqual({ tab: 'paid' });
    await waitFor(() =>
      expect(asked.some((q) => q.get('tab') === 'paid')).toBe(true),
    );
    await userEvent.click(screen.getByRole('tab', { name: 'To Pay' }));
    expect(router.state.location.search).toEqual({});
    await userEvent.type(
      screen.getByPlaceholderText('Seller’s mobile number, NID or name'),
      'Karim',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    await waitFor(() =>
      expect(asked.some((q) => q.get('q') === 'Karim')).toBe(true),
    );
    await userEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(router.state.location.search).toMatchObject({ page: 2 });
  });

  it('lets Accounts pay the seller with the transfer’s reference', async () => {
    let sent: Sent | undefined;
    await serve(
      'accounts',
      () => paged([payout()]),
      (s) => {
        sent = s;
        return { body: { data: payout({ status: 'paid' }) } };
      },
    );
    await renderPage(<Live />, '/payments/seller-payouts');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Pay Seller' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/Transfer ৳\s?29,200 to Karim Mia’s account/),
    ).toBeTruthy();
    await userEvent.type(
      within(dialog).getByLabelText('Bank Reference'),
      'OUT-7',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Pay Seller' }),
    );
    await waitFor(() => expect(sent).toBeDefined());
    expect(sent!.url.pathname).toBe('/api/trades/21/payout');
    expect(sent!.body).toEqual({ paymentReference: 'OUT-7' });
  });

  it('lets Accounts add an Other Cost and take one off', async () => {
    const sent: Sent[] = [];
    await serve(
      'accounts',
      () => paged([payout()]),
      (s) => {
        sent.push(s);
        return { body: { data: payout() } };
      },
    );
    await renderPage(<Live />, '/payments/seller-payouts');
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Remove the cost “Transport to the warehouse”',
      }),
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.method).toBe('DELETE');
    expect(sent[0]!.url.pathname).toBe('/api/trades/21/costs/c1');
    await userEvent.click(
      screen.getByRole('button', { name: 'Add Other Cost' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/less than ৳\s?29,200/)).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText('Amount'), '250');
    await userEvent.type(
      within(dialog).getByLabelText('What It Was For'),
      'Bags replaced',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Add Other Cost' }),
    );
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.url.pathname).toBe('/api/trades/21/costs');
    expect(sent[1]!.body).toEqual({
      description: 'Bags replaced',
      amount: '250',
    });
  });

  it('holds the payout while the seller has no verified bank account', async () => {
    await serve('accounts', () =>
      paged([payout({ bankAccount: null, costs: [] })]),
    );
    await renderPage(<Live />, '/payments/seller-payouts');
    expect(
      await screen.findByText(/no verified bank account yet/),
    ).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Pay Seller' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('shows payouts made, read-only for an auditor', async () => {
    await serve('auditor', () =>
      paged([
        payout({
          status: 'paid',
          paidOutAt: '2026-12-12T06:00:00Z',
          paidOutBy: { id: 'acc', fullName: 'Accounts Afsana' },
          reference: 'OUT-7',
        }),
        payout({
          tradeId: 22,
          status: 'paid',
          paidOutAt: '2026-12-12T06:00:00Z',
          bankAccount: null,
        }),
      ]),
    );
    await renderPage(<Live />, '/payments/seller-payouts');
    expect(await screen.findByText(/^Paid by Accounts Afsana/)).toBeTruthy();
    expect(screen.getByText('OUT-7')).toBeTruthy();
    expect(screen.getByText(/^Paid into Karim Mia’s account/)).toBeTruthy();
    expect(screen.getAllByText(/^Paid \d/)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Pay Seller' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: /Remove the cost/ }),
    ).toBeNull();
  });

  it('lets the super admin change the commission rate, up to 10%', async () => {
    let sent: Sent | undefined;
    await serve(
      'super_admin',
      () => paged([]),
      (s) => {
        sent = s;
        return { body: { data: { percent: '2.50', basisPoints: 250 } } };
      },
    );
    await renderPage(<Live />, '/payments/seller-payouts');
    await userEvent.click(
      await screen.findByRole('button', { name: /Change Rate/ }),
    );
    const dialog = await screen.findByRole('dialog');
    const rate = within(dialog).getByLabelText<HTMLInputElement>('Rate (%)');
    expect(rate.value).toBe('1.00');
    await userEvent.clear(rate);
    await userEvent.type(rate, '12');
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Change Rate/ }),
    );
    expect(sent).toBeUndefined();
    await userEvent.clear(rate);
    await userEvent.type(rate, '2.5');
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Change Rate/ }),
    );
    await waitFor(() => expect(sent).toBeDefined());
    expect(sent!.method).toBe('PUT');
    expect(sent!.url.pathname).toBe('/api/payouts/commission');
    expect(sent!.body).toEqual({ percent: '2.5' });
  });

  it('says when a tab or a search finds none, and tries again after a failure', async () => {
    let answer: Reply = {
      status: 500,
      body: { statusCode: 500, message: 'boom', code: 'INTERNAL_ERROR' },
    };
    await serve('accounts', () => answer);
    await renderPage(<Live />, '/payments/seller-payouts');
    const retry = await screen.findByRole('button', { name: /Try Again/ });
    answer = paged([]);
    await userEvent.click(retry);
    expect(
      await screen.findByText('No sellers waiting to be paid'),
    ).toBeTruthy();
    cleanup();
    await renderPage(
      <SellerPayoutsPage search={{ q: 'nobody' }} />,
      '/payments/seller-payouts?q=nobody',
    );
    expect(await screen.findByText('No payouts match the search')).toBeTruthy();
  });

  it('reads in Bengali', async () => {
    await serve('accounts', () => paged([payout()]));
    await applyLanguage('bn');
    await renderPage(<Live />, '/payments/seller-payouts');
    expect(
      await screen.findByRole('heading', { name: 'বিক্রেতাকে পরিশোধ' }),
    ).toBeTruthy();
    expect(await screen.findByText('কমিশন (১.০০%)')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'লেনদেন #২১: ১,০০০ কেজি ভুট্টা' }),
    ).toBeTruthy();
  });
});

describe('expected payable', () => {
  const receipt = (over: object = {}) =>
    ({
      status: 'issued',
      expected: {
        payable: '30000.00',
        basis: 'average',
        commissionBps: 100,
        commission: '300.00',
        afterCommission: '29700.00',
        at: '2026-12-10T06:00:00Z',
      },
      ...over,
    }) as unknown as ReceiptDetailDto;

  it('shows what For Sale crop is expected to fetch, with the commission off', async () => {
    await signedInAs('seller');
    await renderPage(<ExpectedCard receipt={receipt()} />, '/');
    expect(
      await screen.findByText(/average price of trades paid in the 7 days/),
    ).toBeTruthy();
    expect(screen.getByText('After Commission')).toBeTruthy();
    expect(screen.getByText(/29,700/)).toBeTruthy();
  });

  it('shows nothing when none was worked out, or the crop is gone', async () => {
    await signedInAs('seller');
    await renderPage(
      <>
        <ExpectedCard receipt={receipt({ expected: null })} />
        <ExpectedCard receipt={receipt({ status: 'collected' })} />
      </>,
      '/',
    );
    await waitFor(() =>
      expect(screen.queryByText('Expected Payable')).toBeNull(),
    );
  });
});
