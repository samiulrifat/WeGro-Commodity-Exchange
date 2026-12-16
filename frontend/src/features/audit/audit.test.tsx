// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActivityEntryDto, HistoryEntryDto } from '@/api/generated/audit';
import { mayOpen } from '@/app/navigation';
import { fakeServer, renderPage, signedInAs } from '@/test/render';
import { ActivityPage } from './activity-page';
import { ChecksPage } from './checks-page';
import { HistoryButton } from './history-button';
import { HistoryPage } from './history-page';
import { humanize, recordPage, shortId } from './audit-utils';
import {
  parseActivitySearch,
  parseHistorySearch,
  parseLogSearch,
} from './search';
import { LogPage } from './log-page';
import { SweepPage } from './sweep-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PERSON = '11111111-1111-4111-8111-111111111111';
const ORDER = '22222222-2222-4222-8222-222222222222';
const page = <T,>(data: T[]) => ({
  data,
  meta: { page: 1, limit: 20, total: data.length, totalPages: 1 },
});

const entry = (over: Partial<HistoryEntryDto> = {}): HistoryEntryDto => ({
  at: '2026-10-26T05:00:00.000Z',
  blockNumber: 40,
  logIndex: 1,
  txHash: '0xabc',
  contract: 'OrderBook',
  event: 'OrderPlaced',
  title: 'Order placed',
  actor: {
    kind: 'participant',
    address: '0x1',
    id: 'a1',
    name: 'Farhana Akter',
    role: 'accounts',
  },
  details: { orderId: ORDER, quantity: '500' },
  parties: {},
  ...over,
});

describe('ledger activity', () => {
  it('words each event, links the records it names, and filters by kind and number', async () => {
    await signedInAs('accounts');
    const activity: ActivityEntryDto = {
      ...entry(),
      records: [
        { type: 'participant', id: PERSON },
        { type: 'order', id: ORDER },
      ],
    };
    const sent = fakeServer(({ url }) =>
      url.pathname === '/api/audit/events'
        ? { body: page([activity]) }
        : undefined,
    );
    await renderPage(
      <ActivityPage search={{ type: 'order', q: ORDER }} />,
      '/audit',
    );
    expect(await screen.findByText('Order Placed')).toBeTruthy();
    expect(screen.getByText('Farhana Akter (Accounts)')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Order 22222222' }).getAttribute('href'),
    ).toBe(`/audit/history/order/${ORDER}`);
    expect(
      screen
        .getByRole('link', { name: 'Person 11111111' })
        .getAttribute('href'),
    ).toBe(`/audit/history/participant/${PERSON}`);
    const params = sent.find((s) => s.url.pathname === '/api/audit/events')!.url
      .searchParams;
    expect(params.get('type')).toBe('order');
    expect(params.get('q')).toBe(ORDER);
  });
});

