// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LoanDto } from '@/api/generated/loans';
import type { ReceiptDetailDto } from '@/api/generated/warehouse';
import type { Role } from '@/app/navigation';
import { applyLanguage } from '@/i18n';
import {
  fakeServer,
  type Reply,
  renderPage,
  signedInAs,
  type Sent,
} from '@/test/render';
import { dayAfter, statusTone, typedMonths, typedRate } from './loan-parts';
import { LoanPage, LoansPage } from './loans-page';
import { ReceiptLoanCard } from './receipt-loan';
import { LenderDashboardPage } from '@/features/lenders/my-bank';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const RECEIPT = `0x${'ab'.repeat(32)}`;
const KRISHI = {
  id: 'bank-1',
  kind: 'bank' as const,
  name: 'BANGLADESH KRISHI BANK',
  nameBn: 'বাংলাদেশ কৃষি ব্যাংক',
};
const WEGRO = {
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'wegro' as const,
  name: 'WeGro',
  nameBn: 'WeGro',
};

function loan(over: Partial<LoanDto> = {}): LoanDto {
  return {
    id: 'loan-1',
    status: 'applied',
    receipt: {
      id: RECEIPT,
      product: { code: 'MAIZE-BOG', name: 'Maize', nameBn: 'ভুট্টা' },
      kg: 1000,
      unitKg: 100,
      site: 'Bogura Central',
    },
    lender: KRISHI,
    borrower: { id: 'seller-1', fullName: 'Karim Mia' },
    borrowerDetails: null,
    amountAsked: '50000.00',
    termMonths: 6,
    note: 'For the next planting',
    appliedAt: '2026-12-10T04:00:00Z',
    decidedBy: null,
    decidedAt: null,
    declineReason: null,
    amount: null,
    ratePercent: null,
    dueOn: null,
    interest: null,
    amountDue: null,
    paymentReference: null,
    closedBy: null,
    closedAt: null,
    defaultClaimable: false,
    lenderSide: false,
    waitingFor: null,
    myStep: false,
    recordedBy: null,
    recordedAt: null,
    recordNote: null,
    recommendedBy: null,
    recommendedAt: null,
    acceptedAt: null,
    recommended: null,
    sentBackReason: null,
    sentBackBy: null,
    sentBackAt: null,
    ...over,
  };
}

const RUNNING = loan({
  status: 'active',
  decidedBy: { id: 'staff-1', fullName: 'Nasrin Akter' },
  decidedAt: '2026-12-11T04:00:00Z',
  amount: '50000.00',
  ratePercent: '12.00',
  dueOn: '2027-06-30',
  interest: '3000.00',
  amountDue: '53000.00',
  paymentReference: 'BEFTN-1',
});

const page = (items: unknown[], total = items.length, totalPages = 1) => ({
  body: { data: items, meta: { page: 1, limit: 20, total, totalPages } },
});
const refused = (status: number, code: string) => ({
  status,
  body: { statusCode: status, code, message: code },
});

