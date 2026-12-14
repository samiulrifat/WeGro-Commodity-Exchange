// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReceiptDetailDto, SiteDto } from '@/api/generated/warehouse';
import { todayBd } from '@/lib/format';
import { fakeServer, renderPage, signedInAs } from '@/test/render';
import {
  dayAfter,
  daysLeft,
  expiringSoon,
  moisture,
  parseReceiptSearch,
  meetsLimits,
  reading,
  receiptNumber,
  unitRanges,
  wholeNumber,
} from './receipt-utils';
import { ReceiptPage } from './receipt-page';
import { ReceiptsList } from './receipts-list';
import { SitesPage } from './sites-page';
import { VerifyReceiptPage } from './verify-receipt-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.classList.remove('printing');
});

const ID = `0x3f9a2c1b${'0'.repeat(56)}`;
const SITE = '11111111-1111-4111-8111-111111111111';
const page = <T,>(data: T[]) => ({
  data,
  meta: { page: 1, limit: 12, total: data.length, totalPages: 1 },
});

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
  operators: [{ id: 'me', name: 'Anwar Bepari' }],
  inspectors: [],
  ...over,
});

const receipt = (over: Partial<ReceiptDetailDto> = {}): ReceiptDetailDto => ({
  id: ID,
  site: { id: SITE, name: 'Bogura Central' },
  owner: { kind: 'seller', id: 'f1', name: 'Karim Islam' },
  produce: {
    code: 'POTATO',
    name: 'Potato',
    nameBn: 'আলু',
    unit: 'kg',
    unitBn: 'কেজি',
  },
  quantity: 2000,
  originalQuantity: 2000,
  status: 'issued',
  purpose: 'for_sale',
  parentId: null,
  product: null,
  intake: {
    readings: [],
    placements: [],
    qualityCheck: null,
    bagCount: 40,
    moisturePercent: '13.5',
    storageBay: 'Bay C-4',
    intakeDate: '2026-10-01',
    notes: null,
  },
  heldIn: [],
  heldForOrders: 0,
  awaitingPayment: 0,
  releasing: 0,
  openReleaseId: null,
  recheckPending: false,
  expiresOn: dayAfter(120),
  expired: false,
  issuedAt: '2026-10-01T05:00:00.000Z',
  collectedAt: null,
  detailsHash: '0x1',
  verifyUrl: `http://localhost:5173/verify/receipt/${ID}`,
  rechecks: [],
  children: [],
  ...over,
});

describe('receipt helpers', () => {
  it('prints a short number and finds what is due a re-check', () => {
    expect(receiptNumber(ID)).toBe('WR-3F9A2C1B');
    expect(dayAfter(14, '2026-12-25')).toBe('2027-01-08');
    expect(daysLeft('2026-11-05', '2026-10-22')).toBe(14);
    const today = '2026-10-22';
    expect(
      expiringSoon(
        { status: 'issued', expiresOn: '2026-11-05', expired: false },
        today,
      ),
    ).toBe(true);
    expect(
      expiringSoon(
        { status: 'issued', expiresOn: '2026-11-06', expired: false },
        today,
      ),
    ).toBe(false);
    expect(
      expiringSoon(
        { status: 'collected', expiresOn: '2026-10-25', expired: false },
        today,
      ),
    ).toBe(false);
  });

  it('writes units as ranges, and checks readings against limits', () => {
    expect(unitRanges([9, 1, 2, 3, 7, 10])).toBe('1–3, 7, 9–10');
    expect(unitRanges([4])).toBe('4');
    expect(reading('১৩.৫', 1, 100)).toBe('13.5');
    expect(reading('', 1, 100)).toBeNull();
    expect(reading('13.55', 1, 100)).toBeUndefined();
    expect(reading('8', 0, 1000)).toBe('8');
    expect(reading('8.5', 0, 1000)).toBeUndefined();
    expect(reading('1001', 0, 1000)).toBeUndefined();
    const limits = [{ measure: 'MOISTURE', max: '14.0' }];
    expect(meetsLimits(limits, { MOISTURE: '13.9' })).toBe(true);
    expect(meetsLimits(limits, { MOISTURE: '14.1' })).toBe(false);
    expect(meetsLimits(limits, { MOISTURE: undefined })).toBe(false);
  });

  it('reads numbers as typed, in either script', () => {
    expect(wholeNumber('২,০০০')).toBe(2000);
    expect(wholeNumber('')).toBeNull();
    expect(wholeNumber('12.5')).toBeNaN();
    expect(moisture('১৩.৫')).toBe('13.5');
    expect(moisture('')).toBeNull();
    expect(moisture('13.55')).toBeUndefined();
    expect(moisture('101')).toBeUndefined();
    expect(
      parseReceiptSearch({ tab: 'expiring', page: '2', q: ' WR-3F9A ' }),
    ).toEqual({ tab: 'expiring', page: 2, q: 'WR-3F9A' });
    expect(parseReceiptSearch({ tab: 'all' })).toEqual({});
  });
});

