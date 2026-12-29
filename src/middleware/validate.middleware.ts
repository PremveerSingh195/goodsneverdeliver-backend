import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { ValidationError, type ErrorDetail } from '../utils/errors.js';

export interface RequestValidationSchemas<TBody = unknown, TQuery = unknown, TParams = unknown> {
  body?: z.ZodType<TBody>;
  query?: z.ZodType<TQuery>;
  params?: z.ZodType<TParams>;
}

function formatZodIssues(issues: z.core.$ZodIssue[], prefix?: string): ErrorDetail[] {
  return issues.map((issue) => {
    const pathParts = issue.path.map((segment) => String(segment));
    if (prefix) {
      pathParts.unshift(prefix);
    }
    return {
      field: pathParts.join('.') || prefix || 'root',
      message: issue.message,
      code: issue.code,
    };
  });
}

/**
 * Validates request body, query, and/or params with Zod.
 * Express 5 note: `req.query` is a read-only getter, so parsed query values are stored
 * on `req.validated.query` while `req.body` and `req.params` are also kept in sync.
 */
export function validateRequest<TBody = unknown, TQuery = unknown, TParams = unknown>(
  schemas: RequestValidationSchemas<TBody, TQuery, TParams>,
) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const collectedErrors: ErrorDetail[] = [];
    req.validated = req.validated ?? {};

    if (schemas.params) {
      const result = schemas.params.safeParse(req.params);
      if (!result.success) {
        collectedErrors.push(...formatZodIssues(result.error.issues, 'params'));
      } else {
        req.validated.params = result.data;
        Object.assign(req.params, result.data);
      }
    }

    if (schemas.query) {
      const result = schemas.query.safeParse(req.query);
      if (!result.success) {
        collectedErrors.push(...formatZodIssues(result.error.issues, 'query'));
      } else {
        req.validated.query = result.data;
      }
    }

    if (schemas.body) {
      const result = schemas.body.safeParse(req.body ?? {});
      if (!result.success) {
        collectedErrors.push(...formatZodIssues(result.error.issues));
      } else {
        req.validated.body = result.data;
        req.body = result.data;
      }
    }

    if (collectedErrors.length > 0) {
      next(new ValidationError('Request validation failed', collectedErrors));
      return;
    }

    next();
  };
}

export function getValidatedBody<T>(req: Request): T {
  return (req.validated?.body ?? req.body) as T;
}

export function getValidatedQuery<T>(req: Request): T {
  return (req.validated?.query ?? req.query) as T;
}

export function getValidatedParams<T>(req: Request): T {
  return (req.validated?.params ?? req.params) as T;
}