describe('a record’s history', () => {
  const server = (mismatches: string[], onLedger = true) =>
    fakeServer(({ url }) => {
      if (url.pathname === `/api/audit/history/participant/${PERSON}`)
        return {
          body: page([
            entry(),
            entry({ event: 'ParticipantRegistered', logIndex: 0 }),
          ]),
        };
      if (url.pathname === `/api/audit/verify/participant/${PERSON}`)
        return {
          body: {
            data: {
              type: 'participant',
              id: PERSON,
              onLedger,
              matches: mismatches.length === 0,
              mismatches,
              checkedAt: '2026-10-26T06:00:00.000Z',
            },
          },
        };
      return undefined;
    });

  it('lists every event and says plainly what a check found', async () => {
    await signedInAs('auditor');
    server(['fingerprint', 'statusStored', 'somethingNew']);
    await renderPage(
      <HistoryPage type="participant" id={PERSON} search={{}} />,
      `/audit/history/participant/${PERSON}`,
    );
    expect(await screen.findByText('Registered')).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: /Check Against the Ledger/ }),
    );
    expect(await screen.findByText('Does Not Match the Ledger')).toBeTruthy();
    expect(screen.getByText(/Contents \(fingerprint\)/)).toBeTruthy();
    expect(screen.getByText(/Status \(the saved copy\)/)).toBeTruthy();
    // A name the app has no words for still reads.
    expect(screen.getByText(/Something New/)).toBeTruthy();
  });

  it('says when a record matches, or is not on the ledger', async () => {
    await signedInAs('admin');
    server([]);
    await renderPage(
      <HistoryPage type="participant" id={PERSON} search={{}} />,
      `/audit/history/participant/${PERSON}`,
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Check Against the Ledger/ }),
    );
    expect(await screen.findByText('Matches the Ledger')).toBeTruthy();
    cleanup();
    await signedInAs('admin');
    server([], false);
    await renderPage(
      <HistoryPage type="participant" id={PERSON} search={{}} />,
      `/audit/history/participant/${PERSON}`,
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Check Against the Ledger/ }),
    );
    expect(await screen.findByText('Not on the Ledger')).toBeTruthy();
  });

  it('shows only the error when a check again fails', async () => {
    await signedInAs('admin');
    let calls = 0;
    fakeServer(({ url }) => {
      if (url.pathname === `/api/audit/history/participant/${PERSON}`)
        return { body: page([entry()]) };
      if (url.pathname === `/api/audit/verify/participant/${PERSON}`)
        return ++calls > 1
          ? {
              status: 503,
              body: {
                statusCode: 503,
                code: 'LEDGER_UNAVAILABLE',
                message: 'Ledger down',
              },
            }
          : {
              body: {
                data: {
                  type: 'participant',
                  id: PERSON,
                  onLedger: true,
                  matches: true,
                  mismatches: [],
                  checkedAt: '2026-10-26T06:00:00.000Z',
                },
              },
            };
      return undefined;
    });
    await renderPage(
      <HistoryPage type="participant" id={PERSON} search={{}} />,
      `/audit/history/participant/${PERSON}`,
    );
    const check = await screen.findByRole('button', {
      name: /Check Against the Ledger/,
    });
    await userEvent.click(check);
    expect(await screen.findByText('Matches the Ledger')).toBeTruthy();
    await userEvent.click(check);
    expect(
      await screen.findByText(
        'The ledger cannot be reached right now. Try again shortly.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Matches the Ledger')).toBeNull();
  });

  it('shows Accounts the history without the check', async () => {
    await signedInAs('accounts');
    server([]);
    await renderPage(
      <HistoryPage type="participant" id={PERSON} search={{}} />,
      `/audit/history/participant/${PERSON}`,
    );
    expect(await screen.findByText('Registered')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /Check Against the Ledger/ }),
    ).toBeNull();
  });
});

