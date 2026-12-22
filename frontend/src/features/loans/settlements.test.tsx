// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ReceiptSettlementDto,
  SettlementDto,
} from '@/api/generated/loan-settlements';
import type { ReceiptDetailDto } from '@/api/generated/warehouse';
import type { Role } from '@/app/navigation';
import {
  fakeServer,
  type Reply,
  renderPage,
  signedInAs,
  type Sent,
} from '@/test/render';
import { ReceiptSettlementCard } from './receipt-settlement';
import { portion, settlementTone } from './settlement-parts';
import { SettlementPage, SettlementsPage } from './settlements-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const RECEIPT = `0x${'ab'.repeat(32)}`;
const TAKEN = `0x${'cd'.repeat(32)}`;
const CROP = {
  id: RECEIPT,
  product: { code: 'MAIZE-BOG', name: 'Maize', nameBn: 'ভুট্টা' },
  kg: 1000,
  unitKg: 100,
  site: 'Bogura Central',
};
const KARIM = { id: 'me', fullName: 'Karim Mia' };
const RUPA = { id: 'acc-1', fullName: 'Rupa Das' };

function settlement(over: Partial<SettlementDto> = {}): SettlementDto {
  return {
    id: 'set-1',
    status: 'settled',
    receipt: CROP,
    seller: KARIM,
    loanReference: 'WG-LN-1',
    loanId: null,
    amountOwed: '10000.00',
    pricePerKg: '30.00',
    quantityTaken: 400,
    worth: '12000.00',
    stillOwed: '0.00',
    takenReceiptId: TAKEN,
    reason: null,
    decidedBy: RUPA,
    decidedAt: '2026-12-16T06:00:00Z',
    createdAt: '2026-12-16T05:59:00Z',
    ...over,
  } as SettlementDto;
}

const RETURNED = settlement({
  id: 'set-2',
  status: 'returned',
  loanReference: null,
  amountOwed: null,
  pricePerKg: null,
  quantityTaken: null,
  worth: null,
  stillOwed: null,
  takenReceiptId: null,
  reason: 'Owes nothing',
  decidedAt: null,
});

function view(over: Partial<ReceiptSettlementDto> = {}): ReceiptSettlementDto {
  return {
    receipt: CROP,
    seller: KARIM,
    settleable: true,
    guide: { pricePerKg: '30.00', basis: 'last' },
    loans: [],
    settlements: [],
    ...over,
  };
}

/** The seller's running WeGro loan of 20,000 taka against 500 kg. */
const RUNNING = {
  id: 'loan-1',
  receipt: { ...CROP, id: TAKEN, kg: 500 },
  amount: '20000.00',
  dueOn: '2027-05-17',
  amountOwed: '20197.26',
  partlySettled: false,
};

const page = (items: unknown[], total = items.length, totalPages = 1) => ({
  body: { data: items, meta: { page: 1, limit: 20, total, totalPages } },
});
const refused = (status: number, code: string) => ({
  status,
  body: { statusCode: status, code, message: code },
});

function server(
  over: {
    waiting?: () => Reply;
    list?: () => Reply;
    one?: () => Reply;
    forReceipt?: () => Reply;
    write?: (s: Sent) => Reply;
  } = {},
) {
  return fakeServer((s) => {
    if (s.method !== 'GET')
      return over.write?.(s) ?? { body: { data: settlement() } };
    switch (s.url.pathname) {
      case '/api/loan-settlements/waiting':
        return (
          over.waiting?.() ??
          page([
            { receipt: CROP, seller: KARIM, issuedAt: '2026-12-15T04:00:00Z' },
          ])
        );
      case '/api/loan-settlements':
        return over.list?.() ?? page([settlement()]);
      case '/api/loan-settlements/set-1':
        return over.one?.() ?? { body: { data: settlement() } };
      case `/api/loan-settlements/receipt/${RECEIPT}`:
        return over.forReceipt?.() ?? { body: { data: view() } };
      case '/api/audit/verify/settlement/set-1':
        return {
          body: {
            data: {
              type: 'settlement',
              id: 'set-1',
              onLedger: true,
              matches: true,
              mismatches: [],
              checkedAt: '2026-12-16T06:00:00Z',
            },
          },
        };
      default:
        return undefined;
    }
  });
}

