// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NotificationDto } from '@/api/generated/notifications';
import { fakeServer, renderPage, signedInAs } from '@/test/render';
import { NotificationBell } from './bell';
import { InboxPage } from './inbox-page';
import { recordLink } from './record-link';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const user = (role: string, id = 'me') =>
  ({ id, role, status: 'verified' }) as never;

const note = (over: Partial<NotificationDto> = {}): NotificationDto => ({
  id: 9,
  category: 'action',
  kind: 'order.part-filled',
  title: '1000 kg of your Maize order traded at ৳5,000.00',
  body: null,
  params: { quantity: '1000', product: 'Maize', price: '5000.00' },
  subject: { type: 'order', id: 'o4' },
  createdAt: new Date().toISOString(),
  readAt: null,
  ...over,
});

describe('where a notification leads', () => {
  it('to the record, where this reader may open it', () => {
    // A record of a retired kind leads nowhere.
    const offer = { kind: 'offer.made', subject: { type: 'offer', id: '4' } };
    expect(recordLink(offer as never, user('admin'))).toBeNull();
    // An office reader sees the sites list; a seller their receipts.
    const site = { kind: 'site.assigned', subject: { type: 'site', id: 's1' } };
    expect(recordLink(site as never, user('admin'))).toBe('/warehouse/sites');
    expect(recordLink(site as never, user('seller'))).toBe('/warehouse');
    // An order's owner opens it in the exchange; a warehouse operator cannot.
    const order = {
      kind: 'order.part-filled',
      subject: { type: 'order', id: 'o1' },
    };
    expect(recordLink(order as never, user('buyer'))).toBe(
      '/exchange/orders/o1',
    );
    expect(recordLink(order as never, user('warehouse'))).toBeNull();
    // A trade to pay for: the buyer and Accounts open it.
    const toPay = {
      kind: 'trade.to-pay',
      subject: { type: 'trade', id: '17' },
    };
    for (const role of ['buyer', 'accounts'] as const)
      expect(recordLink(toPay as never, user(role))).toBe(
        '/exchange/trades/17',
      );
    // A collection: the holder, the site and the office open it.
    const collection = {
      kind: 'release.requested',
      subject: { type: 'release', id: 'c1' },
    };
    for (const role of ['seller', 'warehouse', 'admin'] as const) {
      expect(recordLink(collection as never, user(role))).toBe(
        '/warehouse/collections/c1',
      );
    }
    // Their own registration: their account; someone else's: the person.
    const verified = {
      kind: 'participant.verified',
      subject: { type: 'participant', id: 'me' },
    };
    expect(recordLink(verified as never, user('buyer'))).toBe('/account');
    const other = {
      kind: 'participant.registered',
      subject: { type: 'participant', id: 'f1' },
    };
    expect(recordLink(other as never, user('admin'))).toBe('/people/f1');
    // Nowhere this reader may go: no link at all.
    expect(recordLink(other as never, user('buyer'))).toBeNull();
    expect(
      recordLink(
        { kind: 'system.indexer-behind', subject: null } as never,
        user('super_admin'),
      ),
    ).toBe('/system');
    expect(
      recordLink({ kind: 'other', subject: null } as never, user('admin')),
    ).toBeNull();
    // A detail change: staff review the request; its owner hears the answer.
    const asked = { type: 'detail-change', id: 'd1' };
    expect(
      recordLink(
        { kind: 'details.change-requested', subject: asked } as never,
        user('admin'),
      ),
    ).toBe('/people/changes/d1');
    expect(
      recordLink(
        { kind: 'details.change-approved', subject: asked } as never,
        user('buyer'),
      ),
    ).toBe('/account');
  });
});

