// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fakeServer,
  recordForms,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import type { CashSearch } from './cash-search';
import { MoneyPage } from './money-page';
import { balanceAccount, payIn, withdrawal } from '@/test/cash-fixtures';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const entry = (over: object) => ({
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
  ...over,
});

const paged = (data: unknown[]) => ({
  body: {
    data,
    meta: { page: 1, limit: 20, total: data.length, totalPages: 1 },
  },
});

async function money(
  search: CashSearch = {},
  over: {
    balance?: () => Reply;
    bank?: unknown;
    statement?: unknown[];
    payIns?: unknown[];
    withdrawals?: unknown[];
    write?: (s: Sent) => Reply | undefined;
  } = {},
) {
  await signedInAs('buyer');
  const sent = fakeServer((s) => {
    if (s.method !== 'GET') return over.write?.(s) ?? { body: { data: {} } };
    switch (s.url.pathname) {
      case '/api/me/balance':
        return (
          over.balance?.() ?? {
            body: {
              data: {
                available: '4000.00',
                locked: '1000.00',
                awaiting: '5000.00',
              },
            },
          }
        );
      case '/api/me/bank-account':
        return {
          body: {
            data: {
              verified: over.bank === undefined ? null : over.bank,
              pending: null,
            },
          },
        };
      case '/api/me/statement':
        return paged(
          over.statement ?? [
            entry({
              kind: 'payout-confirmed',
              recordType: 'withdrawal',
              recordId: 'w0',
              amount: '1000.00',
              available: '0.00',
              locked: '-1000.00',
              availableAfter: '4000.00',
              lockedAfter: '0.00',
            }),
            entry({
              kind: 'withdrawal-requested',
              recordType: 'withdrawal',
              recordId: 'w0',
              amount: '1000.00',
              available: '-1000.00',
              locked: '1000.00',
              availableAfter: '4000.00',
              lockedAfter: '1000.00',
            }),
            entry({}),
          ],
        );
      case '/api/pay-ins':
        return paged(over.payIns ?? [payIn()]);
      case '/api/withdrawals':
        return paged(over.withdrawals ?? [withdrawal()]);
      case '/api/payment-accounts':
        return { body: { data: [balanceAccount] } };
      default:
        return undefined;
    }
  });
  const view = await renderPage(<MoneyPage search={search} />, '/money');
  return { sent, ...view };
}

const verified = {
  id: 'b1',
  holderName: 'Demo Buyer',
  bankName: 'SONALI BANK LTD.',
  branchName: 'BOGRA BAZAR',
  accountNumber: '0987654321',
  routingNumber: '200100405',
  status: 'verified',
};

