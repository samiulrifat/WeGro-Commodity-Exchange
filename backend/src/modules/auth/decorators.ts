import {
  applyDecorators,
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
  UseInterceptors,
} from '@nestjs/common';
import { PublicCacheInterceptor } from '../../common/interceptors/public-cache.interceptor';
import type { Request } from 'express';
import type { Role } from '../users/roles';
import type { AuthUser } from './auth-user';

export const IS_PUBLIC = 'auth:public';
export const ROLES = 'auth:roles';
export const ALLOW_PENDING_PASSWORD = 'auth:allowPendingPassword';
export const AUTH_THROTTLE = 'auth:throttle';
export const AUDIT_ACTION = 'auth:auditAction';
export const PUBLIC_PRICES = 'prices:public';

/** Open to anyone. Every other route needs a valid access token. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/**
 * Only these roles, and only once verified on the ledger (the super admin is
 * always allowed in when listed). The contracts check the same rule again.
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

/**
 * A write an auditor may make because it changes no records (starting a
 * verification sweep). Auditors are refused every other write.
 */
export const AuditAction = () => SetMetadata(AUDIT_ACTION, true);

/** Reachable with a temporary password, before it has been changed. */
export const AllowPendingPassword = () =>
  SetMetadata(ALLOW_PENDING_PASSWORD, true);

/** Counted against the stricter sign-in rate limit (AUTH_THROTTLE_LIMIT per minute). */
export const AuthThrottle = () => SetMetadata(AUTH_THROTTLE, true);

/**
 * A public price route: open to anyone, counted against its own limit
 * (PUBLIC_THROTTLE_LIMIT per minute), and its answers to callers who are not
 * signed in reused for a few seconds (PublicCacheInterceptor).
 */
export const PublicPrices = () =>
  applyDecorators(
    Public(),
    SetMetadata(PUBLIC_PRICES, true),
    UseInterceptors(PublicCacheInterceptor),
  );

/** The signed-in user, as loaded for this request. */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser =>
    ctx.switchToHttp().getRequest<Request & { user: AuthUser }>().user,
);