describe('receipt list', () => {
  it('asks for receipts due within two weeks on Expiring Soon', async () => {
    await signedInAs('warehouse');
    const sent = fakeServer(({ url }) =>
      url.pathname === '/api/warehouse-receipts'
        ? { body: page([receipt()]) }
        : undefined,
    );
    await renderPage(
      <ReceiptsList search={{ tab: 'expiring' }} />,
      '/warehouse',
    );
    expect(await screen.findByText(/Potato · 2,000 kg/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Take In Crop/ })).toBeTruthy();
    const params = sent.find(
      (s) => s.url.pathname === '/api/warehouse-receipts',
    )!.url.searchParams;
    expect(params.get('expiresBy')).toBe(dayAfter(14, todayBd()));
    expect(params.get('status')).toBeNull();
  });

  it('asks for receipts with a re-check to confirm on that tab', async () => {
    await signedInAs('inspector');
    const sent = fakeServer(({ url }) =>
      url.pathname === '/api/warehouse-receipts'
        ? { body: page([receipt()]) }
        : undefined,
    );
    await renderPage(
      <ReceiptsList search={{ tab: 'recheck' }} />,
      '/warehouse',
    );
    expect(
      await screen.findByRole('tab', { name: 'Re-Checks to Confirm' }),
    ).toBeTruthy();
    await waitFor(() =>
      expect(
        sent
          .find((s) => s.url.pathname === '/api/warehouse-receipts')
          ?.url.searchParams.get('recheckPending'),
      ).toBe('true'),
    );
  });
});

