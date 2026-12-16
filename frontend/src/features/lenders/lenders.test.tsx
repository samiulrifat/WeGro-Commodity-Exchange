// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ParticipantDetailDto } from '@/api/generated/participants';
import type { Role } from '@/app/navigation';
import { applyLanguage } from '@/i18n';
import {
  fakeServer,
  type Reply,
  renderPage,
  signedInAs,
  type Sent,
} from '@/test/render';
import { LenderPage, LendersPage } from './lenders-page';
import { LenderDashboardPage, MyBankPage } from './my-bank';
import { StaffBankCard } from './staff-bank';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const WEGRO = {
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'wegro',
  bankCode: null,
  name: 'WeGro',
  nameBn: 'WeGro',
  active: true,
  onLedger: true,
  holdings: { receipts: 0, kg: 0 },
  staff: [],
};
const KRISHI = {
  id: 'bank-1',
  kind: 'bank',
  bankCode: 35,
  name: 'BANGLADESH KRISHI BANK',
  nameBn: 'বাংলাদেশ কৃষি ব্যাংক',
  active: true,
  onLedger: true,
  holdings: { receipts: 2, kg: 2000 },
  staff: [{ id: 'staff-1', fullName: 'Nasrin Akter' }],
};
const page = (items: unknown[]) => ({
  body: {
    data: items,
    meta: { page: 1, limit: 20, total: items.length, totalPages: 1 },
  },
});
const refused = (status: number, code: string) => ({
  status,
  body: { statusCode: status, code, message: code },
});

/** The lenders, the bank list, and `write` for changes. */
function server(
  over: {
    list?: () => Reply;
    one?: () => Reply;
    mine?: () => Reply;
    write?: (s: Sent) => Reply;
  } = {},
) {
  return fakeServer((s) => {
    if (s.method !== 'GET')
      return over.write?.(s) ?? { body: { data: KRISHI } };
    switch (s.url.pathname) {
      case '/api/lenders':
        return over.list?.() ?? page([WEGRO, KRISHI]);
      case '/api/lenders/bank-1':
        return over.one?.() ?? { body: { data: KRISHI } };
      case '/api/lenders/mine':
        return over.mine?.() ?? { body: { data: KRISHI } };
      case '/api/bank-list/banks':
        return {
          body: {
            data: [
              { code: 10, name: 'AGRANI BANK LTD.' },
              { code: 35, name: 'BANGLADESH KRISHI BANK' },
            ],
          },
        };
      case '/api/audit/verify/lender/bank-1':
        return {
          body: {
            data: {
              type: 'lender',
              id: 'bank-1',
              onLedger: true,
              matches: true,
              mismatches: [],
              checkedAt: '2026-12-16T06:00:00Z',
            },
          },
        };
      default:
        return undefined;
    }
  });
}

const choose = async (label: string, typed: string, option: string) => {
  const box = screen.getByLabelText(label, { selector: 'input' });
  await waitFor(() => expect(box.hasAttribute('disabled')).toBe(false));
  await userEvent.type(box, typed);
  await userEvent.click(await screen.findByRole('option', { name: option }));
};

async function list(role: Role = 'super_admin', over = {}, q?: string) {
  await signedInAs(role);
  const sent = server(over);
  const view = await renderPage(
    <LendersPage search={q ? { q } : {}} />,
    '/people/lenders',
  );
  return { sent, ...view };
}