describe('checks and the request log', () => {
  const sweep = {
    id: '22222222-2222-4222-8222-222222222222',
    status: 'done',
    startedAt: '2026-10-26T05:00:00.000Z',
    finishedAt: '2026-10-26T05:01:00.000Z',
    startedBy: { id: 'u1', name: 'Demo Auditor' },
    checked: 340,
    mismatched: 2,
    error: null,
  };

  it('lets an auditor start a sweep, and says how each ended', async () => {
    await signedInAs('auditor');
    const sent = fakeServer(({ method, url }) =>
      url.pathname === '/api/audit/sweeps'
        ? method === 'POST'
          ? { status: 202, body: { data: { ...sweep, status: 'running' } } }
          : { body: { data: [sweep] } }
        : undefined,
    );
    await renderPage(<ChecksPage />, '/audit/checks');
    expect(await screen.findByText('2 Differ')).toBeTruthy();
    expect(screen.getByText(/340 records checked/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Check Every Record' }),
    );
    await waitFor(() =>
      expect(sent.some((s) => s.method === 'POST')).toBe(true),
    );
  });

  it('does not offer admins a sweep (the API allows the super admin and auditors)', async () => {
    await signedInAs('admin');
    fakeServer(({ url }) =>
      url.pathname === '/api/audit/sweeps'
        ? { body: { data: [sweep] } }
        : undefined,
    );
    await renderPage(<ChecksPage />, '/audit/checks');
    expect(await screen.findByText('2 Differ')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Check Every Record' }),
    ).toBeNull();
  });

  it('lists write requests with their result, and filters by route', async () => {
    await signedInAs('super_admin');
    const sent = fakeServer(({ url }) =>
      url.pathname === '/api/audit/log'
        ? {
            body: page([
              {
                id: 5,
                at: '2026-10-26T05:00:00.000Z',
                actor: { id: 'a1', name: 'Demo Admin', role: 'admin' },
                method: 'POST',
                route: '/api/orders/:id/cancel',
                params: { id: PERSON },
                statusCode: 403,
                outcome: 'failed',
                requestId: 'r1',
                durationMs: 12,
              },
            ]),
          }
        : undefined,
    );
    await renderPage(
      <LogPage search={{ q: 'api/orders', outcome: 'failed' }} />,
      '/audit/log',
    );
    const row = (
      await screen.findByText(/POST \/api\/orders\/:id\/cancel/)
    ).closest('div')!.parentElement!;
    expect(within(row).getByText(/Refused · 403/)).toBeTruthy();
    const params = sent.find((s) => s.url.pathname === '/api/audit/log')!.url
      .searchParams;
    // A route typed without its slash still finds it.
    expect(params.get('route')).toBe('/api/orders');
    expect(params.get('outcome')).toBe('failed');
  });
});

describe('who reaches history', () => {
  const user = (role: string) =>
    ({ id: 'me', role, status: 'verified' }) as never;

  it('follows each role’s pages', () => {
    for (const role of ['super_admin', 'admin', 'auditor', 'accounts'])
      expect(mayOpen(user(role), `/audit/history/participant/${PERSON}`)).toBe(
        true,
      );
    expect(
      mayOpen(user('seller'), `/audit/history/participant/${PERSON}`),
    ).toBe(false);
    // Ledger checks: not for Accounts; the log: not for admins.
    expect(mayOpen(user('accounts'), '/audit/checks')).toBe(false);
    expect(mayOpen(user('admin'), '/audit/checks')).toBe(true);
    expect(mayOpen(user('admin'), '/audit/log')).toBe(false);
    expect(mayOpen(user('auditor'), '/audit/log')).toBe(true);
  });

  it('shows History on a record only to those', async () => {
    await signedInAs('accounts');
    await renderPage(
      <HistoryButton type="order" id={ORDER} />,
      `/exchange/orders/${ORDER}`,
    );
    expect(
      screen.getByRole('link', { name: 'History' }).getAttribute('href'),
    ).toBe(`/audit/history/order/${ORDER}`);
    cleanup();
    await signedInAs('seller');
    await renderPage(
      <HistoryButton type="order" id={ORDER} />,
      `/exchange/orders/${ORDER}`,
    );
    expect(screen.queryByRole('link', { name: 'History' })).toBeNull();
  });
});

const failure = {
  status: 500,
  body: { statusCode: 500, code: 'X', message: 'x' },
};
const pages = <T,>(data: T[], totalPages: number) => ({
  data,
  meta: { page: 1, limit: 20, total: data.length, totalPages },
});

describe('audit helpers', () => {
  it('knows each record’s own page, and reads ids and names as people do', () => {
    const pagesBy: Record<string, string | null> = {
      participant: '/people/x',
      'warehouse-site': '/warehouse/sites',
      receipt: '/warehouse/receipts/x',
      'quality-check': '/warehouse/quality-checks/x',
      order: '/exchange/orders/x',
      trade: '/exchange/trades/x',
      product: '/catalog/products/x',
      release: '/warehouse/collections/x',
      lender: '/people/lenders/x',
      loan: '/loans/x',
      unknown: null,
    };
    for (const [type, path] of Object.entries(pagesBy))
      expect(recordPage(type, 'x')).toBe(path);
    expect(shortId('product', 'MAIZE-BOGURA')).toBe('MAIZE-BOGURA');
    expect(shortId('trade', '1234567890')).toBe('1234567890');
    expect(shortId('receipt', '0x1234567890abcdef')).toBe('0x12345678…');
    expect(shortId('quality-check', '0x1234567890abcdef')).toBe('0x12345678…');
    expect(shortId('participant', PERSON)).toBe('11111111');
    expect(humanize('PartTransferred')).toBe('Part Transferred');
  });

  it('keeps only what each page understands from the address', () => {
    expect(
      parseActivitySearch({ type: 'participant', q: ' 12 ', page: '3' }),
    ).toEqual({
      type: 'participant',
      q: ' 12 ',
      page: 3,
    });
    expect(parseActivitySearch({ type: 'nope', q: '  ', page: '1' })).toEqual({
      type: undefined,
      q: undefined,
      page: undefined,
    });
    expect(parseHistorySearch({ order: 'desc', page: '2' })).toEqual({
      order: 'desc',
      page: 2,
    });
    expect(parseHistorySearch({ order: 'sideways' })).toEqual({
      order: undefined,
      page: undefined,
    });
    expect(
      parseLogSearch({
        q: '/api/x',
        outcome: 'failed',
        from: '2026-10-01',
        to: 'yesterday',
        actorId: PERSON,
        actorName: 'Demo Admin',
        page: 'x',
      }),
    ).toEqual({
      q: '/api/x',
      outcome: 'failed',
      from: '2026-10-01',
      to: undefined,
      actorId: PERSON,
      actorName: 'Demo Admin',
      page: undefined,
    });
    expect(parseLogSearch({ actorId: 'not-an-id' }).actorId).toBeUndefined();
    expect(humanize('weather-event')).toBe('Weather event');
  });
});

describe('ledger activity, further', () => {
  it('filters by kind of record, searches, pages, and tries again after an error', async () => {
    await signedInAs('auditor');
    let calls = 0;
    fakeServer(({ url }) =>
      url.pathname === '/api/audit/events'
        ? ++calls > 1
          ? {
              body: pages(
                [
                  {
                    ...entry({
                      details: {
                        list: ['a', 'b'],
                        none: null,
                        nested: { x: 1 },
                      },
                    }),
                    records: [{ type: 'participant', id: PERSON }],
                  } as ActivityEntryDto,
                ],
                2,
              ),
            }
          : failure
        : undefined,
    );
    const { router } = await renderPage(<ActivityPage search={{}} />, '/audit');
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByText('a, b')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByText('{"x":1}')).toBeTruthy();
    await userEvent.click(screen.getByRole('combobox', { name: 'Record' }));
    await userEvent.click(
      await screen.findByRole('option', { name: 'Person' }),
    );
    expect(router.state.location.search).toEqual({ type: 'participant' });
    await userEvent.click(screen.getByRole('combobox', { name: 'Record' }));
    await userEvent.click(
      await screen.findByRole('option', { name: 'All Records' }),
    );
    expect(router.state.location.search).toEqual({});
    await userEvent.type(screen.getByRole('searchbox'), '12');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: '12' });
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(router.state.location.search).toEqual({ page: 2 });
  });
});

