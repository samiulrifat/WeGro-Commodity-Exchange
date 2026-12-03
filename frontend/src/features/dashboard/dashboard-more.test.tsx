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
import { fakeServer, type Reply, renderPage, signedInAs } from '@/test/render';
import { DashboardPage } from './dashboard-page';
import { useItemText } from './item-text';
import { itemPath, QUEUE_LIST, type QueueKey } from './queues';
import { TrendChart } from './trend-chart';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const catalog: Reply = {
  body: {
    data: {
      version: '1',
      units: [
        {
          code: 'KG',
          name: 'Kilogram',
          nameBn: 'কিলোগ্রাম',
          symbol: 'kg',
          symbolBn: 'কেজি',
          kind: 'mass',
          active: true,
          sortOrder: 1,
        },
      ],
      produceTypes: [
        {
          code: 'MAIZE',
          name: 'Maize',
          nameBn: 'ভুট্টা',
          unitCode: 'KG',
          category: 'storable_crop',
          active: true,
          sortOrder: 1,
        },
      ],
      districts: [],
    },
  },
};

const wrapper = ({ children }: { children: ReactNode }) => (
  <Provider store={store}>{children}</Provider>
);

async function words() {
  await signedInAs('admin');
  fakeServer(({ url }) =>
    url.pathname === '/api/catalog' ? catalog : undefined,
  );
  const { result } = renderHook(() => useItemText(), { wrapper });
  // Names and units come once the catalog is in.
  await waitFor(() =>
    expect(
      result.current('deals.awaiting-payment', {
        id: 1,
        produce: 'MAIZE',
        quantity: '5',
      }),
    ).toContain('kg'),
  );
  // Amounts keep a no-break space after ৳: compared as a plain one.
  return (key: QueueKey, params: QueueItemDto['params']) =>
    result.current(key, params).replace(/\s/g, ' ');
}

describe('waiting items in words', () => {
  it('words each queue from its values, with names and units from the catalog', async () => {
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
    expect(say('bank-accounts.pending', { change: true })).toBe(
      'Changed bank details',
    );
    expect(say('bank-accounts.pending', { change: false })).toBe(
      'New bank details',
    );
    expect(say('deal-proofs.pending', { id: 9, amount: '250.50' })).toMatch(
      /^Deal #9: .*250\.50.* sent$/,
    );
    expect(
      say('listings.pending', {
        id: 5,
        produce: 'MAIZE',
        quantity: '1500',
        unitPrice: '58.00',
      }),
    ).toBe('Listing #5: 1,500 kg Maize at ৳ 58/kg');
    expect(
      say('listings.pending', {
        id: 6,
        produce: 'JUTE',
        quantity: '2',
        unitPrice: '7',
      }),
    ).toBe('Listing #6: 2 JUTE at ৳ 7');
    expect(
      say('deals.awaiting-payment', {
        id: 3,
        produce: 'MAIZE',
        quantity: '20',
      }),
    ).toBe('Deal #3: 20 kg Maize');
    expect(
      say('deliveries.discrepancy', {
        id: 3,
        produce: 'MAIZE',
        quantity: '20',
        buyer: '18',
        handler: null,
      }),
    ).toBe('Deal #3: 20 kg sold; buyer confirmed 18 kg, handler nothing yet');
    expect(
      say('payouts.due', {
        id: 3,
        produce: 'MAIZE',
        quantity: '20',
        amount: '600.00',
      }),
    ).toBe('Deal #3: 20 kg Maize, ৳ 600 to pay');
    expect(say('pay-ins.to-record', { amount: '5000.00' })).toBe(
      '৳ 5,000 paid in',
    );
    expect(say('pay-ins.to-approve', { amount: '4990.50' })).toBe(
      '৳ 4,990.50 paid in',
    );
    expect(say('withdrawals.to-pay', { amount: '1000.00' })).toBe(
      '৳ 1,000 to take out',
    );
    expect(say('withdrawals.to-confirm', { amount: '1000.00' })).toBe(
      '৳ 1,000 to take out',
    );
  });

  it('uses the Bengali names and symbols', async () => {
    await signedInAs('admin');
    await applyLanguage('bn');
    fakeServer(({ url }) =>
      url.pathname === '/api/catalog' ? catalog : undefined,
    );
    const { result } = renderHook(() => useItemText(), { wrapper });
    await waitFor(() =>
      expect(
        result.current('deals.awaiting-payment', {
          id: 1,
          produce: 'MAIZE',
          quantity: '1',
        }),
      ).toContain('ভুট্টা'),
    );
    expect(
      result.current('payouts.due', {
        id: 1,
        produce: 'MAIZE',
        quantity: '1',
        amount: '10.00',
      }),
    ).toContain('কেজি');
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
    expect(QUEUE_LIST['sites.no-inspector']).toEqual({
      to: '/warehouse/sites',
    });
    expect(itemPath('listings.pending', item())).toBe(
      '/marketplace/listings/x1',
    );
    expect(itemPath('deal-proofs.pending', item())).toBe(
      '/marketplace/payments',
    );
    // Each queue opens the list its number counts.
    expect(QUEUE_LIST['listings.pending']).toEqual({
      to: '/marketplace/approvals',
    });
    expect(QUEUE_LIST['deal-proofs.pending']).toEqual({
      to: '/marketplace/payments',
    });
    expect(QUEUE_LIST['deals.awaiting-payment']).toEqual({
      to: '/marketplace/payments',
      search: { tab: 'deals' },
    });
    // Traders' money: each step's queue, each item its own page.
    expect(QUEUE_LIST['pay-ins.to-approve']).toEqual({
      to: '/cash',
      search: { tab: 'recorded' },
    });
    expect(QUEUE_LIST['withdrawals.to-confirm']).toEqual({
      to: '/cash/withdrawals',
      search: { tab: 'paid' },
    });
    expect(itemPath('pay-ins.to-record', item())).toBe('/cash/pay-ins/x1');
    expect(itemPath('pay-ins.to-approve', item())).toBe('/cash/pay-ins/x1');
    expect(itemPath('withdrawals.to-pay', item())).toBe('/cash/withdrawals/x1');
    expect(itemPath('withdrawals.to-confirm', item())).toBe(
      '/cash/withdrawals/x1',
    );
    expect(QUEUE_LIST['payouts.due']).toEqual({ to: '/marketplace/payouts' });
    expect(itemPath('deliveries.discrepancy', item())).toBe(
      '/marketplace/deals/x1',
    );
    expect(itemPath('payouts.due', item())).toBe('/marketplace/deals/x1');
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
        salesDelivered: '0.00',
        feesEarned: '0.00',
        sellerPayouts: '0.00',
        receiptsStored: 0,
        participants: { seller: 3 },
      },
      trends: {
        months: ['2026-10'],
        salesDelivered: ['0.00'],
        sellerPayouts: ['0.00'],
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
        : url.pathname === '/api/catalog'
          ? catalog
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
