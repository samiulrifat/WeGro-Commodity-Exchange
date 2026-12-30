// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DashboardDto, QueueItemDto } from '@/api/generated/dashboard';
import { applyLanguage } from '@/i18n';
import { store } from '@/store/store';
import { fakeServer, renderPage, signedInAs } from '@/test/render';
import { DashboardPage } from './dashboard-page';
import { useItemText } from './item-text';
import { itemPath, QUEUE_LIST, type QueueKey } from './queues';
import { TrendChart } from './trend-chart';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <Provider store={store}>{children}</Provider>
);

async function words() {
  await signedInAs('admin');
  const { result } = renderHook(() => useItemText(), { wrapper });
  // Amounts keep a no-break space after ৳: compared as a plain one.
  return (key: QueueKey, params: QueueItemDto['params']) =>
    result.current(key, params).replace(/\s/g, ' ');
}

describe('waiting items in words', () => {
  it('words each queue from its values', async () => {
    const say = await words();
    expect(say('participants.pending', { role: 'seller' })).toBe(
      'Registration as Seller',
    );
    expect(say('participants.pending', { role: 'astronaut' })).toBe(
      'Registration as astronaut',
    );
    expect(
      say('sites.no-inspector', { site: 'Bogura Central', district: 'BOGURA' }),
    ).toBe('Bogura Central, Bogura');
    expect(
      say('sites.no-inspector', { site: 'Far Store', district: 'NOWHERE' }),
    ).toBe('Far Store, NOWHERE');
    expect(
      say('releases.disputed', { quantity: 1500, site: 'Bogura Central' }),
    ).toBe('1,500 kg at Bogura Central');
    expect(say('bank-accounts.pending', { change: true })).toBe(
      'Changed bank details',
    );
    expect(say('bank-accounts.pending', { change: false })).toBe(
      'New bank details',
    );
    // An alert: its rule, and the product when it is about one.
    expect(
      say('surveillance.open', {
        rule: 'price-far',
        product: 'Maize, Bogura',
        productBn: 'ভুট্টা, বগুড়া',
      }),
    ).toBe('Far From the Recent Price: Maize, Bogura');
    expect(say('surveillance.open', { rule: 'pair-trading' })).toBe(
      'Two Accounts Trading Together',
    );
    expect(say('surveillance.open', { rule: 'new-rule' })).toBe('new-rule');
    // A loan application: how much is asked against how much of what.
    expect(
      say('loans.to-record', {
        amount: '15000.00',
        quantity: 400,
        product: 'Maize, Bogura',
      }),
    ).toBe('৳ 15,000 against 400 kg of Maize, Bogura');
    // A running loan: how much, from whom.
    expect(say('my-loans.due', { amount: '10000.00', lender: 'WeGro' })).toBe(
      '৳ 10,000 from WeGro',
    );
    // Crop being agreed for a loan: its price a kg.
    expect(
      say('settlements.to-answer', {
        quantity: 1000,
        product: 'Maize, Bogura',
        amount: '32.00',
      }),
    ).toBe('1,000 kg of Maize, Bogura at ৳ 32 a kg');
    // What is over from a settlement, worded as a trade's payout.
    expect(
      say('settlement-payouts.to-pay', {
        quantity: 400,
        product: 'Maize, Bogura',
        amount: '1880.00',
      }),
    ).toBe('400 kg of Maize, Bogura for ৳ 1,880');
  });

  it('uses Bengali words and digits', async () => {
    await signedInAs('admin');
    await applyLanguage('bn');
    const { result } = renderHook(() => useItemText(), { wrapper });
    expect(
      result.current('sites.no-inspector', {
        site: 'Bogura Central',
        district: 'BOGURA',
      }),
    ).toBe('Bogura Central, বগুড়া');
    expect(
      result.current('releases.disputed', { quantity: 10, site: 'X' }),
    ).toContain('১০');
    expect(
      result.current('surveillance.open', {
        rule: 'holding',
        product: 'Maize, Bogura',
        productBn: 'ভুট্টা, বগুড়া',
      }),
    ).toContain('ভুট্টা, বগুড়া');
    // A product without a Bengali name keeps its own.
    expect(
      result.current('surveillance.open', {
        rule: 'holding',
        product: 'Maize, Bogura',
      }),
    ).toContain('Maize, Bogura');
    // Loans use the Bengali product and lender names, or their own.
    expect(
      result.current('loans.to-record', {
        amount: '1',
        quantity: 1,
        product: 'Maize, Bogura',
        productBn: 'ভুট্টা, বগুড়া',
      }),
    ).toContain('ভুট্টা, বগুড়া');
    expect(
      result.current('loans.to-record', {
        amount: '1',
        quantity: 1,
        product: 'Maize, Bogura',
      }),
    ).toContain('Maize, Bogura');
    expect(
      result.current('my-loans.due', {
        amount: '1',
        lender: 'Krishi Bank',
        lenderBn: 'কৃষি ব্যাংক',
      }),
    ).toContain('কৃষি ব্যাংক');
    expect(
      result.current('my-loans.due', { amount: '1', lender: 'Krishi Bank' }),
    ).toContain('Krishi Bank');
    await applyLanguage('en');
  });
});

