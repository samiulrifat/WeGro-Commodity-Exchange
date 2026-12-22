// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { useSearch } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/app/navigation';
import { applyLanguage } from '@/i18n';
import {
  fakeServer,
  recordForms,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import { ordersApi } from '@/api/generated/orders';
import { store } from '@/store/store';
import './api';
import { BookPage } from './book-page';
import { addDays, wholeUnits } from './exchange-utils';
import { MarketsPage } from './markets-page';
import { OrderPage, OrdersPage } from './orders-page';
import { TradePage, TradesPage } from './trades-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const maize = {
  code: 'MAIZE-BOG',
  name: 'Maize, Bogura',
  nameBn: 'ভুট্টা, বগুড়া',
};

const paged = (data: unknown[], totalPages = 1) => ({
  body: {
    data,
    meta: { page: 1, limit: 20, total: data.length, totalPages },
  },
});

const failed: Reply = {
  status: 500,
  body: { statusCode: 500, message: 'boom', code: 'INTERNAL_ERROR' },
};

/** Today, before any trade: no change from the opening price. */
const quiet = {
  change: '0.00',
  changePercent: '0.00',
  high: null,
  low: null,
  volume: 0,
  trades: 0,
};

/** A product's history with no trades in it. */
const noHistory = () => ({
  body: {
    data: {
      product: maize,
      priceUnit: 'KG',
      priceUnitSymbol: 'kg',
      priceUnitSymbolBn: 'কেজি',
      priceUnitSize: 1,
      range: '3m',
      from: '2026-09-10',
      days: [],
    },
  },
});

const book = (over: object = {}) => ({
  product: maize,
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
  bids: [{ price: '29.50', quantity: 400, orders: 1 }],
  asks: [{ price: '30.50', quantity: 1000, orders: 2 }],
  day: quiet,
  ...over,
});

const order = (over: object = {}) => ({
  id: 'o1',
  product: maize,
  side: 'bid',
  status: 'open',
  stopReason: null,
  receiptId: null,
  price: '29.50',
  priceUnit: 'KG',
  priceUnitSymbol: 'kg',
  priceUnitSymbolBn: 'কেজি',
  priceUnitSize: 1,
  quantity: 1000,
  filled: 600,
  remaining: 400,
  minQuantity: 100,
  endsOn: '2026-12-10',
  expiresAt: '2026-12-10T17:59:59Z',
  placedAt: '2026-12-03T06:00:00Z',
  closedAt: null,
  txHash: '0xabc',
  ...over,
});

const trade = (over: object = {}) => ({
  id: 17,
  product: maize,
  quantity: 600,
  price: '29.50',
  priceUnit: 'KG',
  priceUnitSymbol: 'kg',
  priceUnitSymbolBn: 'কেজি',
  priceUnitSize: 1,
  total: '17700.00',
  tradedAt: '2026-12-03T06:00:00Z',
  status: 'paid',
  dueAt: '2026-12-08T06:00:00Z',
  paidAt: '2026-12-04T06:00:00Z',
  expiredAt: null,
  txHash: '0xdef',
  mySide: 'bought',
  buy: { orderId: 'o1', receiptId: '0xnew' },
  ...over,
});

const receipt = (over: object = {}) => ({
  id: `0x${'ab'.repeat(32)}`,
  product: { code: 'MAIZE-BOG', name: 'Maize, Bogura', nameBn: 'ভুট্টা' },
  quantity: 2000,
  unitKg: 50,
  expiresOn: '2027-03-01',
  expired: false,
  status: 'issued',
  purpose: 'for_sale',
  ...over,
});

/** A fake API: GETs from `get` by path, writes from `write`. */
async function serve(
  role: Role,
  get: Record<string, () => Reply>,
  write: (s: Sent) => Reply | undefined = () => ({ body: { data: order() } }),
  extraRoles?: Role[],
) {
  await signedInAs(role, extraRoles);
  return fakeServer((s) =>
    s.method === 'GET' ? get[s.url.pathname]?.() : write(s),
  );
}

/** A list page fed the address's search, as its route does. */
function Live({ page: Page }: { page: typeof OrdersPage }) {
  return <Page search={useSearch({ strict: false })} />;
}