describe('settlement parts', () => {
  it('takes the whole units the loan needs, at most all of the crop', () => {
    // 10,000 taka at 30 a kg: 334 kg needed, so 400 kg.
    expect(portion(1_000_000n, 3000n, 1000, 100)).toEqual({
      taken: 400,
      stillOwed: 0n,
    });
    // 40,000 taka at 30: the 1,000 kg are worth 30,000, so 10,000 still owed.
    expect(portion(4_000_000n, 3000n, 1000, 100)).toEqual({
      taken: 1000,
      stillOwed: 1_000_000n,
    });
    // Exactly what the crop is worth: all of it, nothing owed.
    expect(portion(3_000_000n, 3000n, 1000, 100)).toEqual({
      taken: 1000,
      stillOwed: 0n,
    });
    expect(settlementTone('settled')).toBe('success');
    expect(settlementTone('returned')).toBe('neutral');
    expect(settlementTone('submitted')).toBe('warning');
  });
});

describe('the settlements list', () => {
  it('shows Accounts the receipts to settle, and finds by seller or crop', async () => {
    await signedInAs('accounts');
    const sent = server();
    const { router } = await renderPage(
      <SettlementsPage search={{}} />,
      '/loans/settlements',
    );
    expect(
      await screen.findByRole('heading', { name: 'Loan Settlements' }),
    ).toBeTruthy();
    const card = (
      await screen.findByRole('link', { name: 'Karim Mia' })
    ).closest('article')!;
    expect(
      within(card).getByText(
        '1,000 kg of Maize at Bogura Central · Issued on 15 Dec 2026',
      ),
    ).toBeTruthy();
    expect(
      sent.some((s) => s.url.pathname === '/api/loan-settlements/waiting'),
    ).toBe(true);
    await userEvent.type(screen.getByRole('searchbox'), 'karim');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: 'karim' });
    await userEvent.click(screen.getByRole('tab', { name: 'Settled' }));
    expect(router.state.location.search).toEqual({ tab: 'settled' });
    await userEvent.click(screen.getByRole('tab', { name: 'To Settle' }));
    expect(router.state.location.search).toEqual({});
  });

  it('lists the settled with their figures, and pages', async () => {
    await signedInAs('accounts');
    const sent = server({
      list: () =>
        page(
          [settlement(), settlement({ id: 'set-3', stillOwed: '10000.00' })],
          30,
          2,
        ),
    });
    const { router } = await renderPage(
      <SettlementsPage search={{ tab: 'settled' }} />,
      '/loans/settlements',
    );
    const first = (
      await screen.findAllByRole('link', { name: 'Karim Mia' })
    )[0]!.closest('article')!;
    expect(within(first).getByText('Settled')).toBeTruthy();
    expect(within(first).getByText('400 kg')).toBeTruthy();
    expect(within(first).getAllByText(/৳\s?10,000/)).toHaveLength(1);
    expect(
      sent
        .find((s) => s.url.pathname === '/api/loan-settlements')!
        .url.searchParams.get('tab'),
    ).toBe('settled');
    await userEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(router.state.location.search).toEqual({ tab: 'settled', page: 2 });
  });

  it('lists the returned with their reasons', async () => {
    await signedInAs('auditor');
    const sent = server({
      list: () =>
        page([
          RETURNED,
          settlement({
            id: 'set-4',
            status: 'returned',
            amountOwed: null,
            reason: null,
          }),
        ]),
    });
    await renderPage(
      <SettlementsPage search={{ tab: 'returned' }} />,
      '/loans/settlements',
    );
    expect(await screen.findByText('Owes nothing')).toBeTruthy();
    expect(screen.getAllByText('Returned').length).toBeGreaterThan(1);
    expect(
      sent
        .find((s) => s.url.pathname === '/api/loan-settlements')!
        .url.searchParams.get('tab'),
    ).toBe('returned');
  });

  it('says when nothing waits or matches, and when the list fails', async () => {
    await signedInAs('accounts');
    server({ waiting: () => page([]) });
    await renderPage(<SettlementsPage search={{}} />, '/loans/settlements');
    expect(
      await screen.findByText('No receipts waiting to be settled'),
    ).toBeTruthy();
    cleanup();
    await signedInAs('accounts');
    server({ list: () => page([]) });
    await renderPage(
      <SettlementsPage search={{ tab: 'settled', q: 'nobody' }} />,
      '/loans/settlements',
    );
    expect(await screen.findByText('No settlements match.')).toBeTruthy();
    cleanup();
    await signedInAs('accounts');
    let fail = true;
    server({
      waiting: () => (fail ? refused(500, 'INTERNAL') : page([])),
    });
    await renderPage(<SettlementsPage search={{}} />, '/loans/settlements');
    const retry = await screen.findByRole('button', { name: /Try Again/i });
    fail = false;
    await userEvent.click(retry);
    expect(
      await screen.findByText('No receipts waiting to be settled'),
    ).toBeTruthy();
  });
});

