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
import type { QualityCheckDto, SiteDto } from '@/api/generated/warehouse';
import type { Role } from '@/app/navigation';
import { todayBd } from '@/lib/format';
import {
  fakeServer,
  type Reply,
  renderPage,
  type Sent,
  signedInAs,
} from '@/test/render';
import { QcDialog } from './qc-dialog';
import { QcListPage, QcPage } from './qc-pages';
import { parseQcSearch, qcNumber, qcTabStatus } from './qc-utils';
import { dayAfter } from './receipt-utils';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const QC = `0x9c9c9c9c${'3'.repeat(56)}`;
const RECEIPT = `0x3f9a2c1b${'0'.repeat(56)}`;
const SITE = '11111111-1111-4111-8111-111111111111';
const OTHER_SITE = '44444444-4444-4444-8444-444444444444';
const SELLER = '22222222-2222-4222-8222-222222222222';
const page = <T,>(data: T[], totalPages = 1) => ({
  data,
  meta: { page: 1, limit: 12, total: data.length, totalPages },
});
const failure = (status: number, code: string): Reply => ({
  status,
  body: { statusCode: status, code, message: code },
});
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

const site = (over: Partial<SiteDto> = {}): SiteDto => ({
  id: SITE,
  name: 'Bogura Central',
  districtCode: 'BOGURA',
  districtName: 'Bogura',
  address: 'Shibganj road, Bogura Sadar',
  storageType: 'warehouse',
  capacityKg: 30000,
  lotCount: 30,
  unitsUsed: 58,
  status: 'registered',
  closed: false,
  closedAt: null,
  operators: [],
  inspectors: [{ id: 'me', name: 'Nasrin Akter' }],
  ...over,
});
const qc = (over: Partial<QualityCheckDto> = {}): QualityCheckDto => ({
  id: QC,
  site: { id: SITE, name: 'Bogura Central' },
  seller: { id: SELLER, name: 'Karim Islam' },
  produce: {
    code: 'POTATO',
    name: 'Potato',
    nameBn: 'আলু',
    unit: 'kg',
    unitBn: 'কেজি',
  },
  product: {
    code: 'POTATO-BOG',
    name: 'Potato, Bogura',
    nameBn: 'আলু, বগুড়া',
  },
  quantity: 2000,
  unitKg: 100,
  units: 20,
  readings: [
    { measure: 'MOISTURE', value: '13.5' },
    { measure: 'AFLATOXIN', value: '8' },
  ],
  bagCount: 40,
  moisturePercent: '13.5',
  notes: 'Dry and clean',
  checkedOn: '2026-12-10',
  validUntil: '2026-12-16',
  expired: false,
  inspector: { id: 'me', name: 'Nasrin Akter' },
  status: 'issued',
  receiptId: null,
  issuedAt: '2026-12-10T05:00:00.000Z',
  usedAt: null,
  withdrawnAt: null,
  withdrawalReason: null,
  detailsHash: '0x2',
  ...over,
});

async function show(
  role: Role,
  ui: React.ReactNode,
  path: string,
  answer: (s: Sent) => Reply | undefined,
) {
  await signedInAs(role);
  const sent = fakeServer(answer);
  const view = await renderPage(ui, path);
  return { sent, ...view };
}

describe('QC helpers', () => {
  it('prints a short number and reads a list search', () => {
    expect(qcNumber(QC)).toBe('QC-9C9C9C9C');
    expect(parseQcSearch({ tab: 'used', q: ' karim ', page: '2' })).toEqual({
      tab: 'used',
      q: 'karim',
      page: 2,
    });
    // The open ones are the default; nonsense is dropped.
    expect(
      parseQcSearch({ tab: 'issued', q: ' ', page: '1', extra: 1 }),
    ).toEqual({});
    expect(parseQcSearch({ tab: 'nope', q: 'x'.repeat(101) })).toEqual({});
    expect(qcTabStatus('all')).toBeUndefined();
    expect(qcTabStatus('withdrawn')).toBe('withdrawn');
  });
});

