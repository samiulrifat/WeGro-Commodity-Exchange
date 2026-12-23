// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReceiptDetailDto } from '@/api/generated/warehouse';
import { fakeServer, renderPage, signedInAs } from '@/test/render';
import { nextChoices } from './receipt-utils';
import { ReceiptPage } from './receipt-page';
import { ReceiptsList } from './receipts-list';

afterEach(cleanup);

const SITE = '11111111-1111-4111-8111-111111111111';
/** Each render its own id: the app's cache keeps a receipt between renders. */
let n = 0;
const nextId = () =>
  `0x${(++n).toString(16).padStart(8, '0')}${'0'.repeat(56)}`;

const receipt = (over: Partial<ReceiptDetailDto> = {}): ReceiptDetailDto => ({
  id: nextId(),
  site: { id: SITE, name: 'Bogura Central' },
  owner: { kind: 'seller', id: 'me', name: 'Karim Islam' },
  produce: {
    code: 'MAIZE',
    name: 'Maize',
    nameBn: 'ভুট্টা',
    unit: 'kg',
    unitBn: 'কেজি',
  },
  quantity: 2000,
  originalQuantity: 2000,
  unitKg: 100,
  status: 'issued',
  purpose: 'not_chosen',
  parentId: null,
  product: null,
  intake: {
    readings: [],
    placements: [],
    qualityCheck: null,
    bagCount: 40,
    moisturePercent: '13.5',
    intakeDate: '2026-10-01',
    notes: null,
  },
  heldIn: [],
  heldForOrders: 0,
  awaitingPayment: 0,
  releasing: 0,
  openReleaseId: null,
  recheckPending: false,
  expiresOn: '2027-06-30',
  expired: false,
  issuedAt: '2026-10-01T05:00:00.000Z',
  collectedAt: null,
  detailsHash: '0x1',
  verifyUrl: 'http://localhost:5173/verify/receipt/x',
  rechecks: [],
  children: [],
  ...over,
  // The viewer ('me') acts for what they hold.
  actsForHolder: over.actsForHolder ?? (over.owner?.id ?? 'me') === 'me',
});

/** The receipt page of `r`, answering the choice with `answer`. */
async function open(
  r: ReceiptDetailDto,
  answer: (body: unknown) => { status?: number; body: unknown } = (body) => ({
    body: { data: { ...r, purpose: (body as { purpose: string }).purpose } },
  }),
) {
  const sent = fakeServer(({ method, url, body }) => {
    if (method === 'POST' && url.pathname.endsWith('/purpose'))
      return answer(body);
    if (url.pathname === `/api/warehouse-receipts/${r.id}`)
      return { body: { data: r } };
    return undefined;
  });
  await renderPage(<ReceiptPage id={r.id} />, `/warehouse/receipts/${r.id}`);
  await screen.findByText('What Is This Crop For?');
  return sent;
}