describe('the lenders page', () => {
  it('lists WeGro first, then the banks with their staff and the crop they hold', async () => {
    const { router } = await list('admin');
    const krishi = (await screen.findByText('BANGLADESH KRISHI BANK')).closest(
      'article',
    )!;
    expect(within(krishi).getByText('বাংলাদেশ কৃষি ব্যাংক')).toBeTruthy();
    expect(within(krishi).getByText('2 receipts, 2,000 kg')).toBeTruthy();
    expect(within(krishi).getByText('1 person')).toBeTruthy();
    expect(
      within(krishi).getByRole('link', { name: 'Nasrin Akter' }),
    ).toBeTruthy();
    expect(within(krishi).getByText('Taking New Loans')).toBeTruthy();
    const wegro = screen.getByText('WeGro').closest('article')!;
    expect(within(wegro).getByText('Accounts acts for WeGro')).toBeTruthy();
    // The office reads; only the super admin changes.
    expect(screen.queryByRole('button', { name: /Add Bank/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Stop New Loans/ })).toBeNull();
    await userEvent.type(screen.getByRole('searchbox'), 'krishi');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(router.state.location.search).toEqual({ q: 'krishi' });
  });

  it('asks for matches by the words typed, and says when none match', async () => {
    const { sent } = await list('auditor', { list: () => page([]) }, 'agrani');
    expect(await screen.findByText('No lenders match.')).toBeTruthy();
    expect(
      sent
        .find((s) => s.url.pathname === '/api/lenders')!
        .url.searchParams.get('q'),
    ).toBe('agrani');
  });

  it('pages through many lenders, and tries again after an error', async () => {
    let calls = 0;
    const { router } = await list('admin', {
      list: () =>
        ++calls === 1
          ? refused(500, 'X')
          : {
              body: {
                data: [WEGRO],
                meta: { page: 1, limit: 20, total: 25, totalPages: 2 },
              },
            },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    await userEvent.click(await screen.findByRole('button', { name: /Next/ }));
    expect(router.state.location.search).toEqual({ page: 2 });
  });

  it('adds a bank from the bank list with its Bengali name, naming what is missing', async () => {
    const { sent } = await list();
    await userEvent.click(
      await screen.findByRole('button', { name: /Add Bank/ }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Add Bank' }),
    );
    expect(within(dialog).getByText('Choose the bank.')).toBeTruthy();
    expect(
      within(dialog).getByText('Write the bank’s name in Bengali.'),
    ).toBeTruthy();
    await choose('Bank', 'agra', 'AGRANI BANK LTD.');
    await userEvent.type(
      within(dialog).getByLabelText('Name in Bengali'),
      ' অগ্রণী ব্যাংক ',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Add Bank' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')).toMatchObject({
      url: expect.objectContaining({ pathname: '/api/lenders' }),
      body: { bankCode: 10, nameBn: 'অগ্রণী ব্যাংক' },
    });
  });

  it('keeps the form open with the reason when the bank is already a lender, and closes on Cancel', async () => {
    await list('super_admin', {
      write: () => refused(409, 'LENDER_BANK_TAKEN'),
    });
    await userEvent.click(
      await screen.findByRole('button', { name: /Add Bank/ }),
    );
    const dialog = await screen.findByRole('dialog');
    await choose('Bank', 'krishi', 'BANGLADESH KRISHI BANK');
    await userEvent.type(
      within(dialog).getByLabelText('Name in Bengali'),
      'কৃষি',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Add Bank' }),
    );
    expect(
      await within(dialog).findByText('This bank is already a lender.'),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('changes a bank’s Bengali name, refusing an empty one', async () => {
    const { sent } = await list();
    const krishi = (await screen.findByText('BANGLADESH KRISHI BANK')).closest(
      'article',
    )!;
    await userEvent.click(
      within(krishi).getByRole('button', { name: /Change Bengali Name/ }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(
        'The English name stays as the bank list has it: BANGLADESH KRISHI BANK.',
      ),
    ).toBeTruthy();
    const field = within(dialog).getByLabelText('Name in Bengali');
    await userEvent.clear(field);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(
      within(dialog).getByText('Write the bank’s name in Bengali.'),
    ).toBeTruthy();
    await userEvent.type(field, 'কৃষি ব্যাংক');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.find((s) => s.method === 'PATCH')).toMatchObject({
      url: expect.objectContaining({ pathname: '/api/lenders/bank-1' }),
      body: { nameBn: 'কৃষি ব্যাংক' },
    });
  });

  it('shows why a rename was refused, and closes on Cancel', async () => {
    await list('super_admin', {
      write: () => refused(422, 'LENDER_NOT_A_BANK'),
    });
    const krishi = (await screen.findByText('BANGLADESH KRISHI BANK')).closest(
      'article',
    )!;
    await userEvent.click(
      within(krishi).getByRole('button', { name: /Change Bengali Name/ }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(
      await within(dialog).findByText(
        'WeGro’s place as a lender is fixed: only partner banks change.',
      ),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stops new loans at a bank, and lets one take them again', async () => {
    const { sent } = await list('super_admin', {
      list: () =>
        page([
          WEGRO,
          KRISHI,
          {
            ...KRISHI,
            id: 'bank-2',
            bankCode: 10,
            name: 'AGRANI BANK LTD.',
            nameBn: 'অগ্রণী ব্যাংক',
            active: false,
            staff: [],
          },
        ]),
    });
    const krishi = (await screen.findByText('BANGLADESH KRISHI BANK')).closest(
      'article',
    )!;
    await userEvent.click(
      within(krishi).getByRole('button', { name: /Stop New Loans/ }),
    );
    let dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(
        'The bank takes no new loan applications. Its loans already made carry on.',
      ),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Stop New Loans/ }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const agrani = screen.getByText('AGRANI BANK LTD.').closest('article')!;
    expect(within(agrani).getByText('Not Taking New Loans')).toBeTruthy();
    expect(within(agrani).getByText('0 people')).toBeTruthy();
    await userEvent.click(
      within(agrani).getByRole('button', { name: /Take New Loans Again/ }),
    );
    dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: /Take New Loans Again/ }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      sent
        .filter((s) => s.method === 'POST')
        .map((s) => [s.url.pathname, s.body]),
    ).toEqual([
      ['/api/lenders/bank-1/active', { active: false }],
      ['/api/lenders/bank-2/active', { active: true }],
    ]);
  });

  it('closes the add and rename forms on Escape', async () => {
    await list();
    await userEvent.click(
      await screen.findByRole('button', { name: /Add Bank/ }),
    );
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(
      screen.getAllByRole('button', { name: /Change Bengali Name/ })[0]!,
    );
    await screen.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows the names in Bengali to those reading Bengali', async () => {
    await signedInAs('admin');
    await applyLanguage('bn');
    server();
    await renderPage(<LendersPage search={{}} />, '/people/lenders');
    const krishi = (await screen.findByText('বাংলাদেশ কৃষি ব্যাংক')).closest(
      'article',
    )!;
    expect(within(krishi).getByText('BANGLADESH KRISHI BANK')).toBeTruthy();
    expect(within(krishi).getByText('২টি রসিদ, ২,০০০ কেজি')).toBeTruthy();
  });
});

describe('a lender’s own page', () => {
  it('shows the lender to the office, with a check against the ledger', async () => {
    await signedInAs('auditor');
    server();
    await renderPage(<LenderPage id="bank-1" />, '/people/lenders/bank-1');
    expect(
      await screen.findByRole('heading', {
        name: 'BANGLADESH KRISHI BANK',
        level: 1,
      }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: /All Lenders/ })).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: /Check Against the Ledger/ }),
    );
    expect(await screen.findByText('Matches the Ledger')).toBeTruthy();
  });

  it('leaves out the ledger check for those who may not run it, and tries again after an error', async () => {
    await signedInAs('accounts');
    let calls = 0;
    server({
      one: () =>
        ++calls === 1 ? refused(500, 'X') : { body: { data: KRISHI } },
    });
    await renderPage(<LenderPage id="bank-1" />, '/people/lenders/bank-1');
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(
      await screen.findByRole('heading', {
        name: 'BANGLADESH KRISHI BANK',
        level: 1,
      }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /Check Against the Ledger/ }),
    ).toBeNull();
  });
});