describe('issuing a QC', () => {
  const crops: Reply = {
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
            code: 'POTATO',
            name: 'Potato',
            nameBn: 'আলু',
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
  // Kept at the site: potato (two qualities, one paused) and paddy.
  const product = (over: object) => ({
    code: 'POTATO-BOG',
    name: 'Potato, Bogura',
    nameBn: 'আলু, বগুড়া',
    produceCode: 'POTATO',
    variety: null,
    varietyBn: null,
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
    version: 1,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    ...over,
  });
  const kept = [
    product({}),
    product({
      code: 'POTATO-BOG-2',
      name: 'Potato Second, Bogura',
      qualityLimits: [{ measure: 'MOISTURE', max: '16.0' }],
      status: 'paused',
    }),
    product({
      code: 'PADDY-BOG',
      name: 'Paddy, Bogura',
      produceCode: 'PADDY',
      qualityLimits: [{ measure: 'MOISTURE', max: '18.0' }],
    }),
  ];
  const answer =
    (sites: SiteDto[], write?: () => Reply) =>
    (s: Sent): Reply | undefined => {
      if (s.method === 'POST')
        return write?.() ?? { status: 201, body: { data: qc() } };
      if (s.url.pathname === '/api/warehouse-sites')
        return { body: { data: sites } };
      if (s.url.pathname === '/api/catalog') return crops;
      if (s.url.pathname === '/api/products') return { body: page(kept) };
      if (s.url.pathname === '/api/warehouse-receipts/depositor')
        return s.url.searchParams.get('phone') === '01711000001'
          ? { body: { data: { id: SELLER, fullName: 'Karim Islam' } } }
          : failure(404, 'SELLER_NOT_FOUND');
      return undefined;
    };

  it('names what is wrong, checks each reading against the product, then issues it and opens it', async () => {
    let refuse = true;
    const { sent, router } = await show(
      'inspector',
      <QcDialog onClose={() => undefined} />,
      '/warehouse/quality-checks',
      answer([site()], () =>
        refuse
          ? failure(422, 'PRODUCT_NOT_AT_SITE')
          : { status: 201, body: { data: qc() } },
      ),
    );
    const dialog = screen.getByRole('dialog');
    // The one site they cover, named.
    expect(await within(dialog).findByText('At Bogura Central.')).toBeTruthy();
    const issue = within(dialog).getByRole('button', { name: 'Issue QC' });
    await userEvent.type(within(dialog).getByLabelText('Bags'), '0');
    fireEvent.change(within(dialog).getByLabelText('Checked On'), {
      target: { value: dayAfter(-7) },
    });
    await userEvent.click(issue);
    for (const m of [
      'Find the seller by their mobile number.',
      'Choose the product.',
      'Enter whole kg, from 10 to 200.',
      'Enter the weight in kg.',
      'Enter a whole number of bags, or leave it empty.',
      'Choose a day in the last week, not in the future.',
    ])
      expect(within(dialog).getByText(m)).toBeTruthy();

    // The seller, by the number they give: a wrong one finds nobody.
    const phone = within(dialog).getByLabelText('Seller’s Mobile Number');
    const find = within(dialog).getByRole('button', { name: 'Find' });
    await userEvent.type(phone, '01811000002');
    await userEvent.click(find);
    expect(
      await within(dialog).findByText(/No verified seller has this number/),
    ).toBeTruthy();
    await userEvent.clear(phone);
    await userEvent.type(phone, '01711000001');
    await userEvent.click(find);
    expect(await within(dialog).findByText('QC for Karim Islam.')).toBeTruthy();

    // Only the products kept at the site; a paused one says so.
    await userEvent.click(
      within(dialog).getByLabelText('Product', { selector: 'input' }),
    );
    expect(
      await screen.findByRole('option', {
        name: 'Potato Second, Bogura (Paused)',
      }),
    ).toBeTruthy();
    await userEvent.click(
      await screen.findByRole('option', { name: 'Potato, Bogura' }),
    );
    expect(within(dialog).getByText('Weight (kg)')).toBeTruthy();
    // A reading for each of its limits, each checked as typed.
    const moist = within(dialog).getByLabelText('Moisture (%)');
    const afla = within(dialog).getByLabelText('Aflatoxin (ppb)');
    expect(within(dialog).getAllByText('Enter the reading.')).toHaveLength(2);
    await userEvent.type(moist, 'wet');
    await userEvent.type(afla, '2.5');
    expect(
      within(dialog).getByText(
        'Enter a number with at most one decimal place.',
      ),
    ).toBeTruthy();
    expect(within(dialog).getByText('Enter a whole number.')).toBeTruthy();
    await userEvent.clear(afla);
    await userEvent.type(afla, '8');
    // Over its limit: the potato it does meet is named, never the paddy.
    await userEvent.clear(moist);
    await userEvent.type(moist, '15.0');
    expect(
      within(dialog).getByText('Above this product’s limit of 14.0.'),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(/It meets Potato Second, Bogura: record it/),
    ).toBeTruthy();
    await userEvent.click(issue);
    expect(writes(sent)).toEqual([]);
    await userEvent.clear(moist);
    await userEvent.type(moist, '17.0');
    expect(
      within(dialog).getByText(/meets no other product kept here/),
    ).toBeTruthy();
    // In Bengali digits too.
    await userEvent.clear(moist);
    await userEvent.type(moist, '১৩.৫');

    // The inspector sets the kg in one unit; the weight must fill whole units.
    const perUnit = within(dialog).getByLabelText('Kg per Unit');
    const weight = within(dialog).getByLabelText(/^Weight/);
    await userEvent.type(perUnit, '75');
    await userEvent.type(weight, '২০০০');
    expect(
      within(dialog).getByText('Enter whole units of 75 kg, e.g. 1,950 kg.'),
    ).toBeTruthy();
    await userEvent.clear(perUnit);
    await userEvent.type(perUnit, '10');
    await userEvent.clear(weight);
    await userEvent.type(weight, '2500');
    expect(
      within(dialog).getByText(
        /^250 units of 10 kg\. Bogura Central has only 242 units free/,
      ),
    ).toBeTruthy();
    await userEvent.clear(perUnit);
    await userEvent.type(perUnit, '৫০');
    await userEvent.clear(weight);
    await userEvent.type(weight, '২০০০');
    expect(
      within(dialog).getByText(
        '40 units of 50 kg. 242 units free at Bogura Central.',
      ),
    ).toBeTruthy();
    await userEvent.clear(within(dialog).getByLabelText('Bags'));
    await userEvent.type(within(dialog).getByLabelText('Bags'), '40');
    await userEvent.type(within(dialog).getByLabelText('Notes'), ' Dry ');
    fireEvent.change(within(dialog).getByLabelText('Checked On'), {
      target: { value: todayBd() },
    });
    await userEvent.click(issue);
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    refuse = false;
    await userEvent.click(issue);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/warehouse/quality-checks/${QC}`,
      ),
    );
    expect(writes(sent).at(-1)!.body).toEqual({
      siteId: SITE,
      sellerId: SELLER,
      productCode: 'POTATO-BOG',
      readings: [
        { measure: 'MOISTURE', value: '13.5' },
        { measure: 'AFLATOXIN', value: '8' },
      ],
      quantity: 2000,
      unitKg: 50,
      checkedOn: todayBd(),
      bagCount: 40,
      notes: 'Dry',
    });
  });

  it('has an inspector of several sites choose one, and starts the product over', async () => {
    const { sent } = await show(
      'inspector',
      <QcDialog onClose={() => undefined} />,
      '/warehouse/quality-checks',
      answer([
        site(),
        site({ id: OTHER_SITE, name: 'Rangpur North' }),
        // A closed one takes no new crop.
        site({ id: 'closed', name: 'Old Store', closed: true }),
      ]),
    );
    const dialog = screen.getByRole('dialog');
    const issue = within(dialog).getByRole('button', { name: 'Issue QC' });
    await userEvent.click(issue);
    expect(within(dialog).getByText('Choose the site.')).toBeTruthy();
    await userEvent.click(
      within(dialog).getByLabelText('Site', { selector: 'input' }),
    );
    expect(screen.queryByRole('option', { name: 'Old Store' })).toBeNull();
    await userEvent.click(
      await screen.findByRole('option', { name: 'Rangpur North' }),
    );
    await waitFor(() =>
      expect(
        sent.some(
          (s) =>
            s.url.pathname === '/api/products' &&
            s.url.searchParams.get('siteId') === OTHER_SITE,
        ),
      ).toBe(true),
    );
    expect(within(dialog).queryByText('Choose the site.')).toBeNull();
  });

  it('cannot issue without an open site, and closes on Escape', async () => {
    const onClose = vi.fn();
    await show(
      'inspector',
      <QcDialog onClose={onClose} />,
      '/warehouse/quality-checks',
      answer([site({ closed: true })]),
    );
    expect(
      await screen.findByText(
        'You do not inspect at an open site yet. Ask an admin.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Issue QC' }).hasAttribute('disabled'),
    ).toBe(true);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe('the QC list', () => {
  it('shows an inspector the open QCs first, and lets them issue one', async () => {
    const { router, sent } = await show(
      'inspector',
      <QcListPage search={{}} />,
      '/warehouse/quality-checks',
      (s) =>
        s.url.pathname === '/api/quality-checks'
          ? {
              body: page(
                [qc(), qc({ id: `0x1${'5'.repeat(63)}`, expired: true })],
                2,
              ),
            }
          : s.url.pathname === '/api/warehouse-sites'
            ? { body: { data: [site()] } }
            : undefined,
    );
    expect(
      await screen.findAllByRole('link', { name: /Potato, Bogura · 2,000 kg/ }),
    ).toHaveLength(2);
    expect(sent[0]!.url.searchParams.get('status')).toBe('issued');
    expect(screen.getByText('QC-9C9C9C9C')).toBeTruthy();
    expect(screen.getAllByText('Karim Islam')).toHaveLength(2);
    expect(screen.getByText('Past Its Last Good Day')).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Taken In' }));
    expect(router.state.location.search).toEqual({ tab: 'used' });
    await userEvent.click(
      screen.getByRole('tab', { name: 'Waiting for Intake' }),
    );
    expect(router.state.location.search).toEqual({});
    await userEvent.type(screen.getByRole('searchbox'), 'karim');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: 'karim' });
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(router.state.location.search).toEqual({ page: 2 });
    await userEvent.click(
      screen.getByRole('button', { name: /New Quality Check/ }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Cancel',
      }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is the seller’s own, without issuing, and says when none match', async () => {
    await show(
      'seller',
      <QcListPage search={{ q: 'QC-1' }} />,
      '/warehouse/quality-checks',
      () => ({ body: page([]) }),
    );
    expect(
      await screen.findByRole('heading', { name: 'My Quality Checks' }),
    ).toBeTruthy();
    expect(await screen.findByText('No QC Matches Your Search')).toBeTruthy();
    expect(screen.getByPlaceholderText('QC Number')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /New Quality Check/ }),
    ).toBeNull();
  });

  it('asks by status for the office, says when there are none, and tries again', async () => {
    let calls = 0;
    const { sent } = await show(
      'admin',
      <QcListPage search={{ tab: 'withdrawn' }} />,
      '/warehouse/quality-checks',
      () => (++calls > 1 ? { body: page([]) } : failure(500, 'X')),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByText('No QC Withdrawn')).toBeTruthy();
    expect(sent[0]!.url.searchParams.get('status')).toBe('withdrawn');
    cleanup();
    await show(
      'warehouse',
      <QcListPage search={{ tab: 'all' }} />,
      '/warehouse/quality-checks',
      () => ({ body: page([]) }),
    );
    expect(await screen.findByText('No QCs Here')).toBeTruthy();
    expect(
      screen.getByText(
        /QCs the inspectors issued for crop coming to your site/,
      ),
    ).toBeTruthy();
  });
});

describe('a QC', () => {
  const at = (
    role: Role,
    q: QualityCheckDto | (() => Reply),
    sites: SiteDto[] = [site()],
    write: () => Reply = () => ({
      body: { data: qc({ status: 'withdrawn' }) },
    }),
  ) =>
    show(role, <QcPage id={QC} />, `/warehouse/quality-checks/${QC}`, (s) => {
      if (s.method === 'POST') return write();
      if (s.url.pathname === `/api/quality-checks/${QC}`)
        return typeof q === 'function' ? q() : { body: { data: q } };
      if (s.url.pathname === '/api/warehouse-sites')
        return { body: { data: sites } };
      return undefined;
    });

  it('shows what was checked, and lets an inspector of the site withdraw it with a reason', async () => {
    let refuse = true;
    const { sent } = await at('inspector', qc(), [site()], () =>
      refuse
        ? failure(409, 'QC_NOT_OPEN')
        : { body: { data: qc({ status: 'withdrawn' }) } },
    );
    expect(await screen.findByText(/Potato, Bogura · 2,000 kg/)).toBeTruthy();
    for (const text of [
      'Karim Islam',
      'Bogura Central',
      'Nasrin Akter',
      '8 ppb',
      'Dry and clean',
    ])
      expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getAllByText('13.5%')).toHaveLength(2);
    expect(screen.getByText(/The seller takes this QC/)).toBeTruthy();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Withdraw QC' }),
    );
    const dialog = screen.getByRole('dialog');
    const send = within(dialog).getByRole('button', { name: 'Withdraw QC' });
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'no');
    await userEvent.click(send);
    expect(
      within(dialog).getByText('Say why, in at least 3 characters.'),
    ).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText('Reason'), 't weighed');
    await userEvent.click(send);
    expect(
      await within(dialog).findByText(
        'This QC was already taken in or withdrawn.',
      ),
    ).toBeTruthy();
    refuse = false;
    await userEvent.click(send);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent).at(-1)!.body).toEqual({ reason: 'not weighed' });
    // Cancel or Escape closes it without sending.
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw QC' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Cancel',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Withdraw QC' }));
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toHaveLength(2);
  });

  it('shows the receipt it became, and why one was withdrawn, with nothing to do', async () => {
    const { router } = await at(
      'seller',
      qc({
        status: 'used',
        receiptId: RECEIPT,
        bagCount: null,
        moisturePercent: null,
        notes: null,
      }),
    );
    await userEvent.click(
      await screen.findByRole('link', { name: 'WR-3F9A2C1B' }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/warehouse/receipts/${RECEIPT}`,
      ),
    );
    cleanup();
    await at(
      'inspector',
      qc({
        status: 'withdrawn',
        withdrawnAt: '2026-12-11T05:00:00.000Z',
        withdrawalReason: 'Weighed on the wrong scale',
      }),
    );
    expect(await screen.findByText('Weighed on the wrong scale')).toBeTruthy();
    expect(screen.getByText('Withdrawn On')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Withdraw QC' })).toBeNull();
  });

  it('offers no withdrawal to an inspector of another site, and tries again after an error', async () => {
    await at('inspector', qc(), [site({ id: OTHER_SITE })]);
    expect(await screen.findByText('QC-9C9C9C9C')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Withdraw QC' })).toBeNull();
    cleanup();
    let calls = 0;
    await at('admin', () =>
      ++calls > 1 ? { body: { data: qc() } } : failure(500, 'X'),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByText('QC-9C9C9C9C')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Quality Checks' })).toBeTruthy();
  });
});
