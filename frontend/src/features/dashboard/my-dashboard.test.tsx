// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  MyDashboardDto,
  QueueDto,
  SiteStockDto,
  TradingDto,
} from '@/api/generated/dashboard';
import type { Role } from '@/app/navigation';
import { applyLanguage } from '@/i18n';
import { fakeServer, renderPage, signedInAs } from '@/test/render';
import { share } from './chart-utils';
import { MyDashboardPage } from './my-dashboard-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const maize = {
  code: 'MAIZE-BOG',
  name: 'Maize, Bogura',
  nameBn: 'ভুট্টা, বগুড়া',
};
const unit = {
  priceUnit: 'KG',
  priceUnitSymbol: 'kg',
  priceUnitSymbolBn: 'কেজি',
  priceUnitSize: 1,
};

const order = (over: object = {}) => ({
  id: 'o1',
  product: maize,
  side: 'ask',
  status: 'open',
  stopReason: null,
  receiptId: '0x1',
  price: '30.50',
  ...unit,
  quantity: 1000,
  filled: 100,
  remaining: 900,
  minQuantity: 100,
  endsOn: '2026-12-20',
  expiresAt: '2026-12-20T17:59:59Z',
  placedAt: '2026-12-08T04:00:00Z',
  closedAt: null,
  txHash: '0xabc',
  ...over,
});

const trade = (over: object = {}) => ({
  id: 17,
  product: maize,
  quantity: 100,
  price: '30.50',
  ...unit,
  total: '3050.00',
  tradedAt: '2026-12-08T05:00:00Z',
  status: 'paid',
  dueAt: '2026-12-13T05:00:00Z',
  paidAt: '2026-12-08T09:00:00Z',
  expiredAt: null,
  txHash: '0xdef',
  mySide: 'sold',
  sell: { orderId: 'o1', receiptId: '0x1' },
  ...over,
});

const receipt = (over: object = {}) => ({
  id: `0x${'ab'.repeat(32)}`,
  site: { id: 's1', name: 'Bogura Central' },
  owner: { kind: 'seller', id: 'me', name: 'Me' },
  produce: { code: 'MAIZE', name: 'Maize', nameBn: 'ভুট্টা' },
  product: maize,
  quantity: 900,
  originalQuantity: 1000,
  status: 'issued',
  expiresOn: '2026-12-18',
  expired: false,
  ...over,
});

const trading = (over: Partial<TradingDto> = {}): TradingDto =>
  ({
    openOrders: { total: 7, latest: [order()] },
    recentTrades: { total: 1, latest: [trade()] },
    receipts: { total: 2, kg: 1400, endingFirst: [receipt()] },
    ...over,
  }) as never;

const site = (over: object = {}): SiteStockDto =>
  ({
    site: {
      id: 's1',
      name: 'Bogura Central',
      districtCode: 'BOGURA',
      districtName: 'Bogura',
      address: 'Shibganj road',
      storageType: 'warehouse',
      capacityKg: 30000,
      lotCount: 30,
      unitsUsed: 75,
      status: 'registered',
      closed: false,
      closedAt: null,
      operators: [],
      inspectors: [],
    },
    receipts: 12,
    kg: 7500,
    ...over,
  }) as never;

const queue = (over: Partial<QueueDto>): QueueDto => ({
  key: 'my-collections.at-gate',
  title: 'x',
  actionBy: 'x',
  count: 0,
  oldest: [],
  ...over,
});

const item = (id: string, params: object, since = '2026-12-08T04:00:00Z') => ({
  id,
  title: 'x',
  detail: null,
  person: null,
  since,
  params: params as never,
});

const mine = (over: Partial<MyDashboardDto> = {}): MyDashboardDto => ({
  asOf: '2026-12-08T06:00:00.000Z',
  queues: [],
  deadlines: [],
  trading: null,
  sites: null,
  ...over,
});

async function show(role: Role, d: MyDashboardDto | (() => object)) {
  await signedInAs(role);
  const sent = fakeServer(({ url }) =>
    url.pathname === '/api/dashboard/mine'
      ? typeof d === 'function'
        ? (d() as never)
        : { body: { data: d } }
      : undefined,
  );
  const view = await renderPage(<MyDashboardPage />, '/dashboard');
  return { sent, ...view };
}