async function openOne(role: Role, data: SettlementDto) {
  await signedInAs(role);
  server({ one: () => ({ body: { data } }) });
  await renderPage(<SettlementPage id="set-1" />, '/loans/settlements/set-1');
  await screen.findByRole('heading', { level: 1 });
}

describe('a settlement', () => {
  it('shows the office the loan, what WeGro took and the ledger check', async () => {
    await openOne('super_admin', settlement());
    expect(
      screen.getByText('Settled by Rupa Das on 16 Dec 2026, 12:00 PM'),
    ).toBeTruthy();
    expect(screen.getByText('WG-LN-1')).toBeTruthy();
    expect(screen.getByText('Taken by WeGro')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /^Receipt / }).getAttribute('href'),
    ).toBe(`/warehouse/receipts/${RECEIPT}`);
    expect(
      screen
        .getByRole('link', { name: /^WeGro’s Receipt / })
        .getAttribute('href'),
    ).toBe(`/warehouse/receipts/${TAKEN}`);
    expect(
      await screen.findByText(/Check Against the Ledger|Matches the ledger/i),
    ).toBeTruthy();
  });

  it('links a settlement to the loan on the exchange it paid', async () => {
    await openOne(
      'accounts',
      settlement({ loanId: 'loan-1', loanReference: null }),
    );
    expect(
      screen
        .getByRole('link', { name: 'Open the Loan It Paid' })
        .getAttribute('href'),
    ).toBe('/loans/loan-1');
    expect(screen.queryByText('Loan Reference:', { exact: false })).toBeNull();
  });

  it('says when WeGro took it all, or it is still being recorded', async () => {
    await openOne(
      'accounts',
      settlement({ takenReceiptId: RECEIPT, stillOwed: '10000.00' }),
    );
    expect(screen.getByText('WeGro took the whole receipt.')).toBeTruthy();
    cleanup();
    await openOne(
      'accounts',
      settlement({
        status: 'submitted',
        takenReceiptId: null,
        decidedAt: null,
      }),
    );
    expect(screen.getByText('Being recorded on the ledger.')).toBeTruthy();
    expect(
      screen.queryByText(/Check Against the Ledger|Matches the ledger/i),
    ).toBeNull();
  });

  it('shows a returned one with its reason, the receipt unlinked where not open', async () => {
    await openOne('lender', RETURNED);
    expect(screen.getByText(/^Returned by Rupa Das on/)).toBeTruthy();
    expect(screen.getByText('Owes nothing')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /^Receipt / })).toBeNull();
    expect(screen.queryByText('Loan Reference:')).toBeNull();
  });

  it('shows a failure to load, and tries again', async () => {
    await signedInAs('accounts');
    let fail = true;
    server({
      one: () =>
        fail
          ? refused(404, 'SETTLEMENT_NOT_FOUND')
          : { body: { data: settlement() } },
    });
    await renderPage(<SettlementPage id="set-1" />, '/loans/settlements/set-1');
    const retry = await screen.findByRole('button', { name: /Try Again/i });
    fail = false;
    await userEvent.click(retry);
    expect(
      await screen.findByRole('heading', { name: 'Loan Settlement' }),
    ).toBeTruthy();
  });
});

