// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ParticipantDetailDto } from '@/api/generated/participants';
import { fakeServer, renderPage, signedInAs } from '@/test/render';
import { PersonActions } from './person-actions';
import { PersonStatus } from './person-status';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const staffer = (over: Partial<ParticipantDetailDto> = {}) =>
  ({
    id: '11111111-1111-4111-8111-111111111111',
    role: 'admin',
    status: 'verified',
    chainState: 'confirmed',
    fullName: 'Imran Hossain',
    phone: '01712345678',
    district: 'BOGURA',
    idCheckOutcome: 'passed',
    accessRevoked: false,
    revocation: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    masked: false,
    account: '0x1',
    nid: null,
    dateOfBirth: null,
    address: null,
    statusReason: null,
    statusChangedAt: null,
    registeredById: null,
    registeredBy: null,
    selfRegistered: false,
    email: null,
    registrationTx: null,
    idCheck: null,
    ...over,
  }) as ParticipantDetailDto;

describe('revoking access', () => {
  it('asks why and shows open work, then revokes', async () => {
    await signedInAs('super_admin');
    const sent = fakeServer(({ method, url }) => {
      if (url.pathname.endsWith('/open-work')) {
        return {
          body: {
            data: {
              items: [
                { kind: 'bank_details_entered', count: 2 },
                { kind: 'receipts_held', count: 1 },
              ],
            },
          },
        };
      }
      if (method === 'POST' && url.pathname.endsWith('/revoke')) {
        return {
          body: { data: staffer({ status: 'rejected', accessRevoked: true }) },
        };
      }
      return undefined;
    });
    await renderPage(<PersonActions person={staffer()} />, '/people/x');
    // A verified person is not rejected: their access is revoked.
    expect(screen.queryByRole('button', { name: /^Reject/ })).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: /Revoke Access/ }),
    );

    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText(
        '2 payees’ bank details they entered, waiting for verification',
      ),
    ).toBeTruthy();
    expect(
      within(dialog).getByText('1 receipt still in store, unsold'),
    ).toBeTruthy();
    // Staff reasons only.
    expect(
      within(dialog).getByRole('radio', { name: 'Resigned' }),
    ).toBeTruthy();
    expect(
      within(dialog).queryByRole('radio', { name: 'Left the Platform' }),
    ).toBeNull();

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Revoke Access' }),
    );
    expect(within(dialog).getByText('Choose one.')).toBeTruthy();
    expect(sent.some((s) => s.method === 'POST')).toBe(false);

    await userEvent.click(within(dialog).getByRole('radio', { name: 'Other' }));
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Revoke Access' }),
    );
    expect(
      within(dialog).getByText('Write why the access is revoked.'),
    ).toBeTruthy();
    await userEvent.type(
      within(dialog).getByLabelText('Note'),
      'Moved to head office',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Revoke Access' }),
    );
    await waitFor(() =>
      expect(sent.find((s) => s.method === 'POST')?.body).toEqual({
        reason: 'other',
        note: 'Moved to head office',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says when nothing is open, keeps the dialog with the reason when refused, and closes on Escape', async () => {
    await signedInAs('admin');
    const sent = fakeServer(({ method, url }) => {
      if (url.pathname.endsWith('/open-work'))
        return { body: { data: { items: [] } } };
      if (method === 'POST')
        return {
          status: 409,
          body: {
            statusCode: 409,
            code: 'PARTICIPANT_NOT_VERIFIED',
            message: 'Not verified',
          },
        };
      return undefined;
    });
    await renderPage(
      <PersonActions
        person={staffer({ role: 'seller', fullName: 'Rahima Begum' })}
      />,
      '/people/x',
    );
    await userEvent.click(
      screen.getByRole('button', { name: /Revoke Access/ }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Nothing open.')).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('radio', { name: 'Left the Platform' }),
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Revoke Access' }),
    );
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(sent.find((s) => s.method === 'POST')?.body).toEqual({
      reason: 'left_platform',
    });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says why open work could not be loaded', async () => {
    await signedInAs('super_admin');
    fakeServer(({ url }) =>
      url.pathname.endsWith('/open-work')
        ? { status: 500, body: { statusCode: 500, code: 'X', message: 'x' } }
        : undefined,
    );
    await renderPage(<PersonActions person={staffer()} />, '/people/x');
    await userEvent.click(
      screen.getByRole('button', { name: /Revoke Access/ }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
  });

  it('offers restoring revoked access, and says it is revoked', async () => {
    await signedInAs('admin');
    fakeServer(() => undefined);
    const revoked = staffer({
      role: 'seller',
      status: 'rejected',
      accessRevoked: true,
    });
    await renderPage(
      <>
        <PersonStatus person={revoked} />
        <PersonActions person={revoked} />
      </>,
      '/people/x',
    );
    expect(screen.getByText('Access Revoked')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Restore Access/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Revoke Access/ })).toBeNull();
  });
});