describe('a trader’s own dashboard', () => {
  it('shows what waits, open orders, trades and receipts, and no money', async () => {
    await show(
      'seller',
      mine({
        trading: trading(),
        deadlines: ['my-receipts.ending', 'my-qcs.to-bring', 'my-loans.due'],
        queues: [
          queue({
            count: 1,
            oldest: [
              item('r1', {
                quantity: 1000,
                product: 'Maize, Bogura',
                productBn: 'ভুট্টা, বগুড়া',
                site: 'Bogura Central',
              }),
            ],
          }),
          queue({
            key: 'my-receipts.ending',
            count: 1,
            oldest: [
              item(`0x${'cd'.repeat(32)}`, {
                quantity: 300,
                product: 'Maize, Bogura',
                site: 'Bogura Central',
                expiresOn: '2026-12-18',
              }),
            ],
          }),
          queue({
            key: 'my-qcs.to-bring',
            count: 1,
            oldest: [
              item(`0x${'ef'.repeat(32)}`, {
                quantity: 200,
                product: 'Maize, Bogura',
                site: 'Bogura Central',
                validUntil: '2026-12-16',
              }),
            ],
          }),
          queue({
            key: 'my-trades.to-pay',
            count: 1,
            oldest: [
              item('17', {
                quantity: 600,
                product: 'Maize, Bogura',
                amount: '17700.00',
                dueAt: '2026-12-13T06:00:00Z',
              }),
            ],
          }),
          queue({
            key: 'my-loans.due',
            count: 1,
            oldest: [
              item('l1', {
                amount: '10000.00',
                lender: 'WeGro',
                lenderBn: 'WeGro',
                dueOn: '2027-06-30',
              }),
            ],
          }),
        ],
      }),
    );
    expect(
      (await screen.findByText('Open Orders')).previousSibling?.textContent,
    ).toBe('7');
    expect(screen.getByText('Trades').previousSibling?.textContent).toBe('1');
    expect(
      screen.getAllByText('Receipts')[0]!.previousSibling?.textContent,
    ).toBe('2');
    expect(screen.queryByText('Available')).toBeNull();
    expect(
      screen.getAllByText('Crop in Store')[0]!.previousSibling?.textContent,
    ).toBe('1,400 kg');

    // What waits: worded from its values, linked to each item and its list.
    const waiting = screen.getByText('Waiting for You').closest('section')!;
    expect(
      within(waiting)
        .getByRole('link', {
          name: '1,000 kg of Maize, Bogura at Bogura Central',
        })
        .getAttribute('href'),
    ).toBe('/warehouse/collections/r1');
    // A receipt ending soon shows when it ends, not how long it waited.
    expect(
      within(waiting)
        .getByRole('link', {
          name: '300 kg of Maize, Bogura at Bogura Central',
        })
        .getAttribute('href'),
    ).toBe(`/warehouse/receipts/0x${'cd'.repeat(32)}`);
    expect(within(waiting).getByText('term ends 18 Dec 2026')).toBeTruthy();
    // A QC to bring shows the last day it is good.
    expect(
      within(waiting)
        .getByRole('link', {
          name: '200 kg of Maize, Bogura at Bogura Central',
        })
        .getAttribute('href'),
    ).toBe(`/warehouse/quality-checks/0x${'ef'.repeat(32)}`);
    expect(within(waiting).getByText('good until 16 Dec 2026')).toBeTruthy();
    // A trade to pay for shows the amount and the time to pay by.
    expect(
      within(waiting)
        .getByRole('link', { name: /^600 kg of Maize, Bogura for ৳\s?17,700$/ })
        .getAttribute('href'),
    ).toBe('/exchange/trades/17');
    expect(within(waiting).getByText(/^pay by 13 Dec 2026/)).toBeTruthy();
    // A running loan shows the amount, the lender and the day to repay by.
    expect(
      within(waiting)
        .getByRole('link', { name: /^৳\s?10,000 from WeGro$/ })
        .getAttribute('href'),
    ).toBe('/loans/l1');
    expect(within(waiting).getByText('repay by 30 Jun 2027')).toBeTruthy();
    expect(within(waiting).getAllByText(/waiting since/)).toHaveLength(1);
    const lists = within(waiting)
      .getAllByRole('link', { name: /Open the List/ })
      .map((a) => a.getAttribute('href'));
    expect(lists).toEqual([
      '/warehouse/collections',
      '/warehouse?tab=expiring',
      '/warehouse/quality-checks',
      '/exchange/trades?tab=awaiting',
      '/loans?tab=active',
    ]);

    // The open orders: the latest, and the rest in the list.
    const orders = screen.getByText('Your Open Orders').closest('section')!;
    expect(
      within(orders)
        .getByRole('link', { name: /Sell 1,000 kg/ })
        .getAttribute('href'),
    ).toBe('/exchange/orders/o1');
    expect(within(orders).getByText('900 kg')).toBeTruthy();
    expect(within(orders).getByText(/ends 20 Dec 2026/)).toBeTruthy();
    expect(
      within(orders)
        .getByRole('link', { name: /Open the List \(6 more\)/ })
        .getAttribute('href'),
    ).toBe('/exchange/orders');

    // Their trades, their side only.
    const trades = screen.getByText('Your Latest Trades').closest('section')!;
    expect(
      within(trades).getByRole('link', { name: /Open the List$/ }),
    ).toBeTruthy();
    expect(within(trades).getByText(/^৳\s?3,050$/)).toBeTruthy();

    // Their receipts, the term ending first first.
    const receipts = screen.getByText('Your Receipts').closest('section')!;
    expect(
      within(receipts).getByText(
        '2 receipts, holding 1,400 kg; those whose term ends first come first.',
      ),
    ).toBeTruthy();
    expect(
      within(receipts)
        .getByRole('link', { name: /WR-ABABABAB · Maize, Bogura/ })
        .getAttribute('href'),
    ).toBe(`/warehouse/receipts/0x${'ab'.repeat(32)}`);
    expect(
      within(receipts).getByText('Bogura Central · term ends 18 Dec 2026'),
    ).toBeTruthy();
    expect(
      within(receipts).getByRole('link', { name: /Open the List \(1 more\)/ }),
    ).toBeTruthy();
  });

  it('says what is empty, and points to the markets for a first order', async () => {
    await show(
      'buyer',
      mine({
        queues: [queue({}), queue({ key: 'my-receipts.ending' })],
        deadlines: ['my-receipts.ending'],
        trading: trading({
          openOrders: { total: 0, latest: [] },
          recentTrades: { total: 0, latest: [] },
          receipts: { total: 0, kg: 0, endingFirst: [] },
        }),
      }),
    );
    expect(
      await screen.findByText('Nothing is waiting. Every queue is clear.'),
    ).toBeTruthy();
    expect(
      screen.getByText('No open orders. Place one from a market.'),
    ).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: /Open the Markets/ })
        .getAttribute('href'),
    ).toBe('/exchange');
    expect(screen.getByText('No trades yet.')).toBeTruthy();
    expect(screen.getByText('No receipts with crop in store.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Open the List/ })).toBeNull();
    expect(screen.queryByText(/being checked by Accounts/)).toBeNull();
  });

  it('reads in Bengali', async () => {
    await signedInAs('seller');
    fakeServer(({ url }) =>
      url.pathname === '/api/dashboard/mine'
        ? {
            body: {
              data: mine({
                trading: trading(),
                deadlines: ['my-receipts.ending'],
                queues: [
                  queue({
                    key: 'my-receipts.ending',
                    count: 1,
                    oldest: [
                      item('x', {
                        quantity: 300,
                        product: 'Maize, Bogura',
                        productBn: 'ভুট্টা, বগুড়া',
                        site: 'Bogura Central',
                        expiresOn: '2026-12-18',
                      }),
                    ],
                  }),
                ],
              }),
            },
          }
        : undefined,
    );
    await applyLanguage('bn');
    try {
      await renderPage(<MyDashboardPage />, '/dashboard');
      expect(await screen.findByText('খোলা অর্ডার')).toBeTruthy();
      expect(
        screen.getByRole('link', {
          name: 'Bogura Central-এ ৩০০ কেজি ভুট্টা, বগুড়া',
        }),
      ).toBeTruthy();
      expect(
        screen.getByRole('link', { name: /WR-ABABABAB · ভুট্টা, বগুড়া/ }),
      ).toBeTruthy();
    } finally {
      await applyLanguage('en');
    }
  });

  it('refreshes, and offers a retry when it cannot load', async () => {
    let calls = 0;
    const { sent } = await show('seller', () => {
      calls++;
      return calls === 1
        ? { status: 500, body: { code: 'X', message: 'down' } }
        : { body: { data: mine({ trading: trading() }) } };
    });
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByText('Open Orders')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Refresh/ }));
    await waitFor(() =>
      expect(
        sent.filter((s) => s.url.pathname === '/api/dashboard/mine'),
      ).toHaveLength(3),
    );
  });
});