describe('my money', () => {
  it('shows the balance and the statement, each move with the balance after it', async () => {
    await money();
    expect(await screen.findByText('৳ 4,000')).toBeTruthy();
    expect(screen.getByText('Set Aside for Withdrawals')).toBeTruthy();
    expect(screen.getByText('Pay-Ins Being Checked')).toBeTruthy();
    const paidOut = await screen.findByRole('link', {
      name: 'Paid Out to Your Bank',
    });
    expect(paidOut.getAttribute('href')).toBe('/money/withdrawals/w0');
    expect(
      screen.getByRole('link', { name: 'Paid In' }).getAttribute('href'),
    ).toBe('/money/pay-ins/p1');
    // Money in, money set aside, and money leaving what was set aside.
    expect(screen.getByText('+৳ 5,000')).toBeTruthy();
    expect(screen.getByText('-৳ 1,000')).toBeTruthy();
    // Set aside now, and the payout that left what was set aside.
    expect(screen.getAllByText('৳ 1,000')).toHaveLength(2);
    expect(
      screen.getAllByText('Then ৳ 4,000 available, ৳ 0 set aside'),
    ).toHaveLength(1);
  });

  it('links money held for orders and moved by trades to their pages', async () => {
    await money(
      {},
      {
        statement: [
          entry({
            kind: 'trade-credited',
            recordType: 'trade',
            recordId: '17',
            amount: '9900.00',
            available: '9900.00',
            locked: '0.00',
          }),
          entry({
            kind: 'order-held',
            recordType: 'order',
            recordId: 'o1',
            amount: '30250.00',
            available: '-30250.00',
            locked: '30250.00',
          }),
        ],
      },
    );
    expect(
      (
        await screen.findByRole('link', { name: 'Received for a Sale' })
      ).getAttribute('href'),
    ).toBe('/exchange/trades/17');
    expect(
      screen
        .getByRole('link', { name: 'Set Aside for a Buy Order' })
        .getAttribute('href'),
    ).toBe('/exchange/orders/o1');
  });

  it('finds an amount, and moves between the tabs', async () => {
    const { router } = await money();
    await userEvent.type(await screen.findByRole('searchbox'), '5,000');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: '5,000' });
    await userEvent.click(screen.getByRole('tab', { name: 'Withdrawals' }));
    expect(router.state.location.search).toEqual({ tab: 'withdrawals' });
    await userEvent.click(screen.getByRole('tab', { name: 'Statement' }));
    expect(router.state.location.search).toEqual({});
    cleanup();
    await money({ q: '7' }, { statement: [] });
    expect(await screen.findByText('Nothing matches')).toBeTruthy();
    cleanup();
    await money({}, { statement: [] });
    expect(
      await screen.findByText('Nothing on your statement yet'),
    ).toBeTruthy();
  });

  it('pays in: picks the account paid into, then sends proof of any amount', async () => {
    const forms = recordForms();
    const { sent } = await money(
      {},
      { write: () => ({ body: { data: payIn() } }) },
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Pay In/ }),
    );
    const picker = await screen.findByRole('dialog');
    expect(within(picker).getByText('2042112000000333')).toBeTruthy();
    // No fixed amount to send into a balance.
    expect(within(picker).queryByText('Exact Amount to Send')).toBeNull();
    await userEvent.click(
      within(picker).getByRole('button', { name: /I Paid Into This Account/ }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/Your payment into SONALI BANK LTD/),
    ).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cash' }));
    await userEvent.upload(
      within(dialog).getByLabelText('Payment Proof'),
      new File(['%PDF-1.4'], 'slip.pdf', { type: 'application/pdf' }),
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Submit for Review/ }),
    );
    expect(within(dialog).getByText('Enter the amount you sent.')).toBeTruthy();
    expect(within(dialog).queryByText('Full')).toBeNull();
    await userEvent.type(
      within(dialog).getByLabelText('Amount Transferred'),
      '2500',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Submit for Review/ }),
    );
    await waitFor(() =>
      expect(Object.fromEntries(forms.at(-1)!)).toMatchObject({
        paymentAccountId: 'acc1',
        amount: '2500',
        method: 'cash',
        files: 'slip.pdf',
      }),
    );
    expect(
      sent.some(
        (s) => s.method === 'POST' && s.url.pathname === '/api/pay-ins',
      ),
    ).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('asks for verified bank details before money can be taken out', async () => {
    await money();
    const withdraw = await screen.findByRole('button', { name: /Withdraw/ });
    expect(withdraw.hasAttribute('disabled')).toBe(true);
    expect(
      screen
        .getByRole('link', { name: 'Add Bank Details' })
        .getAttribute('href'),
    ).toBe('/account');
    cleanup();
    await money(
      {},
      {
        bank: verified,
        balance: () => ({
          body: {
            data: { available: '0.00', locked: '0.00', awaiting: '0.00' },
          },
        }),
      },
    );
    expect(
      (await screen.findByRole('button', { name: /Withdraw/ })).hasAttribute(
        'disabled',
      ),
    ).toBe(true);
  });

  it('takes money out up to what is available, and shows a refusal', async () => {
    let refuse = true;
    const { sent } = await money(
      {},
      {
        bank: verified,
        write: () =>
          refuse
            ? {
                status: 422,
                body: { code: 'INSUFFICIENT_BALANCE', message: 'x' },
              }
            : { body: { data: withdrawal() } },
      },
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Withdraw/ }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/To Demo Buyer, SONALI BANK LTD/),
    ).toBeTruthy();
    const amount = within(dialog).getByLabelText('Amount');
    await userEvent.type(amount, '4000.01');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Withdraw' }),
    );
    expect(
      within(dialog).getByText(
        'Enter an amount above zero, and no more than allowed.',
      ),
    ).toBeTruthy();
    await userEvent.clear(amount);
    await userEvent.type(amount, '4,000');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Withdraw' }),
    );
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    refuse = false;
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Withdraw' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      sent
        .filter(
          (s) => s.url.pathname === '/api/withdrawals' && s.method === 'POST',
        )
        .at(-1)!.body,
    ).toEqual({ amount: '4000' });
  });

  it('lists my pay-ins and withdrawals; a withdrawal is taken back until paid', async () => {
    const { sent } = await money({ tab: 'pay-ins' });
    const card = await screen.findByRole('link', { name: /Pay-In of ৳.5,000/ });
    expect(card.getAttribute('href')).toBe('/money/pay-ins/p1');
    expect(screen.queryByRole('button', { name: /Record/ })).toBeNull();
    cleanup();
    await money({ tab: 'pay-ins' }, { payIns: [] });
    expect(await screen.findByText('No pay-ins yet')).toBeTruthy();
    cleanup();
    await money({ tab: 'withdrawals' }, { withdrawals: [] });
    expect(await screen.findByText('No withdrawals yet')).toBeTruthy();
    cleanup();
    const second = await money({ tab: 'withdrawals' });
    await userEvent.click(
      await screen.findByRole('button', { name: /Take Back/ }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Take Back' }),
    );
    await waitFor(() =>
      expect(
        second.sent.some(
          (s) => s.url.pathname === '/api/withdrawals/w1/cancel',
        ),
      ).toBe(true),
    );
    expect(sent.length).toBeGreaterThan(0);
  });

  it('says so when the balance cannot be read, and tries again', async () => {
    let fail = true;
    await money(
      {},
      {
        balance: () =>
          fail
            ? { status: 500, body: { code: 'INTERNAL', message: 'down' } }
            : {
                body: {
                  data: { available: '1.00', locked: '0.00', awaiting: '0.00' },
                },
              },
      },
    );
    const retry = await screen.findByRole('button', { name: /Try Again/ });
    fail = false;
    await userEvent.click(retry);
    expect(await screen.findByText('৳ 1')).toBeTruthy();
  });
});
