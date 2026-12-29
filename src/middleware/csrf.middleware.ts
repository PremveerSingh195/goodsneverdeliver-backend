import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { ForbiddenError } from '../utils/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CSRF_EXEMPT_PATH_SUFFIXES = ['/payments/webhook'];

function extractOrigin(headerValue: string | undefined): string | null {
  if (!headerValue) {
    return null;
  }
  try {
    const parsed = new URL(headerValue);
    return `${parsed.protocol}//${parsed.host}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * Enforces Origin/Referer verification on state-changing requests authenticated via cookies
 * to prevent Cross-Site Request Forgery across decoupled Next.js + Express origins.
 */
export function csrfOriginProtection(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }

  if (CSRF_EXEMPT_PATH_SUFFIXES.some((suffix) => req.path.endsWith(suffix))) {
    next();
    return;
  }

  const hasCookieHeader = Boolean(req.headers.cookie && req.headers.cookie.trim().length > 0);
  if (!hasCookieHeader) {
    next();
    return;
  }

  const trustedOrigins = new Set<string>([
    ...env.ALLOWED_ORIGINS,
    extractOrigin(env.BETTER_AUTH_URL) ?? '',
  ]);

  const requestOrigin = extractOrigin(req.header('origin'));
  const refererOrigin = extractOrigin(req.header('referer'));
  const effectiveOrigin = requestOrigin ?? refererOrigin;

  if (effectiveOrigin) {
    if (!trustedOrigins.has(effectiveOrigin)) {
      next(new ForbiddenError('Cross-origin request blocked by CSRF protection'));
      return;
    }
    next();
    return;
  }

  if (env.IS_PRODUCTION) {
    next(new ForbiddenError('Origin or Referer header required for cookie-authenticated requests'));
    return;
  }

  next();
}
