// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DealProofDto } from '@/api/generated/marketplace';
import { fakeServer, renderPage, signedInAs } from '@/test/render';
import { PayTo } from './payment-parts';
import { ProofDialog } from './proof-dialog';
import { ProofFileLink } from './proof-file-link';
import { RefundDialog } from './refund-dialog';
import { ReviewCard } from './review-card';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A refusal as the server sends it. */
const refused = {
  status: 409,
  body: { statusCode: 409, code: 'X', message: 'Refused' },
};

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
    await renderPage(<PayTo amount="5000.00" />, '/marketplace');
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
  });

  it('says when there are none', async () => {
    await signedInAs('buyer');
    fakeServer(({ url }) =>
      url.pathname === '/api/payment-accounts'
        ? { body: { data: [] } }
        : undefined,
    );
    await renderPage(<PayTo amount="5000.00" />, '/marketplace');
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
        remaining="5000.00"
        onSubmit={() => Promise.resolve()}
        onClose={onClose}
      />,
      '/marketplace',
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

describe('recording a refund', () => {
  it('asks for the reference, keeps the dialog when refused, and closes on Escape', async () => {
    await signedInAs('accounts');
    fakeServer(() => undefined);
    const onClose = vi.fn();
    const onRecord = vi.fn(() => Promise.reject(refused));
    await renderPage(
      <RefundDialog
        amount="5000.00"
        name="Nadia Foods"
        onClose={onClose}
        onRecord={onRecord}
      />,
      '/marketplace/payments',
    );
    const dialog = await screen.findByRole('dialog');
    const record = within(dialog).getByRole('button', { name: /Record/ });
    await userEvent.click(record);
    expect(onRecord).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByRole('textbox'), 'REF-9');
    await userEvent.click(record);
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(onRecord).toHaveBeenCalledWith('REF-9');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe('reviewing a proof', () => {
  const proof = {
    id: 'p1',
    amount: '5000.00',
    status: 'pending',
    method: 'bank_deposit',
    bankName: 'SONALI BANK LTD.',
    branchName: 'BOGRA BAZAR',
    districtName: 'BOGRA',
    routingNumber: '200100405',
    transferredOn: '2026-10-20',
    reference: 'DEP-1',
    note: null,
    files: [],
    submittedAt: '2026-10-20T08:00:00Z',
    decided: { by: null, at: null },
    verifiedReference: null,
    rejectionReason: null,
  } as unknown as DealProofDto;

  it('keeps each dialog when the server refuses, and closes them on Escape', async () => {
    await signedInAs('accounts');
    fakeServer(() => undefined);
    const onAccept = vi.fn(() => Promise.reject(refused));
    const onReject = vi.fn(() => Promise.reject(refused));
    await renderPage(
      <ReviewCard
        proof={proof}
        total="5020.00"
        heading={<span>Deal #4</span>}
        text={{ accept: 'Accept it', reject: 'Reject it', rejected: 'Done' }}
        onAccept={onAccept}
        onReject={onReject}
      />,
      '/marketplace/payments',
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Accept/ }),
    );
    let dialog = screen.getByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Accept/ }),
    );
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(onAccept).toHaveBeenCalledWith('DEP-1');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await userEvent.click(screen.getByRole('button', { name: /Reject/ }));
    dialog = screen.getByRole('dialog');
    await userEvent.type(
      within(dialog).getByRole('textbox'),
      'Not on the statement',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Reject/ }),
    );
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('a proof file link', () => {
  const file = {
    id: 'f1',
    url: '/api/deal-proofs/files/f1',
    mimeType: 'application/pdf',
    size: 3,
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

  it('says why when the server refuses a file no longer as sent', async () => {
    const { toast } = await import('sonner');
    const failed = vi.spyOn(toast, 'error').mockImplementation(() => 1);
    await signedInAs('accounts');
    fakeServer(() => ({
      status: 409,
      body: {
        statusCode: 409,
        code: 'PROOF_FILE_ALTERED',
        message: 'The file no longer matches the one that was sent',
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
        'This file no longer matches the one that was sent, so it is not shown. The admins have been told.',
      ),
    );
    open.mockRestore();
    failed.mockRestore();
  });
});