describe('inbox', () => {
  it('words each in the reader’s language, links it and marks it read on opening', async () => {
    await signedInAs('admin');
    const sent = fakeServer(({ method, url }) => {
      if (url.pathname === '/api/notifications')
        return {
          body: {
            data: {
              items: [
                note(),
                note({
                  id: 8,
                  category: 'outcome',
                  kind: 'receipt.issued',
                  title: 'Warehouse receipt issued',
                  body: '500 MAIZE in storage',
                  params: {
                    quantity: '500',
                    produce: 'Maize',
                    produceBn: 'ভুট্টা',
                  },
                  subject: { type: 'receipt', id: '0xabc' },
                  readAt: '2026-10-26T00:00:00.000Z',
                }),
              ],
              nextBefore: 8,
            },
          },
        };
      if (url.pathname === '/api/notifications/unread-count')
        return { body: { data: { unread: 1 } } };
      if (method === 'POST' && url.pathname === '/api/notifications/9/read')
        return { body: { data: note({ readAt: new Date().toISOString() }) } };
      return undefined;
    });
    await renderPage(<InboxPage />, '/notifications');
    const traded = await screen.findByRole('link', {
      name: /1,000 kg of your Maize order traded at ৳\s?5,000/,
    });
    expect(traded.getAttribute('href')).toBe('/exchange/orders/o4');
    expect(screen.getByText('Needs Your Action')).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: /Warehouse receipt issued/ })
        .getAttribute('href'),
    ).toBe('/warehouse/receipts/0xabc');
    expect(screen.getByRole('tab', { name: 'Unread (1)' })).toBeTruthy();

    await userEvent.click(traded);
    await waitFor(() =>
      expect(
        sent.some(
          (s) =>
            s.method === 'POST' &&
            s.url.pathname === '/api/notifications/9/read',
        ),
      ).toBe(true),
    );
  });

  it('loads older ones on asking, shows only unread on that tab, and marks all read', async () => {
    await signedInAs('accounts');
    const sent = fakeServer(({ method, url }) => {
      if (url.pathname === '/api/notifications') {
        const before = url.searchParams.get('before');
        return {
          body: {
            data: before
              ? {
                  items: [
                    note({
                      id: 3,
                      params: {
                        quantity: '300',
                        product: 'Maize',
                        price: '30.00',
                      },
                    }),
                  ],
                  nextBefore: null,
                }
              : { items: [note()], nextBefore: 9 },
          },
        };
      }
      if (url.pathname === '/api/notifications/unread-count')
        return { body: { data: { unread: 2 } } };
      if (method === 'POST' && url.pathname === '/api/notifications/read-all')
        return { body: { data: { marked: 2 } } };
      return undefined;
    });
    await renderPage(<InboxPage />, '/notifications');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Show Older' }),
    );
    expect(
      await screen.findByText(/300 kg of your Maize order traded/),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show Older' })).toBeNull();

    await userEvent.click(screen.getByRole('tab', { name: 'Unread (2)' }));
    await waitFor(() =>
      expect(
        sent.some(
          (s) =>
            s.url.pathname === '/api/notifications' &&
            s.url.searchParams.get('unread') === 'true',
        ),
      ).toBe(true),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Mark All Read' }),
    );
    await waitFor(() =>
      expect(
        sent.some((s) => s.url.pathname === '/api/notifications/read-all'),
      ).toBe(true),
    );
  });
});

describe('bell', () => {
  it('shows how many are unread', async () => {
    await signedInAs('seller');
    fakeServer(({ url }) =>
      url.pathname === '/api/notifications/unread-count'
        ? { body: { data: { unread: 120 } } }
        : undefined,
    );
    await renderPage(<NotificationBell />, '/');
    expect(
      await screen.findByRole('link', { name: 'Notifications: 120 unread' }),
    ).toBeTruthy();
    expect(screen.getByText('99+')).toBeTruthy();
  });
});

describe('the inbox, further', () => {
  it('says why it cannot be read, and tries again', async () => {
    await signedInAs('accounts');
    let calls = 0;
    fakeServer(({ url }) =>
      url.pathname === '/api/notifications'
        ? ++calls === 1
          ? { status: 500, body: { statusCode: 500, code: 'X', message: 'x' } }
          : { body: { data: { items: [], nextBefore: null } } }
        : url.pathname === '/api/notifications/unread-count'
          ? { body: { data: { unread: 0 } } }
          : undefined,
    );
    await renderPage(<InboxPage />, '/notifications');
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByText('No notifications yet.')).toBeTruthy();
    expect(calls).toBe(2);
  });
});