describe('a record’s history, further', () => {
  it('turns the order around, pages, and tries again after an error', async () => {
    await signedInAs('auditor');
    let calls = 0;
    fakeServer(({ url }) =>
      url.pathname === `/api/audit/history/participant/${PERSON}`
        ? ++calls > 1
          ? { body: pages([entry()], 2) }
          : failure
        : undefined,
    );
    const { router } = await renderPage(
      <HistoryPage type="participant" id={PERSON} search={{}} />,
      `/audit/history/participant/${PERSON}`,
    );
    await userEvent.click(
      (await screen.findAllByRole('button', { name: /Try Again/ }))[0]!,
    );
    await userEvent.click(
      await screen.findByRole('tab', { name: 'Newest First' }),
    );
    expect(router.state.location.search).toEqual({ order: 'desc' });
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(router.state.location.search).toMatchObject({ page: 2 });
  });
});

describe('checks, further', () => {
  const sweep = (over = {}) => ({
    id: '22222222-2222-4222-8222-222222222222',
    status: 'done',
    startedAt: '2026-10-26T05:00:00.000Z',
    finishedAt: '2026-10-26T05:01:00.000Z',
    startedBy: { id: 'u1', name: 'Demo Auditor' },
    checked: 340,
    mismatched: 0,
    error: null,
    ...over,
  });

  it('says how each check stands, why one could not start, and tries again', async () => {
    await signedInAs('auditor');
    let calls = 0;
    fakeServer(({ method, url }) => {
      if (method === 'POST')
        return {
          status: 409,
          body: { statusCode: 409, code: 'SWEEP_RUNNING', message: 'x' },
        };
      if (url.pathname === '/api/audit/sweeps')
        return ++calls === 1
          ? failure
          : {
              body: {
                data: [
                  sweep({ id: 'a', status: 'running', finishedAt: null }),
                  sweep({ id: 'b', status: 'failed' }),
                  sweep({ id: 'c' }),
                ],
              },
            };
      return undefined;
    });
    await renderPage(<ChecksPage />, '/audit/checks');
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByText('Running')).toBeTruthy();
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(screen.getByText('All Match')).toBeTruthy();
    // One is running: no second one meanwhile.
    expect(
      screen.getByRole('button', { name: /Checking/ }).hasAttribute('disabled'),
    ).toBe(true);
    cleanup();
    fakeServer(({ method }) =>
      method === 'POST'
        ? {
            status: 409,
            body: { statusCode: 409, code: 'SWEEP_RUNNING', message: 'x' },
          }
        : { body: { data: [sweep()] } },
    );
    await renderPage(<ChecksPage />, '/audit/checks');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Check Every Record' }),
    );
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('shows a check’s findings, linked where there is a history, and tries again', async () => {
    await signedInAs('auditor');
    let calls = 0;
    const id = '22222222-2222-4222-8222-222222222222';
    fakeServer(({ url }) => {
      if (url.pathname === `/api/audit/sweeps/${id}`)
        return ++calls === 1
          ? failure
          : { body: { data: sweep({ mismatched: 2 }) } };
      if (url.pathname === `/api/audit/sweeps/${id}/findings`)
        return {
          body: pages(
            [
              { type: 'participant', recordId: PERSON, mismatches: ['status'] },
              { type: 'mystery', recordId: 'abcdef123456', mismatches: ['x'] },
            ],
            1,
          ),
        };
      return undefined;
    });
    await renderPage(<SweepPage id={id} />, `/audit/checks/${id}`);
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByText('Records That Differ')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /11111111/ }).getAttribute('href'),
    ).toBe(`/audit/history/participant/${PERSON}`);
    expect(screen.getByText(/abcdef12/)).toBeTruthy();
  });

  it('says when a check found nothing different', async () => {
    await signedInAs('auditor');
    const id = '33333333-3333-4333-8333-333333333333';
    fakeServer(({ url }) =>
      url.pathname === `/api/audit/sweeps/${id}`
        ? { body: { data: sweep({ id }) } }
        : { body: pages([], 1) },
    );
    await renderPage(<SweepPage id={id} />, `/audit/checks/${id}`);
    expect(
      await screen.findByText('Every record checked matches the ledger.'),
    ).toBeTruthy();
  });
});