describe('a lender’s staff', () => {
  it('see their bank on My Bank, its staff by name only', async () => {
    await signedInAs('lender');
    server();
    await renderPage(<MyBankPage />, '/bank');
    expect(
      await screen.findByRole('heading', { name: 'BANGLADESH KRISHI BANK' }),
    ).toBeTruthy();
    expect(screen.getByText('Nasrin Akter')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Nasrin Akter' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Stop New Loans/ })).toBeNull();
  });

  it('land on a dashboard naming their bank and what it holds', async () => {
    await signedInAs('lender');
    server();
    await renderPage(<LenderDashboardPage />, '/dashboard');
    expect(await screen.findByText('You work at')).toBeTruthy();
    expect(screen.getByText('BANGLADESH KRISHI BANK')).toBeTruthy();
    expect(screen.getByText('2 receipts, 2,000 kg')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open My Bank' })).toBeTruthy();
  });

  it('are told when they are not placed at a bank yet, or when it cannot be loaded', async () => {
    await signedInAs('lender');
    server({ mine: () => refused(404, 'LENDER_NOT_FOUND') });
    await renderPage(<MyBankPage />, '/bank');
    expect(
      await screen.findByText('You are not placed at a bank yet'),
    ).toBeTruthy();
    cleanup();
    await signedInAs('lender');
    let calls = 0;
    server({
      mine: () =>
        ++calls === 1 ? refused(500, 'X') : { body: { data: KRISHI } },
    });
    await renderPage(<LenderDashboardPage />, '/dashboard');
    await userEvent.click(
      await screen.findByRole('button', { name: /Try Again/ }),
    );
    expect(await screen.findByText('You work at')).toBeTruthy();
  });
});

describe('where a lender’s staff member works, on their page', () => {
  const person = (over: Partial<ParticipantDetailDto> = {}) =>
    ({
      id: 'staff-2',
      role: 'lender',
      fullName: 'Selim Hossain',
      chainState: 'confirmed',
      lender: null,
      ...over,
    }) as ParticipantDetailDto;

  it('names their bank once placed', async () => {
    await signedInAs('super_admin');
    server();
    await renderPage(
      <StaffBankCard
        person={person({
          lender: { id: 'bank-1', name: KRISHI.name, nameBn: KRISHI.nameBn },
        })}
      />,
      '/people/staff-2',
    );
    expect(screen.getByText('BANGLADESH KRISHI BANK')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Place/ })).toBeNull();
  });

  it('lets the super admin place one not placed yet, at a bank they choose', async () => {
    await signedInAs('super_admin');
    const sent = server();
    await renderPage(<StaffBankCard person={person()} />, '/people/staff-2');
    expect(screen.getByText('Not placed at a bank yet.')).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Place at This Bank' }),
    );
    expect(screen.getByText('Choose the bank they work for.')).toBeTruthy();
    await choose('Works At', 'krishi', 'BANGLADESH KRISHI BANK');
    await userEvent.click(
      screen.getByRole('button', { name: 'Place at This Bank' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(
        'This is for good: they will work for this bank alone.',
      ),
    ).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Place at This Bank' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.find((s) => s.method === 'POST')).toMatchObject({
      url: expect.objectContaining({ pathname: '/api/lenders/bank-1/staff' }),
      body: { staffId: 'staff-2' },
    });
  });

  it('offers no placing to others, nor before the ledger has them', async () => {
    await signedInAs('admin');
    server();
    await renderPage(<StaffBankCard person={person()} />, '/people/staff-2');
    expect(screen.queryByRole('button', { name: /Place/ })).toBeNull();
    cleanup();
    await signedInAs('super_admin');
    server();
    await renderPage(
      <StaffBankCard person={person({ chainState: 'submitted' })} />,
      '/people/staff-2',
    );
    expect(screen.queryByRole('button', { name: /Place/ })).toBeNull();
  });
});
