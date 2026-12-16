// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_app/dashboard/index';
import { sessionEnded } from '@/store/session-slice';
import { store } from '@/store/store';
import { signedInAs } from '@/test/render';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const load = () =>
  (Route.options.loader as (a: unknown) => void)({ context: { store } });

describe('the home page’s loader', () => {
  it('asks for nothing before anyone is signed in', () => {
    store.dispatch(sessionEnded('signedOut'));
    const dispatch = vi.spyOn(store, 'dispatch');
    load();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('asks for nothing for a lender’s staff, whose page asks for their bank', async () => {
    await signedInAs('lender');
    const dispatch = vi.spyOn(store, 'dispatch');
    load();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('asks for the office’s figures or the person’s own, by role', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => undefined)),
    );
    for (const [role, endpoint] of [
      ['admin', 'dashboardGet'],
      ['buyer', 'dashboardMine'],
    ] as const) {
      await signedInAs(role);
      const dispatch = vi.spyOn(store, 'dispatch');
      load();
      expect(dispatch).toHaveBeenCalledTimes(1);
      const pending = Object.values(store.getState().api.queries).map(
        (q) => q?.endpointName,
      );
      expect(pending).toContain(endpoint);
      dispatch.mockRestore();
    }
  });
});
