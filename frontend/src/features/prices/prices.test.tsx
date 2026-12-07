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
import type { DayPricesDto } from '@/api/generated/orders';
import { applyLanguage } from '@/i18n';
import {
  fakeServer,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import { Change } from './change';
import { labelEvery, niceStep, priceAxis } from './price-utils';
import { PricePage, PricesPage } from './prices-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const maize = {
  code: 'MAIZE-BOG',
  name: 'Maize, Bogura',
  nameBn: 'ভুট্টা, বগুড়া',
};

const today = (over: Partial<DayPricesDto> = {}): DayPricesDto => ({
  change: '0.40',
  changePercent: '1.35',
  high: '30.00',
  low: '29.60',
  volume: 1200,
  trades: 3,
  ...over,
});

const market = (over: object = {}) => ({
  product: maize,
  priceUnit: 'KG',
  priceUnitSymbol: 'kg',
  priceUnitSymbolBn: 'কেজি',
  priceUnitSize: 1,
  active: true,
  referencePrice: '29.60',
  lastPrice: '30.00',
  bestBid: '29.90',
  bestAsk: '30.10',
  traded: true,
  day: today(),
  ...over,
});

const book = (over: object = {}) => ({
  ...market(),
  tick: '0.10',
  low: '26.60',
  high: '32.60',
  bids: [{ price: '29.90', quantity: 400, orders: 1 }],
  asks: [],
  ...over,
});

const days = [
  {
    day: '2026-12-01',
    open: '29.00',
    high: '29.50',
    low: '28.90',
    close: '29.40',
    volume: 800,
    trades: 2,
  },
  {
    day: '2026-12-02',
    open: '29.40',
    high: '29.80',
    low: '29.30',
    close: '29.60',
    volume: 400,
    trades: 1,
  },
  {
    day: '2026-12-03',
    open: '29.70',
    high: '30.00',
    low: '29.60',
    close: '30.00',
    volume: 1200,
    trades: 3,
  },
];

const history = (d = days) => ({
  body: {
    data: {
      product: maize,
      priceUnit: 'KG',
      priceUnitSymbol: 'kg',
      priceUnitSymbolBn: 'কেজি',
      priceUnitSize: 1,
      range: '3m',
      from: '2026-09-05',
      days: d,
    },
  },
});

const failed: Reply = {
  status: 500,
  body: { statusCode: 500, message: 'boom', code: 'INTERNAL_ERROR' },
};

/** Someone not signed in, and a fake API answering GETs by path. */
async function visit(get: Record<string, (s: Sent) => Reply>) {
  // Resets the store and the language; the public pages never read a session.
  await signedInAs('buyer');
  return fakeServer((s) => get[s.url.pathname]?.(s));
}

function Live() {
  return <PricesPage search={useSearch({ strict: false })} />;
}

describe('the chart’s arithmetic', () => {
  it('steps by round numbers', () => {
    expect(niceStep(3)).toBe(1);
    expect(niceStep(0.5)).toBe(0.2);
    expect(niceStep(7)).toBe(2.5);
    expect(niceStep(12)).toBe(5);
    expect(niceStep(28)).toBe(10);
  });

  it('puts round ticks around the prices', () => {
    expect(priceAxis([29.4, 29.6, 30])).toEqual({
      lo: 29.4,
      hi: 30,
      ticks: [29.4, 29.6, 29.8, 30],
    });
    // One price: a band either side, the line in the middle.
    const one = priceAxis([30]);
    expect(one.lo).toBeLessThan(30);
    expect(one.hi).toBeGreaterThan(30);
    expect(priceAxis([0]).ticks.length).toBeGreaterThan(1);
  });

  it('spaces the dates so they never touch', () => {
    expect(labelEvery(50, 40)).toBe(1);
    expect(labelEvery(10, 45)).toBe(5);
  });
});

describe('the change from the previous close', () => {
  const show = async (day: DayPricesDto) => {
    cleanup();
    const { container } = await renderPage(<Change day={day} />, '/x');
    return container.textContent;
  };

  it('says which way, by how much, and in percent', async () => {
    await signedInAs('buyer');
    expect(await show(today())).toMatch(/^Up৳\s?0\.40 \(1\.35%\)$/);
    expect(
      await show(today({ change: '-0.50', changePercent: '-1.67' })),
    ).toMatch(/^Down৳\s?0\.50 \(1\.67%\)$/);
    expect(
      await show(today({ change: '0.00', changePercent: '0.00' })),
    ).toMatch(/^No Change/);
    expect(await show(today({ change: '1.00', changePercent: null }))).toMatch(
      /^Up৳\s?1$/,
    );
    expect(await show(today({ change: null, changePercent: null }))).toBe('—');
  });
});

