// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, renderPage, signedInAs } from '@/test/render';
import { PayTo } from './payment-parts';
import { ProofDialog } from './proof-dialog';
import { ProofFileLink } from './proof-file-link';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WeGro’s accounts to pay into', () => {
  it('copies each detail, saying so, or that it could not', async () => {
    const { toast } = await import('sonner');
    const ok = vi.spyOn(toast, 'success').mockImplementation(() => 1);
    const failed = vi.spyOn(toast, 'error').mockImplementation(() => 1);
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    await signedInAs('buyer');
    fakeServer(({ url }) =>
      url.pathname === '/api/payment-accounts'
        ? {
            body: {
              data: [
                {
                  id: 'a1',
                  bankName: 'SONALI BANK LTD.',
                  branchName: 'BOGRA BAZAR',
                  districtName: 'BOGRA',
                  routingNumber: '200100405',
                  accountName: 'WeGro Collections',
                  accountNumber: '0123456789',
                  sortOrder: 1,
                  active: true,
                },
              ],
            },
          }
        : undefined,
    );
    const onPaid = vi.fn();
    await renderPage(<PayTo onPaid={onPaid} />, '/payments');
    const copy = (await screen.findAllByRole('button', { name: /^Copy / }))[0]!;
    await userEvent.click(copy);
    await waitFor(() => expect(ok).toHaveBeenCalled());
    expect(writeText).toHaveBeenCalledWith('SONALI BANK LTD.');
    writeText.mockRejectedValueOnce(new Error('denied'));
    await userEvent.click(copy);
    await waitFor(() =>
      expect(failed).toHaveBeenCalledWith(
        'Could not copy. Select the text instead.',
      ),
    );
    await userEvent.click(
      screen.getByRole('button', { name: /I Paid Into This Account/ }),
    );
    expect(onPaid).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }));
  });

  it('says when there are none', async () => {
    await signedInAs('buyer');
    fakeServer(({ url }) =>
      url.pathname === '/api/payment-accounts'
        ? { body: { data: [] } }
        : undefined,
    );
    await renderPage(<PayTo onPaid={() => undefined} />, '/payments');
    expect(
      await screen.findByText(/has not listed a payment account/),
    ).toBeTruthy();
  });
});