describe('receipt page', () => {
  it('lets an operator of the issuing site re-check and extend it', async () => {
    await signedInAs('warehouse');
    const sent = fakeServer(({ method, url }) => {
      if (url.pathname === `/api/warehouse-receipts/${ID}`)
        return { body: { data: receipt() } };
      if (url.pathname === '/api/warehouse-sites')
        return { body: { data: [site()] } };
      if (
        method === 'POST' &&
        url.pathname === `/api/warehouse-receipts/${ID}/extend`
      )
        return { body: { data: receipt() } };
      return undefined;
    });
    await renderPage(<ReceiptPage id={ID} />, `/warehouse/receipts/${ID}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Re-Check and Extend' }),
    );
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Moisture (%)'), '১২.৮');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save Re-Check' }),
    );
    await waitFor(() => {
      const post = sent.find((s) => s.method === 'POST');
      expect(post?.body).toMatchObject({
        checkedOn: todayBd(),
        moisturePercent: '12.8',
        bagCount: 40,
        storageBay: 'Bay C-4',
      });
    });
  });

  it('shows an operator of another site no moves', async () => {
    await signedInAs('warehouse');
    fakeServer(({ url }) => {
      if (url.pathname === `/api/warehouse-receipts/${ID}`)
        return { body: { data: receipt() } };
      if (url.pathname === '/api/warehouse-sites')
        return {
          body: {
            data: [site({ id: '22222222-2222-4222-8222-222222222222' })],
          },
        };
      return undefined;
    });
    await renderPage(<ReceiptPage id={ID} />, `/warehouse/receipts/${ID}`);
    await screen.findByText('Receipt Details');
    expect(
      screen.queryByRole('button', { name: 'Re-Check and Extend' }),
    ).toBeNull();
  });

  it('prints an A4 receipt with its number and QR', async () => {
    await signedInAs('seller');
    Object.assign(URL, {
      createObjectURL: () => 'blob:qr',
      revokeObjectURL: () => undefined,
    });
    const print = vi.fn();
    vi.stubGlobal('print', print);
    fakeServer(({ url }) => {
      if (url.pathname === `/api/warehouse-receipts/${ID}`)
        return { body: { data: receipt() } };
      if (url.pathname === `/api/verify/receipts/${ID}/qr.svg`)
        return { body: '<svg/>' };
      return undefined;
    });
    await renderPage(<ReceiptPage id={ID} />, `/warehouse/receipts/${ID}`);
    const button = await screen.findByRole('button', { name: /Print Receipt/ });
    await waitFor(() =>
      expect((button as HTMLButtonElement).disabled).toBe(false),
    );
    await userEvent.click(button);
    await waitFor(() => expect(print).toHaveBeenCalledOnce());
    const sheet = document.querySelector('.print-sheet.receipt-sheet')!;
    expect(sheet.textContent).toContain('WR-3F9A2C1B');
    expect(sheet.textContent).toContain('Karim Islam');
    expect(sheet.textContent).toContain('2,000 kg');
    expect(sheet.querySelector('img[src="blob:qr"]')).toBeTruthy();
    act(() => void window.dispatchEvent(new Event('afterprint')));
    await waitFor(() =>
      expect(document.querySelector('.print-sheet')).toBeNull(),
    );
  });
});

describe('the crop a receipt came in on', () => {
  const INSPECTOR = '33333333-3333-4333-8333-333333333333';
  const QC = `0x5c0ffee1${'2'.repeat(56)}`;
  const taken = (over: Partial<ReceiptDetailDto> = {}) =>
    receipt({
      product: {
        code: 'POTATO-BOG',
        name: 'Potato, Bogura',
        nameBn: 'আলু, বগুড়া',
      },
      intake: {
        readings: [
          { measure: 'MOISTURE', value: '13.5' },
          { measure: 'AFLATOXIN', value: '8' },
        ],
        placements: [
          { lot: 6, units: [8, 9, 10] },
          { lot: 7, units: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
        ],
        qualityCheck: {
          id: QC,
          checkedOn: '2026-09-30',
          inspector: { id: INSPECTOR, name: 'Nasrin Akter' },
        },
        bagCount: 40,
        moisturePercent: null,
        storageBay: null,
        intakeDate: '2026-10-01',
        notes: null,
      },
      ...over,
    });

  it('shows its product, readings and units, and the QC it was taken in against', async () => {
    await signedInAs('seller');
    fakeServer(({ url }) =>
      url.pathname === `/api/warehouse-receipts/${ID}`
        ? { body: { data: taken() } }
        : undefined,
    );
    const { router } = await renderPage(
      <ReceiptPage id={ID} />,
      `/warehouse/receipts/${ID}`,
    );
    expect(
      await screen.findByRole('heading', { name: /Potato, Bogura/ }),
    ).toBeTruthy();
    expect(screen.getByText('13.5%')).toBeTruthy();
    expect(screen.getByText('8 ppb')).toBeTruthy();
    expect(screen.getByText('Lot 6, units 8–10')).toBeTruthy();
    expect(screen.getByText('Lot 7, units 1–10')).toBeTruthy();
    expect(screen.getByText('Quality Check')).toBeTruthy();
    expect(screen.getByText(/^Checked by Nasrin Akter on/)).toBeTruthy();
    // No inspection waits on a receipt taken in against a QC.
    expect(screen.queryByRole('button', { name: /Confirm/ })).toBeNull();
    await userEvent.click(screen.getByRole('link', { name: 'QC-5C0FFEE1' }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/warehouse/quality-checks/${QC}`,
      ),
    );
  });

  it('says where its crop is held now once a part was sold, and names no QC it lacks', async () => {
    await signedInAs('seller');
    fakeServer(({ url }) =>
      url.pathname === `/api/warehouse-receipts/${ID}`
        ? {
            body: {
              data: taken({
                // Part sold: its crop is now in fewer units than at intake.
                heldIn: [{ lot: 7, units: [1, 2] }],
              }),
            },
          }
        : undefined,
    );
    await renderPage(<ReceiptPage id={ID} />, `/warehouse/receipts/${ID}`);
    expect(await screen.findByText('Held In Now')).toBeTruthy();
    expect(screen.getByText('Lot 7, units 1–2')).toBeTruthy();
    cleanup();
    // Another receipt, with no QC behind it.
    const BARE = `0x6b6b6b6b${'0'.repeat(56)}`;
    fakeServer(({ url }) =>
      url.pathname === `/api/warehouse-receipts/${BARE}`
        ? { body: { data: receipt({ id: BARE }) } }
        : undefined,
    );
    await renderPage(<ReceiptPage id={BARE} />, `/warehouse/receipts/${BARE}`);
    expect(await screen.findByText('Receipt Details')).toBeTruthy();
    expect(screen.queryByText('Quality Check')).toBeNull();
  });
});

