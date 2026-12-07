import type { CallHandler, ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { firstValueFrom, of } from 'rxjs';
import {
  PUBLIC_CACHE_ENTRIES,
  PublicCacheInterceptor,
} from './public-cache.interceptor';

describe('PublicCacheInterceptor', () => {
  let now = 1_000_000;
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });
  afterEach(() => jest.restoreAllMocks());

  const make = (seconds = 10) =>
    new PublicCacheInterceptor({
      get: () => seconds,
    } as unknown as ConfigService<never, true>);

  /** One call: the request's address and token, and what the route answers. */
  async function call(
    cache: PublicCacheInterceptor,
    url: string,
    answer: unknown,
    token?: string,
  ) {
    const headers: Record<string, string> = {};
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => ({
          originalUrl: url,
          headers: token ? { authorization: `Bearer ${token}` } : {},
        }),
        getResponse: () => ({
          setHeader: (k: string, v: string) => (headers[k] = v),
        }),
      }),
    } as unknown as ExecutionContext;
    const handle = jest.fn(() => of(answer));
    const body = await firstValueFrom(
      cache.intercept(ctx, { handle } as CallHandler),
    );
    return { body, headers, ran: handle.mock.calls.length > 0 };
  }

  it('reuses an answer to visitors for the set time, and says so to browsers', async () => {
    const cache = make();
    const first = await call(cache, '/api/markets', 'a');
    expect(first).toEqual({
      body: 'a',
      ran: true,
      headers: { Vary: 'Authorization', 'Cache-Control': 'public, max-age=10' },
    });
    now += 9_999;
    expect(await call(cache, '/api/markets', 'b')).toMatchObject({
      body: 'a',
      ran: false,
    });
    // Another address is its own answer.
    expect(await call(cache, '/api/markets?q=rice', 'c')).toMatchObject({
      body: 'c',
      ran: true,
    });
    now += 1;
    expect(await call(cache, '/api/markets', 'd')).toMatchObject({
      body: 'd',
      ran: true,
    });
  });

  it('always answers a signed-in caller afresh, and never keeps their answer', async () => {
    const cache = make();
    await call(cache, '/api/markets', 'public');
    const mine = await call(cache, '/api/markets', 'fresh', 't');
    expect(mine).toEqual({
      body: 'fresh',
      ran: true,
      headers: { Vary: 'Authorization' },
    });
    expect((await call(cache, '/api/markets', 'x')).body).toBe('public');
  });

  it('keeps nothing when the time is 0', async () => {
    const cache = make(0);
    const first = await call(cache, '/api/markets', 'a');
    expect(first.headers).toEqual({ Vary: 'Authorization' });
    expect((await call(cache, '/api/markets', 'b')).body).toBe('b');
  });

  it('forgets the oldest address once full', async () => {
    const cache = make();
    for (let i = 0; i < PUBLIC_CACHE_ENTRIES; i++)
      await call(cache, `/api/markets?page=${i}`, i);
    // Asked again: kept, and now the newest.
    expect((await call(cache, '/api/markets?page=0', 'x')).body).toBe(0);
    await call(cache, '/api/markets?q=new', 'new');
    // page=1 was the oldest and went; page=0 stayed.
    expect((await call(cache, '/api/markets?page=1', 'again')).ran).toBe(true);
    expect((await call(cache, '/api/markets?page=0', 'y')).ran).toBe(false);
  });
});
