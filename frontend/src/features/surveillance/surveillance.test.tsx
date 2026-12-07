// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { useSearch } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AlertDetailDto,
  AlertDto,
  SurveillanceSettingsDto,
} from '@/api/generated/surveillance';
import { applyLanguage } from '@/i18n';
import { store } from '@/store/store';
import {
  fakeServer,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import { AlertPage } from './alert-page';
import { AlertsPage } from './alerts-page';
import { RulesPage } from './rules-page';
import {
  parseSurveillanceSearch,
  plainPercent,
  useAlertText,
} from './surveillance-utils';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const maize = { code: 'MAIZE-BOG', name: 'Maize', nameBn: 'ভুট্টা' };
const rina = { id: 'p-1', fullName: 'Rina Akter' };
const karim = { id: 'p-2', fullName: 'Karim Uddin' };

const alert = (over: Partial<AlertDto> = {}): AlertDto => ({
  id: 'a-1',
  rule: 'price-far',
  status: 'open',
  product: maize,
  accounts: [],
  figures: {
    price: '32.00',
    reference: '30.00',
    basis: 'average',
    percent: '6.66',
    limit: '5.00',
    hours: 24,
    quantity: 1000,
  },
  hits: 1,
  raisedAt: '2026-12-07T06:00:00Z',
  lastSeenAt: '2026-12-07T06:10:00Z',
  endedAt: null,
  outcome: null,
  note: null,
  closedBy: null,
  closedAt: null,
  ...over,
});

const pair = alert({
  id: 'a-2',
  rule: 'pair-trading',
  product: null,
  accounts: [rina, karim],
  figures: { trades: 6, limitTrades: 5, days: 7, quantity: 6000 },
  hits: 2,
});

const detail = (
  a: AlertDto = alert(),
  over: Partial<AlertDetailDto> = {},
): AlertDetailDto => ({
  ...a,
  trades: [
    {
      tradeId: 42,
      tradedAt: '2026-12-07T06:10:00Z',
      product: maize,
      buyer: rina,
      seller: karim,
      figures: a.figures,
    },
  ],
  ...over,
});

const page = (items: unknown[], total = items.length) => ({
  body: {
    data: items,
    meta: { page: 1, limit: 20, total, totalPages: Math.ceil(total / 20) },
  },
});

const failed: Reply = {
  status: 500,
  body: { statusCode: 500, message: 'boom', code: 'INTERNAL_ERROR' },
};

function wrapper({ children }: { children: ReactNode }) {
  return <Provider store={store}>{children}</Provider>;
}

describe('the address and the figures', () => {
  it('keeps only what a list understands', () => {
    expect(
      parseSurveillanceSearch({
        page: '3',
        q: '  maize ',
        tab: 'closed',
        rule: 'holding',
      }),
    ).toEqual({ page: 3, q: 'maize', tab: 'closed', rule: 'holding' });
    expect(
      parseSurveillanceSearch({ page: '1', q: 5, tab: 'NO!', rule: 'x' }),
    ).toEqual({});
  });

  it('shows percentages without trailing zeros', () => {
    expect(plainPercent('5.00')).toBe('5');
    expect(plainPercent('6.50')).toBe('6.5');
    expect(plainPercent('100')).toBe('100');
    expect(plainPercent('0.05')).toBe('0.05');
  });

  it('says why each alert was raised, in either language', async () => {
    await signedInAs('auditor');
    const { result } = renderHook(() => useAlertText(), { wrapper });
    const say = result.current;
    expect(say(alert())).toMatch(
      /^A trade at ৳\s?32 was 6\.66% from the 24-hour average of ৳\s?30, more than 5%\.$/,
    );
    expect(
      say(alert({ figures: { ...alert().figures, basis: 'last' } })),
    ).toMatch(/from the last price before it, ৳\s?30/);
    expect(
      say(alert({ figures: { ...alert().figures, basis: 'opening' } })),
    ).toMatch(/from the opening price of ৳\s?30/);
    // Older figures without a basis read as the average.
    expect(say(alert({ figures: { price: '32.00' } }))).toContain(
      'from the 0-hour average',
    );
    const move = (direction?: 'up' | 'down') =>
      say(
        alert({
          rule: 'price-move',
          figures: {
            price: '28.00',
            reference: '30.00',
            direction,
            percent: '6.66',
            limit: '5.00',
            minutes: 60,
          },
        }),
      );
    expect(move('down')).toMatch(
      /^The price fell 6\.66% within 60 minutes, from ৳\s?30 to ৳\s?28, more than 5%\.$/,
    );
    expect(move()).toContain('The price rose');
    expect(say(pair)).toBe(
      'These two accounts traded with each other 6 times within 7 days, 6,000 kg in all; the threshold is 5 trades.',
    );
    expect(say(alert({ rule: 'pair-trading', figures: {} }))).toContain(
      '0 times within 0 days, 0 kg',
    );
    const held = (measure?: 'receipts' | 'bids' | 'asks') =>
      say(
        alert({
          rule: 'holding',
          figures: {
            measure,
            held: 6000,
            total: 10000,
            percent: '60.00',
            limit: '50.00',
          },
        }),
      );
    expect(held('receipts')).toBe(
      'This account holds 60% of the kilograms of Maize in receipts, 6,000 kg of 10,000 kg, more than 50%.',
    );
    expect(held('bids')).toContain('in open buy orders');
    expect(held('asks')).toContain('in open sell orders');
    expect(held()).toContain('in receipts');
    expect(
      say(alert({ rule: 'holding', product: null, figures: {} })),
    ).toContain('of the kilograms of  in receipts');

    await applyLanguage('bn');
    const { result: bn } = renderHook(() => useAlertText(), { wrapper });
    expect(bn.current(alert())).toMatch(/^৳\s?৩২ দরের/);
    expect(bn.current(alert())).toContain('৬.৬৬%');
    expect(
      bn.current(
        alert({
          rule: 'holding',
          figures: {
            held: 6000,
            total: 10000,
            percent: '60.00',
            limit: '50.00',
          },
        }),
      ),
    ).toContain('ভুট্টা');
    await applyLanguage('en');
  });
});

describe('the alerts list', () => {
  function Live() {
    return <AlertsPage search={useSearch({ strict: false })} />;
  }

  async function open(path: string, answer: (s: Sent) => Reply | undefined) {
    await signedInAs('auditor');
    const sent = fakeServer(answer);
    const view = await renderPage(<Live />, path);
    return { sent, ...view };
  }

  it('shows each alert with why, whom and its state, linking to it', async () => {
    const { sent } = await open('/surveillance', (s) =>
      s.url.pathname === '/api/surveillance/alerts'
        ? page(
            [
              alert(),
              pair,
              alert({
                id: 'a-3',
                rule: 'holding',
                accounts: [rina],
                figures: {
                  measure: 'receipts',
                  held: 6000,
                  total: 10000,
                  percent: '60.00',
                  limit: '50.00',
                },
                endedAt: '2026-12-07T08:00:00Z',
              }),
              alert({ id: 'a-4', status: 'closed', outcome: 'referred' }),
              alert({ id: 'a-5', status: 'closed', outcome: 'no-issue' }),
              alert({ id: 'a-6', status: 'closed', outcome: null }),
            ],
            45,
          )
        : undefined,
    );
    const link = await screen.findByRole('link', {
      name: 'Two Accounts Trading Together',
    });
    expect(link.getAttribute('href')).toBe('/surveillance/a-2');
    const card = link.closest('article')!;
    expect(within(card).getByText('Rina Akter, Karim Uddin')).toBeTruthy();
    expect(within(card).getByText(/2 trades/)).toBeTruthy();
    expect(screen.getAllByText('Open').length).toBeGreaterThan(0);
    expect(screen.getByText('No Longer Holds')).toBeTruthy();
    expect(screen.getByText('Referred for Action')).toBeTruthy();
    expect(screen.getByText('Nothing Wrong')).toBeTruthy();
    // The tab, and the one closed without an outcome.
    expect(screen.getAllByText('Closed')).toHaveLength(2);
    expect(screen.getAllByText(/Maize · Last seen/).length).toBeGreaterThan(0);
    // Open ones first, by default.
    expect(sent[0]!.url.searchParams.get('status')).toBe('open');
    expect(sent[0]!.url.searchParams.get('rule')).toBeNull();
  });

  it('moves between tabs and rules, searches, and pages', async () => {
    const { sent, router } = await open('/surveillance', () =>
      page([alert()], 45),
    );
    await screen.findByRole('link', { name: 'Far From the Recent Price' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Closed' }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ tab: 'closed' }),
    );
    await user.click(screen.getByRole('tab', { name: 'Sudden Price Move' }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        tab: 'closed',
        rule: 'price-move',
      }),
    );
    await waitFor(() =>
      expect(sent.at(-1)!.url.searchParams.get('rule')).toBe('price-move'),
    );
    await user.click(screen.getByRole('tab', { name: 'All Rules' }));
    await user.click(screen.getByRole('tab', { name: 'All' }));
    await waitFor(() =>
      expect(sent.at(-1)!.url.searchParams.get('status')).toBeNull(),
    );
    await user.click(screen.getByRole('tab', { name: 'Open' }));
    await waitFor(() =>
      expect(router.state.location.search).not.toHaveProperty('tab'),
    );
    const box = screen.getByRole('searchbox');
    await user.type(box, '৪২');
    await user.click(screen.getByRole('button', { name: 'Find' }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ q: '42' }),
    );
    await user.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ page: 2 }),
    );
  });

  it('says when there is nothing, or nothing matches', async () => {
    await open('/surveillance', () => page([]));
    expect(
      await screen.findByText('No open alerts. Nothing is waiting for review.'),
    ).toBeTruthy();
    cleanup();
    await open('/surveillance?tab=closed', () => page([]));
    expect(
      await screen.findByText('No alert has been closed yet.'),
    ).toBeTruthy();
    cleanup();
    await open('/surveillance?rule=holding', () => page([]));
    expect(await screen.findByText('No alert matches.')).toBeTruthy();
  });

  it('offers to try again when the list fails', async () => {
    let tries = 0;
    await open('/surveillance', () => (++tries === 1 ? failed : page([])));
    fireEvent.click(await screen.findByRole('button', { name: /try again/i }));
    expect(
      await screen.findByText('No open alerts. Nothing is waiting for review.'),
    ).toBeTruthy();
  });
});

