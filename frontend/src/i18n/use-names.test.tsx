// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it } from 'vitest';
import { store } from '@/store/store';
import { signedInAs } from '@/test/render';
import { useDistrictName } from './use-names';

afterEach(cleanup);

const wrapper = ({ children }: { children: ReactNode }) => (
  <Provider store={store}>{children}</Provider>
);

describe('district names', () => {
  it('words a district by its code or English name, keeping names it does not know', async () => {
    await signedInAs('buyer');
    const { result } = renderHook(() => useDistrictName(), { wrapper });
    const name = result.current;
    expect(name({ code: 'BOGURA', name: 'Bogura' })).toBe('Bogura');
    expect(name('bogura')).toBe('Bogura');
    // The bank list's own spelling is not a district code: kept as given.
    expect(name('BOGRA')).toBe('BOGRA');
    expect(name({ code: 'NOWHERE', name: 'Nowhere' })).toBe('Nowhere');
    expect(name(null)).toBe('');
    expect(name(undefined)).toBe('');
  });
});
