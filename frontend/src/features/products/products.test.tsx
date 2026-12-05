// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/app/navigation';
import {
  fakeServer,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import { ProductPage } from './product-page';
import { parseProductSearch } from './product-utils';
import { ProductsPage } from './products-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SITE = '7b1e8c4a-1111-4111-8111-111111111111';
const unit = (code: string, name: string, symbol: string, kind = 'mass') => ({
  code,
  name,
  nameBn: name,
  active: true,
  sortOrder: 1,
  kind,
  symbol,
  symbolBn: symbol,
});
const crop = (code: string, name: string, category = 'storable_crop') => ({
  code,
  name,
  nameBn: `${name}-bn`,
  active: true,
  sortOrder: 1,
  category,
  unitCode: 'KG',
  typicalDurationMonths: 4,
  description: null,
  descriptionBn: null,
});
const catalog: Reply = {
  body: {
    data: {
      version: 'v1',
      units: [
        unit('KG', 'Kilogram', 'kg'),
        unit('MAUND', 'Maund', 'maund'),
        unit('LITRE', 'Litre', 'L', 'volume'),
      ],
      produceTypes: [
        crop('PADDY', 'Paddy'),
        crop('MAIZE', 'Maize'),
        crop('TOMATO', 'Tomato', 'perishable'),
      ],
      districts: [],
    },
  },
};

const product = (over: object = {}) => ({
  code: 'PADDY-BOG',
  name: 'Paddy BRRI-28, Bogura',
  nameBn: 'ধান ব্রি-২৮, বগুড়া',
  produceCode: 'PADDY',
  variety: 'BRRI-28',
  varietyBn: 'ব্রি-২৮',
  qualityLimits: [
    { measure: 'MOISTURE', max: '14.0' },
    { measure: 'AFLATOXIN', max: '20' },
  ],
  lotSize: 1000,
  priceUnitCode: 'KG',
  priceUnitSize: 1,
  tick: '0.10',
  priceLimitPercent: '10.00',
  site: { id: SITE, name: 'Bogura Central', districtCode: 'BOGURA' },
  status: 'active',
  sortOrder: 0,
  chainState: 'registered',
  version: 2,
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
  ...over,
});
const page = (data: unknown[], totalPages = 1) => ({
  body: {
    data,
    meta: { page: 1, limit: 20, total: data.length, totalPages },
  },
});
const failure = (status: number, code: string): Reply => ({
  status,
  body: { statusCode: status, code, message: code },
});
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

async function show(
  role: Role,
  ui: React.ReactNode,
  path: string,
  answer: (s: Sent) => Reply | undefined,
) {
  await signedInAs(role);
  const sent = fakeServer((s) =>
    s.url.pathname === '/api/catalog' ? catalog : answer(s),
  );
  const view = await renderPage(ui, path);
  return { sent, ...view };
}

const choose = async (label: string, option: string) => {
  await userEvent.click(screen.getByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
};

describe('the products list address', () => {
  it('keeps only what the list understands', () => {
    expect(
      parseProductSearch({
        page: '3',
        q: '  paddy ',
        produceCode: 'PADDY',
        status: 'paused',
      }),
    ).toEqual({ page: 3, q: 'paddy', produceCode: 'PADDY', status: 'paused' });
    expect(
      parseProductSearch({
        page: '1',
        q: '   ',
        produceCode: 'bad code',
        status: 'gone',
      }),
    ).toEqual({});
  });
});

describe('the products list', () => {
  it('lists products with their crop, site, lot and tick, and opens one', async () => {
    const { sent, router } = await show(
      'buyer',
      <ProductsPage search={{}} />,
      '/catalog/products',
      (s) =>
        s.url.pathname === '/api/products'
          ? page(
              [
                product(),
                product({
                  code: 'MAIZE-BOG',
                  name: 'Maize, Bogura',
                  produceCode: 'MAIZE',
                  priceUnitCode: 'MAUND',
                  priceUnitSize: 40,
                  status: 'paused',
                }),
                product({
                  code: 'NEW',
                  name: 'New One',
                  chainState: 'submitted',
                  version: 0,
                }),
              ],
              2,
            )
          : undefined,
    );
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Paddy BRRI-28, Bogura')).toBeTruthy();
    expect(within(table).getAllByText('1,000 kg')).toHaveLength(3);
    expect(within(table).getAllByText('৳ 0.10 per kg').length).toBe(2);
    // Another unit is named; a whole number of the crop's own is counted.
    expect(within(table).getByText('৳ 0.10 per maund')).toBeTruthy();
    expect(within(table).getByText('Paused')).toBeTruthy();
    expect(within(table).getByText('Awaiting the Ledger')).toBeTruthy();
    // Readers cannot add.
    expect(screen.queryByRole('button', { name: /Add Product/ })).toBeNull();
    expect(sent.at(-1)!.url.searchParams.get('limit')).toBe('20');

    // The name is a link of its own; the rest of the row opens it too.
    await userEvent.click(
      within(table).getByRole('link', { name: 'Paddy BRRI-28, Bogura' }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        '/catalog/products/PADDY-BOG',
      ),
    );
    router.history.back();
    await userEvent.click(
      within(await screen.findByRole('table')).getAllByText(
        'Bogura Central',
      )[0]!,
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        '/catalog/products/PADDY-BOG',
      ),
    );
  });

  it('searches, filters by crop and status, and moves between pages', async () => {
    const { router } = await show(
      'buyer',
      <ProductsPage search={{}} />,
      '/catalog/products',
      (s) =>
        s.url.pathname === '/api/products' ? page([product()], 3) : undefined,
    );
    await screen.findByRole('table');
    await userEvent.type(screen.getByRole('searchbox'), 'brri');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: 'brri' }),
    );
    await choose('Crop', 'Maize');
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        produceCode: 'MAIZE',
      }),
    );
    // Fresh produce is never a product.
    await userEvent.click(screen.getByRole('combobox', { name: 'Crop' }));
    expect(screen.queryByRole('option', { name: 'Tomato' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await choose('Status', 'Paused');
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ status: 'paused' }),
    );
    // The page here keeps the address it opened with: each choice stands alone.
    await choose('Status', 'All Statuses');
    await choose('Crop', 'All Crops');
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ page: 2 }),
    );
  });

  it('says when there are none, or none match, and tries again after an error', async () => {
    let calls = 0;
    await show(
      'buyer',
      <ProductsPage search={{}} />,
      '/catalog/products',
      (s) =>
        s.url.pathname === '/api/products'
          ? ++calls > 1
            ? page([])
            : failure(500, 'X')
          : undefined,
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByText('No Products Yet')).toBeTruthy();
    cleanup();
    await show(
      'buyer',
      <ProductsPage search={{ q: 'nothing' }} />,
      '/catalog/products',
      (s) => (s.url.pathname === '/api/products' ? page([]) : undefined),
    );
    expect(await screen.findByText('No Product Matches')).toBeTruthy();
  });
});

