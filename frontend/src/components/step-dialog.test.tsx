// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseListSearch, tabOf } from '@/lib/list-search';
import { renderPage, signedInAs } from '@/test/render';
import { PillTabs, StepDialog } from './step-dialog';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a step dialog', () => {
  it('checks the amount, reference and reason first, then sends them', async () => {
    const { toast } = await import('sonner');
    const ok = vi.spyOn(toast, 'success').mockImplementation(() => 1);
    const onSubmit = vi.fn(() => Promise.resolve());
    const onClose = vi.fn();
    await signedInAs('accounts');
    await renderPage(
      <StepDialog
        title="Pay It"
        text="Say how much"
        fields={['amount', 'reference', 'reason']}
        maxAmount="100"
        confirm="Send"
        done="Sent"
        onSubmit={onSubmit}
        onClose={onClose}
      />,
      '/',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(
      screen.getByText('Enter an amount above zero, and no more than allowed.'),
    ).toBeTruthy();
    expect(screen.getByText('Enter the reference.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText('Amount'), '200');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByLabelText('Amount'));
    await userEvent.type(screen.getByLabelText('Amount'), '50');
    await userEvent.type(screen.getByLabelText('Bank Reference'), ' REF-1 ');
    await userEvent.type(screen.getByLabelText('Reason'), ' Paid late ');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        amount: '50',
        reference: 'REF-1',
        reason: 'Paid late',
      }),
    );
    expect(ok).toHaveBeenCalledWith('Sent');
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the refusal, and closes on Cancel', async () => {
    const onClose = vi.fn();
    await signedInAs('accounts');
    await renderPage(
      <StepDialog
        title="Refuse It"
        text="Are you sure?"
        confirm="Refuse"
        destructive
        done="Refused"
        onSubmit={() =>
          Promise.reject({
            status: 409,
            data: { statusCode: 409, code: 'FORBIDDEN', message: 'no' },
          })
        }
        onClose={onClose}
      />,
      '/',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Refuse' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    // Escape closes it too.
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('pill tabs', () => {
  it('marks the current one and says which was picked', async () => {
    const onPick = vi.fn();
    await signedInAs('accounts');
    await renderPage(
      <PillTabs
        tabs={['open', 'closed'] as const}
        current="open"
        label="Orders"
        word={(x) => x.toUpperCase()}
        onPick={onPick}
      />,
      '/',
    );
    expect(
      screen.getByRole('tab', { name: 'OPEN' }).getAttribute('aria-selected'),
    ).toBe('true');
    await userEvent.click(screen.getByRole('tab', { name: 'CLOSED' }));
    expect(onPick).toHaveBeenCalledWith('closed');
  });
});

describe("a list's place in the address", () => {
  it('keeps a real page, a trimmed search and a plain tab, and drops the rest', () => {
    expect(parseListSearch({ page: '3', q: '  maize ', tab: 'open' })).toEqual({
      page: 3,
      q: 'maize',
      tab: 'open',
    });
    expect(parseListSearch({ page: '1', q: '   ', tab: 'Bad Tab!' })).toEqual(
      {},
    );
    expect(parseListSearch({ page: 'x', q: 5, tab: 7 })).toEqual({});
    expect(tabOf(['a', 'b'] as const, 'b')).toBe('b');
    expect(tabOf(['a', 'b'] as const, 'z')).toBe('a');
  });
});