function server(
  over: {
    list?: (s: Sent) => Reply;
    one?: () => Reply;
    write?: (s: Sent) => Reply;
  } = {},
) {
  return fakeServer((s) => {
    if (s.method !== 'GET')
      return over.write?.(s) ?? { body: { data: loan() } };
    switch (s.url.pathname) {
      case '/api/loans':
        return over.list?.(s) ?? page([loan()]);
      case '/api/loans/loan-1':
        return over.one?.() ?? { body: { data: loan() } };
      case '/api/loans/lenders':
        return { body: { data: [WEGRO, KRISHI] } };
      case '/api/lenders/mine':
        return {
          body: {
            data: {
              ...KRISHI,
              bankCode: 35,
              active: true,
              onLedger: true,
              holdings: { receipts: 0, kg: 0 },
              staff: [],
            },
          },
        };
      case '/api/audit/verify/loan/loan-1':
        return {
          body: {
            data: {
              type: 'loan',
              id: 'loan-1',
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

async function open(role: Role, data: LoanDto, write?: (s: Sent) => Reply) {
  await signedInAs(role);
  const sent = server({ one: () => ({ body: { data } }), write });
  const view = await renderPage(<LoanPage id="loan-1" />, '/loans/loan-1');
  await screen.findByRole('heading', { level: 1 });
  return { sent, ...view };
}

describe('loan parts', () => {
  it('reads months and rates as typed, Bengali digits too', () => {
    expect(typedMonths('৬')).toBe(6);
    expect(typedMonths('0')).toBeNull();
    expect(typedMonths('61')).toBeNull();
    expect(typedMonths('six')).toBeNull();
    expect(typedRate('12.5%')).toBe('12.5');
    expect(typedRate('১২')).toBe('12');
    expect(typedRate('101')).toBeNull();
    expect(typedRate('1.234')).toBeNull();
    expect(dayAfter('2026-12-31')).toBe('2027-01-01');
    expect(statusTone('withdrawn')).toBe('neutral');
    expect(statusTone('defaulted')).toBe('danger');
    expect(statusTone('repaid')).toBe('success');
    expect(statusTone('submitted')).toBe('warning');
  });
});

describe('the loans list', () => {
  it('shows a seller their loans by lender, and finds by the lender or crop', async () => {
    await signedInAs('seller');
    const sent = server();
    const { router } = await renderPage(<LoansPage search={{}} />, '/loans');
    expect(
      await screen.findByRole('heading', { name: 'My Loans' }),
    ).toBeTruthy();
    const card = (
      await screen.findByRole('link', {
        name: 'BANGLADESH KRISHI BANK',
      })
    ).closest('article')!;
    expect(
      within(card).getByText('1,000 kg of Maize at Bogura Central'),
    ).toBeTruthy();
    expect(within(card).getByText(/৳\s?50,000/)).toBeTruthy();
    expect(within(card).getByText('6 months')).toBeTruthy();
    expect(within(card).getByText('Waiting')).toBeTruthy();
    expect(
      sent
        .find((s) => s.url.pathname === '/api/loans')!
        .url.searchParams.get('tab'),
    ).toBe('waiting');
    expect(screen.getByRole('searchbox').getAttribute('placeholder')).toBe(
      'Lender or crop',
    );
    await userEvent.type(screen.getByRole('searchbox'), 'krishi');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: 'krishi' });
    await userEvent.click(screen.getByRole('tab', { name: 'Running' }));
    expect(router.state.location.search).toEqual({ tab: 'active' });
    await userEvent.click(screen.getByRole('tab', { name: 'Waiting' }));
    expect(router.state.location.search).toEqual({});
  });

  it('shows a bank’s staff each borrower, with the terms once approved', async () => {
    await signedInAs('lender');
    server({ list: () => page([RUNNING]) });
    await renderPage(<LoansPage search={{ tab: 'active' }} />, '/loans');
    const card = (
      await screen.findByRole('link', { name: 'Karim Mia' })
    ).closest('article')!;
    expect(within(card).getByText(/BANGLADESH KRISHI BANK/)).toBeTruthy();
    expect(within(card).getByText(/৳\s?53,000/)).toBeTruthy();
    expect(within(card).getByText('Due on 30 Jun 2027')).toBeTruthy();
    expect(within(card).getByText('12% a year')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Loans' })).toBeTruthy();
  });

  it('says when nothing waits or matches, pages on, and tries again after an error', async () => {
    await signedInAs('accounts');
    let calls = 0;
    server({
      list: () => (++calls === 1 ? refused(500, 'X') : page([loan()], 25, 2)),
    });
    const { router } = await renderPage(<LoansPage search={{}} />, '/loans');
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    await userEvent.click(await screen.findByRole('button', { name: /Next/ }));
    expect(router.state.location.search).toEqual({ page: 2 });
    cleanup();
    await signedInAs('auditor');
    server({ list: () => page([]) });
    await renderPage(<LoansPage search={{ tab: 'closed' }} />, '/loans');
    expect(await screen.findByText('No closed loans')).toBeTruthy();
    cleanup();
    await signedInAs('admin');
    server({ list: () => page([]) });
    await renderPage(<LoansPage search={{ q: 'nobody' }} />, '/loans');
    expect(await screen.findByText('No loans match.')).toBeTruthy();
  });
});

describe('a loan’s page', () => {
  it('shows the bank its applicant in full, and approves with the terms', async () => {
    const waiting = loan({
      lenderSide: true,
      borrowerDetails: {
        phone: '01711000000',
        nid: '1234567890',
        dateOfBirth: '1990-01-31',
        district: 'BOGURA',
        address: 'Village 1, Bogura',
      },
    });
    const { sent } = await open('lender', waiting);
    expect(screen.getByText('01711000000')).toBeTruthy();
    expect(screen.getByText('1234567890')).toBeTruthy();
    expect(screen.getByText('31 Jan 1990')).toBeTruthy();
    expect(screen.getByText('Village 1, Bogura')).toBeTruthy();
    expect(screen.getByText('For the next planting')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Approve Loan' }));
    const dialog = await screen.findByRole('dialog');
    const amount = within(dialog).getByLabelText('Amount Lent');
    expect((amount as HTMLInputElement).value).toBe('50000');
    await userEvent.clear(amount);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Approve Loan' }),
    );
    expect(within(dialog).getByText(/at most two decimal places/)).toBeTruthy();
    expect(within(dialog).getByText('Choose the due date.')).toBeTruthy();
    await userEvent.type(amount, '45000');
    await userEvent.type(
      within(dialog).getByLabelText('Interest Rate (% a Year)'),
      '12',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Due Date'),
      '2027-06-30',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Payment Reference'),
      ' BEFTN-1 ',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Approve Loan' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')).toMatchObject({
      url: expect.objectContaining({ pathname: '/api/loans/loan-1/approve' }),
      body: {
        amount: '45000',
        ratePercent: '12',
        dueDate: '2027-06-30',
        paymentReference: 'BEFTN-1',
      },
    });
  });

  it('shows the API’s refusal of an approval, and declines with a reason', async () => {
    const { sent } = await open('lender', loan({ lenderSide: true }), (s) =>
      s.url.pathname.endsWith('/approve')
        ? refused(422, 'LOAN_DUE_DATE_PAST')
        : { body: { data: loan() } },
    );
    await userEvent.click(screen.getByRole('button', { name: 'Approve Loan' }));
    let dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Interest Rate (% a Year)'),
      '9',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Due Date'),
      '2026-01-01',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Payment Reference'),
      'R',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Approve Loan' }),
    );
    expect(
      await within(dialog).findByText('The due date must be after today.'),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    );
    // Escape closes it too.
    await userEvent.click(screen.getByRole('button', { name: 'Approve Loan' }));
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Decline' }));
    dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Reason'),
      'Too little crop',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Decline' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.filter((s) => s.method === 'POST').at(-1)).toMatchObject({
      url: expect.objectContaining({ pathname: '/api/loans/loan-1/decline' }),
      body: { reason: 'Too little crop' },
    });
  });

  it('lets the seller withdraw a waiting application', async () => {
    await signedInAs('seller');
    const sent = server({
      one: () => ({
        body: { data: loan({ borrower: { id: 'me', fullName: 'Me' } }) },
      }),
    });
    await renderPage(<LoanPage id="loan-1" />, '/loans/loan-1');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Withdraw Application' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Withdraw Application' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')!.url.pathname).toBe(
      '/api/loans/loan-1/withdraw',
    );
    // The seller sees no lender's steps.
    expect(screen.queryByRole('button', { name: 'Approve Loan' })).toBeNull();
  });

  it('marks a running loan repaid, and says when a default may be claimed', async () => {
    const { sent } = await open('accounts', {
      ...RUNNING,
      lender: WEGRO,
      lenderSide: true,
    });
    expect(screen.getByText('BEFTN-1')).toBeTruthy();
    expect(screen.getByText(/৳\s?3,000/)).toBeTruthy();
    expect(screen.getByText(/Disbursed by Nasrin Akter/)).toBeTruthy();
    expect(
      screen.getByText(
        'If it is not repaid, a default may be claimed from 1 Jul 2027.',
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Claim on Default' }),
    ).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Mark Repaid' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Mark Repaid' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')!.url.pathname).toBe(
      '/api/loans/loan-1/repaid',
    );
  });

  it('claims the receipt once the due date has passed', async () => {
    const { sent } = await open('lender', {
      ...RUNNING,
      lenderSide: true,
      defaultClaimable: true,
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Claim on Default' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/takes the whole receipt: 1,000 kg/),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Claim on Default' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')!.url.pathname).toBe(
      '/api/loans/loan-1/default',
    );
  });

  it('tells how a loan ended, with its reason, and lets an auditor check it against the ledger', async () => {
    await open(
      'auditor',
      loan({
        status: 'declined',
        decidedBy: { id: 'a', fullName: 'Asha' },
        decidedAt: '2026-12-11T04:00:00Z',
        declineReason: 'Too little crop',
        note: null,
      }),
    );
    expect(screen.getByText(/Declined by Asha/)).toBeTruthy();
    // The reason, as the lender typed it, is never translated.
    const reason = screen.getByText('Too little crop');
    expect(reason.getAttribute('translate')).toBe('no');
    expect(reason.parentElement?.textContent).toBe('Reason: Too little crop');
    expect(screen.queryByText('What Happens Next')).toBeNull();
    expect(
      await screen.findByText(/Check Against the Ledger|Matches the ledger/i),
    ).toBeTruthy();
    cleanup();
    await open(
      'seller',
      loan({
        status: 'defaulted',
        borrower: { id: 'me', fullName: 'Me' },
        ...{
          amount: RUNNING.amount,
          ratePercent: '12.00',
          dueOn: '2027-06-30',
          interest: '3000.00',
          amountDue: '53000.00',
        },
        decidedAt: '2026-12-11T04:00:00Z',
        closedBy: { id: 's', fullName: 'Nasrin Akter' },
        closedAt: '2027-07-02T04:00:00Z',
      }),
    );
    expect(screen.getByText(/Taken on default by Nasrin Akter/)).toBeTruthy();
    // A receipt now the bank's is not the seller's to open.
    expect(screen.queryByRole('link', { name: /Receipt/ })).toBeNull();
  });

  it('waits for the loan, and offers to try again when it fails', async () => {
    await signedInAs('seller');
    let calls = 0;
    server({
      one: () =>
        ++calls === 1 ? refused(500, 'X') : { body: { data: loan() } },
    });
    await renderPage(<LoanPage id="loan-1" />, '/loans/loan-1');
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
  });
});

describe('a WeGro application’s steps', () => {
  const wegro = (over: Partial<LoanDto> = {}) =>
    loan({ lender: WEGRO, waitingFor: 'operations', ...over });
  const RECORDED = {
    status: 'recorded' as const,
    waitingFor: 'crm' as const,
    recordedBy: { id: 'ops-1', fullName: 'Rafiq Ops' },
    recordedAt: '2026-12-10T05:00:00Z',
    recordNote: 'Receipt and seller checked',
  };
  const OFFERED = {
    ...RECORDED,
    status: 'recommended' as const,
    waitingFor: 'seller' as const,
    recommendedBy: { id: 'crm-1', fullName: 'Shila CRM' },
    recommendedAt: '2026-12-10T06:00:00Z',
    recommended: {
      amount: '40000.00',
      ratePercent: '9.00',
      dueOn: '2027-06-30',
      full: false,
    },
  };
  const posted = (sent: Sent[]) => sent.filter((s) => s.method === 'POST');

  it('lets Operations record it, with or without a note for CRM', async () => {
    const { sent } = await open('operations', wegro({ myStep: true }));
    expect(
      screen.getByText('Waiting for Operations to record it.'),
    ).toBeTruthy();
    // Not a bank's single approval.
    expect(screen.queryByRole('button', { name: 'Approve Loan' })).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Record and Send to CRM' }),
    );
    let dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Record and Send to CRM' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(
      screen.getByRole('button', { name: 'Record and Send to CRM' }),
    );
    dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Note for CRM (Optional)'),
      ' Checked at the gate ',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Record and Send to CRM' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posted(sent).map((s) => [s.url.pathname, s.body])).toEqual([
      ['/api/loans/loan-1/record', {}],
      ['/api/loans/loan-1/record', { note: 'Checked at the gate' }],
    ]);
  });

  it('lets CRM set the terms, no more than asked, or decline', async () => {
    const { sent } = await open('crm', wegro({ ...RECORDED, myStep: true }));
    expect(screen.getByText('WeGro’s Steps')).toBeTruthy();
    expect(screen.getByText(/Recorded by Rafiq Ops/)).toBeTruthy();
    expect(screen.getByText('Receipt and seller checked')).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Set the Terms' }),
    );
    const dialog = await screen.findByRole('dialog');
    // No payment reference: Accounts pays it out later.
    expect(within(dialog).queryByLabelText('Payment Reference')).toBeNull();
    const amount = within(dialog).getByLabelText('Amount Offered');
    await userEvent.clear(amount);
    await userEvent.type(amount, '50000.01');
    await userEvent.type(
      within(dialog).getByLabelText('Interest Rate (% a Year)'),
      '9',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Due Date'),
      '2027-06-30',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Set the Terms' }),
    );
    expect(
      within(dialog).getByText(/no more than the ৳\s?50,000 asked for/),
    ).toBeTruthy();
    await userEvent.clear(amount);
    await userEvent.type(amount, '40000');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Set the Terms' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Decline' }));
    const no = await screen.findByRole('dialog');
    await userEvent.type(within(no).getByLabelText('Reason'), 'Too much');
    await userEvent.click(within(no).getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posted(sent).map((s) => [s.url.pathname, s.body])).toEqual([
      [
        '/api/loans/loan-1/recommend',
        { amount: '40000', ratePercent: '9', dueDate: '2027-06-30' },
      ],
      ['/api/loans/loan-1/decline', { reason: 'Too much' }],
    ]);
  });

  it('shows the seller the lower offer to accept or withdraw, without the office’s notes', async () => {
    const { sent } = await open(
      'seller',
      wegro({
        ...OFFERED,
        recordNote: null,
        borrower: { id: 'me', fullName: 'Me' },
        myStep: true,
      }),
    );
    expect(
      screen.getByText(
        'WeGro offers less than you asked for: accept the terms, or withdraw the application.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText('Terms Offered', { selector: 'h3, div' }),
    ).toBeTruthy();
    expect(
      screen.getByText(/WeGro offers ৳\s?40,000 of the ৳\s?50,000 asked for/),
    ).toBeTruthy();
    expect(screen.queryByText('Operations’ Note:')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Withdraw Application' }),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Accept the Terms' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/9% a year, due 30 Jun 2027/)).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Accept the Terms' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posted(sent)[0]!.url.pathname).toBe('/api/loans/loan-1/accept');
  });

  it('lets Accounts disburse agreed terms with the payment reference, or send them back', async () => {
    const agreed = wegro({
      ...OFFERED,
      status: 'accepted',
      waitingFor: 'accounts',
      myStep: true,
      acceptedAt: '2026-12-10T07:00:00Z',
      sentBackBy: { id: 'acc-1', fullName: 'Nasrin Akter' },
      sentBackAt: '2026-12-10T05:30:00Z',
      sentBackReason: 'Rate is wrong',
      recommended: { ...OFFERED.recommended, amount: '50000.00', full: true },
    });
    const { sent } = await open('accounts', agreed);
    expect(
      screen.getByText('Terms agreed: waiting for Accounts to disburse it.'),
    ).toBeTruthy();
    expect(screen.getByText(/Sent back to CRM by Nasrin Akter/)).toBeTruthy();
    expect(screen.getByText(/Terms set by Shila CRM/)).toBeTruthy();
    expect(screen.getByText(/Terms agreed on/)).toBeTruthy();
    expect(screen.getByText('Rate is wrong')).toBeTruthy();
    expect(screen.getByText('All that was asked for.')).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Disburse Loan' }),
    );
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Pay the seller ৳\s?50,000/)).toBeTruthy();
    await userEvent.type(
      within(dialog).getByLabelText('Bank Reference'),
      'BEFTN-9',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Disburse Loan' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(
      screen.getByRole('button', { name: 'Send Back to CRM' }),
    );
    dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Due date');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Send Back to CRM' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posted(sent).map((s) => [s.url.pathname, s.body])).toEqual([
      ['/api/loans/loan-1/disburse', { paymentReference: 'BEFTN-9' }],
      ['/api/loans/loan-1/send-back', { reason: 'Due date' }],
    ]);
  });

  it('shows others where it waits, with nothing for them to do', async () => {
    await open('auditor', wegro({ ...OFFERED }));
    expect(
      screen.getByText('Waiting for the seller to accept the terms offered.'),
    ).toBeTruthy();
    expect(screen.queryByText('What Happens Next')).toBeNull();
  });

  it('tells Operations and CRM the list is WeGro’s', async () => {
    for (const [role, text] of [
      ['operations', /Record each new one and send it to CRM/],
      ['crm', /Set the terms of each one Operations recorded/],
    ] as const) {
      await signedInAs(role);
      server();
      await renderPage(<LoansPage search={{}} />, '/loans');
      expect(await screen.findByText(text)).toBeTruthy();
      cleanup();
    }
  });
});