describe('a Loan Settlement receipt', () => {
  const receipt = (over: object = {}) =>
    ({
      id: RECEIPT,
      owner: { id: 'me' },
      status: 'issued',
      purpose: 'loan_settlement',
      ...over,
    }) as unknown as ReceiptDetailDto;

  it('is shown only for Loan Settlement crop, to the office or its seller', async () => {
    await signedInAs('seller');
    server();
    await renderPage(
      <ReceiptSettlementCard receipt={receipt({ purpose: 'for_sale' })} />,
      '/warehouse/receipts/x',
    );
    expect(screen.queryByText('Loan Settlement')).toBeNull();
    cleanup();
    await signedInAs('buyer');
    server();
    await renderPage(
      <ReceiptSettlementCard receipt={receipt({ owner: { id: 'other' } })} />,
      '/warehouse/receipts/x',
    );
    expect(screen.queryByText('Loan Settlement')).toBeNull();
  });

  it('tells the seller what waits, with no way to settle', async () => {
    await signedInAs('seller');
    server();
    await renderPage(
      <ReceiptSettlementCard receipt={receipt()} />,
      '/warehouse/receipts/x',
    );
    expect(
      await screen.findByText(/This crop is to settle your WeGro loan/),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Settle Loan' })).toBeNull();
  });

  it('lets Accounts settle, checking each field and previewing the take', async () => {
    await signedInAs('accounts');
    const sent = server({
      forReceipt: () => ({ body: { data: view({ guide: null }) } }),
    });
    await renderPage(
      <ReceiptSettlementCard receipt={receipt()} />,
      '/warehouse/receipts/x',
    );
    expect(await screen.findByText(/The seller chose this crop/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Settle Loan' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('No market price for this product yet.'),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Settle Loan' }),
    );
    expect(
      within(dialog).getByText('Enter the loan’s reference.'),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(
        'Enter taka above zero, with at most two decimal places.',
      ),
    ).toBeTruthy();
    await userEvent.type(
      within(dialog).getByLabelText('Loan Reference'),
      ' WG-LN-9 ',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Amount Owed'),
      '40,000',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Price per Kilogram'),
      '30',
    );
    expect(
      within(dialog).getByText(/^WeGro takes 1,000 kg, worth ৳\s?30,000\.$/),
    ).toBeTruthy();
    expect(within(dialog).getByText('All of the crop is taken.')).toBeTruthy();
    expect(
      within(dialog).getByText(/^Still owed after: ৳\s?10,000\.$/),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Settle Loan' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')).toMatchObject({
      url: expect.objectContaining({ pathname: '/api/loan-settlements' }),
      body: {
        receiptId: RECEIPT,
        loanReference: 'WG-LN-9',
        amountOwed: '40000',
        pricePerKg: '30',
      },
    });
  });

  it('fills the market guide, leaves the rest For Sale, and shows a refusal', async () => {
    await signedInAs('super_admin');
    server({ write: () => refused(409, 'SETTLEMENT_SENDING') });
    await renderPage(
      <ReceiptSettlementCard receipt={receipt()} />,
      '/warehouse/receipts/x',
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Settle Loan' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(
        /^Market guide: ৳\s?30 a kg, the last trade’s price\.$/,
      ),
    ).toBeTruthy();
    expect(
      (within(dialog).getByLabelText('Price per Kilogram') as HTMLInputElement)
        .value,
    ).toBe('30');
    await userEvent.type(
      within(dialog).getByLabelText('Loan Reference'),
      'WG-1',
    );
    await userEvent.type(within(dialog).getByLabelText('Amount Owed'), '10000');
    expect(
      within(dialog).getByText('600 kg stays the seller’s, For Sale.'),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Settle Loan' }),
    );
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Settle Loan' }));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('offers the seller’s running WeGro loans, filling in what is owed', async () => {
    await signedInAs('accounts');
    const sent = server({
      forReceipt: () => ({
        body: {
          data: view({
            loans: [
              RUNNING,
              {
                ...RUNNING,
                id: 'loan-2',
                amountOwed: '1000.00',
                partlySettled: true,
              },
            ],
          }),
        },
      }),
    });
    await renderPage(
      <ReceiptSettlementCard receipt={receipt()} />,
      '/warehouse/receipts/x',
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Settle Loan' }),
    );
    const dialog = await screen.findByRole('dialog');
    const owed = () =>
      (within(dialog).getByLabelText('Amount Owed') as HTMLInputElement).value;
    // The first is chosen, its amount owed today filled in; no reference asked.
    expect(within(dialog).getByText('Which Loan')).toBeTruthy();
    expect(
      within(dialog).getAllByText(
        /^Loan of ৳\s?20,000 against 500 kg of Maize, due 17 May 2027$/,
      ),
    ).toHaveLength(2);
    expect(
      within(dialog).getByText(/^Owed today, with interest: ৳\s?20,197\.26$/),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(
        /^Still owed after an earlier settlement: ৳\s?1,000$/,
      ),
    ).toBeTruthy();
    expect(owed()).toBe('20197.26');
    expect(within(dialog).queryByLabelText('Loan Reference')).toBeNull();
    // 20,197.26 at 30 a kg needs 700 kg: the loan is repaid.
    expect(
      within(dialog).getByText(
        'The loan is repaid, and its 500 kg is For Sale again.',
      ),
    ).toBeTruthy();
    // The one paid in part: what is left is filled in.
    await userEvent.click(within(dialog).getAllByRole('radio')[1]!);
    expect(owed()).toBe('1000');
    // More than the crop is worth: the loan keeps running.
    await userEvent.clear(within(dialog).getByLabelText('Amount Owed'));
    await userEvent.type(within(dialog).getByLabelText('Amount Owed'), '40000');
    expect(
      within(dialog).getByText(
        'The loan keeps running for what is still owed; its crop stays held.',
      ),
    ).toBeTruthy();
    // An outside loan asks for its reference, and nothing is filled in.
    await userEvent.click(
      within(dialog).getByRole('radio', {
        name: 'A Loan Made Outside the Exchange',
      }),
    );
    expect(owed()).toBe('');
    expect(within(dialog).getByLabelText('Loan Reference')).toBeTruthy();
    // Back to the first, and settle it.
    await userEvent.click(within(dialog).getAllByRole('radio')[0]!);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Settle Loan' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')?.body).toEqual({
      receiptId: RECEIPT,
      loanId: 'loan-1',
      amountOwed: '20197.26',
      pricePerKg: '30',
    });
  });

  it('lets Accounts return the receipt with a reason', async () => {
    await signedInAs('accounts');
    const sent = server({
      forReceipt: () => ({
        body: {
          data: view({
            guide: { pricePerKg: '28.50', basis: 'reference' },
            settlements: [RETURNED],
          }),
        },
      }),
    });
    await renderPage(
      <ReceiptSettlementCard receipt={receipt()} />,
      '/warehouse/receipts/x',
    );
    expect(await screen.findByText('Owes nothing')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /^Returned by Rupa Das on/ }),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Return to Seller' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Reason'), ' No loan ');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Return to Seller' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')).toMatchObject({
      url: expect.objectContaining({
        pathname: '/api/loan-settlements/return',
      }),
      body: { receiptId: RECEIPT, reason: 'No loan' },
    });
  });

  it('shows the seller what was taken and what is still owed, and a settlement being recorded', async () => {
    await signedInAs('seller');
    server({
      forReceipt: () => ({
        body: {
          data: view({
            settleable: false,
            guide: null,
            settlements: [
              settlement({ stillOwed: '5000.00', loanId: 'loan-1' }),
              settlement({
                id: 'set-5',
                status: 'submitted',
                quantityTaken: null,
                worth: null,
                stillOwed: null,
              }),
            ],
          }),
        },
      }),
    });
    await renderPage(
      <ReceiptSettlementCard receipt={receipt()} />,
      '/warehouse/receipts/x',
    );
    expect(
      await screen.findByText('Being recorded on the ledger.'),
    ).toBeTruthy();
    expect(
      screen.getByText(/^WeGro takes 400 kg, worth ৳\s?12,000\.$/),
    ).toBeTruthy();
    expect(screen.getByText(/^Still owed after: ৳\s?5,000\.$/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /WeGro takes/ })).toBeNull();
    // The seller opens the loan on the exchange it paid towards.
    expect(
      screen
        .getByRole('link', { name: 'Open the Loan It Paid' })
        .getAttribute('href'),
    ).toBe('/loans/loan-1');
  });

  it('shows nothing more for a receipt the office cannot act on', async () => {
    await signedInAs('admin');
    server({
      forReceipt: () => ({
        body: { data: view({ settleable: false, guide: null }) },
      }),
    });
    await renderPage(
      <ReceiptSettlementCard receipt={receipt()} />,
      '/warehouse/receipts/x',
    );
    expect(await screen.findByText('Loan Settlement')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Return to Seller' }),
    ).toBeNull();
  });
});