describe('defining a product', () => {
  const answer =
    (write: (s: Sent) => Reply) =>
    (s: Sent): Reply | undefined => {
      if (s.method === 'POST') return write(s);
      if (s.url.pathname === '/api/products') return page([]);
      if (s.url.pathname === '/api/warehouse-sites')
        return {
          body: {
            data: [
              {
                id: SITE,
                name: 'Bogura Central',
                status: 'registered',
                closed: false,
              },
              {
                id: 'x',
                name: 'Closed Store',
                status: 'registered',
                closed: true,
              },
            ],
          },
        };
      return undefined;
    };

  it('asks for every part, then sends the product and opens it', async () => {
    // About a hundred keys: typed without a pause, and given longer, as a
    // busy machine (coverage on, the dev stack running) runs out of time.
    const user = userEvent.setup({ delay: null });
    let refuse = true;
    const { sent, router } = await show(
      'admin',
      <ProductsPage search={{}} />,
      '/catalog/products',
      answer(() =>
        refuse
          ? failure(409, 'CATALOG_CODE_EXISTS')
          : { status: 201, body: { data: product() } },
      ),
    );
    const add = await screen.findByRole('button', { name: /Add Product/ });
    // It waits for the catalog the form chooses from.
    await waitFor(() => expect(add.hasAttribute('disabled')).toBe(false));
    await user.click(add);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    for (const text of [
      'Enter the name.',
      'Enter the name in Bengali.',
      'Enter a code of capital letters, digits, - or _.',
      'Choose the crop.',
      'Choose the warehouse.',
      'Choose the price unit.',
      'Enter the tick in taka, e.g. 0.10.',
      'Enter a percentage, e.g. 10.',
    ]) {
      expect(within(dialog).getByText(text)).toBeTruthy();
    }
    // The lot is fixed at 1 tonne: nothing to fill in for it.
    expect(within(dialog).queryAllByText('Enter a whole number.')).toEqual([]);
    expect(writes(sent)).toEqual([]);

    await user.type(
      within(dialog).getByLabelText('Name (English)'),
      'Paddy BRRI-28, Bogura',
    );
    await user.type(
      within(dialog).getByLabelText('Name (Bengali)'),
      'ধান ব্রি-২৮',
    );
    await user.type(within(dialog).getByLabelText('Code'), 'paddy-bog');
    await user.click(screen.getByRole('combobox', { name: 'Crop' }));
    await user.click(await screen.findByRole('option', { name: 'Paddy' }));
    await user.type(
      within(dialog).getByLabelText('Variety (English)'),
      'BRRI-28',
    );
    await user.type(
      within(dialog).getByLabelText('Variety (Bengali)'),
      'ব্রি-২৮',
    );
    await user.click(
      within(dialog).getByRole('combobox', { name: 'Warehouse' }),
    );
    expect(screen.queryByRole('option', { name: 'Closed Store' })).toBeNull();
    await user.click(
      await screen.findByRole('option', { name: 'Bogura Central' }),
    );

    // Two limits, one taken out again; a half-filled one is named.
    await user.click(within(dialog).getByRole('button', { name: /Add Limit/ }));
    await user.click(within(dialog).getByRole('button', { name: /Add Limit/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(
      within(dialog).getByText(
        'Choose each measure and enter its most as a number.',
      ),
    ).toBeTruthy();
    await user.click(
      within(dialog).getAllByRole('button', { name: 'Remove this limit' })[1]!,
    );
    await user.click(within(dialog).getByRole('combobox', { name: 'Measure' }));
    await user.click(await screen.findByRole('option', { name: 'Moisture' }));
    await user.type(within(dialog).getByLabelText('At Most'), '১৪');
    // Every lot is a warehouse lot of 1 tonne.
    expect(
      within(dialog).getByText('1,000 kg: one warehouse lot'),
    ).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Tick'), '0.10');
    await user.type(
      within(dialog).getByLabelText('Daily Price Limit (%)'),
      '10',
    );
    // Prices are per a unit of the crop's kind: no litres for a crop in kg.
    await user.click(
      within(dialog).getByRole('combobox', { name: 'Price Unit' }),
    );
    expect(screen.queryByRole('option', { name: 'Litre' })).toBeNull();
    await user.click(await screen.findByRole('option', { name: 'Kilogram' }));

    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    refuse = false;
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        '/catalog/products/PADDY-BOG',
      ),
    );
    expect(writes(sent).at(-1)!.body).toEqual({
      name: 'Paddy BRRI-28, Bogura',
      nameBn: 'ধান ব্রি-২৮',
      code: 'PADDY-BOG',
      produceCode: 'PADDY',
      variety: 'BRRI-28',
      varietyBn: 'ব্রি-২৮',
      siteId: SITE,
      qualityLimits: [{ measure: 'MOISTURE', max: '14' }],
      priceUnitCode: 'KG',
      priceUnitSize: 1,
      tick: '0.10',
      priceLimitPercent: '10',
      sortOrder: 0,
    });
  }, 30_000);
});

describe('a product’s page', () => {
  const answer =
    (over: object = {}, write?: (s: Sent) => Reply) =>
    (s: Sent): Reply | undefined => {
      if (s.method !== 'GET')
        return write?.(s) ?? { body: { data: product(over) } };
      if (s.url.pathname === '/api/products/PADDY-BOG')
        return { body: { data: product(over) } };
      if (s.url.pathname === '/api/products/PADDY-BOG/versions')
        return {
          body: {
            data: [
              {
                version: 2,
                lotSize: 2000,
                priceUnitSize: 1,
                tick: '0.25',
                priceLimitPercent: '7.50',
                active: false,
                setAt: '2026-11-02T00:00:00Z',
              },
              {
                version: 1,
                lotSize: 1000,
                priceUnitSize: 1,
                tick: '0.10',
                priceLimitPercent: '10.00',
                active: true,
                setAt: '2026-11-01T00:00:00Z',
              },
            ],
          },
        };
      return undefined;
    };

  it('shows what it is, its terms now and every version, without moves for readers', async () => {
    await show(
      'seller',
      <ProductPage code="PADDY-BOG" />,
      '/catalog/products/PADDY-BOG',
      answer(),
    );
    expect(
      await screen.findByRole('heading', { name: 'Paddy BRRI-28, Bogura' }),
    ).toBeTruthy();
    expect(screen.getByText('Moisture: at most 14.0%')).toBeTruthy();
    expect(screen.getByText('Aflatoxin: at most 20 ppb')).toBeTruthy();
    expect(screen.getByText('BRRI-28')).toBeTruthy();
    expect(
      screen.getByText('Within 10.00% of the previous day’s close'),
    ).toBeTruthy();
    const versions = await screen.findAllByRole('row');
    expect(versions).toHaveLength(3);
    expect(screen.getByText('2,000 kg')).toBeTruthy();
    expect(screen.getByText('7.50%')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Change Terms/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'History' })).toBeNull();
  });

  it('says what a product without variety, limits or ledger record has', async () => {
    await show(
      'buyer',
      <ProductPage code="PADDY-BOG" />,
      '/catalog/products/PADDY-BOG',
      (s) =>
        s.url.pathname === '/api/products/PADDY-BOG/versions'
          ? { body: { data: [] } }
          : answer({
              variety: null,
              varietyBn: null,
              qualityLimits: [],
              chainState: 'submitted',
              version: 0,
            })(s),
    );
    expect(await screen.findByText('Any variety')).toBeTruthy();
    expect(screen.getByText('No quality limits')).toBeTruthy();
    expect(screen.getAllByText('Awaiting the Ledger')).toHaveLength(2);
    expect(
      await screen.findByText('The ledger has not recorded the terms yet.'),
    ).toBeTruthy();
  });

  it('lets an admin change the terms, keeping what is fixed', async () => {
    const { sent } = await show(
      'admin',
      <ProductPage code="PADDY-BOG" />,
      '/catalog/products/PADDY-BOG',
      answer(),
    );
    expect(await screen.findByRole('link', { name: 'History' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Change Terms/ }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(
        'Moisture: at most 14.0%; Aflatoxin: at most 20 ppb',
      ),
    ).toBeTruthy();
    expect(within(dialog).getByText('Paddy · BRRI-28')).toBeTruthy();
    const tick = within(dialog).getByLabelText('Tick');
    await userEvent.clear(tick);
    await userEvent.type(tick, '0.25');
    const size = within(dialog).getByLabelText('Price Unit Size (Kilogram)');
    await userEvent.clear(size);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByText('Enter a whole number.')).toBeTruthy();
    await userEvent.type(size, '1');
    const order = within(dialog).getByLabelText('Display Order');
    await userEvent.clear(order);
    await userEvent.type(order, '3');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const patch = writes(sent).at(-1)!;
    expect(patch.method).toBe('PATCH');
    expect(patch.body).toEqual({
      name: 'Paddy BRRI-28, Bogura',
      nameBn: 'ধান ব্রি-২৮, বগুড়া',
      priceUnitCode: 'KG',
      priceUnitSize: 1,
      tick: '0.25',
      priceLimitPercent: '10.00',
      sortOrder: 3,
    });
  });

  it('pauses after asking, says why not, and resumes a paused one', async () => {
    let refuse = true;
    const { sent } = await show(
      'admin',
      <ProductPage code="PADDY-BOG" />,
      '/catalog/products/PADDY-BOG',
      answer({}, () =>
        refuse
          ? failure(503, 'LEDGER_UNAVAILABLE')
          : { body: { data: product() } },
      ),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Pause Trading/ }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('Pause Trading in Paddy BRRI-28, Bogura?'),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Pause Trading' }),
    );
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    refuse = false;
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Pause Trading' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent).at(-1)!.url.pathname).toBe(
      '/api/products/PADDY-BOG/pause',
    );
    cleanup();

    const paused = await show(
      'admin',
      <ProductPage code="PADDY-BOG" />,
      '/catalog/products/PADDY-BOG',
      answer({ status: 'paused' }),
    );
    // Escape closes it, as Cancel does.
    await userEvent.click(
      await screen.findByRole('button', { name: /Resume Trading/ }),
    );
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(
      screen.getByRole('button', { name: /Resume Trading/ }),
    );
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Cancel',
      }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: /Resume Trading/ }),
    );
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Resume Trading',
      }),
    );
    await waitFor(() =>
      expect(writes(paused.sent).at(-1)!.url.pathname).toBe(
        '/api/products/PADDY-BOG/resume',
      ),
    );
  });

  it('says why it cannot be opened, and tries again', async () => {
    let calls = 0;
    let versions = 0;
    await show(
      'buyer',
      <ProductPage code="PADDY-BOG" />,
      '/catalog/products/PADDY-BOG',
      (s) =>
        s.url.pathname === '/api/products/PADDY-BOG'
          ? ++calls > 1
            ? { body: { data: product() } }
            : failure(404, 'PRODUCT_NOT_FOUND')
          : s.url.pathname === '/api/products/PADDY-BOG/versions'
            ? ++versions > 1
              ? { body: { data: [] } }
              : failure(500, 'X')
            : undefined,
    );
    expect(
      await screen.findByText('This product could not be found.'),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Try Again/ }));
    expect(
      await screen.findByRole('heading', { name: 'Paddy BRRI-28, Bogura' }),
    ).toBeTruthy();
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(
      await screen.findByText('The ledger has not recorded the terms yet.'),
    ).toBeTruthy();
  });
});