describe('the proof dialog', () => {
  it('refuses a file it cannot take, lets one be removed, and closes on Escape', async () => {
    const { toast } = await import('sonner');
    const failed = vi.spyOn(toast, 'error').mockImplementation(() => 1);
    await signedInAs('buyer');
    fakeServer(() => undefined);
    const onClose = vi.fn();
    await renderPage(
      <ProofDialog
        text="Accounts checks it."
        onSubmit={() => Promise.resolve()}
        onClose={onClose}
      />,
      '/payments',
    );
    const dialog = await screen.findByRole('dialog');
    const pick = within(dialog).getByLabelText('Payment Proof');
    await userEvent.upload(
      pick,
      new File(['x'], 'notes.txt', { type: 'text/plain' }),
      { applyAccept: false },
    );
    expect(failed).toHaveBeenCalled();
    await userEvent.upload(
      pick,
      new File(['%PDF-1.4'], 'slip.pdf', { type: 'application/pdf' }),
    );
    expect(within(dialog).getByText('slip.pdf')).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: /slip\.pdf/ }),
    );
    expect(within(dialog).queryByText('slip.pdf')).toBeNull();
    const date = within(dialog).getByLabelText(
      'Transfer Date',
    ) as HTMLInputElement;
    await userEvent.clear(date);
    await userEvent.type(date, '2026-10-20');
    expect(date.value).toBe('2026-10-20');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe('sending a proof', () => {
  const bankList = () =>
    fakeServer(({ url }) => {
      if (url.pathname === '/api/bank-list/banks')
        return { body: { data: [{ code: 200, name: 'SONALI BANK LTD.' }] } };
      if (url.pathname === '/api/bank-list/banks/200/districts')
        return { body: { data: [{ code: 610, name: 'BOGRA' }] } };
      if (url.pathname === '/api/bank-list/banks/200/districts/610/branches')
        return {
          body: { data: [{ routingNumber: '200100405', name: 'BOGRA BAZAR' }] },
        };
      return undefined;
    });

  it('asks a deposit’s bank, then district, then branch, and sends the routing number', async () => {
    await signedInAs('buyer');
    bankList();
    const onSubmit = vi.fn(() => Promise.resolve());
    const onClose = vi.fn();
    await renderPage(
      <ProofDialog
        text="Accounts checks it."
        onSubmit={onSubmit}
        onClose={onClose}
      />,
      '/payments',
    );
    const dialog = await screen.findByRole('dialog');
    const send = within(dialog).getByRole('button', {
      name: /Submit for Review/,
    });
    await userEvent.click(send);
    expect(within(dialog).getByText('Choose the bank.')).toBeTruthy();
    expect(within(dialog).getByText('Attach at least one file.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    const choose = async (label: string, typed: string, option: string) => {
      const box = within(dialog).getByLabelText(label, { selector: 'input' });
      await waitFor(() => expect(box.hasAttribute('disabled')).toBe(false));
      await userEvent.type(box, typed);
      await userEvent.click(
        await screen.findByRole('option', { name: option }),
      );
    };
    await choose('Bank Name', 'sona', 'SONALI BANK LTD.');
    await choose('District', 'bog', 'BOGRA');
    await choose('Branch', 'bazar', 'BOGRA BAZAR');
    expect(
      within(dialog).getByLabelText<HTMLInputElement>('Routing Number').value,
    ).toBe('200100405');
    await userEvent.type(
      within(dialog).getByLabelText('Amount Transferred'),
      '5000',
    );
    await userEvent.upload(
      within(dialog).getByLabelText('Payment Proof'),
      new File(['%PDF-1.4'], 'slip.pdf', { type: 'application/pdf' }),
    );
    await userEvent.click(send);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: '5000',
        method: 'bank_deposit',
        routingNumber: '200100405',
      }),
    );
  });

  it('sends cash with its reference and note, and keeps the form open with the reason when refused', async () => {
    await signedInAs('buyer');
    fakeServer(() => undefined);
    const onSubmit = vi.fn(() =>
      Promise.reject({
        status: 422,
        data: {
          statusCode: 422,
          code: 'PROOF_AMOUNT_INVALID',
          message: 'The amount must be above zero',
        },
      }),
    );
    const onClose = vi.fn();
    await renderPage(
      <ProofDialog
        text="Accounts checks it."
        onSubmit={onSubmit}
        onClose={onClose}
      />,
      '/payments',
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cash' }));
    await userEvent.type(
      within(dialog).getByLabelText('Amount Transferred'),
      '250',
    );
    await userEvent.type(
      within(dialog).getByLabelText('Transaction or Cheque Number'),
      'CASH-1',
    );
    await userEvent.type(within(dialog).getByLabelText('Note'), 'Counter');
    await userEvent.upload(
      within(dialog).getByLabelText('Payment Proof'),
      new File(['%PDF-1.4'], 'slip.pdf', { type: 'application/pdf' }),
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Submit for Review/ }),
    );
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    const body = (onSubmit.mock.calls[0] as unknown[])[0];
    expect(body).toMatchObject({
      amount: '250',
      method: 'cash',
      reference: 'CASH-1',
      note: 'Counter',
    });
    expect(body).not.toHaveProperty('routingNumber');
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('a proof file link', () => {
  const file = {
    id: 'f1',
    url: '/api/payments/files/f1',
    mimeType: 'application/pdf',
    sizeBytes: 3,
  };

  it('opens the file in the tab it opened first, or here when pop-ups are blocked', async () => {
    const revoke = vi.fn();
    await signedInAs('accounts');
    fakeServer(() => ({ body: {} }));
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: vi.fn(() => 'blob:f1'),
        revokeObjectURL: revoke,
      }),
    );
    const tab = { location: { href: '' }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as never);
    await renderPage(
      <ProofFileLink file={file as never} index={0}>
        Statement
      </ProofFileLink>,
      '/payments',
    );
    const later = vi.spyOn(globalThis, 'setTimeout');
    await userEvent.click(screen.getByRole('button', { name: 'Statement' }));
    await vi.waitFor(() => expect(tab.location.href).toBe('blob:f1'));
    // The file's address is let go a minute later.
    const release = later.mock.calls.find(([, ms]) => ms === 60_000)!;
    (release[0] as () => void)();
    expect(revoke).toHaveBeenCalledWith('blob:f1');
    later.mockRestore();

    open.mockReturnValue(null);
    const assign = vi.fn();
    const { origin, href } = window.location;
    vi.stubGlobal('location', { assign, origin, href });
    await userEvent.click(screen.getByRole('button', { name: 'Statement' }));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('blob:f1'));
    open.mockRestore();
  });

  it('closes the tab and says so when the file cannot be fetched', async () => {
    const { toast } = await import('sonner');
    const failed = vi.spyOn(toast, 'error').mockImplementation(() => 1);
    await signedInAs('accounts');
    fakeServer(() => ({ status: 404, body: { code: 'NOT_FOUND' } }));
    const tab = { location: { href: '' }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as never);
    await renderPage(
      <ProofFileLink file={file as never} index={0}>
        Statement
      </ProofFileLink>,
      '/payments',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Statement' }));
    await vi.waitFor(() =>
      expect(failed).toHaveBeenCalledWith('The file could not be opened.'),
    );
    expect(tab.close).toHaveBeenCalled();
    open.mockRestore();
    failed.mockRestore();
  });

  it('says only that it failed when the answer is not the server’s (a proxy’s page)', async () => {
    const { toast } = await import('sonner');
    const failed = vi.spyOn(toast, 'error').mockImplementation(() => 1);
    await signedInAs('accounts');
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        new Response('<html>Bad Gateway</html>', { status: 502 }),
      ),
    );
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await renderPage(
      <ProofFileLink file={file as never} index={0}>
        Statement
      </ProofFileLink>,
      '/payments',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Statement' }));
    await vi.waitFor(() =>
      expect(failed).toHaveBeenCalledWith('The file could not be opened.'),
    );
    open.mockRestore();
    failed.mockRestore();
  });

  it('says why when the server refuses the file', async () => {
    const { toast } = await import('sonner');
    const failed = vi.spyOn(toast, 'error').mockImplementation(() => 1);
    await signedInAs('accounts');
    fakeServer(() => ({
      status: 409,
      body: {
        statusCode: 409,
        code: 'FORBIDDEN',
        message: 'Not allowed',
      },
    }));
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await renderPage(
      <ProofFileLink file={file as never} index={0}>
        Statement
      </ProofFileLink>,
      '/payments',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Statement' }));
    await vi.waitFor(() =>
      expect(failed).toHaveBeenCalledWith(
        'You don’t have permission to do this.',
      ),
    );
    open.mockRestore();
    failed.mockRestore();
  });
});
