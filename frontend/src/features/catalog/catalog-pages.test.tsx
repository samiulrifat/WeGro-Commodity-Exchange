// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/app/navigation';
import { applyLanguage } from '@/i18n';
import {
  fakeServer,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import { parseCatalogSearch } from './catalog';
import { ProduceListPage, ProducePage, UnitPage, UnitsPage } from './pages';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const unit = (over: object = {}) => ({
  code: 'KG',
  name: 'Kilogram',
  nameBn: 'কিলোগ্রাম',
  active: true,
  sortOrder: 1,
  kind: 'mass',
  symbol: 'kg',
  symbolBn: 'কেজি',
  ...over,
});
const crop = (over: object = {}) => ({
  code: 'MAIZE',
  name: 'Maize',
  nameBn: 'ভুট্টা',
  active: true,
  sortOrder: 1,
  category: 'storable_crop',
  unitCode: 'KG',
  typicalDurationMonths: 5,
  description: 'Grown in winter.',
  descriptionBn: null,
  ...over,
});
const catalog = {
  data: {
    version: 'v1',
    units: [
      unit(),
      unit({
        code: 'LITRE',
        name: 'Litre',
        nameBn: 'লিটার',
        kind: 'volume',
        symbol: 'L',
        symbolBn: 'লি',
        active: false,
      }),
    ],
    produceTypes: [
      crop(),
      crop({
        code: 'TOMATO',
        name: 'Tomato',
        nameBn: 'টমেটো',
        category: 'perishable',
        unitCode: 'CRATE',
        typicalDurationMonths: null,
        description: 'Sold fresh.',
        descriptionBn: 'তাজা বিক্রি হয়।',
      }),
    ],
    districts: [],
  },
};

async function show(
  role: Role,
  page: ReactNode,
  path: string,
  write: (s: Sent) => Reply = (s) => ({
    status: s.method === 'POST' ? 201 : 200,
    body: { data: {} },
  }),
  read: () => Reply = () => ({ body: catalog }),
) {
  await signedInAs(role);
  const sent = fakeServer((s) =>
    s.method !== 'GET'
      ? write(s)
      : s.url.pathname === '/api/catalog'
        ? read()
        : undefined,
  );
  const view = await renderPage(page, path);
  return { sent, ...view };
}

const written = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');
const pick = async (label: string, option: string) => {
  await userEvent.click(screen.getByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
};
// Pasted, not typed: each key re-renders the whole form, slow under load.
const put = async (box: HTMLElement, text: string) => {
  await userEvent.clear(box);
  if (!text) return;
  await userEvent.click(box);
  await userEvent.paste(text);
};
const fill = (label: string, text: string) =>
  put(screen.getByLabelText(label), text);
const save = () =>
  userEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('reading the catalog search', () => {
  it('keeps a short search and the editors’ views, and drops the rest', () => {
    expect(parseCatalogSearch({ q: '  maize ', show: 'retired' })).toEqual({
      q: 'maize',
      show: 'retired',
    });
    expect(parseCatalogSearch({ show: 'all' })).toEqual({ show: 'all' });
    expect(parseCatalogSearch({ q: '   ', show: 'active' })).toEqual({});
    expect(parseCatalogSearch({ q: 'x'.repeat(101), show: 3 })).toEqual({});
  });
});

describe('a catalog list', () => {
  it('lets an editor see retired entries, all of them, or search by symbol', async () => {
    const { router, sent } = await show(
      'admin',
      <UnitsPage search={{}} />,
      '/catalog/units',
    );
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByText('Weight')).toBeTruthy();
    expect(within(table).getByText('In Use')).toBeTruthy();
    expect(sent[0]!.url.searchParams.get('includeInactive')).toBe('true');
    await pick('Show', 'Retired');
    expect(router.state.location.search).toEqual({ show: 'retired' });
    await pick('Show', 'In Use');
    expect(router.state.location.search).toEqual({});
    await userEvent.type(screen.getByRole('searchbox'), 'kg');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: 'kg' });
  });

  it('shows the view asked for, and says when it is empty', async () => {
    await show(
      'admin',
      <UnitsPage search={{ show: 'all' }} />,
      '/catalog/units',
    );
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByText('Retired')).toBeTruthy();
    cleanup();

    await show(
      'admin',
      <ProduceListPage search={{ show: 'retired' }} />,
      '/catalog/produce',
    );
    expect(await screen.findByText('Nothing is retired.')).toBeTruthy();
    cleanup();

    await show(
      'operations',
      <UnitsPage search={{ q: 'litre' }} />,
      '/catalog/units',
    );
    expect(await screen.findByText('Nothing matches')).toBeTruthy();
    expect(
      screen.getByText('Check the spelling, or clear the search.'),
    ).toBeTruthy();
  });

  it('opens an entry from its row or its name', async () => {
    const { router } = await show(
      'farmer',
      <UnitsPage search={{}} />,
      '/catalog/units',
    );
    const table = await screen.findByRole('table');
    await userEvent.click(within(table).getByText('Weight'));
    expect(router.state.location.pathname).toBe('/catalog/units/KG');
    await router.navigate({ to: '/catalog/units' });
    await userEvent.click(
      within(await screen.findByRole('table')).getByRole('link'),
    );
    expect(router.state.location.pathname).toBe('/catalog/units/KG');
  });

  it('tries again after an error', async () => {
    let calls = 0;
    await show(
      'farmer',
      <UnitsPage search={{}} />,
      '/catalog/units',
      undefined,
      () =>
        ++calls > 1
          ? { body: catalog }
          : { status: 500, body: { statusCode: 500, code: 'X', message: 'x' } },
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByRole('table')).toBeTruthy();
  });

  it('lists crops with what sets each apart', async () => {
    await show('buyer', <ProduceListPage search={{}} />, '/catalog/produce');
    const table = await screen.findByRole('table');
    expect(within(table).getByText('5 months')).toBeTruthy();
    // A unit not in the list shows its code.
    expect(within(table).getByText('CRATE')).toBeTruthy();
    expect(within(table).getByText('—')).toBeTruthy();
  });
});

