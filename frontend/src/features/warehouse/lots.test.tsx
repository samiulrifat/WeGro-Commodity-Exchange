// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { LotDto, SiteDto } from '@/api/generated/warehouse';
import {
  fakeServer,
  renderPage,
  type Reply,
  type Sent,
  signedInAs,
} from '@/test/render';
import { LotsPage } from './lots-page';
import { parseLotSearch } from './receipt-utils';

afterEach(cleanup);

const SITE = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const R1 = `0x3f9a2c1b${'0'.repeat(56)}`;
const R2 = `0x7a7a7a7a${'0'.repeat(56)}`;

const site = (over: Partial<SiteDto> = {}): SiteDto => ({
  id: SITE,
  name: 'Bogura Central',
  districtCode: 'BOGURA',
  districtName: 'Bogura',
  address: 'Shibganj road',
  storageType: 'warehouse',
  capacityKg: 30000,
  lotCount: 30,
  unitsUsed: 57,
  status: 'registered',
  closed: false,
  closedAt: null,
  operators: [],
  inspectors: [],
  ...over,
});

const unit = (
  n: number,
  receiptId: string,
  owner: string,
  pending = false,
) => ({
  unit: n,
  receiptId,
  product: {
    code: 'MAIZE-BOG',
    name: 'Maize, Bogura',
    nameBn: 'ভুট্টা, বগুড়া',
  },
  owner: { id: owner, name: owner },
  pending,
});

/** Lot 8: three units of one seller's, seven of another's (one waiting). */
const lots: LotDto[] = [
  {
    lot: 8,
    units: [
      ...[1, 2, 3].map((n) => unit(n, R1, 'Anwar Hossain')),
      ...[4, 5, 6, 7, 8, 9].map((n) => unit(n, R2, 'Mazid Ali')),
      unit(10, R2, 'Mazid Ali', true),
    ],
  },
  { lot: 9, units: [] },
];

const page = (data: unknown[], totalPages = 1) => ({
  body: { data, meta: { page: 1, limit: 10, total: data.length, totalPages } },
});

async function show(
  answer: (s: Sent) => Reply | undefined,
  search: Parameters<typeof LotsPage>[0]['search'] = {},
  role: 'warehouse' | 'admin' = 'warehouse',
) {
  await signedInAs(role);
  const sent = fakeServer((s) => {
    if (s.url.pathname === '/api/products')
      return page([
        { code: 'MAIZE-BOG', name: 'Maize, Bogura', nameBn: 'ভুট্টা, বগুড়া' },
      ]);
    return answer(s);
  });
  const view = await renderPage(
    <LotsPage search={search} />,
    '/warehouse/lots',
  );
  return { sent, ...view };
}

describe('the lot register address', () => {
  it('keeps only a site id, a search, a product code and a page', () => {
    expect(
      parseLotSearch({
        siteId: SITE,
        q: ' Anwar ',
        productCode: 'MAIZE-BOG',
        page: '3',
      }),
    ).toEqual({ siteId: SITE, q: 'Anwar', productCode: 'MAIZE-BOG', page: 3 });
    expect(
      parseLotSearch({ siteId: 'x', productCode: 'maize', page: '1' }),
    ).toEqual({});
  });
});

