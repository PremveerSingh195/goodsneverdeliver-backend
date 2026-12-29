import { fromNodeHeaders } from 'better-auth/node';
import type { NextFunction, Request, Response } from 'express';
import { ROLES, type UserRole } from '../constants/index.js';
import { auth } from '../lib/auth.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

function normalizeRole(rawRole: unknown): UserRole {
  if (rawRole === ROLES.ADMIN) return ROLES.ADMIN;
  if (rawRole === ROLES.SELLER) return ROLES.SELLER;
  return ROLES.CUSTOMER;
}

async function resolveSession(req: Request): Promise<void> {
  const result = await auth.api.getSession({
    headers: fromNodeHeaders(req.headers),
  });

  if (!result || !result.user || !result.session) {
    return;
  }

  const userRecord = result.user as typeof result.user & {
    role?: string;
    isActive?: boolean;
  };

  if (userRecord.isActive === false) {
    throw new ForbiddenError('Your account has been deactivated. Please contact support.');
  }

  req.user = {
    id: userRecord.id,
    email: userRecord.email,
    name: userRecord.name,
    emailVerified: userRecord.emailVerified,
    image: userRecord.image ?? null,
    role: normalizeRole(userRecord.role),
    isActive: userRecord.isActive ?? true,
  };

  req.authSession = {
    id: result.session.id,
    userId: result.session.userId,
    token: result.session.token,
    expiresAt: result.session.expiresAt,
  };
}

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    await resolveSession(req);
    if (!req.user || !req.authSession) {
      next(new UnauthorizedError('Authentication required'));
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}

export async function optionalAuthenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    await resolveSession(req);
    next();
  } catch (err) {
    next(err);
  }
}
