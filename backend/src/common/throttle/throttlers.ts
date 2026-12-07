import type { ConfigService } from '@nestjs/config';
import type { ThrottlerOptions } from '@nestjs/throttler';
import type { EnvironmentVariables } from '../../config/env.validation';
import { AUTH_THROTTLE, PUBLIC_PRICES } from '../../modules/auth/decorators';

const flagged =
  (key: string) =>
  (ctx: Parameters<NonNullable<ThrottlerOptions['skipIf']>>[0]) =>
    Reflect.getMetadata(key, ctx.getHandler()) !== true;

/**
 * Every route's budget per client address, and two tighter ones on top: the
 * sign-in routes (against password guessing) and the public price routes
 * (anyone may call them, signed in or not).
 */
export function throttlers(
  config: ConfigService<EnvironmentVariables, true>,
): ThrottlerOptions[] {
  return [
    {
      name: 'default',
      ttl: config.get('THROTTLE_TTL_SECONDS', { infer: true }) * 1000,
      limit: config.get('THROTTLE_LIMIT', { infer: true }),
    },
    {
      name: 'auth',
      ttl: 60_000,
      limit: config.get('AUTH_THROTTLE_LIMIT', { infer: true }),
      skipIf: flagged(AUTH_THROTTLE),
    },
    {
      name: 'public',
      ttl: 60_000,
      limit: config.get('PUBLIC_THROTTLE_LIMIT', { infer: true }),
      skipIf: flagged(PUBLIC_PRICES),
    },
  ];
}