describe('the request log, further', () => {
  it('filters by result, days and person, pages, and tries again after an error', async () => {
    await signedInAs('super_admin');
    let calls = 0;
    fakeServer(({ url }) =>
      url.pathname === '/api/audit/log'
        ? ++calls > 1
          ? {
              body: pages(
                [
                  {
                    id: 6,
                    at: '2026-10-26T05:00:00.000Z',
                    actor: { id: 'a1', name: 'Demo Admin', role: 'admin' },
                    method: 'PATCH',
                    route: '/api/orders/:id',
                    params: {},
                    statusCode: 200,
                    outcome: 'ok',
                    requestId: 'r2',
                    durationMs: 8,
                  },
                ],
                2,
              ),
            }
          : failure
        : undefined,
    );
    const { router } = await renderPage(<LogPage search={{}} />, '/audit/log');
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Demo Admin/ }),
    );
    expect(router.state.location.search).toEqual({
      actorId: 'a1',
      actorName: 'Demo Admin',
    });
    await userEvent.click(screen.getByRole('combobox', { name: 'Result' }));
    await userEvent.click(
      await screen.findByRole('option', { name: 'Refused' }),
    );
    expect(router.state.location.search).toMatchObject({ outcome: 'failed' });
    fireEvent.change(screen.getByLabelText('From'), {
      target: { value: '2026-10-01' },
    });
    fireEvent.change(screen.getByLabelText('To'), {
      target: { value: '2026-10-31' },
    });
    expect(router.state.location.search).toMatchObject({ to: '2026-10-31' });
    await userEvent.type(screen.getByRole('searchbox'), '/api/x');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(router.state.location.search).toMatchObject({ page: 2 });
    cleanup();

    fakeServer(() => ({ body: pages([], 1) }));
    const second = await renderPage(
      <LogPage search={{ actorId: 'a1', actorName: 'Demo Admin' }} />,
      '/audit/log',
    );
    expect(await screen.findByText('Only Demo Admin')).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: /Show Everyone/ }),
    );
    expect(second.router.state.location.search).toEqual({});
  });
});