describe('the lot register', () => {
  it('shows each lot’s ten units, whose crop each holds, and the site’s room', async () => {
    const { sent } = await show((s) =>
      s.url.pathname === '/api/warehouse-sites'
        ? { body: { data: [site()] } }
        : s.url.pathname === `/api/warehouse-sites/${SITE}/lots`
          ? page(lots, 3)
          : undefined,
    );
    expect(
      await screen.findByText(
        'Bogura Central: 30 lots, 57 units in use, room for 24,300 kg more.',
      ),
    ).toBeTruthy();
    const eight = (await screen.findByText('Lot 8')).closest(
      '[data-slot="card"]',
    )!;
    const scope = within(eight as HTMLElement);
    expect(scope.getByText('10 of 10 units in use')).toBeTruthy();
    expect(scope.getAllByText('Anwar Hossain')).toHaveLength(3);
    expect(scope.getAllByText('Mazid Ali')).toHaveLength(7);
    // Each filled unit opens its receipt.
    expect(scope.getAllByRole('link', { name: /WR-3F9A2C1B/ })).toHaveLength(3);
    expect(scope.getByText('Awaiting Inspection')).toBeTruthy();
    const nine = screen.getByText('Lot 9').closest('[data-slot="card"]')!;
    expect(within(nine as HTMLElement).getAllByText('Free')).toHaveLength(10);
    // Only this site has no site to choose; lots in pages of ten.
    expect(screen.queryByRole('combobox', { name: 'Site' })).toBeNull();
    expect(
      sent
        .find((s) => s.url.pathname.endsWith('/lots'))!
        .url.searchParams.get('limit'),
    ).toBe('10');
  });

  it('searches, filters by product and site, and moves between pages', async () => {
    const { sent, router } = await show(
      (s) =>
        s.url.pathname === '/api/warehouse-sites'
          ? {
              body: {
                data: [site(), site({ id: OTHER, name: 'Rangpur Store' })],
              },
            }
          : s.url.pathname.endsWith('/lots')
            ? page(lots, 3)
            : undefined,
      { siteId: OTHER, q: 'Anwar', productCode: 'MAIZE-BOG' },
      'admin',
    );
    await screen.findByText('Lot 8');
    const asked = sent.find((s) => s.url.pathname.endsWith('/lots'))!;
    expect(asked.url.pathname).toBe(`/api/warehouse-sites/${OTHER}/lots`);
    expect(asked.url.searchParams.get('q')).toBe('Anwar');
    expect(asked.url.searchParams.get('productCode')).toBe('MAIZE-BOG');

    const box = screen.getByRole('searchbox');
    await userEvent.clear(box);
    await userEvent.type(box, 'WR-3F9A');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ q: 'WR-3F9A' }),
    );
    await userEvent.click(screen.getByRole('combobox', { name: 'Product' }));
    await userEvent.click(
      await screen.findByRole('option', { name: 'Any Product' }),
    );
    await waitFor(() =>
      expect(router.state.location.search).not.toHaveProperty('productCode'),
    );
    await userEvent.click(screen.getByRole('combobox', { name: 'Site' }));
    await userEvent.click(
      await screen.findByRole('option', { name: 'Bogura Central' }),
    );
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ siteId: SITE }),
    );
    await userEvent.click(screen.getByRole('button', { name: /Next/ }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ page: 2 }),
    );
  });

  it('says when nothing matches, when there is no site, and tries again after an error', async () => {
    await show(
      (s) =>
        s.url.pathname === '/api/warehouse-sites'
          ? { body: { data: [site()] } }
          : s.url.pathname.endsWith('/lots')
            ? page([])
            : undefined,
      { q: 'nobody' },
    );
    expect(
      await screen.findByText('No Lot Holds What You Searched For'),
    ).toBeTruthy();
    cleanup();

    await show((s) =>
      s.url.pathname === '/api/warehouse-sites'
        ? { body: { data: [] } }
        : undefined,
    );
    expect(await screen.findByText('No Warehouse Site to Show')).toBeTruthy();
    cleanup();

    let fail = true;
    const { sent } = await show((s) =>
      s.url.pathname === '/api/warehouse-sites'
        ? { body: { data: [site({ id: OTHER })] } }
        : s.url.pathname.endsWith('/lots')
          ? fail
            ? { status: 500, body: { statusCode: 500, message: 'x' } }
            : page(lots)
          : undefined,
    );
    const retry = await screen.findByRole('button', { name: /Try Again/ });
    fail = false;
    await userEvent.click(retry);
    expect(await screen.findByText('Lot 8')).toBeTruthy();
    expect(sent.filter((s) => s.url.pathname.endsWith('/lots')).length).toBe(2);
  });
});
