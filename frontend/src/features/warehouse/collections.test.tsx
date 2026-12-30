// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReleaseDto } from '@/api/generated/releases';
import type { ReceiptDetailDto } from '@/api/generated/warehouse';
import type { Role } from '@/app/navigation';
import { applyLanguage } from '@/i18n';
import {
  fakeServer,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import { CollectionsPage, ReleasePage } from './collections-page';
import { ReceiptPage } from './receipt-page';
import { parseReleaseSearch, unitsKg } from './release-utils';

/** A paragraph whose text, typed parts and labels together, reads `text`. */
const para = (text: string) => (_: string, el: Element | null) =>
  el?.tagName === 'P' && el.textContent === text;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const RECEIPT = `0x3f9a2c1b${'0'.repeat(56)}`;
const REL = '22222222-2222-4222-8222-222222222222';
const SITE = '11111111-1111-4111-8111-111111111111';
const page = <T,>(data: T[], totalPages = 1) => ({
  data,
  meta: { page: 1, limit: 12, total: data.length, totalPages },
});
const failure = (status: number, code: string, details = {}): Reply => ({
  status,
  body: { statusCode: status, code, message: code, details },
});
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

const release = (over: Partial<ReleaseDto> = {}): ReleaseDto => ({
  id: REL,
  receipt: {
    id: RECEIPT,
    quantity: 5000,
    unitKg: 100,
    expiresOn: '2027-04-12',
  },
  product: { code: 'MAIZE-BOG', name: 'Maize', nameBn: 'ভুট্টা' },
  site: { id: SITE, name: 'Bogura Central' },
  holder: { id: 'me', fullName: 'Karim Islam' },
  collector: null,
  quantity: 2000,
  handedOver: null,
  status: 'requested',
  code: null,
  codeLocked: false,
  codeSentAt: '2026-12-01T05:00:00.000Z',
  handoverNotes: null,
  handedOverAt: null,
  operator: null,
  disputeReason: null,
  disputedBy: null,
  disputedAt: null,
  resolutionReason: null,
  requestedAt: '2026-12-01T05:00:00.000Z',
  closedAt: null,
  txHash: null,
  createdAt: '2026-12-01T05:00:00.000Z',
  ...over,
});

async function show(
  role: Role,
  ui: React.ReactNode,
  path: string,
  answer: (s: Sent) => Reply | undefined,
) {
  await signedInAs(role);
  // A receipt page also asks for its settlements: none here.
  const sent = fakeServer((s) =>
    s.url.pathname.startsWith('/api/loan-settlements/receipt/')
      ? { body: { data: { settlements: [] } } }
      : answer(s),
  );
  const view = await renderPage(ui, path);
  return { sent, ...view };
}

/** One collection's page, answering its reads with `r` and writes with `write`. */
const one = (
  role: Role,
  r: ReleaseDto,
  write: (s: Sent) => Reply = () => ({ body: { data: r } }),
) =>
  show(role, <ReleasePage id={REL} />, `/warehouse/collections/${REL}`, (s) =>
    s.method === 'GET' ? { body: { data: r } } : write(s),
  );

describe('the collections search', () => {
  it('keeps a known tab, a search and a page', () => {
    expect(
      parseReleaseSearch({ tab: 'disputed', q: ' WR-1 ', page: '2' }),
    ).toEqual({ tab: 'disputed', q: 'WR-1', page: 2 });
    expect(parseReleaseSearch({ tab: 'open', q: '  ', page: '1' })).toEqual({});
  });

  it('reads whole units typed in either script', () => {
    expect(unitsKg('১,০০০', 100, 2000)).toBe(1000);
    expect(unitsKg('150', 100, 2000)).toBeNull();
    expect(unitsKg('2100', 100, 2000)).toBeNull();
    expect(unitsKg('lots', 100, 2000)).toBeNull();
    expect(unitsKg('0', 100, 2000)).toBeNull();
    expect(unitsKg('0', 100, 2000, 0)).toBe(0);
    // A receipt in 70 kg units.
    expect(unitsKg('৪৯০', 70, 700)).toBe(490);
    expect(unitsKg('500', 70, 700)).toBeNull();
  });
});

describe('the collections list', () => {
  it('shows a trader their open ones first, by tab, search and page', async () => {
    const { sent, router } = await show(
      'seller',
      <CollectionsPage search={{}} />,
      '/warehouse/collections',
      () => ({ body: page([release()], 2) }),
    );
    expect(
      await screen.findByRole('heading', { name: 'My Collections' }),
    ).toBeTruthy();
    expect(
      await screen.findByRole('link', { name: 'Maize · 2,000 kg' }),
    ).toBeTruthy();
    expect(sent[0]!.url.searchParams.get('status')).toBe('open');
    await userEvent.click(screen.getByRole('tab', { name: 'Collected' }));
    expect(router.state.location.search).toMatchObject({ tab: 'closed' });
    await userEvent.click(screen.getByRole('tab', { name: 'Open' }));
    expect(router.state.location.search).not.toHaveProperty('tab');
    await userEvent.type(
      screen.getByPlaceholderText('Receipt number or product'),
      'maize{Enter}',
    );
    expect(router.state.location.search).toMatchObject({ q: 'maize' });
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(router.state.location.search).toMatchObject({ page: 2 });
  });

  it('asks for every status on the All tab, and says how to start', async () => {
    const { sent } = await show(
      'buyer',
      <CollectionsPage search={{ tab: 'all' }} />,
      '/warehouse/collections',
      () => ({ body: page([]) }),
    );
    expect(await screen.findByText('No collections yet.')).toBeTruthy();
    expect(
      screen.getByText('Open one of your receipts and choose Collect.'),
    ).toBeTruthy();
    expect(sent[0]!.url.searchParams.has('status')).toBe(false);
  });

  it('gives the site its gate queue, and the office its disputes', async () => {
    await show(
      'warehouse',
      <CollectionsPage search={{ q: 'nobody' }} />,
      '/warehouse/collections',
      () => ({ body: page([]) }),
    );
    expect(await screen.findByText('No collections match.')).toBeTruthy();
    expect(
      screen.getByText(
        'Crop to hand over at your site. The collector brings a code.',
      ),
    ).toBeTruthy();
    cleanup();
    await show(
      'admin',
      <CollectionsPage search={{ tab: 'disputed' }} />,
      '/warehouse/collections',
      () => ({ body: page([]) }),
    );
    expect(await screen.findByText('No disputed collections.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Collections' })).toBeTruthy();
  });

  it('offers to try again when the list cannot load', async () => {
    let fail = true;
    await show(
      'auditor',
      <CollectionsPage search={{}} />,
      '/warehouse/collections',
      () => (fail ? failure(500, 'INTERNAL') : { body: page([]) }),
    );
    fail = false;
    await userEvent.click(
      await screen.findByRole('button', { name: /try again/i }),
    );
    expect(await screen.findByText('No open collections.')).toBeTruthy();
  });
});