describe('the markets', () => {
  const market = (over: object = {}) => ({
    product: maize,
    priceUnit: 'KG',
    priceUnitSymbol: 'kg',
    priceUnitSymbolBn: 'কেজি',
    priceUnitSize: 1,
    active: true,
    referencePrice: '30.00',
    lastPrice: '30.00',
    bestBid: '29.50',
    bestAsk: null,
    traded: false,
    day: quiet,
    ...over,
  });

  it('lists each product with its prices, opening its book', async () => {
    await serve('buyer', {
      '/api/markets': () =>
        paged(
          [
            market(),
            market({
              product: { code: 'WHEAT-RNG', name: 'Wheat, Rangpur' },
              active: false,
              traded: true,
              lastPrice: '45.20',
              bestBid: null,
              bestAsk: '46.00',
              day: {
                change: '-0.80',
                changePercent: '-1.74',
                high: '46.00',
                low: '45.20',
                volume: 1200,
                trades: 3,
              },
            }),
          ],
          2,
        ),
    });
    const { router } = await renderPage(
      <Live page={MarketsPage} />,
      '/exchange',
    );
    const link = await screen.findByRole('link', { name: 'Maize, Bogura' });
    expect(link.getAttribute('href')).toBe('/exchange/products/MAIZE-BOG');
    const maizeCard = link.closest('article')!;
    expect(within(maizeCard).getByText('Opening Price')).toBeTruthy();
    expect(within(maizeCard).getByText(/৳\s?29\.50/)).toBeTruthy();
    const wheat = screen
      .getByRole('link', { name: 'Wheat, Rangpur' })
      .closest('article')!;
    expect(within(wheat).getByText('Last Price')).toBeTruthy();
    expect(within(wheat).getByText('Paused')).toBeTruthy();
    expect(within(wheat).getByText('—')).toBeTruthy();

    await userEvent.type(screen.getByRole('searchbox'), 'wheat');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: 'wheat' });
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(router.state.location.search).toEqual({ q: 'wheat', page: 2 });
  });

  it('says when nothing is traded or nothing matches, and retries after an error', async () => {
    let answer: Reply = paged([]);
    await serve('buyer', { '/api/markets': () => answer });
    await renderPage(<MarketsPage search={{}} />, '/exchange');
    expect(await screen.findByText('No Products Traded Yet')).toBeTruthy();
    cleanup();
    await renderPage(<MarketsPage search={{ q: 'zzz' }} />, '/exchange?q=zzz');
    expect(await screen.findByText('Nothing matches your search')).toBeTruthy();
    cleanup();
    answer = failed;
    await renderPage(<MarketsPage search={{ q: 'err' }} />, '/exchange?q=err');
    const retry = await screen.findByRole('button', { name: /Try Again/ });
    answer = paged([market()]);
    await userEvent.click(retry);
    expect(await screen.findByText('Maize, Bogura')).toBeTruthy();
  });
});

