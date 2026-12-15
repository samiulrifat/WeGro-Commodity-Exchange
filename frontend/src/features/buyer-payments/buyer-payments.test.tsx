// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { useSearch } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/app/navigation';
import { applyLanguage } from '@/i18n';
import {
  fakeServer,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import { BuyerPaymentsPage } from './buyer-payments-page';

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await applyLanguage('en');
});

const proof = (over: object = {}) => ({
  id: 'p1',
  tradeId: 17,
  product: { code: 'MAIZE-BOG', name: 'Maize, Bogura', nameBn: 'ভুট্টা' },
  quantity: 600,
  buyer: { id: 'u-buyer', fullName: 'Rahim Uddin' },
  paymentAccount: {
    id: 'a1',
    bankName: 'SONALI BANK LTD.',
    accountNumber: '0123456789',
  },
  amount: '8850.00',
  tradeTotal: '17700.00',
  tradeStatus: 'awaiting_payment',
  transferredOn: '2026-12-03',
  method: 'bank_deposit',
  bankName: 'SONALI BANK LTD.',
  branchName: 'BOGRA BAZAR',
  districtName: 'BOGRA',
  routingNumber: '200100405',
  reference: 'DEP-1',
  note: null,
  files: [
    {
      id: 'f1',
      url: '/api/trade-proofs/files/f1',
      mimeType: 'image/png',
      sizeBytes: 3,
    },
  ],
  status: 'pending',
  submittedAt: '2026-12-03T08:00:00Z',
  decided: {},
  refund: 'none',
  ...over,
});

const paged = (data: unknown[], totalPages = 1) => ({
  body: {
    data,
    meta: { page: 1, limit: 20, total: data.length, totalPages },
  },
});

/** The page fed the address's search, as its route does. */
function Live() {
  return <BuyerPaymentsPage search={useSearch({ strict: false })} />;
}

async function serve(
  role: Role,
  list: (s: Sent) => Reply,
  write: (s: Sent) => Reply = () => ({ body: { data: proof() } }),
) {
  await signedInAs(role);
  return fakeServer((s) =>
    s.method === 'GET'
      ? s.url.pathname === '/api/trade-proofs'
        ? list(s)
        : undefined
      : write(s),
  );
}