describe('re-checking a product’s receipt', () => {
  const POTATO = {
    code: 'POTATO-BOG',
    name: 'Potato, Bogura',
    nameBn: 'আলু, বগুড়া',
  };
  const ofProduct = (over: Partial<ReceiptDetailDto> = {}) =>
    receipt({ product: POTATO, ...over });
  const productReply = {
    body: {
      data: {
        ...POTATO,
        produceCode: 'POTATO',
        variety: null,
        varietyBn: null,
        qualityLimits: [{ measure: 'MOISTURE', max: '14.0' }],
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
      },
    },
  };

  it('asks the operator for a reading of each limit, refusing crop over one', async () => {
    await signedInAs('warehouse');
    const sent = fakeServer(({ method, url }) => {
      if (url.pathname === `/api/warehouse-receipts/${ID}`)
        return { body: { data: ofProduct() } };
      if (url.pathname === '/api/warehouse-sites')
        return { body: { data: [site()] } };
      if (url.pathname === '/api/products/POTATO-BOG') return productReply;
      if (method === 'POST') return { body: { data: ofProduct() } };
      return undefined;
    });
    await renderPage(<ReceiptPage id={ID} />, `/warehouse/receipts/${ID}`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Re-Check and Extend' }),
    );
    const dialog = screen.getByRole('dialog');
    // No separate moisture box: it is one of the product's readings.
    const moist = await within(dialog).findByLabelText('Moisture (%)');
    expect(within(dialog).getAllByLabelText(/Moisture/)).toHaveLength(1);
    await userEvent.type(moist, '15');
    expect(
      within(dialog).getByText(/the term cannot be extended/),
    ).toBeTruthy();
    const save = within(dialog).getByRole('button', { name: 'Save Re-Check' });
    await userEvent.click(save);
    expect(sent.filter((s) => s.method === 'POST')).toEqual([]);
    await userEvent.clear(moist);
    await userEvent.type(moist, '12.5');
    await userEvent.click(save);
    await waitFor(() =>
      expect(sent.find((s) => s.method === 'POST')?.body).toMatchObject({
        readings: [{ measure: 'MOISTURE', value: '12.5' }],
      }),
    );
  });

  it('lets an inspector of the site confirm or reject the re-check waiting', async () => {
    await signedInAs('inspector');
    let refuse = true;
    const sent = fakeServer(({ method, url }) => {
      if (url.pathname === `/api/warehouse-receipts/${ID}`)
        return { body: { data: ofProduct({ recheckPending: true }) } };
      if (url.pathname === '/api/warehouse-sites')
        return { body: { data: [site()] } };
      if (method === 'POST')
        return refuse
          ? {
              status: 403,
              body: {
                statusCode: 403,
                code: 'NOT_SITE_INSPECTOR',
                message: 'x',
              },
            }
          : { body: { data: ofProduct() } };
      return undefined;
    });
    await renderPage(<ReceiptPage id={ID} />, `/warehouse/receipts/${ID}`);
    expect(await screen.findByText('Inspect Re-Check')).toBeTruthy();
    const confirm = screen.getByRole('button', { name: 'Confirm Re-Check' });
    // Refused: it says why and stays.
    await userEvent.click(confirm);
    expect(
      await screen.findByText('You don’t inspect at the site of this receipt.'),
    ).toBeTruthy();
    refuse = false;
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(
        sent.filter((s) => s.url.pathname.endsWith('/recheck/confirm')),
      ).toHaveLength(2),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Reject Re-Check' }),
    );
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText('Reject the Re-Check of WR-3F9A2C1B?'),
    ).toBeTruthy();
    const reject = within(dialog).getByRole('button', {
      name: 'Reject Re-Check',
    });
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'no');
    await userEvent.click(reject);
    expect(
      within(dialog).getByText('Say why, in at least 3 characters.'),
    ).toBeTruthy();
    await userEvent.clear(within(dialog).getByLabelText('Reason'));
    await userEvent.type(
      within(dialog).getByLabelText('Reason'),
      'Damp in two bags',
    );
    refuse = true;
    await userEvent.click(reject);
    expect(
      await within(dialog).findByText(
        'You don’t inspect at the site of this receipt.',
      ),
    ).toBeTruthy();
    refuse = false;
    await userEvent.click(reject);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      sent.filter((s) => s.url.pathname.endsWith('/recheck/reject')).at(-1)
        ?.body,
    ).toEqual({ reason: 'Damp in two bags' });
    // Escape closes it without sending.
    await userEvent.click(
      screen.getByRole('button', { name: 'Reject Re-Check' }),
    );
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('sites', () => {
  it('lets an admin change only what changed, close a site and add an operator', async () => {
    await signedInAs('admin');
    const sent = fakeServer(({ method, url }) => {
      if (url.pathname === '/api/warehouse-sites')
        return { body: { data: [site({ operators: [] })] } };
      if (url.pathname === '/api/catalog') {
        return {
          body: {
            data: {
              version: '1',
              units: [],
              produceTypes: [],
              inputTypes: [],
              fieldRecordTypes: [],
              weatherEventTypes: [],
              districts: [
                { code: 'BOGURA', name: 'Bogura', division: 'Rajshahi' },
              ],
            },
          },
        };
      }
      if (url.pathname === '/api/participants') {
        return {
          body: page([
            {
              id: 'op2',
              fullName: 'Rahima Khatun',
              role: 'warehouse',
              status: 'verified',
            },
          ]),
        };
      }
      if (method !== 'GET') return { body: { data: site() } };
      return undefined;
    });
    await renderPage(<SitesPage search={{}} />, '/warehouse/sites');
    await userEvent.click(
      await screen.findByRole('button', { name: /Edit Site/ }),
    );
    let dialog = screen.getByRole('dialog');
    const address = within(dialog).getByLabelText('Address');
    await userEvent.clear(address);
    await userEvent.type(address, 'New gate, Shibganj road');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save Site' }),
    );
    await waitFor(() => {
      const patch = sent.find((s) => s.method === 'PATCH');
      expect(patch?.url.pathname).toBe(`/api/warehouse-sites/${SITE}`);
      expect(patch?.body).toEqual({ address: 'New gate, Shibganj road' });
    });

    await userEvent.click(screen.getByRole('button', { name: 'Close Site' }));
    dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(/receipts it holds stay valid/),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Close Site' }),
    );
    await waitFor(() =>
      expect(
        sent.some(
          (s) => s.url.pathname === `/api/warehouse-sites/${SITE}/close`,
        ),
      ).toBe(true),
    );

    await userEvent.click(screen.getByRole('button', { name: /Add Operator/ }));
    await userEvent.click(
      await screen.findByRole('button', { name: /Rahima Khatun/ }),
    );
    await waitFor(() => {
      const put = sent.find((s) => s.method === 'PUT');
      expect(put?.url.pathname).toBe('/api/warehouse-operators/op2');
      expect(put?.body).toEqual({ siteId: SITE });
    });
  });

  it('shows others the sites without the admin’s moves', async () => {
    await signedInAs('accounts');
    fakeServer(({ url }) =>
      url.pathname === '/api/warehouse-sites'
        ? {
            body: {
              data: [
                site({ closed: true, closedAt: '2026-10-20T00:00:00.000Z' }),
              ],
            },
          }
        : undefined,
    );
    await renderPage(<SitesPage search={{}} />, '/warehouse/sites');
    expect(await screen.findByText(/Closed since/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Edit Site/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add Site/ })).toBeNull();
  });
});

