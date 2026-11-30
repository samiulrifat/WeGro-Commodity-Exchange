import { afterEach, describe, expect, it, vi } from 'vitest';
import { marketplaceApi } from '@/api/generated/marketplace';
import type { TradeListListingsApiResponse } from '@/api/generated/marketplace';
import { sessionStarted } from '@/store/session-slice';
import { store } from '@/store/store';

/**
 * A generated endpoint driven through the real store: the request it makes
 * (method, path, query) and the response it hands back unchanged.
 */
describe('generated endpoints', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('call the documented route with the query, and return { data, meta } as sent', async () => {
    const page: TradeListListingsApiResponse = {
      data: [],
      meta: { page: 2, limit: 10, total: 11, totalPages: 2 },
    };
    const seen: Request[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Request) => {
        seen.push(input);
        return new Response(JSON.stringify(page), {
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );
    store.dispatch(
      sessionStarted({
        accessToken: 't',
        tokenType: 'Bearer',
        expiresIn: 900,
        mustChangePassword: false,
        user: { id: 'u', role: 'buyer', status: 'verified', language: null },
      }),
    );
    const result = await store.dispatch(
      marketplaceApi.endpoints.tradeListListings.initiate({
        page: 2,
        limit: 10,
        produceCode: 'MAIZE',
      }),
    );
    expect(result.data).toEqual(page);
    const req = seen[0]!;
    const url = new URL(req.url, 'http://localhost');
    expect(req.method).toBe('GET');
    expect(url.pathname).toBe('/api/listings');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: '2',
      limit: '10',
      produceCode: 'MAIZE',
    });
    expect(req.headers.get('Authorization')).toBe('Bearer t');
  });
});