describe('a New Loan receipt', () => {
  const receipt = (over: object = {}) =>
    ({
      id: RECEIPT,
      owner: { id: 'me' },
      status: 'issued',
      purpose: 'new_loan',
      ...over,
    }) as unknown as ReceiptDetailDto;

  it('lets its seller apply to a lender, naming what is missing', async () => {
    await signedInAs('seller');
    const sent = server({ list: () => page([loan({ status: 'withdrawn' })]) });
    await renderPage(
      <ReceiptLoanCard receipt={receipt()} />,
      '/warehouse/receipts/x',
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Apply for a Loan' }),
    );
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('radio', { name: 'WeGro' });
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Apply for a Loan' }),
    );
    expect(within(dialog).getByText('Choose whom to apply to.')).toBeTruthy();
    expect(
      within(dialog).getByText('Enter whole months, 1 to 60.'),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('radio', { name: 'BANGLADESH KRISHI BANK' }),
    );
    await userEvent.type(
      within(dialog).getByLabelText('Amount Asked'),
      '50,000',
    );
    await userEvent.type(within(dialog).getByLabelText('Term in Months'), '6');
    await userEvent.type(within(dialog).getByLabelText('Note'), ' Seed ');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Apply for a Loan' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')).toMatchObject({
      url: expect.objectContaining({ pathname: '/api/loans' }),
      body: {
        receiptId: RECEIPT,
        lenderId: 'bank-1',
        amount: '50000',
        termMonths: 6,
        note: 'Seed',
      },
    });
  });

  it('shows the loan it is held for, and the API’s refusal of an application', async () => {
    await signedInAs('seller');
    server({ list: () => page([RUNNING]) });
    await renderPage(
      <ReceiptLoanCard receipt={receipt()} />,
      '/warehouse/receipts/x',
    );
    expect(
      await screen.findByText('This receipt is held for a loan.'),
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Loan from BANGLADESH KRISHI BANK' }),
    ).toBeTruthy();
    cleanup();
    await signedInAs('seller');
    server({
      list: () => page([]),
      write: () => refused(409, 'LOAN_LENDER_INACTIVE'),
    });
    await renderPage(
      <ReceiptLoanCard receipt={receipt()} />,
      '/warehouse/receipts/x',
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Apply for a Loan' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      await within(dialog).findByRole('radio', { name: 'WeGro' }),
    );
    await userEvent.type(within(dialog).getByLabelText('Amount Asked'), '100');
    await userEvent.type(within(dialog).getByLabelText('Term in Months'), '3');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Apply for a Loan' }),
    );
    expect(
      await within(dialog).findByText(
        'This lender is not taking new loan applications.',
      ),
    ).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('is not shown on crop for sale, nor to others', async () => {
    await signedInAs('seller');
    server();
    await renderPage(
      <>
        <ReceiptLoanCard receipt={receipt({ purpose: 'for_sale' })} />
        <ReceiptLoanCard receipt={receipt({ owner: { id: 'someone' } })} />
      </>,
      '/warehouse/receipts/x',
    );
    expect(screen.queryByText('Loan')).toBeNull();
  });
});

describe('a lender’s dashboard', () => {
  it('lists the applications waiting for the bank', async () => {
    await signedInAs('lender');
    server({ list: () => page([loan({ lenderSide: true })], 3) });
    await renderPage(<LenderDashboardPage />, '/dashboard');
    expect(await screen.findByText('3 Applications Waiting')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Karim Mia' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open All Loans' })).toBeTruthy();
    cleanup();
    await signedInAs('lender');
    server({ list: () => page([]) });
    await renderPage(<LenderDashboardPage />, '/dashboard');
    expect(await screen.findByText('No applications waiting')).toBeTruthy();
  });

  it('reads in Bengali, with Bengali digits', async () => {
    await signedInAs('lender');
    server({ list: () => page([loan({ lenderSide: true })], 3) });
    await applyLanguage('bn');
    await renderPage(<LoansPage search={{}} />, '/loans');
    expect(await screen.findAllByText(/৳\s?৫০,০০০/)).toBeTruthy();
    expect(screen.getByText('৬ মাস')).toBeTruthy();
    await applyLanguage('en');
  });
});