describe('a catalog entry', () => {
  it('shows an editor its status and lets them edit it', async () => {
    const { sent } = await show(
      'admin',
      <UnitPage code="LITRE" />,
      '/catalog/units/LITRE',
    );
    expect(await screen.findByRole('heading', { name: 'Litre' })).toBeTruthy();
    expect(screen.getByText('Retired')).toBeTruthy();
    expect(screen.getByText('Volume')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Edit/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Edit Litre')).toBeTruthy();
    // Kind and code are fixed once saved.
    expect(within(dialog).getAllByText('Fixed once saved.')).toHaveLength(2);
    await userEvent.click(
      within(dialog).getByRole('switch', { name: /In Use/ }),
    );
    await fill('Symbol', 'l');
    await save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(written(sent)[0]!.url.pathname).toBe('/api/catalog/units/LITRE');
    expect(written(sent)[0]!.body).toEqual({
      name: 'Litre',
      nameBn: 'লিটার',
      sortOrder: 1,
      symbol: 'l',
      symbolBn: 'লি',
      active: true,
    });
  });

  it('says why it cannot be loaded, and tries again', async () => {
    let calls = 0;
    await show(
      'farmer',
      <UnitPage code="KG" />,
      '/catalog/units/KG',
      undefined,
      () =>
        ++calls > 1
          ? { body: catalog }
          : { status: 500, body: { statusCode: 500, code: 'X', message: 'x' } },
    );
    expect(
      (await screen.findByRole('link', { name: /Units/ })).getAttribute('href'),
    ).toBe('/catalog/units');
    await userEvent.click(screen.getByRole('button', { name: /Try Again/ }));
    expect(
      await screen.findByRole('heading', { name: 'Kilogram' }),
    ).toBeTruthy();
  });

  it('shows a crop with what its category means', async () => {
    await show(
      'farmer',
      <ProducePage code="TOMATO" />,
      '/catalog/produce/TOMATO',
    );
    expect(await screen.findByText('Sold fresh.')).toBeTruthy();
    expect(
      screen.getByText('Sold fresh after harvest; it is not stored.'),
    ).toBeTruthy();
  });

  it('reads in Bengali, the English name below', async () => {
    await signedInAs('farmer');
    await applyLanguage('bn');
    fakeServer(() => ({ body: catalog }));
    await renderPage(<ProducePage code="TOMATO" />, '/catalog/produce/TOMATO');
    expect(await screen.findByRole('heading', { name: 'টমেটো' })).toBeTruthy();
    expect(screen.getByText('Tomato')).toBeTruthy();
    expect(screen.getByText('তাজা বিক্রি হয়।')).toBeTruthy();
    cleanup();

    fakeServer(() => ({ body: catalog }));
    await renderPage(<ProducePage code="MAIZE" />, '/catalog/produce/MAIZE');
    // No Bengali description: the English one stands in.
    expect(await screen.findByText('Grown in winter.')).toBeTruthy();
    expect(screen.getAllByText('কিলোগ্রাম (কেজি)').length).toBeGreaterThan(0);
    await applyLanguage('en');
  });
});

describe('adding and changing entries', () => {
  it('adds a unit once every field is filled in', async () => {
    const { sent } = await show(
      'admin',
      <UnitsPage search={{}} />,
      '/catalog/units',
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add Unit' }),
    );
    await fill('Display Order', 'x');
    await save();
    for (const m of [
      'Enter a code: 1–31 of A–Z, 0–9, _ or -.',
      'Enter the English name.',
      'Enter the Bengali name.',
      'Enter a whole number from 0 to 10,000.',
      'Choose one.',
      'Enter the symbol.',
      'Enter the symbol in Bengali.',
    ])
      expect(screen.getByText(m)).toBeTruthy();
    await fill('Name (English)', 'Crate');
    await fill('Name (Bengali)', 'ক্রেট');
    // Typed by hand, the code stops following the name.
    await fill('Code', 'box');
    await fill('Name (English)', 'Crate of 20');
    expect((screen.getByLabelText('Code') as HTMLInputElement).value).toBe(
      'BOX',
    );
    await fill('Display Order', '3');
    await pick('Measure', 'Count');
    await fill('Symbol', 'crate');
    await fill('Symbol in Bengali', 'ক্রেট');
    await save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(written(sent)[0]!.body).toEqual({
      code: 'BOX',
      name: 'Crate of 20',
      nameBn: 'ক্রেট',
      sortOrder: 3,
      kind: 'count',
      symbol: 'crate',
      symbolBn: 'ক্রেট',
    });
  });

  it('adds a crop with what its category means, and keeps the form when refused', async () => {
    let refuse = true;
    const { sent } = await show(
      'admin',
      <ProduceListPage search={{}} />,
      '/catalog/produce',
      () =>
        refuse
          ? {
              status: 409,
              body: { statusCode: 409, code: 'CODE_TAKEN', message: 'Taken' },
            }
          : { status: 201, body: { data: crop() } },
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add Crop' }),
    );
    await fill('Name (English)', 'Jute');
    await fill('Name (Bengali)', 'পাট');
    await pick('Category', 'Spice');
    expect(
      screen.getAllByText(
        'After harvest it can be stored in a warehouse against a receipt, and sold later.',
      ).length,
    ).toBeGreaterThan(0);
    // Retired units are not offered.
    await userEvent.click(screen.getByRole('combobox', { name: 'Unit' }));
    expect(screen.queryByRole('option', { name: /Litre/ })).toBeNull();
    await userEvent.click(
      screen.getByRole('option', { name: 'Kilogram (kg)' }),
    );
    await fill('Typical Duration (Months)', '61');
    await save();
    expect(
      screen.getByText(
        'Enter a whole number of months from 1 to 60, or leave it empty.',
      ),
    ).toBeTruthy();
    await fill('Typical Duration (Months)', '4');
    await fill('Description (English)', ' Golden fibre. ');
    await fill('Description (Bengali)', 'সোনালি আঁশ');
    await save();
    expect(await screen.findByRole('alert')).toBeTruthy();
    refuse = false;
    await save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(written(sent).at(-1)!.body).toEqual({
      code: 'JUTE',
      name: 'Jute',
      nameBn: 'পাট',
      sortOrder: 0,
      category: 'spice',
      unitCode: 'KG',
      typicalDurationMonths: 4,
      description: 'Golden fibre.',
      descriptionBn: 'সোনালি আঁশ',
    });
  });

  it('adds a crop with only what is required, and closes on Cancel or Escape', async () => {
    const { sent } = await show(
      'admin',
      <ProduceListPage search={{}} />,
      '/catalog/produce',
    );
    const add = await screen.findByRole('button', { name: 'Add Crop' });
    await userEvent.click(add);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(add);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(add);
    await fill('Name (English)', 'Okra');
    await fill('Name (Bengali)', 'ঢেঁড়স');
    await pick('Category', 'Perishable');
    await pick('Unit', 'Kilogram (kg)');
    await save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(written(sent)[0]!.body).toEqual({
      code: 'OKRA',
      name: 'Okra',
      nameBn: 'ঢেঁড়স',
      sortOrder: 0,
      category: 'perishable',
      unitCode: 'KG',
    });
  });

  it('changes a crop, its category and unit fixed', async () => {
    const { sent } = await show(
      'admin',
      <ProducePage code="MAIZE" />,
      '/catalog/produce/MAIZE',
    );
    await userEvent.click(await screen.findByRole('button', { name: /Edit/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Storable Crop')).toBeTruthy();
    expect(within(dialog).getByText('Kilogram (kg)')).toBeTruthy();
    await fill('Typical Duration (Months)', '');
    await fill('Description (English)', '');
    await save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(written(sent)[0]!.body).toEqual({
      name: 'Maize',
      nameBn: 'ভুট্টা',
      sortOrder: 1,
      active: true,
      typicalDurationMonths: null,
      description: null,
      descriptionBn: null,
    });
  });
});