describe('what the crop is for', () => {
  it('offers what the ledger allows next, loans to sellers only', () => {
    expect(nextChoices('not_chosen', true)).toEqual([
      'for_sale',
      'new_loan',
      'loan_settlement',
    ]);
    expect(nextChoices('not_chosen', false)).toEqual(['for_sale']);
    expect(nextChoices('for_sale', true)).toEqual([
      'new_loan',
      'loan_settlement',
    ]);
    expect(nextChoices('for_sale', false)).toEqual([]);
    expect(nextChoices('new_loan', false)).toEqual(['for_sale']);
    expect(nextChoices('loan_settlement', true)).toEqual([]);
  });

  it('has the seller choose for a new receipt, which cannot be sold or collected until then', async () => {
    await signedInAs('seller');
    const r = receipt();
    const sent = await open(r);
    expect(
      screen.getByText(/Until you do, it cannot be sold or collected/),
    ).toBeTruthy();
    expect(screen.getByText('Not Chosen')).toBeTruthy();
    // Nothing to collect until it is put up for sale.
    expect(screen.queryByRole('button', { name: 'Collect' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Choose' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save Choice' }),
    );
    expect(within(dialog).getByText('Choose one.')).toBeTruthy();
    expect(within(dialog).getAllByRole('radio')).toHaveLength(3);
    await userEvent.click(
      within(dialog).getByRole('radio', { name: /^New Loan/ }),
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save Choice' }),
    );
    await waitFor(() =>
      expect(sent.find((s) => s.method === 'POST')?.body).toEqual({
        purpose: 'new_loan',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('lets a buyer put bought crop only up for sale, and collect it once it is', async () => {
    await signedInAs('buyer');
    const r = receipt({ owner: { kind: 'buyer', id: 'me', name: 'Rahim' } });
    const sent = await open(r);
    await userEvent.click(screen.getByRole('button', { name: 'Choose' }));
    const dialog = screen.getByRole('dialog');
    // The one choice is already picked.
    expect(within(dialog).getAllByRole('radio')).toHaveLength(1);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save Choice' }),
    );
    await waitFor(() =>
      expect(sent.find((s) => s.method === 'POST')?.body).toEqual({
        purpose: 'for_sale',
      }),
    );
    cleanup();
    await open(
      receipt({
        purpose: 'for_sale',
        owner: { kind: 'buyer', id: 'me', name: 'Rahim' },
      }),
    );
    expect(screen.getByRole('button', { name: 'Collect' })).toBeTruthy();
    // Nothing more a buyer may choose.
    expect(screen.queryByRole('button', { name: 'Use for a Loan' })).toBeNull();
  });

  it('pledges crop for sale for a loan, saying what is held, and shows the refusal', async () => {
    await signedInAs('seller');
    await open(
      receipt({
        purpose: 'for_sale',
        heldForOrders: 300,
        awaitingPayment: 200,
      }),
      () => ({
        status: 409,
        body: {
          statusCode: 409,
          code: 'PURPOSE_PARTS_HELD',
          message: 'held',
          details: { heldForOrders: 300, awaitingPayment: 200, releasing: 0 },
        },
      }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Use for a Loan' }),
    );
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(/wait for its sales to be paid, first: 500 kg/),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('radio', { name: /^Loan Settlement/ }),
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save Choice' }),
    );
    expect(
      await within(dialog).findByText(
        'Cancel its sell orders and collection before changing what this crop is for.',
      ),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('puts a new loan’s crop back up for sale, and leaves a settlement as it is', async () => {
    await signedInAs('seller');
    await open(receipt({ purpose: 'new_loan' }));
    expect(screen.getByText(/New Loan: pledged for a loan/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Put Up for Sale' }),
    );
    expect(
      within(screen.getByRole('dialog')).getByRole('radio', {
        name: /For Sale/,
      }),
    ).toBeTruthy();
    // Escape closes it without a choice.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    cleanup();
    await open(receipt({ purpose: 'loan_settlement' }));
    expect(screen.getByText(/Accounts settles it/)).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /Choose|Sale|Loan/ }),
    ).toBeNull();
  });

  it('shows no choice to anyone but the holder, nor once the crop has left', async () => {
    await signedInAs('seller');
    const other = receipt({
      owner: { kind: 'seller', id: 'someone', name: 'Rahim' },
    });
    fakeServer(({ url }) =>
      url.pathname === `/api/warehouse-receipts/${other.id}`
        ? { body: { data: other } }
        : undefined,
    );
    await renderPage(
      <ReceiptPage id={other.id} />,
      `/warehouse/receipts/${other.id}`,
    );
    await screen.findByText('Receipt Details');
    expect(screen.queryByText('What Is This Crop For?')).toBeNull();
    cleanup();
    const gone = receipt({ status: 'collected', quantity: 0 });
    fakeServer(({ url }) =>
      url.pathname === `/api/warehouse-receipts/${gone.id}`
        ? { body: { data: gone } }
        : undefined,
    );
    await renderPage(
      <ReceiptPage id={gone.id} />,
      `/warehouse/receipts/${gone.id}`,
    );
    await screen.findByText('Receipt Details');
    expect(screen.queryByText('What Is This Crop For?')).toBeNull();
  });

  it('lists a trader’s receipts waiting for their choice on their own tab', async () => {
    await signedInAs('seller');
    const sent = fakeServer(({ url }) =>
      url.pathname === '/api/warehouse-receipts'
        ? {
            body: {
              data: [receipt()],
              meta: { page: 1, limit: 12, total: 1, totalPages: 1 },
            },
          }
        : undefined,
    );
    await renderPage(
      <ReceiptsList search={{ tab: 'to-choose' }} />,
      '/warehouse',
    );
    expect(
      await screen.findByRole('tab', { name: 'Waiting for Your Choice' }),
    ).toBeTruthy();
    expect(await screen.findByText('Not Chosen')).toBeTruthy();
    const params = sent.find(
      (s) => s.url.pathname === '/api/warehouse-receipts',
    )!.url.searchParams;
    expect(params.get('purpose')).toBe('not_chosen');
    expect(params.get('status')).toBe('issued');
    cleanup();
    // Staff choose nothing: no such tab.
    await signedInAs('warehouse');
    fakeServer(() => undefined);
    await renderPage(<ReceiptsList search={{}} />, '/warehouse');
    await screen.findByRole('tab', { name: 'All' });
    expect(
      screen.queryByRole('tab', { name: 'Waiting for Your Choice' }),
    ).toBeNull();
  });
});