describe('a product’s order book', () => {
  const open = async (
    role: Role,
    b: object = book(),
    extra: Record<string, () => Reply> = {},
    write?: (s: Sent) => Reply | undefined,
    extraRoles?: Role[],
  ) => {
    const sent = await serve(
      role,
      {
        '/api/products/MAIZE-BOG/book': () => ({ body: { data: b } }),
        '/api/products/MAIZE-BOG/history': noHistory,
        ...extra,
      },
      write,
      extraRoles,
    );
    const view = await renderPage(
      <BookPage code="MAIZE-BOG" />,
      '/exchange/products/MAIZE-BOG',
    );
    await screen.findByRole('heading', { name: 'Maize, Bogura' });
    return { sent, ...view };
  };

  it('shows the best prices on each side with their kilograms, and today’s limit', async () => {
    await open('buyer');
    expect(screen.getByText('Opening Price')).toBeTruthy();
    expect(screen.getByText(/27.*–.*33/)).toBeTruthy();
    const bids = screen.getByRole('heading', {
      name: 'Buy Orders',
    }).parentElement!;
    expect(within(bids).getByText('400 kg')).toBeTruthy();
    const asks = screen.getByRole('heading', {
      name: 'Sell Orders',
    }).parentElement!;
    expect(within(asks).getByText('1,000 kg')).toBeTruthy();
    expect(within(asks).getByText('2')).toBeTruthy();
    // A buyer buys, and may sell what they hold; no admin action.
    expect(screen.getByRole('button', { name: 'Buy' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sell' })).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Set Opening Price' }),
    ).toBeNull();
  });

  it('shows the last price once traded, and empty sides', async () => {
    await open(
      'seller',
      book({ traded: true, lastPrice: '31.00', bids: [], asks: [] }),
    );
    expect(screen.getByText('Last Price')).toBeTruthy();
    expect(screen.getByText('No buy orders waiting.')).toBeTruthy();
    expect(screen.getByText('No sell orders waiting.')).toBeTruthy();
    // A seller only sells.
    expect(screen.queryByRole('button', { name: 'Buy' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sell' })).toBeTruthy();
  });

  it('takes no order while paused or before an opening price', async () => {
    await open('buyer', book({ active: false }));
    expect(screen.getByText(/paused: it takes no new orders/)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Buy' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    cleanup();
    await open(
      'buyer',
      book({ referencePrice: null, low: null, high: null, lastPrice: null }),
    );
    expect(
      screen.getByText(/once an admin sets its opening price/),
    ).toBeTruthy();
    expect(screen.getAllByText('—').length).toBe(2);
    expect(
      (screen.getByRole('button', { name: 'Sell' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('shows an error and tries again', async () => {
    let answer: Reply = failed;
    await serve('buyer', { '/api/products/MAIZE-BOG/book': () => answer });
    await renderPage(
      <BookPage code="MAIZE-BOG" />,
      '/exchange/products/MAIZE-BOG',
    );
    const retry = await screen.findByRole('button', { name: /Try Again/ });
    answer = { body: { data: book() } };
    await userEvent.click(retry);
    expect(
      await screen.findByRole('heading', { name: 'Maize, Bogura' }),
    ).toBeTruthy();
  });

  it('names the product and its price unit in Bengali for a Bengali reader', async () => {
    await serve('buyer', {
      '/api/products/MAIZE-BOG/book': () => ({
        body: {
          data: book({
            priceUnitSize: 40,
            bids: [{ price: '1200.00', quantity: 400, orders: 1 }],
          }),
        },
      }),
    });
    await applyLanguage('bn');
    await renderPage(
      <BookPage code="MAIZE-BOG" />,
      '/exchange/products/MAIZE-BOG',
    );
    expect(
      await screen.findByRole('heading', { name: 'ভুট্টা, বগুড়া' }),
    ).toBeTruthy();
    expect(screen.getByText(/১,২০০.*\/ ৪০ /)).toBeTruthy();
    await applyLanguage('en');
  });

  it('closes its dialogs with Escape', async () => {
    await open('admin', book(), {}, undefined, ['buyer']);
    await userEvent.click(screen.getByRole('button', { name: 'Buy' }));
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(
      screen.getByRole('button', { name: 'Set Opening Price' }),
    );
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  describe('an admin', () => {
    it('sets the opening price until it first trades', async () => {
      let reply: Reply = {
        status: 409,
        body: {
          statusCode: 409,
          message: 'traded',
          code: 'OPENING_PRICE_LOCKED',
        },
      };
      const { sent } = await open('admin', book(), {}, () => reply);
      expect(screen.queryByRole('button', { name: 'Buy' })).toBeNull();
      await userEvent.click(
        screen.getByRole('button', { name: 'Set Opening Price' }),
      );
      const dialog = await screen.findByRole('dialog');
      const field = within(dialog).getByLabelText('Opening Price');
      await userEvent.clear(field);
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Set Opening Price' }),
      );
      expect(
        within(dialog).getByText('Enter a price within today’s limit'),
      ).toBeTruthy();
      await userEvent.type(field, '31.50');
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Set Opening Price' }),
      );
      expect(await within(dialog).findByRole('alert')).toBeTruthy();
      reply = { body: { data: book({ referencePrice: '31.50' }) } };
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Set Opening Price' }),
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      const puts = sent.filter((s) => s.method === 'PUT');
      expect(puts.at(-1)).toMatchObject({
        url: expect.objectContaining({
          pathname: '/api/products/MAIZE-BOG/opening-price',
        }),
        body: { price: '31.50' },
      });
    });

    it('cannot once it has traded, and closes the dialog with Back', async () => {
      await open('super_admin', book({ traded: true }));
      expect(
        screen.queryByRole('button', { name: 'Set Opening Price' }),
      ).toBeNull();
      cleanup();
      await open('admin');
      await userEvent.click(
        screen.getByRole('button', { name: 'Set Opening Price' }),
      );
      await userEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', {
          name: 'Back',
        }),
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
  });

  describe('a buy order', () => {
    it('checks each field, says nothing is held, and opens the order once placed', async () => {
      let reply: Reply = {
        status: 422,
        body: {
          statusCode: 422,
          message: 'outside',
          code: 'ORDER_PRICE_OUTSIDE_LIMIT',
          details: { low: '27.00', high: '33.00' },
        },
      };
      await signedInAs('buyer');
      const sent = fakeServer((s) => {
        if (s.url.pathname === '/api/products/MAIZE-BOG/book') {
          return { body: { data: book() } };
        }
        if (s.method === 'POST') return reply;
        return undefined;
      });
      const { router } = await renderPage(
        <BookPage code="MAIZE-BOG" />,
        '/exchange/products/MAIZE-BOG',
      );
      await userEvent.click(await screen.findByRole('button', { name: 'Buy' }));
      const dialog = await screen.findByRole('dialog');
      expect(
        within(dialog).getByRole('heading', { name: 'Buy Maize, Bogura' }),
      ).toBeTruthy();
      // A bid holds no money: the buyer pays WeGro for each trade.
      expect(
        within(dialog).getByText(/^No money is set aside: you pay WeGro/),
      ).toBeTruthy();
      const place = () =>
        userEvent.click(
          within(dialog).getByRole('button', { name: 'Place Buy Order' }),
        );

      // Nothing filled in: each field says what it needs.
      fireEvent.change(within(dialog).getByLabelText('Ends On'), {
        target: { value: '2020-01-01' },
      });
      await userEvent.type(within(dialog).getByLabelText('Quantity (kg)'), '5');
      await userEvent.type(within(dialog).getByLabelText(/^Price per/), '40');
      await place();
      expect(
        within(dialog).getByText('Enter a price within today’s limit'),
      ).toBeTruthy();
      expect(
        within(dialog).getByText(/^From today up to 29 days ahead/),
      ).toBeTruthy();
      expect(
        within(dialog).getByText('Enter whole kg, at least 10'),
      ).toBeTruthy();
      expect(sent.some((s) => s.method === 'POST')).toBe(false);

      // Filled in well.
      const qty = within(dialog).getByLabelText('Quantity (kg)');
      await userEvent.clear(qty);
      await userEvent.type(qty, '100');
      const price = within(dialog).getByLabelText(/^Price per/);
      await userEvent.clear(price);
      await userEvent.type(price, '30');
      fireEvent.change(within(dialog).getByLabelText('Ends On'), {
        target: {
          value: addDays(
            new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10),
            7,
          ),
        },
      });
      expect(
        await within(dialog).findByText(
          'You are buying 100 kg of Maize, Bogura.',
        ),
      ).toBeTruthy();
      await userEvent.clear(qty);
      await userEvent.type(qty, '1000');

      // The ledger's refusal, then the order placed.
      await place();
      expect(await within(dialog).findByRole('alert')).toBeTruthy();
      reply = { body: { data: order({ id: 'o9', status: 'filled' }) } };
      await place();
      await waitFor(() =>
        expect(router.state.location.pathname).toBe('/exchange/orders/o9'),
      );
      expect(sent.filter((s) => s.method === 'POST').at(-1)).toMatchObject({
        url: expect.objectContaining({ pathname: '/api/orders/bids' }),
        body: { productCode: 'MAIZE-BOG', quantity: 1000, price: '30' },
      });
    });

    it('closes with Back', async () => {
      await open('buyer');
      await userEvent.click(screen.getByRole('button', { name: 'Buy' }));
      await userEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', {
          name: 'Back',
        }),
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
  });

  describe('a sell order', () => {
    it('sells from a receipt of this product, no less at once than its minimum', async () => {
      const { sent, router } = await open(
        'seller',
        book(),
        {
          '/api/warehouse-receipts': () =>
            paged([
              receipt(),
              receipt({ id: '0xother', product: { code: 'WHEAT-RNG' } }),
              receipt({ id: '0xold', expired: true }),
            ]),
        },
        () => ({ body: { data: order({ id: 'o7', side: 'ask' }) } }),
      );
      await userEvent.click(screen.getByRole('button', { name: 'Sell' }));
      const dialog = await screen.findByRole('dialog');
      const place = () =>
        userEvent.click(
          within(dialog).getByRole('button', { name: 'Place Sell Order' }),
        );
      await userEvent.type(
        within(dialog).getByLabelText('Quantity (kg)'),
        '500',
      );
      const min = within(dialog).getByLabelText('Least at Once');
      await userEvent.clear(min);
      await userEvent.type(min, '600');
      await userEvent.type(within(dialog).getByLabelText(/^Price per/), '31');
      await place();
      expect(
        within(dialog).getByText('Choose the receipt to sell from'),
      ).toBeTruthy();
      // Its kilograms wait for the receipt: it sells in its own units.
      expect(
        within(dialog).getByText(
          'Choose the receipt first: it sells in whole units of its own size.',
        ),
      ).toBeTruthy();

      await userEvent.click(
        within(dialog).getByRole('combobox', { name: 'Warehouse Receipt' }),
      );
      const options = await screen.findAllByRole('option');
      expect(options).toHaveLength(1);
      expect(options[0]!.textContent).toMatch(/2,000 kg in units of 50 kg/);
      await userEvent.click(options[0]!);
      // The least at once starts at one of its units.
      expect((min as HTMLInputElement).value).toBe('50');
      expect(
        within(dialog).getByText(
          'In whole units of 50 kg: this receipt’s unit',
        ),
      ).toBeTruthy();
      await userEvent.clear(min);
      await userEvent.type(min, '75');
      await place();
      expect(
        within(dialog).getByText(
          'Whole units of 50 kg, no more than the quantity',
        ),
      ).toBeTruthy();
      await userEvent.clear(min);
      await userEvent.type(min, '200');
      await place();
      await waitFor(() =>
        expect(router.state.location.pathname).toBe('/exchange/orders/o7'),
      );
      expect(sent.filter((s) => s.method === 'POST').at(-1)).toMatchObject({
        url: expect.objectContaining({ pathname: '/api/orders/asks' }),
        body: {
          receiptId: `0x${'ab'.repeat(32)}`,
          quantity: 500,
          minQuantity: 200,
          price: '31',
        },
      });
    });

    it('says when they hold no receipt of it', async () => {
      const { sent } = await open(
        'buyer',
        book(),
        { '/api/warehouse-receipts': () => paged([]) },
        undefined,
        ['seller'],
      );
      await userEvent.click(screen.getByRole('button', { name: 'Sell' }));
      expect(
        await within(await screen.findByRole('dialog')).findByText(
          /You hold no receipt of this product put up for sale/,
        ),
      ).toBeTruthy();
      // Only crop put up for sale is asked for.
      expect(
        sent
          .find((x) => x.url.pathname === '/api/warehouse-receipts')
          ?.url.searchParams.get('purpose'),
      ).toBe('for_sale');
    });
  });
});

describe('orders', () => {
  it('lists a trader’s own, open or ended, and finds them', async () => {
    const asked: URL[] = [];
    await signedInAs('buyer');
    fakeServer((s) => {
      if (s.url.pathname !== '/api/orders') return undefined;
      asked.push(s.url);
      return paged(
        s.url.searchParams.get('status') === 'closed'
          ? [
              order({
                id: 'o2',
                side: 'ask',
                status: 'stopped',
                stopReason: 'owner_not_verified',
                receiptId: `0x${'cd'.repeat(32)}`,
              }),
            ]
          : [order()],
        2,
      );
    });
    const { router } = await renderPage(
      <Live page={OrdersPage} />,
      '/exchange/orders',
    );
    expect(
      await screen.findByRole('heading', { name: 'My Orders' }),
    ).toBeTruthy();
    const link = await screen.findByRole('link', {
      name: 'Buy 1,000 kg of Maize, Bogura',
    });
    expect(link.getAttribute('href')).toBe('/exchange/orders/o1');
    expect(screen.getByText('600 kg / 1,000 kg')).toBeTruthy();
    expect(screen.queryByText('Set Aside')).toBeNull();
    expect(asked[0]!.searchParams.get('status')).toBe('open');

    await userEvent.click(screen.getByRole('tab', { name: 'Ended' }));
    expect(router.state.location.search).toEqual({ tab: 'closed' });
    await userEvent.type(screen.getByRole('searchbox'), 'maize');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ tab: 'closed', q: 'maize' });
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(router.state.location.search).toEqual({
      tab: 'closed',
      q: 'maize',
      page: 2,
    });
    await userEvent.click(screen.getByRole('tab', { name: 'Open' }));
    expect(router.state.location.search).toEqual({ q: 'maize' });
  });

  it('shows an ended sell order with why it stopped, and its receipt', async () => {
    await serve('seller', {
      '/api/orders': () =>
        paged([
          order({
            id: 'o2',
            side: 'ask',
            status: 'stopped',
            stopReason: 'owner_not_verified',
            receiptId: `0x${'cd'.repeat(32)}`,
            placedAt: null,
          }),
        ]),
    });
    await renderPage(
      <OrdersPage search={{ tab: 'closed' }} />,
      '/exchange/orders',
    );
    expect(
      await screen.findByText(/Stopped: the account is no longer verified/),
    ).toBeTruthy();
    expect(screen.getByText('Least at Once')).toBeTruthy();
    expect(screen.getByText('Being sent to the ledger')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /^0xcdcdcdcd/ }).getAttribute('href'),
    ).toBe(`/warehouse/receipts/0x${'cd'.repeat(32)}`);
    expect(screen.queryByRole('button', { name: 'Cancel Order' })).toBeNull();
  });

  it('lets the owner cancel what is left of an open order', async () => {
    const sent = await serve(
      'buyer',
      { '/api/orders': () => paged([order()]) },
      () => ({ body: { data: order({ status: 'cancelled' }) } }),
    );
    await renderPage(<OrdersPage search={{}} />, '/exchange/orders');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Cancel Order' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/The 400 kg not yet bought/)).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel Order' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')!.url.pathname).toBe(
      '/api/orders/o1/cancel',
    );
  });

  it('shows the office everyone’s, with whose each is, never to cancel', async () => {
    await serve('auditor', {
      '/api/orders': () =>
        paged([order({ owner: { id: 'u1', fullName: 'Rahim Uddin' } })]),
    });
    await renderPage(<OrdersPage search={{}} />, '/exchange/orders');
    expect(await screen.findByRole('heading', { name: 'Orders' })).toBeTruthy();
    expect(await screen.findByText(/Rahim Uddin ·/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel Order' })).toBeNull();
    expect(
      screen.getByPlaceholderText(
        'Search by product, or a trader’s name or mobile',
      ),
    ).toBeTruthy();
  });

  it('says when there are none or none match, and retries after an error', async () => {
    let answer: Reply = paged([]);
    await serve('buyer', { '/api/orders': () => answer });
    await renderPage(<OrdersPage search={{}} />, '/exchange/orders');
    expect(await screen.findByText('No Open Orders')).toBeTruthy();
    cleanup();
    await renderPage(
      <OrdersPage search={{ tab: 'closed' }} />,
      '/exchange/orders?tab=closed',
    );
    expect(await screen.findByText('No Ended Orders')).toBeTruthy();
    cleanup();
    await renderPage(
      <OrdersPage search={{ q: 'x' }} />,
      '/exchange/orders?q=x',
    );
    expect(await screen.findByText('Nothing matches your search')).toBeTruthy();
    cleanup();
    answer = failed;
    await renderPage(
      <OrdersPage search={{ q: 'y' }} />,
      '/exchange/orders?q=y',
    );
    const retry = await screen.findByRole('button', { name: /Try Again/ });
    answer = paged([order()]);
    await userEvent.click(retry);
    expect(await screen.findByText('600 kg / 1,000 kg')).toBeTruthy();
  });

  it('opens one order with the trades it made', async () => {
    let trades: Reply = { body: { data: [trade()] } };
    await serve('buyer', {
      '/api/orders/o1': () => ({ body: { data: order() } }),
      '/api/orders/o1/trades': () => trades,
    });
    await renderPage(<OrderPage id="o1" />, '/exchange/orders/o1');
    expect(
      (await screen.findByRole('link', { name: 'My Orders' })).getAttribute(
        'href',
      ),
    ).toBe('/exchange/orders');
    expect(
      await screen.findByText('Buy 1,000 kg of Maize, Bogura'),
    ).toBeTruthy();
    expect(
      screen.queryByRole('link', { name: 'Buy 1,000 kg of Maize, Bogura' }),
    ).toBeNull();
    const row = await screen.findByRole('link', {
      name: 'Trade #17: bought 600 kg of Maize, Bogura',
    });
    expect(row.getAttribute('href')).toBe('/exchange/trades/17');
    expect(screen.getByText('Total')).toBeTruthy();
    cleanup();
    trades = { body: { data: [] } };
    await signedInAs('admin');
    await renderPage(<OrderPage id="o1" />, '/exchange/orders/o1');
    expect(
      await screen.findByText('Nothing has traded on this order yet.'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Orders' })).toBeTruthy();
  });

  it('shows an order it cannot open, and tries again', async () => {
    let answer: Reply = {
      status: 404,
      body: { statusCode: 404, message: 'no', code: 'ORDER_NOT_FOUND' },
    };
    await serve('buyer', {
      '/api/orders/o1': () => answer,
      '/api/orders/o1/trades': () => ({ body: { data: [] } }),
    });
    await renderPage(<OrderPage id="o1" />, '/exchange/orders/o1');
    const retry = await screen.findByRole('button', { name: /Try Again/ });
    answer = { body: { data: order() } };
    await userEvent.click(retry);
    expect(
      await screen.findByText('Buy 1,000 kg of Maize, Bogura'),
    ).toBeTruthy();
  });
});

describe('trades', () => {
  const sold = trade({
    id: 18,
    mySide: 'sold',
    buy: undefined,
    sell: { orderId: 'o2', receiptId: '0xold' },
  });

  it('lists a trader’s own, each their side and its total', async () => {
    await serve('buyer', { '/api/trades': () => paged([trade(), sold], 2) });
    const { router } = await renderPage(
      <Live page={TradesPage} />,
      '/exchange/trades',
    );
    expect(
      await screen.findByRole('heading', { name: 'My Trades' }),
    ).toBeTruthy();
    expect(
      await screen.findByRole('link', {
        name: 'Trade #18: sold 600 kg of Maize, Bogura',
      }),
    ).toBeTruthy();
    expect(screen.getAllByText('Total')).toHaveLength(2);
    await userEvent.type(screen.getByRole('searchbox'), '17700');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: '17700' });
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(router.state.location.search).toEqual({ q: '17700', page: 2 });
  });

  it('lists every trade for the office, with its total', async () => {
    await serve('accounts', {
      '/api/trades': () => paged([trade({ mySide: undefined })]),
    });
    await renderPage(<TradesPage search={{}} />, '/exchange/trades');
    expect(await screen.findByRole('heading', { name: 'Trades' })).toBeTruthy();
    expect(
      await screen.findByRole('link', {
        name: 'Trade #17: 600 kg of Maize, Bogura',
      }),
    ).toBeTruthy();
    expect(screen.getByText('Total')).toBeTruthy();
  });

  it('says when there are none or none match, and retries after an error', async () => {
    let answer: Reply = paged([]);
    await serve('seller', { '/api/trades': () => answer });
    await renderPage(<TradesPage search={{}} />, '/exchange/trades');
    expect(await screen.findByText('No Trades Yet')).toBeTruthy();
    cleanup();
    await renderPage(
      <TradesPage search={{ q: 'x' }} />,
      '/exchange/trades?q=x',
    );
    expect(await screen.findByText('Nothing matches your search')).toBeTruthy();
    cleanup();
    answer = failed;
    await renderPage(
      <TradesPage search={{ q: 'y' }} />,
      '/exchange/trades?q=y',
    );
    const retry = await screen.findByRole('button', { name: /Try Again/ });
    answer = paged([trade()]);
    await userEvent.click(retry);
    expect(
      await screen.findByRole('link', {
        name: 'Trade #17: bought 600 kg of Maize, Bogura',
      }),
    ).toBeTruthy();
  });

  it('opens a trade: the trader’s side only, with the order and receipt', async () => {
    await serve('buyer', {
      '/api/trades/17': () => ({ body: { data: trade() } }),
    });
    await renderPage(<TradePage id="17" />, '/exchange/trades/17');
    expect(
      await screen.findByRole('heading', {
        name: 'Trade #17: bought 600 kg of Maize, Bogura',
      }),
    ).toBeTruthy();
    expect(screen.getByText('Buy Side')).toBeTruthy();
    expect(screen.queryByText('Sell Side')).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Order' }).getAttribute('href'),
    ).toBe('/exchange/orders/o1');
    expect(
      screen.getByRole('link', { name: 'New receipt' }).getAttribute('href'),
    ).toBe('/warehouse/receipts/0xnew');
    expect(screen.getByText('0xdef')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'My Trades' }).getAttribute('href'),
    ).toBe('/exchange/trades');
  });

  it('shows the seller what they are paid for a paid trade; never the buyer', async () => {
    const payout = {
      tradeId: 18,
      product: maize,
      quantity: 600,
      seller: { id: 'me', fullName: 'Me' },
      realizedAt: '2026-12-04T06:00:00Z',
      realized: '17700.00',
      commissionBps: 100,
      commission: '177.00',
      costs: [],
      costsTotal: '0.00',
      finalPayable: '17523.00',
      status: 'to_pay',
      bankAccount: null,
    };
    await serve('seller', {
      '/api/trades/18': () => ({ body: { data: sold } }),
      '/api/trades/18/payout': () => ({ body: { data: payout } }),
    });
    await renderPage(<TradePage id="18" />, '/exchange/trades/18');
    expect(await screen.findByText('Seller Payout')).toBeTruthy();
    expect(screen.getByText(/^৳\s?17,523$/)).toBeTruthy();
    cleanup();
    await serve('buyer', {
      '/api/trades/17': () => ({ body: { data: trade() } }),
    });
    await renderPage(<TradePage id="17" />, '/exchange/trades/17');
    expect(await screen.findByText('Buy Side')).toBeTruthy();
    expect(screen.queryByText('Seller Payout')).toBeNull();
  });

  it('shows the seller the total and the receipt sold from', async () => {
    await serve('seller', {
      '/api/trades/18': () => ({ body: { data: sold } }),
    });
    await renderPage(<TradePage id="18" />, '/exchange/trades/18');
    expect(await screen.findByText(/^৳\s?17,700$/)).toBeTruthy();
    expect(screen.queryByText(/Fee/)).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Receipt sold from' }),
    ).toBeTruthy();
  });

  it('shows the office both sides and who', async () => {
    await serve('admin', {
      '/api/trades/17': () => ({
        body: {
          data: trade({
            mySide: undefined,
            buy: {
              orderId: 'o1',
              receiptId: '0xnew',
              person: { id: 'b', fullName: 'Rahim Buyer' },
            },
            sell: {
              orderId: 'o2',
              receiptId: '0xold',
              person: { id: 's', fullName: 'Karim Seller' },
            },
          }),
        },
      }),
    });
    await renderPage(<TradePage id="17" />, '/exchange/trades/17');
    expect(await screen.findByText('Buy Side · Rahim Buyer')).toBeTruthy();
    expect(screen.getByText('Sell Side · Karim Seller')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Trades' })).toBeTruthy();
  });

  const waiting = (over: object = {}) =>
    trade({
      status: 'awaiting_payment',
      paidAt: null,
      buy: { orderId: 'o1', receiptId: null },
      onHold: false,
      pausedRemainingSeconds: null,
      payment: { paid: '0.00', underReview: '0.00', remaining: '17700.00' },
      ...over,
    });
  const proof = (over: object = {}) => ({
    id: 'p1',
    tradeId: 17,
    product: maize,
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
    method: 'cash',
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
  const accounts = () => ({
    body: {
      data: [
        {
          id: 'a1',
          bankName: 'SONALI BANK LTD.',
          branchName: 'BOGRA BAZAR',
          districtName: 'BOGRA',
          routingNumber: '200100405',
          accountName: 'WeGro Collections',
          accountNumber: '0123456789',
          sortOrder: 1,
          active: true,
        },
      ],
    },
  });

  it('picks trades by payment, each showing where it stands', async () => {
    const asked: (string | null)[] = [];
    await signedInAs('buyer');
    fakeServer(({ url }) => {
      if (url.pathname !== '/api/trades') return undefined;
      asked.push(url.searchParams.get('status'));
      return paged([
        waiting(),
        trade({ id: 19, status: 'expired', paidAt: null }),
      ]);
    });
    const { router } = await renderPage(
      <Live page={TradesPage} />,
      '/exchange/trades',
    );
    expect(
      await screen.findByText(/^Pay by /, { selector: 'span' }),
    ).toBeTruthy();
    expect(screen.getAllByText('Awaiting Payment').length).toBeGreaterThan(1);
    expect(screen.getAllByText('Lapsed').length).toBeGreaterThan(1);
    await userEvent.click(
      screen.getByRole('tab', { name: 'Awaiting Payment' }),
    );
    expect(router.state.location.search).toEqual({ tab: 'awaiting' });
    await waitFor(() => expect(asked).toContain('awaiting_payment'));
    await userEvent.click(screen.getByRole('tab', { name: 'Paid' }));
    await waitFor(() => expect(asked).toContain('paid'));
    await userEvent.click(screen.getByRole('tab', { name: 'All' }));
    expect(router.state.location.search).toEqual({});
    expect(asked[0]).toBeNull();
  });

  it('says when a tab has none', async () => {
    await serve('buyer', { '/api/trades': () => paged([]) });
    await renderPage(
      <TradesPage search={{ tab: 'expired' }} />,
      '/exchange/trades?tab=expired',
    );
    expect(await screen.findByText('No Lapsed Trades')).toBeTruthy();
  });

  it('shows a buyer what to pay, where and by when, and takes their proof', async () => {
    const forms = recordForms();
    let sent: Sent | undefined;
    await serve(
      'buyer',
      {
        '/api/trades/17': () => ({ body: { data: waiting() } }),
        '/api/trades/17/proofs': () => ({ body: { data: [] } }),
        '/api/payment-accounts/in-use': accounts,
        '/api/payment-accounts': accounts,
      },
      (s) => {
        sent = s;
        return { body: { data: proof() } };
      },
    );
    await renderPage(<TradePage id="17" />, '/exchange/trades/17');
    expect(await screen.findByText(/^Pay WeGro ৳\s?17,700 by /)).toBeTruthy();
    expect(await screen.findByText('0123456789')).toBeTruthy();
    expect(screen.getByText('Left to Pay')).toBeTruthy();
    // No receipt until the payment is confirmed, and no proofs yet.
    expect(screen.queryByRole('link', { name: 'New receipt' })).toBeNull();
    expect(screen.queryByText('Payment Proofs')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Confirm Payment' }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'I Paid Into This Account' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cash' }));
    await userEvent.type(
      within(dialog).getByLabelText('Amount Transferred'),
      '8850',
    );
    await userEvent.upload(
      within(dialog).getByLabelText('Payment Proof'),
      new File(['png'], 'slip.png', { type: 'image/png' }),
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Submit for Review/ }),
    );
    await waitFor(() => expect(sent).toBeDefined());
    expect(sent!.method).toBe('POST');
    expect(sent!.url.pathname).toBe('/api/trades/17/proofs');
    expect(forms.at(-1)).toEqual(
      expect.arrayContaining([
        ['paymentAccountId', 'a1'],
        ['amount', '8850'],
        ['method', 'cash'],
        ['files', 'slip.png'],
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('sends a proof’s branch, reference and note with its files', async () => {
    const forms = recordForms();
    let sent: Sent | undefined;
    await serve('buyer', {}, (s) => {
      sent = s;
      return { body: { data: proof() } };
    });
    await store
      .dispatch(
        ordersApi.endpoints.tradeProofsSubmit.initiate({
          id: 17,
          body: {
            paymentAccountId: 'a1',
            amount: '8850',
            transferredOn: '2026-12-03',
            method: 'bank_deposit',
            routingNumber: '200100405',
            reference: 'DEP-1',
            note: 'From the farm account',
            files: [new File(['png'], 'slip.png', { type: 'image/png' })],
          },
        }),
      )
      .unwrap();
    expect(sent!.url.pathname).toBe('/api/trades/17/proofs');
    expect(forms.at(-1)).toEqual([
      ['paymentAccountId', 'a1'],
      ['amount', '8850'],
      ['transferredOn', '2026-12-03'],
      ['method', 'bank_deposit'],
      ['routingNumber', '200100405'],
      ['reference', 'DEP-1'],
      ['note', 'From the farm account'],
      ['files', 'slip.png'],
    ]);
  });

  it('tells the buyer the deadline is on hold, and lists what they sent', async () => {
    await serve('buyer', {
      '/api/trades/17': () => ({
        body: {
          data: waiting({
            onHold: true,
            pausedRemainingSeconds: 3 * 86_400 + 5 * 3600 + 59,
            payment: {
              paid: '0.00',
              underReview: '17700.00',
              remaining: '0.00',
            },
          }),
        },
      }),
      '/api/trades/17/proofs': () => ({
        body: {
          data: [
            proof({ amount: '17700.00', reference: 'CASH-1', note: 'Counter' }),
          ],
        },
      }),
    });
    await renderPage(<TradePage id="17" />, '/exchange/trades/17');
    expect(
      await screen.findByText(
        'Deadline on hold while Accounts checks a proof: 3 d 5 h left',
      ),
    ).toBeTruthy();
    expect(await screen.findByText('Payment Proofs')).toBeTruthy();
    expect(screen.getByText(/^Payment of ৳\s?17,700/)).toBeTruthy();
    expect(
      screen.getByText('Into SONALI BANK LTD., account 0123456789'),
    ).toBeTruthy();
    expect(screen.getByText('CASH-1')).toBeTruthy();
    // Everything is sent: nothing more to pay into, and nothing to decide.
    expect(screen.queryByText(/^Pay WeGro/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });

  it('tells the seller their crop is held for the buyer', async () => {
    await serve('seller', {
      '/api/trades/18': () => ({
        body: {
          data: waiting({
            id: 18,
            mySide: 'sold',
            buy: undefined,
            sell: { orderId: 'o2', receiptId: '0xold' },
          }),
        },
      }),
    });
    await renderPage(<TradePage id="18" />, '/exchange/trades/18');
    expect(
      await screen.findByText(/Your crop is held for them until then/),
    ).toBeTruthy();
  });

  it('lets Accounts confirm a payment with the bank’s reference', async () => {
    let sent: Sent | undefined;
    let data = waiting({ mySide: undefined });
    await serve(
      'accounts',
      { '/api/trades/17': () => ({ body: { data } }) },
      (s) => {
        sent = s;
        data = trade({ mySide: undefined });
        return { body: { data } };
      },
    );
    await renderPage(<TradePage id="17" />, '/exchange/trades/17');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Confirm Payment' }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Bank Reference'),
      ' TRX-9 ',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Confirm Payment' }),
    );
    await waitFor(() => expect(sent).toBeDefined());
    expect(sent!.method).toBe('POST');
    expect(sent!.url.pathname).toBe('/api/trades/17/confirm-payment');
    expect(sent!.body).toEqual({ reference: 'TRX-9' });
    expect(await screen.findByText(/^Paid /)).toBeTruthy();
  });

  it('leaves a trade with proofs to the proofs: Accounts decides those instead', async () => {
    await serve('accounts', {
      '/api/trades/17': () => ({
        body: {
          data: waiting({
            mySide: undefined,
            payment: {
              paid: '0.00',
              underReview: '8850.00',
              remaining: '8850.00',
            },
          }),
        },
      }),
      '/api/trades/17/proofs': () => ({ body: { data: [proof()] } }),
    });
    await renderPage(<TradePage id="17" />, '/exchange/trades/17');
    expect(await screen.findByRole('button', { name: 'Accept' })).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Confirm Payment' }),
    ).toBeNull();
  });

  it('says when a trade lapsed unpaid', async () => {
    await serve('admin', {
      '/api/trades/17': () => ({
        body: {
          data: trade({
            mySide: undefined,
            status: 'expired',
            paidAt: null,
            expiredAt: '2026-12-08T06:00:01Z',
          }),
        },
      }),
    });
    await renderPage(<TradePage id="17" />, '/exchange/trades/17');
    expect(
      await screen.findByText(/^Lapsed unpaid .*went back to the seller$/),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Confirm Payment' }),
    ).toBeNull();
  });

  it('shows a trade it cannot open, and tries again', async () => {
    let answer: Reply = failed;
    await serve('buyer', { '/api/trades/17': () => answer });
    await renderPage(<TradePage id="17" />, '/exchange/trades/17');
    const retry = await screen.findByRole('button', { name: /Try Again/ });
    answer = { body: { data: trade() } };
    await userEvent.click(retry);
    expect(await screen.findByText('Buy Side')).toBeTruthy();
  });
});

describe('order rules', () => {
  it('takes whole units of the given size only', () => {
    expect(wholeUnits('100', 100)).toBe(100);
    expect(wholeUnits(' 2000 ', 100)).toBe(2000);
    for (const bad of ['', '0', '50', '150', '1e3', '-100', '100.0']) {
      expect(wholeUnits(bad, 100)).toBeNull();
    }
    expect(wholeUnits('490', 70)).toBe(490);
    expect(wholeUnits('500', 70)).toBeNull();
    // A bid: any whole kg, at least 10.
    expect(wholeUnits('17', 1, 10)).toBe(17);
    expect(wholeUnits('9', 1, 10)).toBeNull();
  });

  it('counts days across a month’s end', () => {
    expect(addDays('2026-12-03', 29)).toBe('2027-01-01');
  });
});