describe('one collection', () => {
  it('shows the holder the gate code, and lets them send a new one or take it back', async () => {
    const { sent } = await one(
      'seller',
      release({
        code: '482913',
        collector: { name: 'Abdul Karim', phone: '+8801712345678' },
        codeLocked: true,
      }),
    );
    expect(await screen.findByText('482913')).toBeTruthy();
    expect(
      screen.getByText('Sent by SMS to Abdul Karim. Show it at the gate.'),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'The code was entered wrong too many times. Send a new one.',
      ),
    ).toBeTruthy();
    // Their own: no holder line, and no hand-over or settling.
    expect(screen.queryByText('Holder')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Hand Over' })).toBeNull();

    await userEvent.click(
      screen.getByRole('button', { name: 'Send a New Code' }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Send a New Code',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Take Back' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Take Back',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent).map((s) => s.url.pathname)).toEqual([
      `/api/releases/${REL}/code`,
      `/api/releases/${REL}/cancel`,
    ]);
  });

  it('lets the holder dispute it, with a reason', async () => {
    const { sent } = await one('seller', release({ code: '482913' }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Dispute' }),
    );
    const dialog = screen.getByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Reason'),
      'Turned away',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Dispute' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)[0]!.body).toEqual({ reason: 'Turned away' });
    expect(
      screen.getByText('Sent to you by SMS. Show it at the gate.'),
    ).toBeTruthy();
  });

  it('hands the crop over at the gate with the collector’s code', async () => {
    let refuse = true;
    const { sent } = await one(
      'warehouse',
      release({
        holder: { id: 'h1', fullName: 'Karim Islam' },
        collector: { name: 'Abdul Karim', phone: '+8801712345678' },
      }),
      () =>
        refuse
          ? failure(422, 'RELEASE_CODE_WRONG', { triesLeft: 4 })
          : { body: { data: release({ status: 'closed' }) } },
    );
    expect(await screen.findByText('Karim Islam')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Hand Over' }));
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(/Ask Abdul Karim for the gate code/),
    ).toBeTruthy();
    const go = within(dialog).getByRole('button', { name: 'Hand Over' });
    await userEvent.click(go);
    expect(within(dialog).getByText('Enter the 6-digit code.')).toBeTruthy();
    expect(writes(sent)).toEqual([]);

    const quantity = within(dialog).getByLabelText('Kilograms Handed Over');
    await userEvent.clear(quantity);
    await userEvent.type(quantity, '150');
    await userEvent.click(go);
    expect(
      within(dialog).getByText('Enter whole units of 100 kg, up to 2,000 kg.'),
    ).toBeTruthy();
    await userEvent.clear(quantity);
    await userEvent.type(quantity, '১৮০০');
    await userEvent.type(within(dialog).getByLabelText('Gate Code'), '১২৩৪৫৬');
    await userEvent.type(
      within(dialog).getByLabelText('What It Went Out On'),
      'Truck, 36 bags',
    );
    await userEvent.click(go);
    expect(
      await within(dialog).findByText(
        'That collection code is not right. 4 tries left.',
      ),
    ).toBeTruthy();
    refuse = false;
    await userEvent.click(go);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent).at(-1)!.body).toEqual({
      quantity: 1800,
      code: '123456',
      notes: 'Truck, 36 bags',
    });
  });

  it('confirms a hand-over already recorded with the same kilograms again', async () => {
    await one(
      'warehouse',
      release({
        status: 'handed_over',
        handedOver: 1500,
        handedOverAt: '2026-12-01T06:00:00.000Z',
        handoverNotes: 'Truck, 30 bags',
        operator: { id: 'op', fullName: 'Anwar Bepari' },
        holder: null,
      }),
    );
    expect(
      await screen.findByText(para('Hand-Over Notes: Truck, 30 bags')),
    ).toBeTruthy();
    expect(screen.getByText('Anwar Bepari')).toBeTruthy();
    // What people typed is kept as written in either language.
    expect(screen.getByText('Truck, 30 bags').getAttribute('translate')).toBe(
      'no',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Hand Over' }));
    const dialog = screen.getByRole('dialog');
    const quantity = within(dialog).getByLabelText<HTMLInputElement>(
      'Kilograms Handed Over',
    );
    expect(quantity.value).toBe('1500');
    expect(quantity.readOnly).toBe(true);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Hand Over' }));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('has an admin settle a dispute: what left, or nothing', async () => {
    const { sent } = await one(
      'admin',
      release({
        status: 'disputed',
        holder: { id: 'h1', fullName: 'Karim Islam' },
        disputeReason: 'The collector says 2 bags are short',
        disputedBy: 'operator',
        disputedAt: '2026-12-01T06:00:00.000Z',
      }),
    );
    expect(
      await screen.findByText(
        para('Disputed by the Site: The collector says 2 bags are short'),
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Waiting for an admin to settle it.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Settle' }));
    let dialog = screen.getByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Settle' }),
    );
    expect(
      within(dialog).getByText(
        'Enter whole units of 100 kg, from 0 to 2,000 kg.',
      ),
    ).toBeTruthy();
    await userEvent.type(
      within(dialog).getByLabelText('Kilograms That Left'),
      '0',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Reason'),
      'Nothing left the warehouse',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Settle' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await userEvent.click(screen.getByRole('button', { name: 'Settle' }));
    dialog = screen.getByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Kilograms That Left'),
      '1800',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Reason'),
      'Weighed again',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Settle' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent).map((s) => s.body)).toEqual([
      { quantity: 0, reason: 'Nothing left the warehouse' },
      { quantity: 1800, reason: 'Weighed again' },
    ]);
  });

  it('tells others a dispute waits for an admin, and how it was settled', async () => {
    await one(
      'seller',
      release({
        status: 'disputed',
        disputeReason: 'Turned away',
        disputedBy: 'holder',
      }),
    );
    expect(
      await screen.findByText(para('Disputed by the Holder: Turned away')),
    ).toBeTruthy();
    expect(screen.getByText('Waiting for an admin to settle it.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Dispute' })).toBeNull();
    cleanup();
    await one(
      'auditor',
      release({
        status: 'closed',
        handedOver: 1800,
        disputeReason: 'Short',
        resolutionReason: 'Weighed again',
        closedAt: '2026-12-02T06:00:00.000Z',
        product: null,
        requestedAt: null,
      }),
    );
    expect(
      await screen.findByText(para('Settled by an Admin: Weighed again')),
    ).toBeTruthy();
    expect(screen.getByText(para('Disputed by the Site: Short'))).toBeTruthy();
    // No product: the receipt names it.
    expect(
      screen.getByRole('heading', { name: 'WR-3F9A2C1B · 2,000 kg' }),
    ).toBeTruthy();
  });

  it('reads in Bengali, with Bengali digits', async () => {
    await one(
      'seller',
      release({
        code: '482913',
        collector: { name: 'Abdul Karim', phone: '+8801712345678' },
      }),
    );
    await screen.findByText('482913');
    await applyLanguage('bn');
    expect(
      await screen.findByRole('heading', { name: 'ভুট্টা · ২,০০০ কেজি' }),
    ).toBeTruthy();
    expect(screen.getByText('৪৮২৯১৩')).toBeTruthy();
    expect(screen.getByText('গেটে অপেক্ষায়')).toBeTruthy();
    await applyLanguage('en');
  });

  it('offers to try again when it cannot load', async () => {
    let fail = true;
    await show(
      'seller',
      <ReleasePage id={REL} />,
      `/warehouse/collections/${REL}`,
      () =>
        fail
          ? failure(404, 'RELEASE_NOT_FOUND')
          : { body: { data: release() } },
    );
    expect(
      await screen.findByText('This collection could not be found.'),
    ).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(
      await screen.findByRole('heading', { name: 'Maize · 2,000 kg' }),
    ).toBeTruthy();
  });
});