describe('buyer payments', () => {
  it('lists proofs under review by buyer and trade, and picks by tab and buyer', async () => {
    const asked: URLSearchParams[] = [];
    await serve('accounts', (s) => {
      asked.push(s.url.searchParams);
      return paged([proof()], 2);
    });
    const { router } = await renderPage(<Live />, '/payments/buyer-payments');
    expect(await screen.findByText('Rahim Uddin')).toBeTruthy();
    expect(
      screen.getByRole('link', {
        name: /^Trade #17: 600 kg of Maize, Bogura, ৳\s?17,700/,
      }),
    ).toBeTruthy();
    expect(
      screen.getByText('SONALI BANK LTD., BOGRA BAZAR, BOGRA'),
    ).toBeTruthy();
    expect(screen.getByText('DEP-1')).toBeTruthy();
    expect(screen.getByRole('button', { name: /File 1/ })).toBeTruthy();
    expect(asked[0]!.get('status')).toBe('pending');
    await userEvent.click(screen.getByRole('tab', { name: 'Refund Due' }));
    expect(router.state.location.search).toEqual({ tab: 'refund-due' });
    await waitFor(() =>
      expect(asked.some((q) => q.get('refund') === 'due')).toBe(true),
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Refunded' }));
    await waitFor(() =>
      expect(asked.some((q) => q.get('refund') === 'refunded')).toBe(true),
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Rejected' }));
    await waitFor(() =>
      expect(asked.some((q) => q.get('status') === 'rejected')).toBe(true),
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Under Review' }));
    expect(router.state.location.search).toEqual({});
    await userEvent.type(
      screen.getByPlaceholderText('Buyer’s mobile number, NID or name'),
      'Rahim',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    await waitFor(() =>
      expect(asked.some((q) => q.get('q') === 'Rahim')).toBe(true),
    );
    await userEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(router.state.location.search).toMatchObject({ page: 2 });
  });

  it('lets Accounts accept a proof with the statement’s reference', async () => {
    let sent: Sent | undefined;
    await serve(
      'accounts',
      () => paged([proof()]),
      (s) => {
        sent = s;
        return { body: { data: proof({ status: 'accepted' }) } };
      },
    );
    await renderPage(<Live />, '/payments/buyer-payments');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Accept' }),
    );
    const dialog = await screen.findByRole('dialog');
    const ref =
      within(dialog).getByLabelText<HTMLInputElement>('Bank Reference');
    // The buyer's own reference to start from.
    expect(ref.value).toBe('DEP-1');
    await userEvent.clear(ref);
    await userEvent.type(ref, 'STMT-9');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Accept' }),
    );
    await waitFor(() => expect(sent).toBeDefined());
    expect(sent!.url.pathname).toBe('/api/trade-proofs/p1/accept');
    expect(sent!.body).toEqual({ paymentReference: 'STMT-9' });
  });

  it('lets Accounts reject a proof with a reason', async () => {
    let sent: Sent | undefined;
    await serve(
      'accounts',
      () => paged([proof({ reference: null })]),
      (s) => {
        sent = s;
        return { body: { data: proof({ status: 'rejected' }) } };
      },
    );
    await renderPage(<Live />, '/payments/buyer-payments');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Reject' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Reason'),
      'Not on the statement',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Reject/ }),
    );
    await waitFor(() => expect(sent).toBeDefined());
    expect(sent!.url.pathname).toBe('/api/trade-proofs/p1/reject');
    expect(sent!.body).toEqual({ reason: 'Not on the statement' });
  });

  it('records the refund of money kept from a trade that lapsed', async () => {
    let sent: Sent | undefined;
    const due = proof({
      status: 'accepted',
      tradeStatus: 'expired',
      refund: 'due',
      method: 'cash',
      bankName: null,
      reference: null,
      note: 'Paid at the counter',
      decided: {
        by: { id: 'acc', fullName: 'Accounts Afsana' },
        at: '2026-12-03T09:00:00Z',
      },
      verifiedReference: 'STMT-1',
    });
    await serve(
      'accounts',
      () => paged([due]),
      (s) => {
        sent = s;
        return { body: { data: { ...due, refund: 'refunded' } } };
      },
    );
    await renderPage(
      <BuyerPaymentsPage search={{ tab: 'refund-due' }} />,
      '/payments/buyer-payments?tab=refund-due',
    );
    expect(await screen.findByText(/^Refund due:/)).toBeTruthy();
    expect(screen.getByText('Paid at the counter')).toBeTruthy();
    expect(screen.getByText(/accepted by Accounts Afsana/)).toBeTruthy();
    expect(screen.getByText('STMT-1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Record Refund' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Bank Reference'),
      'BACK-1',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Record Refund' }),
    );
    await waitFor(() => expect(sent).toBeDefined());
    expect(sent!.url.pathname).toBe('/api/trade-proofs/p1/refund');
    expect(sent!.body).toEqual({ paymentReference: 'BACK-1' });
  });

  it('shows what was decided, read-only for an auditor', async () => {
    await serve('auditor', () =>
      paged([
        proof({
          status: 'rejected',
          rejectionReason: 'Blurred slip',
          decided: {
            by: { id: 'acc', fullName: 'Accounts Afsana' },
            at: '2026-12-03T09:00:00Z',
          },
        }),
        proof({
          id: 'p2',
          status: 'accepted',
          refund: 'refunded',
          refundedAt: '2026-12-10T09:00:00Z',
          refundReference: 'BACK-1',
        }),
        proof({ id: 'p3', status: 'accepted', refund: 'refunded' }),
      ]),
    );
    await renderPage(<Live />, '/payments/buyer-payments');
    expect(await screen.findByText(/Blurred slip/)).toBeTruthy();
    expect(screen.getByText(/rejected by Accounts Afsana/)).toBeTruthy();
    expect(screen.getByText('BACK-1')).toBeTruthy();
    expect(screen.getAllByText(/^Refunded /)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record Refund' })).toBeNull();
  });

  it('says when a tab or a search finds none, and tries again after a failure', async () => {
    let answer: Reply = {
      status: 500,
      body: { statusCode: 500, message: 'boom', code: 'INTERNAL_ERROR' },
    };
    await serve('accounts', () => answer);
    await renderPage(<Live />, '/payments/buyer-payments');
    const retry = await screen.findByRole('button', { name: /Try Again/ });
    answer = paged([]);
    await userEvent.click(retry);
    expect(
      await screen.findByText('No proofs waiting for review'),
    ).toBeTruthy();
    cleanup();
    await renderPage(
      <BuyerPaymentsPage search={{ q: 'nobody' }} />,
      '/payments/buyer-payments?q=nobody',
    );
    expect(await screen.findByText('No proofs match the search')).toBeTruthy();
  });

  it('reads in Bengali', async () => {
    await serve('accounts', () => paged([proof()]));
    await applyLanguage('bn');
    await renderPage(<Live />, '/payments/buyer-payments');
    expect(
      await screen.findByRole('heading', { name: 'ক্রেতার পেমেন্ট' }),
    ).toBeTruthy();
    expect(
      await screen.findByRole('link', { name: /^লেনদেন #১৭: ৬০০ কেজি ভুট্টা/ }),
    ).toBeTruthy();
  });
});