describe('the public price list', () => {
  it('lists each product with today’s change and trading, linking to its prices', async () => {
    await visit({
      '/api/markets': () => ({
        body: {
          data: [
            market(),
            market({
              product: { code: 'RICE-DNJ', name: 'Rice, Dinajpur' },
              traded: false,
              day: today({
                change: '0.00',
                changePercent: '0.00',
                volume: 0,
                trades: 0,
              }),
            }),
          ],
          meta: { page: 1, limit: 20, total: 2, totalPages: 2 },
        },
      }),
    });
    const { router } = await renderPage(<Live />, '/prices');
    expect(
      await screen.findByRole('heading', { name: 'Crop Prices' }),
    ).toBeTruthy();
    const link = await screen.findByRole('link', { name: 'Maize, Bogura' });
    expect(link.getAttribute('href')).toBe('/prices/MAIZE-BOG');
    const card = link.closest('article')!;
    expect(
      within(card).getByText(/Traded Today: 1,200 kg · 3 trades/),
    ).toBeTruthy();
    expect(within(card).getByText('Up')).toBeTruthy();
    const rice = screen
      .getByRole('link', { name: 'Rice, Dinajpur' })
      .closest('article')!;
    expect(within(rice).getByText('No trades yet today.')).toBeTruthy();
    // A way in for traders.
    expect(
      screen
        .getByRole('link', { name: 'Sign In to Trade' })
        .getAttribute('href'),
    ).toBe('/sign-in');

    await userEvent.type(screen.getByRole('searchbox'), 'maize');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: 'maize' });
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(router.state.location.search).toEqual({ q: 'maize', page: 2 });
  });

  it('says when nothing is traded or nothing matches, and retries after an error', async () => {
    let answer: Reply = {
      body: { data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0 } },
    };
    await visit({ '/api/markets': () => answer });
    await renderPage(<PricesPage search={{}} />, '/prices');
    expect(await screen.findByText('No Products Traded Yet')).toBeTruthy();
    cleanup();
    await renderPage(<PricesPage search={{ q: 'zzz' }} />, '/prices?q=zzz');
    expect(await screen.findByText('Nothing matches your search')).toBeTruthy();
    cleanup();
    answer = failed;
    await renderPage(<PricesPage search={{ q: 'err' }} />, '/prices?q=err');
    const retry = await screen.findByRole('button', { name: /Try Again/ });
    answer = {
      body: {
        data: [market()],
        meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
      },
    };
    await userEvent.click(retry);
    expect(await screen.findByText('Maize, Bogura')).toBeTruthy();
  });
});