describe('one alert', () => {
  async function open(answer: (s: Sent) => Reply | undefined) {
    await signedInAs('auditor');
    const sent = fakeServer(answer);
    await renderPage(<AlertPage id="a-1" />, '/surveillance/a-1');
    return sent;
  }

  it('shows why, the trades that set it off, and closes with an outcome and a note', async () => {
    let closed = false;
    const sent = await open((s) => {
      if (s.method === 'POST') {
        closed = true;
        return {
          body: {
            data: detail(
              alert({
                status: 'closed',
                outcome: 'no-issue',
                note: 'Prices rose everywhere.',
                closedBy: karim,
                closedAt: '2026-12-07T09:00:00Z',
              }),
            ),
          },
        };
      }
      return {
        body: {
          data: closed
            ? detail(
                alert({
                  status: 'closed',
                  outcome: 'no-issue',
                  note: 'Prices rose everywhere.',
                  closedBy: karim,
                  closedAt: '2026-12-07T09:00:00Z',
                }),
              )
            : detail(),
        },
      };
    });
    expect(
      await screen.findByRole('heading', { name: 'Far From the Recent Price' }),
    ).toBeTruthy();
    expect(
      screen.getByText(/24-hour average of ৳ 30/, { selector: 'p.text-lg' }),
    ).toBeTruthy();
    expect(screen.getByText('MAIZE-BOG')).toBeTruthy();
    const trade = screen.getByRole('link', { name: 'Trade #42' });
    expect(trade.getAttribute('href')).toBe('/exchange/trades/42');
    expect(screen.getByText('Rina Akter')).toBeTruthy();
    expect(screen.queryByText(/The latest/)).toBeNull();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Close Alert' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: 'Close Alert' }),
    );
    expect(within(dialog).getByText('Choose one.')).toBeTruthy();
    expect(
      within(dialog).getByText('Write at least a few words on what you found.'),
    ).toBeTruthy();
    await user.click(
      within(dialog).getByRole('radio', { name: 'Nothing Wrong' }),
    );
    await user.type(
      within(dialog).getByLabelText('Note'),
      '  Prices rose everywhere.  ',
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Close Alert' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const post = sent.find((s) => s.method === 'POST')!;
    expect(post.url.pathname).toBe('/api/surveillance/alerts/a-1/close');
    expect(post.body).toEqual({
      outcome: 'no-issue',
      note: 'Prices rose everywhere.',
    });
    expect(await screen.findByText('Prices rose everywhere.')).toBeTruthy();
    expect(screen.getAllByText('Nothing Wrong').length).toBeGreaterThan(0);
    expect(screen.getByText(/^Closed by/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close Alert' })).toBeNull();
  });

  it('says why closing failed, and closes the dialog on cancel', async () => {
    await open((s) =>
      s.method === 'POST'
        ? {
            status: 409,
            body: {
              statusCode: 409,
              message: 'closed',
              code: 'ALERT_CLOSED',
            },
          }
        : { body: { data: detail() } },
    );
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Close Alert' }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(
      within(dialog).getByRole('radio', { name: 'Referred for Action' }),
    );
    await user.type(within(dialog).getByLabelText('Note'), 'Sent to admins.');
    await user.click(
      within(dialog).getByRole('button', { name: 'Close Alert' }),
    );
    expect(
      await within(dialog).findByText('This alert is already closed.'),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Escape closes it too.
    await user.click(screen.getByRole('button', { name: 'Close Alert' }));
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('names a pair’s accounts, a holding that ended, and how many trades are shown', async () => {
    await open(() => ({
      body: {
        data: detail(
          { ...pair, hits: 140, endedAt: '2026-12-07T08:00:00Z' },
          {},
        ),
      },
    }));
    expect(
      await screen.findByRole('heading', {
        name: 'Two Accounts Trading Together',
      }),
    ).toBeTruthy();
    expect(screen.getByText('Accounts')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Karim Uddin' }).getAttribute('href'),
    ).toBe('/people/p-2');
    expect(screen.getByText('No Longer Held Since')).toBeTruthy();
    expect(screen.getByText('The latest 100 are shown.')).toBeTruthy();
  });

  it('shows a closed alert without a note or trades', async () => {
    await open(() => ({
      body: {
        data: detail(
          alert({
            rule: 'holding',
            accounts: [rina],
            status: 'closed',
            outcome: null,
            figures: { measure: 'asks' },
          }),
          { trades: [] },
        ),
      },
    }));
    expect(
      await screen.findByRole('heading', { name: 'One Account Holding Most' }),
    ).toBeTruthy();
    expect(screen.getByText('Account')).toBeTruthy();
    expect(screen.queryByText('Trades That Set It Off')).toBeNull();
    expect(screen.queryByText(/^Closed by/)).toBeNull();
  });

  it('offers to try again when it cannot be read', async () => {
    let tries = 0;
    await open(() => (++tries === 1 ? failed : { body: { data: detail() } }));
    fireEvent.click(await screen.findByRole('button', { name: /try again/i }));
    expect(
      await screen.findByRole('heading', { name: 'Far From the Recent Price' }),
    ).toBeTruthy();
    expect(
      screen.getAllByRole('link', { name: 'Alerts' })[0]!.getAttribute('href'),
    ).toBe('/surveillance');
  });
});

describe('the rules', () => {
  const settings = (
    over: Partial<SurveillanceSettingsDto> = {},
  ): SurveillanceSettingsDto => ({
    priceFarEnabled: true,
    priceFarPercent: '5.00',
    priceFarHours: 24,
    pairEnabled: true,
    pairTrades: 5,
    pairDays: 7,
    moveEnabled: true,
    movePercent: '5.00',
    moveMinutes: 60,
    holdingEnabled: true,
    holdingPercent: '50.00',
    holdingMinKg: 5000,
    updatedBy: null,
    updatedAt: '2026-12-07T00:00:00Z',
    ...over,
  });
  const change = {
    id: 1,
    changedBy: rina,
    changedAt: '2026-12-07T05:00:00Z',
    before: settings(),
    after: settings({
      movePercent: '7.50',
      pairEnabled: false,
      holdingMinKg: 6000,
      priceFarHours: 12,
    }),
  };

  function Live() {
    return <RulesPage search={useSearch({ strict: false })} />;
  }

  async function open(
    role: 'admin' | 'auditor',
    answer: (s: Sent) => Reply | undefined,
    path = '/surveillance/rules',
  ) {
    await signedInAs(role);
    const sent = fakeServer(answer);
    const view = await renderPage(<Live />, path);
    return { sent, ...view };
  }

  it('lets an admin turn rules off and change thresholds, checking them first', async () => {
    let saved = settings();
    const { sent } = await open('admin', (s) => {
      if (s.url.pathname === '/api/surveillance/settings') {
        if (s.method === 'PUT') {
          saved = settings({
            ...(s.body as object),
            updatedBy: rina,
            updatedAt: '2026-12-07T06:00:00Z',
          } as never);
        }
        return { body: { data: saved } };
      }
      return page([]);
    });
    const percent = (await screen.findAllByLabelText('More Than (%)'))[0]!;
    expect((percent as HTMLInputElement).value).toBe('5');
    expect(
      screen.getByText('Never changed: these are the starting values.'),
    ).toBeTruthy();
    expect(screen.getByText('No changes yet.')).toBeTruthy();
    const user = userEvent.setup();
    await user.clear(percent);
    await user.type(percent, '0');
    const hours = screen.getByLabelText('Average Over (Hours)');
    await user.clear(hours);
    await user.type(hours, '1000');
    await user.click(screen.getByRole('button', { name: 'Save Thresholds' }));
    expect(
      screen.getByText('From 0.01 to 100, with at most two decimal places.'),
    ).toBeTruthy();
    expect(screen.getByText('A whole number from 1 to 720.')).toBeTruthy();
    expect(sent.some((s) => s.method === 'PUT')).toBe(false);

    await user.clear(percent);
    await user.type(percent, '৭.৫');
    await user.clear(hours);
    await user.type(hours, '12');
    await user.click(
      screen.getByRole('switch', { name: 'Two Accounts Trading Together' }),
    );
    await user.click(screen.getByRole('button', { name: 'Save Thresholds' }));
    await waitFor(() =>
      expect(sent.some((s) => s.method === 'PUT')).toBe(true),
    );
    expect(sent.find((s) => s.method === 'PUT')!.body).toEqual({
      priceFarEnabled: true,
      moveEnabled: true,
      pairEnabled: false,
      holdingEnabled: true,
      priceFarPercent: '7.5',
      priceFarHours: 12,
      pairTrades: 5,
      pairDays: 7,
      movePercent: '5',
      moveMinutes: 60,
      holdingPercent: '50',
      holdingMinKg: 5000,
    });
    expect(await screen.findByText(/^Last changed by/)).toBeTruthy();
  });

  it('says why saving failed', async () => {
    await open('admin', (s) =>
      s.method === 'PUT'
        ? {
            status: 400,
            body: {
              statusCode: 400,
              message: 'bad',
              code: 'VALIDATION_FAILED',
            },
          }
        : s.url.pathname === '/api/surveillance/settings'
          ? { body: { data: settings() } }
          : page([]),
    );
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Save Thresholds' }),
    );
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('shows auditors the rules to read, and every change, found by who made it', async () => {
    const { router } = await open('auditor', (s) =>
      s.url.pathname === '/api/surveillance/settings'
        ? { body: { data: settings({ updatedBy: rina }) } }
        : s.url.searchParams.get('q')
          ? page([])
          : page([change], 25),
    );
    expect(
      await screen.findByText('Only admins change them.', { exact: false }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Save Thresholds' }),
    ).toBeNull();
    expect(
      (screen.getAllByLabelText('More Than (%)')[0] as HTMLInputElement)
        .disabled,
    ).toBe(true);
    const card = (
      await screen.findByText('Rina Akter', {
        selector: 'article span',
      })
    ).closest('article')!;
    expect(
      within(card).getByText('Sudden Price Move · More Than (%):'),
    ).toBeTruthy();
    expect(card.textContent).toContain('5% → 7.5%');
    expect(card.textContent).toContain(
      'Two Accounts Trading Together: On → Off',
    );
    expect(card.textContent).toContain('5,000 kg → 6,000 kg');
    expect(card.textContent).toContain('24 → 12');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ page: 2 }),
    );
    await user.type(screen.getByRole('searchbox'), 'Nobody');
    await user.click(screen.getByRole('button', { name: 'Find' }));
    expect(
      await screen.findByText('No change by anyone of that name.'),
    ).toBeTruthy();
  });

  it('offers to try again when the rules or changes cannot be read', async () => {
    let tries = 0;
    let changeTries = 0;
    await open('auditor', (s) =>
      s.url.pathname === '/api/surveillance/settings'
        ? ++tries === 1
          ? failed
          : { body: { data: settings() } }
        : ++changeTries === 1
          ? failed
          : {
              body: {
                data: [],
                meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
              },
            },
    );
    const retries = await screen.findAllByRole('button', {
      name: /try again/i,
    });
    expect(retries).toHaveLength(2);
    fireEvent.click(retries[0]!);
    expect(await screen.findAllByLabelText('More Than (%)')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('No changes yet.')).toBeTruthy();
  });
});
