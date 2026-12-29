import type { NextFunction, Request, Response } from 'express';
import { ROLES, type UserRole } from '../constants/index.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new UnauthorizedError('Authentication required'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(new ForbiddenError('Insufficient permissions for this resource'));
      return;
    }

    next();
  };
}

export const requireAdmin = requireRole(ROLES.ADMIN);
export const requireCustomerOrAdmin = requireRole(ROLES.CUSTOMER, ROLES.ADMIN);