describe('public receipt check', () => {
  it('says whether a receipt is valid, without signing in', async () => {
    await signedInAs('buyer');
    fakeServer(({ url }) =>
      url.pathname === `/api/verify/receipts/${ID}`
        ? {
            body: {
              data: {
                genuine: true,
                product: {
                  code: 'POTATO-BOG',
                  name: 'Potato, Bogura',
                  nameBn: 'আলু, বগুড়া',
                },
                produce: {
                  code: 'POTATO',
                  name: 'Potato',
                  nameBn: 'আলু',
                  unit: 'kg',
                  unitBn: 'কেজি',
                },
                quantity: 2000,
                site: { name: 'Bogura Central', district: 'Bogura' },
                status: 'issued',
                expiresOn: '2027-02-01',
                expired: false,
                issuedAt: '2026-10-01T05:00:00.000Z',
                partOfLargerReceipt: false,
              },
            },
          }
        : undefined,
    );
    await renderPage(<VerifyReceiptPage id={ID} />, `/verify/receipt/${ID}`);
    expect(await screen.findByText('Valid Receipt')).toBeTruthy();
    expect(screen.getByText('Bogura Central, Bogura')).toBeTruthy();
    expect(screen.getByText('Potato, Bogura')).toBeTruthy();
    expect(screen.getByText('WR-3F9A2C1B')).toBeTruthy();
  });
});
