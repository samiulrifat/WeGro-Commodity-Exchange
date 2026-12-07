import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { type Observable, of, tap } from 'rxjs';
import type { EnvironmentVariables } from '../../config/env.validation';

/** Addresses (path and query) remembered at once; the least recently read go first. */
export const PUBLIC_CACHE_ENTRIES = 500;

/**
 * Reuses a public route's answer for PUBLIC_CACHE_SECONDS (0: never) for callers who
 * are not signed in, so a busy public page does not reach the database on
 * every request, and lets browsers keep it as long. Signed-in callers (the
 * app sends its token) always get a fresh answer: a trader who just placed
 * an order sees it on the book. Only successful answers are kept.
 */
@Injectable()
export class PublicCacheInterceptor implements NestInterceptor {
  private readonly answers = new Map<string, { at: number; body: unknown }>();
  private readonly seconds: number;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.seconds = config.get('PUBLIC_CACHE_SECONDS', { infer: true });
  }

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = ctx.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    res.setHeader('Vary', 'Authorization');
    if (req.headers.authorization || this.seconds === 0) return next.handle();
    res.setHeader('Cache-Control', `public, max-age=${this.seconds}`);
    const key = req.originalUrl;
    const now = Date.now();
    const kept = this.answers.get(key);
    if (kept && now - kept.at < this.seconds * 1000) {
      // Read again: the last to go when full.
      this.answers.delete(key);
      this.answers.set(key, kept);
      return of(kept.body);
    }
    return next.handle().pipe(tap((body) => this.keep(key, now, body)));
  }

  private keep(key: string, at: number, body: unknown) {
    this.answers.delete(key);
    if (this.answers.size >= PUBLIC_CACHE_ENTRIES)
      this.answers.delete(this.answers.keys().next().value!);
    this.answers.set(key, { at, body });
  }
}
