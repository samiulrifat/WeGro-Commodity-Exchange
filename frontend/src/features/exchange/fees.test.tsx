// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { FeeSlabDto } from '@/api/generated/orders';
import { fakeServer, renderPage, signedInAs } from '@/test/render';
import { feeFor } from './exchange-utils';
import { FeesPage } from './fees-page';

afterEach(cleanup);

/** The order book's slabs as deployed. */
const SLABS: FeeSlabDto[] = [
  { upTo: '5000.00', fee: '20.00' },
  { upTo: '25000.00', fee: '75.00' },
  { upTo: '100000.00', fee: '250.00' },
  { upTo: '500000.00', fee: '750.00' },
  { upTo: null, fee: '1500.00' },
];

const PATH = '/api/trading-fees';

describe('the fee for a trade', () => {
  it('picks the slab exactly at its limit, in poisha', () => {
    expect(feeFor('5000.00', SLABS)).toBe('20.00');
    expect(feeFor('5000.01', SLABS)).toBe('75.00');
    expect(feeFor('500000.00', SLABS)).toBe('750.00');
    expect(feeFor('500000.01', SLABS)).toBe('1500.00');
    // No slabs at all: nothing to pay.
    expect(feeFor('100.00', [])).toBe('0.00');
  });
});

describe('trading fees', () => {
  it('shows everyone the table and lets only the super admin edit it', async () => {
    await signedInAs('buyer');
    fakeServer(({ url }) =>
      url.pathname === PATH ? { body: { data: { slabs: SLABS } } } : undefined,
    );
    await renderPage(<FeesPage />, '/exchange/fees');
    expect(await screen.findByText('Up to ৳ 5,000')).toBeTruthy();
    expect(screen.getByText('৳ 5,000.01 to ৳ 25,000')).toBeTruthy();
    expect(screen.getByText('Above ৳ 500,000')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Edit Fees/ })).toBeNull();
    cleanup();

    await signedInAs('super_admin');
    const sent = fakeServer(({ method, url }) =>
      url.pathname === PATH || method === 'PUT'
        ? { body: { data: { slabs: SLABS } } }
        : undefined,
    );
    await renderPage(<FeesPage />, '/exchange/fees');
    await userEvent.click(
      await screen.findByRole('button', { name: /Edit Fees/ }),
    );
    const caps = screen.getAllByLabelText('Trade Total Up To');
    await userEvent.clear(caps[1]!);
    await userEvent.type(caps[1]!, '4000');
    await userEvent.click(screen.getByRole('button', { name: 'Save Fees' }));
    expect(screen.getByText(/Each upper limit must be more/)).toBeTruthy();
    await userEvent.clear(caps[1]!);
    await userEvent.type(caps[1]!, '30000');
    await userEvent.click(screen.getByRole('button', { name: 'Save Fees' }));
    await waitFor(() =>
      expect(
        sent.find((s) => s.method === 'PUT' && s.url.pathname === PATH)?.body,
      ).toEqual({
        slabs: [
          { upTo: '5000', fee: '20' },
          { upTo: '30000', fee: '75' },
          { upTo: '100000', fee: '250' },
          { upTo: '500000', fee: '750' },
          { upTo: null, fee: '1500' },
        ],
      }),
    );
    // Saved: back to the table.
    expect(await screen.findByText('Up to ৳ 5,000')).toBeTruthy();
  });

  it('works out the fee for a trade total', async () => {
    await signedInAs('seller');
    fakeServer(() => ({ body: { data: { slabs: SLABS } } }));
    await renderPage(<FeesPage />, '/exchange/fees');
    expect(
      await screen.findByText('Enter a trade total in taka.'),
    ).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Trade Total'), '15000');
    expect(screen.getByText('Fee per side: ৳ 75')).toBeTruthy();
  });

  it('adds a slab before the last and removes one, shows a refusal, and leaves editing', async () => {
    await signedInAs('super_admin');
    let refuse = true;
    const sent = fakeServer(({ method }) =>
      method === 'PUT'
        ? refuse
          ? {
              status: 422,
              body: {
                statusCode: 422,
                code: 'FEE_SLABS_INVALID',
                message: 'Rising limits only',
              },
            }
          : { body: { data: { slabs: SLABS } } }
        : { body: { data: { slabs: SLABS.slice(-2) } } },
    );
    await renderPage(<FeesPage />, '/exchange/fees');
    await userEvent.click(
      await screen.findByRole('button', { name: /Edit Fees/ }),
    );
    await userEvent.click(screen.getByRole('button', { name: /Add Slab/ }));
    const caps = screen.getAllByLabelText('Trade Total Up To');
    const fees = screen.getAllByLabelText('Fee Per Side');
    await userEvent.type(caps[1]!, '900000');
    await userEvent.type(fees[1]!, '1000');
    await userEvent.click(screen.getByRole('button', { name: 'Save Fees' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    refuse = false;
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Remove Slab' })[1]!,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save Fees' }));
    await waitFor(() =>
      expect(sent.filter((s) => s.method === 'PUT').at(-1)!.body).toEqual({
        slabs: [
          { upTo: '500000', fee: '750' },
          { upTo: null, fee: '1500' },
        ],
      }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Edit Fees/ }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: 'Save Fees' })).toBeNull();
  });

  it('says what went wrong, and tries again', async () => {
    await signedInAs('buyer');
    let calls = 0;
    fakeServer(() =>
      ++calls > 1
        ? { body: { data: { slabs: SLABS } } }
        : { status: 500, body: { statusCode: 500, code: 'X', message: 'x' } },
    );
    await renderPage(<FeesPage />, '/exchange/fees');
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByText('Up to ৳ 5,000')).toBeTruthy();
  });
});