describe('collecting from a receipt', () => {
  const receipt = (over: Partial<ReceiptDetailDto> = {}): ReceiptDetailDto =>
    ({
      id: RECEIPT,
      site: { id: SITE, name: 'Bogura Central' },
      owner: { kind: 'seller', id: 'me', name: 'Karim Islam' },
      produce: {
        code: 'MAIZE',
        name: 'Maize',
        nameBn: 'ভুট্টা',
        unit: 'kg',
        unitBn: 'কেজি',
      },
      quantity: 5000,
      originalQuantity: 5000,
      status: 'issued',
      purpose: 'for_sale',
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
      expiresOn: '2099-01-01',
      expired: false,
      issuedAt: '2026-10-01T05:00:00.000Z',
      collectedAt: null,
      detailsHash: '0x1',
      verifyUrl: `http://localhost:5173/verify/receipt/${RECEIPT}`,
      rechecks: [],
      children: [],
      unitKg: 100,
      ...over,
      // The viewer ('me') acts for what they hold.
      actsForHolder: over.actsForHolder ?? (over.owner?.id ?? 'me') === 'me',
    }) as ReceiptDetailDto;

  const at = (
    r: ReceiptDetailDto,
    write: (s: Sent) => Reply = () => ({ body: { data: release() } }),
  ) =>
    show(
      'seller',
      <ReceiptPage id={RECEIPT} />,
      `/warehouse/receipts/${RECEIPT}`,
      (s) => (s.method === 'GET' ? { body: { data: r } } : write(s)),
    );

  it('asks for whole units of what is free, collected by someone named', async () => {
    let refuse = true;
    const { sent, router } = await at(receipt({ heldForOrders: 1500 }), () =>
      refuse
        ? failure(422, 'PHONE_INVALID')
        : { status: 201, body: { data: release() } },
    );
    expect(
      await screen.findByText('1,500 kg is held for your sell orders.'),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Collect' }));
    const dialog = screen.getByRole('dialog');
    const quantity = within(dialog).getByLabelText<HTMLInputElement>(
      'Kilograms to Collect',
    );
    expect(quantity.value).toBe('3500');
    await userEvent.clear(quantity);
    await userEvent.type(quantity, '3600');
    await userEvent.click(
      within(dialog).getByRole('checkbox', {
        name: 'Someone else will collect it',
      }),
    );
    const go = within(dialog).getByRole('button', { name: 'Ask to Collect' });
    await userEvent.click(go);
    expect(
      within(dialog).getByText('Enter whole units of 100 kg, up to 3,500 kg.'),
    ).toBeTruthy();
    expect(within(dialog).getByText('Enter their name.')).toBeTruthy();
    expect(within(dialog).getByText('Enter their mobile number.')).toBeTruthy();
    expect(writes(sent)).toEqual([]);

    await userEvent.clear(quantity);
    await userEvent.type(quantity, '2000');
    await userEvent.type(
      within(dialog).getByLabelText('Their Name'),
      'Abdul Karim',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Their Mobile Number'),
      '01712345678',
    );
    await userEvent.click(go);
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    refuse = false;
    await userEvent.click(go);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/warehouse/collections/${REL}`,
      ),
    );
    expect(writes(sent).at(-1)!.body).toEqual({
      receiptId: RECEIPT,
      quantity: 2000,
      collector: { name: 'Abdul Karim', phone: '01712345678' },
    });
  });

  it('collects by the holder themselves unless told otherwise', async () => {
    const { sent } = await at(receipt());
    await userEvent.click(
      await screen.findByRole('button', { name: 'Collect' }),
    );
    const dialog = screen.getByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Collect' }));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Collect' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Ask to Collect',
      }),
    );
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(writes(sent)[0]!.body).toEqual({
      receiptId: RECEIPT,
      quantity: 5000,
    });
  });

  it('points to the collection under way, or says nothing is free', async () => {
    await at(receipt({ releasing: 2000, openReleaseId: REL }));
    expect(
      await screen.findByText('2,000 kg is being collected.'),
    ).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: 'Open the Collection' })
        .getAttribute('href'),
    ).toBe(`/warehouse/collections/${REL}`);
    cleanup();
    await at(receipt({ heldForOrders: 5000 }));
    expect(
      await screen.findByText(
        'Nothing is free to collect: it is all held for your sell orders.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Collect' })).toBeNull();
  });

  describe('a lender’s own crop', () => {
    const WEGRO = '00000000-0000-4000-8000-000000000001';
    const wegros = (over: Partial<ReceiptDetailDto> = {}) =>
      receipt({
        owner: { kind: 'lender', id: WEGRO, name: 'WeGro', nameBn: 'উইগ্রো' },
        product: { code: 'MAIZE-BOG', name: 'Maize, Bogura', nameBn: null },
        quantity: 400,
        unitKg: 50,
        actsForHolder: true,
        ...over,
      } as Partial<ReceiptDetailDto>);
    const book = {
      product: { code: 'MAIZE-BOG', name: 'Maize, Bogura', nameBn: null },
      priceUnit: 'KG',
      priceUnitSymbol: 'kg',
      priceUnitSymbolBn: 'কেজি',
      priceUnitSize: 1,
      tick: '0.10',
      active: true,
      referencePrice: '30.00',
      low: '27.00',
      high: '33.00',
      lastPrice: '30.00',
      traded: false,
      bids: [],
      asks: [],
      day: {
        change: '0.00',
        changePercent: '0.00',
        high: null,
        low: null,
        volume: 0,
        trades: 0,
      },
    };
    const asAdmin = (r: ReceiptDetailDto, write: (s: Sent) => Reply) =>
      show(
        'admin',
        <ReceiptPage id={RECEIPT} />,
        `/warehouse/receipts/${RECEIPT}`,
        (s) =>
          s.method !== 'GET'
            ? write(s)
            : s.url.pathname === '/api/orders/book/MAIZE-BOG' ||
                s.url.pathname.startsWith('/api/orders/book')
              ? { body: { data: book } }
              : { body: { data: r } },
      );

    it('is sold from its receipt, in whole units of it, as the lender’s', async () => {
      const { sent, router } = await asAdmin(wegros(), () => ({
        status: 201,
        body: { data: { id: 'o9', status: 'open' } },
      }));
      expect(await screen.findByText('· held as a lender')).toBeTruthy();
      expect(screen.getByText('WeGro')).toBeTruthy();
      expect(screen.getByText('Sell on the Exchange')).toBeTruthy();
      await userEvent.click(
        screen.getByRole('button', { name: 'Place Sell Order' }),
      );
      const dialog = await screen.findByRole('dialog');
      // The receipt is already chosen: no picker, its unit the least.
      expect(
        within(dialog).queryByRole('combobox', { name: 'Warehouse Receipt' }),
      ).toBeNull();
      expect(within(dialog).getByText(/400 kg in units of 50 kg/)).toBeTruthy();
      expect(
        (within(dialog).getByLabelText('Least at Once') as HTMLInputElement)
          .value,
      ).toBe('50');
      await userEvent.type(
        within(dialog).getByLabelText('Quantity (kg)'),
        '200',
      );
      await userEvent.type(within(dialog).getByLabelText(/^Price per/), '31');
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Place Sell Order' }),
      );
      await waitFor(() =>
        expect(router.state.location.pathname).toBe('/exchange/orders/o9'),
      );
      expect(sent.filter((s) => s.method === 'POST').at(-1)).toMatchObject({
        url: expect.objectContaining({ pathname: '/api/orders/asks' }),
        body: {
          receiptId: RECEIPT,
          quantity: 200,
          minQuantity: 50,
          price: '31',
        },
      });
    });

    it('offers no sale when nothing is free, or to who does not act for it', async () => {
      await asAdmin(wegros({ heldForOrders: 380 }), () => ({ body: {} }));
      await screen.findByText('Sell on the Exchange');
      expect(
        screen.getAllByText(
          'Nothing is free to collect: it is all held for your sell orders.',
        ).length,
      ).toBeGreaterThan(0);
      expect(
        screen.queryByRole('button', { name: 'Place Sell Order' }),
      ).toBeNull();
      cleanup();
      await asAdmin(wegros({ actsForHolder: false }), () => ({ body: {} }));
      await screen.findByText('Receipt Details');
      expect(screen.queryByText('Sell on the Exchange')).toBeNull();
      expect(screen.queryByText('Collect From the Warehouse')).toBeNull();
    });

    it('is always collected by someone named', async () => {
      const { sent } = await asAdmin(wegros(), () => ({
        status: 201,
        body: { data: release() },
      }));
      await userEvent.click(
        await screen.findByRole('button', { name: 'Collect' }),
      );
      const dialog = await screen.findByRole('dialog');
      expect(
        within(dialog).getByText(
          'Name who will collect: the code goes to them by SMS, to give at the gate once they have the crop.',
        ),
      ).toBeTruthy();
      expect(
        within(dialog).queryByRole('checkbox', {
          name: 'Someone else will collect it',
        }),
      ).toBeNull();
      expect(within(dialog).getByLabelText('Their Name')).toBeTruthy();
      expect(within(dialog).getByLabelText('Their Mobile Number')).toBeTruthy();
      expect(sent.filter((s) => s.method === 'POST')).toEqual([]);
    });
  });

  it('offers nothing to someone else’s receipt', async () => {
    await at(receipt({ owner: { kind: 'seller', id: 'f1', name: 'Other' } }));
    await screen.findByText('Receipt Details');
    expect(screen.queryByText('Collect From the Warehouse')).toBeNull();
  });
});