describe('a product’s public prices', () => {
  const open = async (
    b: object = book(),
    hist: (s: Sent) => Reply = () => history(),
  ) => {
    const sent = await visit({
      '/api/products/MAIZE-BOG/book': () => ({ body: { data: b } }),
      '/api/products/MAIZE-BOG/history': hist,
    });
    const view = await renderPage(
      <PricePage code="MAIZE-BOG" />,
      '/prices/MAIZE-BOG',
    );
    await screen.findByRole('heading', { name: 'Maize, Bogura' });
    return { sent, ...view };
  };

  it('shows today, the order book’s top prices (never who), and the way back', async () => {
    const { sent } = await open();
    expect(screen.getByText('Last Price')).toBeTruthy();
    expect(screen.getByText(/29\.60.*–.*৳\s?30$/)).toBeTruthy();
    // Today's volume; the history's table may show it again once loaded.
    expect(screen.getAllByText('1,200 kg')[0]!.closest('td')).toBeNull();
    expect(screen.getByText(/26\.60.*–.*32\.60/)).toBeTruthy();
    const bids = screen.getByRole('heading', {
      name: 'Buy Orders',
    }).parentElement!;
    expect(within(bids).getByText('400 kg')).toBeTruthy();
    expect(screen.getByText('No sell orders waiting.')).toBeTruthy();
    // Only the top five prices of each side.
    const asked = sent.find((s) => s.url.pathname.endsWith('/book'))!;
    expect(asked.url.searchParams.get('levels')).toBe('5');
    expect(
      screen.getByRole('link', { name: 'All Prices' }).getAttribute('href'),
    ).toBe('/prices');
  });

  it('draws the history, a day at a time on hover or tap, with the figures underneath', async () => {
    await open();
    expect(
      await screen.findByText(
        /over 3 trading days; the last close was ৳\s?30 \/ kg/,
      ),
    ).toBeTruthy();
    const svg = document.querySelector('figure svg')!;
    const bands = svg.querySelectorAll('rect');
    expect(bands).toHaveLength(3);
    fireEvent.mouseEnter(bands[1]!);
    const tip = await screen.findByRole('status');
    expect(tip.textContent).toMatch(/2 Dec 2026/);
    expect(tip.textContent).toMatch(/Close: ৳\s?29\.60 \/ kg/);
    expect(tip.textContent).toMatch(/Volume: 400 kg/);
    fireEvent.mouseLeave(bands[1]!);
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(bands[0]!);
    expect((await screen.findByRole('status')).textContent).toMatch(
      /1 Dec 2026/,
    );
    // Newest first in the table.
    const rows = within(
      screen.getByRole('table', { name: 'Price History' }),
    ).getAllByRole('row');
    expect(rows[1]!.textContent).toMatch(/3 Dec 2026/);
    expect(rows[3]!.textContent).toMatch(/1 Dec 2026.*800 kg/);
  });

  it('asks again for the period picked, and says when nothing traded in it', async () => {
    const { sent } = await open(book(), (s) =>
      s.url.searchParams.get('range') === '1y'
        ? history([])
        : history([days[0]!]),
    );
    // One day: a dot, no line to draw between days.
    await waitFor(() =>
      expect(document.querySelector('figure svg circle')).toBeTruthy(),
    );
    expect(
      screen
        .getByRole('tab', { name: '3 Months' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    await userEvent.click(screen.getByRole('tab', { name: '1 Year' }));
    expect(await screen.findByText('No trades in this period.')).toBeTruthy();
    expect(
      sent
        .filter((s) => s.url.pathname.endsWith('/history'))
        .map((s) => s.url.searchParams.get('range')),
    ).toEqual(['3m', '1y']);
  });

  it('shows the opening price before the first trade, and dashes for today', async () => {
    await open(
      book({
        traded: false,
        active: false,
        lastPrice: '29.60',
        low: null,
        high: null,
        day: today({
          change: null,
          changePercent: null,
          high: null,
          low: null,
          volume: 0,
          trades: 0,
        }),
      }),
      () => history([]),
    );
    expect(screen.getByText('Opening Price')).toBeTruthy();
    // Today's low to high and the limit; no change before the first trade.
    expect(screen.getAllByText('—')).toHaveLength(2);
    expect(screen.queryByText('No Change')).toBeNull();
    expect(screen.getByText(/paused/i)).toBeTruthy();
    cleanup();
    await open(
      book({ traded: false, referencePrice: null, lastPrice: null }),
      () => history([]),
    );
    expect(
      screen.getByText('Opening Price').previousElementSibling!.textContent,
    ).toMatch(/^—/);
  });

  it('shows an error, keeping the way back, and tries again', async () => {
    let calls = 0;
    await visit({
      '/api/products/MAIZE-BOG/book': () =>
        ++calls > 1 ? { body: { data: book() } } : failed,
      '/api/products/MAIZE-BOG/history': () => (calls > 1 ? history() : failed),
    });
    await renderPage(<PricePage code="MAIZE-BOG" />, '/prices/MAIZE-BOG');
    expect(
      await screen.findByRole('link', { name: 'All Prices' }),
    ).toBeTruthy();
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(
      await screen.findByRole('heading', { name: 'Maize, Bogura' }),
    ).toBeTruthy();
  });

  it('shows a history error and tries again', async () => {
    let calls = 0;
    await open(book(), () => (++calls > 1 ? history() : failed));
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByText(/over 3 trading days/)).toBeTruthy();
  });

  it('reads in Bengali, with Bengali digits', async () => {
    await visit({
      '/api/products/MAIZE-BOG/book': () => ({ body: { data: book() } }),
      '/api/products/MAIZE-BOG/history': () => history(),
    });
    await applyLanguage('bn');
    await renderPage(<PricePage code="MAIZE-BOG" />, '/prices/MAIZE-BOG');
    expect(
      await screen.findByRole('heading', { name: 'ভুট্টা, বগুড়া' }),
    ).toBeTruthy();
    expect(await screen.findByText(/৩টি লেনদেনের দিনে/)).toBeTruthy();
    expect(screen.getByText('বেড়েছে')).toBeTruthy();
    await applyLanguage('en');
  });
});