describe('where a waiting item opens', () => {
  const item = (over: Partial<QueueItemDto> = {}): QueueItemDto => ({
    id: 'x1',
    title: '',
    since: '2026-10-01T00:00:00Z',
    params: {},
    ...over,
  });

  it('opens the record the work is on', () => {
    const person = { id: 'u1', name: 'R' };
    expect(itemPath('participants.pending', item({ person }))).toBe(
      '/people/u1',
    );
    expect(itemPath('bank-accounts.pending', item())).toBeNull();
    expect(itemPath('sites.no-inspector', item())).toBe('/warehouse/sites');
    expect(itemPath('releases.disputed', item())).toBe(
      `/warehouse/collections/${item().id}`,
    );
    expect(itemPath('surveillance.open', item())).toBe('/surveillance/x1');
    expect(QUEUE_LIST['surveillance.open']).toEqual({ to: '/surveillance' });
    expect(QUEUE_LIST['sites.no-inspector']).toEqual({
      to: '/warehouse/sites',
    });
    // A receipt waiting for its holder's choice opens where they choose.
    expect(itemPath('my-receipts.to-choose', item())).toBe(
      '/warehouse/receipts/x1',
    );
    expect(QUEUE_LIST['my-receipts.to-choose']).toEqual({
      to: '/warehouse',
      search: { tab: 'to-choose' },
    });
    // A trade the buyer is to pay opens on its own page.
    expect(itemPath('my-trades.to-pay', item())).toBe('/exchange/trades/x1');
    expect(QUEUE_LIST['my-trades.to-pay']).toEqual({
      to: '/exchange/trades',
      search: { tab: 'awaiting' },
    });
    // A buyer's payment to check or refund opens on its trade's page; the
    // lists are Buyer Payments' tabs.
    for (const key of [
      'trade-proofs.pending',
      'trade-proofs.refund-due',
    ] as const) {
      expect(itemPath(key, item({ params: { tradeId: 7 } }))).toBe(
        '/exchange/trades/7',
      );
    }
    expect(QUEUE_LIST['trade-proofs.pending']).toEqual({
      to: '/payments/buyer-payments',
    });
    expect(QUEUE_LIST['trade-proofs.refund-due']).toEqual({
      to: '/payments/buyer-payments',
      search: { tab: 'refund-due' },
    });
    // Loans open on their own page; a seller's list is the Active tab.
    expect(itemPath('loans.to-record', item())).toBe('/loans/x1');
    expect(itemPath('my-loans.due', item())).toBe('/loans/x1');
    expect(QUEUE_LIST['loans.to-record']).toEqual({ to: '/loans' });
    // A settlement is agreed and confirmed on the receipt's own page.
    for (const key of [
      'settlements.to-offer',
      'settlements.to-answer',
      'settlements.to-confirm',
    ] as const)
      expect(itemPath(key, item())).toBe('/warehouse/receipts/x1');
    expect(QUEUE_LIST['settlements.to-offer']).toEqual({
      to: '/loans/settlements',
    });
    expect(QUEUE_LIST['settlements.to-confirm']).toEqual({
      to: '/loans/settlements',
      search: { tab: 'open' },
    });
    // What is over for a seller is paid from Settlement Payouts.
    expect(itemPath('settlement-payouts.to-pay', item())).toBe(
      '/payments/settlement-payouts',
    );
    expect(QUEUE_LIST['settlement-payouts.to-pay']).toEqual({
      to: '/payments/settlement-payouts',
    });
    expect(QUEUE_LIST['my-loans.due']).toEqual({
      to: '/loans',
      search: { tab: 'active' },
    });
  });
});

describe('a trend chart', () => {
  it('follows its width, and points out the month under the pointer', async () => {
    let resized: ResizeObserverCallback = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          resized = cb;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    await signedInAs('admin');
    const { unmount, container } = render(
      <Provider store={store}>
        <TrendChart
          title="Sales Delivered"
          months={['2026-09', '2026-10']}
          values={[1000, 2500]}
          format={(v) => `৳ ${v}`}
          tick={(v) => String(v)}
          month={(m) => m.slice(5)}
          monthLong={(m) => `Month ${m}`}
        />
      </Provider>,
    );
    act(() =>
      resized(
        [{ contentRect: { width: 640 } } as ResizeObserverEntry],
        {} as ResizeObserver,
      ),
    );
    const bands = container.querySelectorAll('rect[fill="transparent"]');
    expect(bands).toHaveLength(2);
    fireEvent.mouseEnter(bands[0]!);
    expect(screen.getAllByText(/Month 2026-09/).length).toBeGreaterThan(0);
    fireEvent.mouseLeave(bands[0]!);
    fireEvent.click(bands[1]!);
    expect(screen.getAllByText(/৳ 2500/).length).toBeGreaterThan(0);
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});

describe('the dashboard, further', () => {
  const dashboard = (over: Partial<DashboardDto> = {}): DashboardDto =>
    ({
      asOf: '2026-10-26T05:00:00.000Z',
      queues: [],
      figures: {
        traded: '0.00',
        receiptsStored: 0,
        participants: { seller: 3 },
      },
      trends: {
        months: ['2026-10'],
        traded: ['0.00'],
        receiptsIssued: [0],
      },
      figuresAsOf: '2026-10-26T05:00:00.000Z',
      ...over,
    }) as DashboardDto;

  it('refreshes on asking, and tries again after an error', async () => {
    await signedInAs('admin');
    let calls = 0;
    const sent = fakeServer(({ url }) =>
      url.pathname === '/api/dashboard'
        ? ++calls === 1
          ? { status: 500, body: { statusCode: 500, code: 'X', message: 'x' } }
          : { body: { data: dashboard() } }
        : undefined,
    );
    await renderPage(<DashboardPage />, '/dashboard');
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByText('Verified People')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Refresh/ }));
    await waitFor(() =>
      expect(
        sent.filter((s) => s.url.pathname === '/api/dashboard'),
      ).toHaveLength(3),
    );
  });
});