describe('an operator’s or inspector’s own dashboard', () => {
  it('shows what waits at their site and what it holds', async () => {
    await show(
      'warehouse',
      mine({
        sites: [site()],
        deadlines: ['site-receipts.to-recheck'],
        queues: [
          queue({
            key: 'site-collections.to-hand-over',
            count: 1,
            oldest: [
              item('c1', {
                quantity: 500,
                product: 'Maize, Bogura',
                site: 'Bogura Central',
              }),
            ],
          }),
          queue({
            key: 'site-receipts.to-recheck',
            count: 2,
            oldest: [
              item('0xr1', {
                quantity: 900,
                product: 'Maize, Bogura',
                site: 'Bogura Central',
                expiresOn: '2026-12-15',
              }),
            ],
          }),
          queue({ key: 'site-qcs.to-take-in' }),
          queue({ key: 'site-rechecks.with-inspector' }),
        ],
      }),
    );
    expect(
      (await screen.findByText('Items Waiting')).previousSibling?.textContent,
    ).toBe('3');
    expect(
      screen.getByText('Receipts in Store').previousSibling?.textContent,
    ).toBe('12');
    expect(
      screen.getAllByText('Space Used')[0]!.previousSibling?.textContent,
    ).toBe('25%');
    const waiting = screen.getByText('Waiting for You').closest('section')!;
    expect(
      within(waiting)
        .getByRole('link', {
          name: '500 kg of Maize, Bogura at Bogura Central',
        })
        .getAttribute('href'),
    ).toBe('/warehouse/collections/c1');
    expect(within(waiting).getByText('term ends 15 Dec 2026')).toBeTruthy();
    expect(
      within(waiting).getByText(
        'QCs Waiting to Be Taken In · Re-Checks Waiting for a Quality Inspector',
      ),
    ).toBeTruthy();
    const sites = screen.getByText('Your Site').closest('section')!;
    expect(within(sites).getByText('Bogura Central')).toBeTruthy();
    expect(
      within(sites).getByText('75 of 300 units of 100 kg in use, in 30 lots.'),
    ).toBeTruthy();
    expect(
      within(sites)
        .getByRole('link', { name: /Open the Lot Register/ })
        .getAttribute('href'),
    ).toBe('/warehouse/lots?siteId=s1');
  });

  it('shows an inspector each site they cover, and says when they have none', async () => {
    await show(
      'inspector',
      mine({
        sites: [
          site(),
          site({
            site: {
              ...site().site,
              id: 's2',
              name: 'Rangpur Cold',
              closed: true,
            },
            receipts: 0,
            kg: 0,
          }),
        ],
        queues: [queue({ key: 'site-rechecks.to-confirm', count: 0 })],
      }),
    );
    const sites = (await screen.findByText('Your Sites')).closest('section')!;
    expect(within(sites).getAllByRole('article')).toHaveLength(2);
    expect(within(sites).getByText('Bogura · closed')).toBeTruthy();
    cleanup();
    await show('inspector', mine({ sites: [] }));
    expect(
      await screen.findByText(
        'No site is assigned to you yet; an admin assigns one.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Space Used').previousSibling?.textContent).toBe(
      '0%',
    );
  });

  it('links only to lists the person may open', async () => {
    // A buyer is never sent a site, but if one came, the lot register
    // (warehouse staff and office only) would not be offered.
    await show('buyer', mine({ sites: [site()] }));
    const sites = (await screen.findByText('Your Site')).closest('section')!;
    expect(within(sites).getByText('Bogura Central')).toBeTruthy();
    expect(
      within(sites).queryByRole('link', { name: /Open the Lot Register/ }),
    ).toBeNull();
  });
});

describe('a share', () => {
  it('is a whole percentage, and nothing of nothing', () => {
    expect(share(75, 300)).toBe(25);
    expect(share(1, 3)).toBe(33);
    expect(share(0, 0)).toBe(0);
  });
});
