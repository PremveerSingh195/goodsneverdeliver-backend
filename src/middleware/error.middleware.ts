import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { createModuleLogger } from '../lib/logger.js';
import { AppError, type ErrorDetail } from '../utils/errors.js';

const log = createModuleLogger('error-handler');

interface PrismaLikeError {
  code?: string;
  meta?: {
    target?: string[] | string;
    field_name?: string;
    cause?: string;
  };
  name?: string;
  message: string;
}

function isPrismaKnownError(err: unknown): err is PrismaLikeError {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return false;
  }
  const candidate = err as { code?: unknown };
  return typeof candidate.code === 'string' && candidate.code.startsWith('P');
}

function sendErrorResponse(
  res: Response,
  statusCode: number,
  message: string,
  errors: ErrorDetail[] = [],
): void {
  res.status(statusCode).json({
    success: false,
    message,
    errors,
  });
}

export function notFoundHandler(req: Request, res: Response): void {
  sendErrorResponse(res, 404, `Route ${req.method} ${req.originalUrl} not found`, []);
}

export function errorMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = req.id;

  if (res.headersSent) {
    log.error({ requestId, err }, 'Error occurred after headers were already sent');
    return;
  }

  if (err instanceof AppError) {
    const level = err.statusCode >= 500 ? 'error' : 'warn';
    log[level](
      {
        requestId,
        code: err.code,
        statusCode: err.statusCode,
        path: req.originalUrl,
        method: req.method,
        ...(err.cause ? { cause: err.cause } : {}),
      },
      err.message,
    );
    sendErrorResponse(res, err.statusCode, err.message, err.errors);
    return;
  }

  if (err instanceof ZodError) {
    const details: ErrorDetail[] = err.issues.map((issue) => ({
      field: issue.path.join('.') || 'root',
      message: issue.message,
      code: issue.code,
    }));
    log.warn({ requestId, path: req.originalUrl, details }, 'Zod validation error');
    sendErrorResponse(res, 400, 'Validation failed', details);
    return;
  }

  if (err instanceof multer.MulterError) {
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'Uploaded file exceeds the maximum allowed size'
        : err.message;
    log.warn({ requestId, code: err.code }, 'Multer upload error');
    sendErrorResponse(res, 400, message, [{ field: err.field, message }]);
    return;
  }

  if (
    err instanceof SyntaxError &&
    'status' in err &&
    (err as { status?: number }).status === 400
  ) {
    log.warn({ requestId, path: req.originalUrl }, 'Malformed JSON payload');
    sendErrorResponse(res, 400, 'Malformed JSON request body', []);
    return;
  }

  if (isPrismaKnownError(err)) {
    switch (err.code) {
      case 'P2002': {
        const target = Array.isArray(err.meta?.target)
          ? err.meta.target.join(', ')
          : (err.meta?.target ?? 'field');
        log.warn({ requestId, prismaCode: err.code, target }, 'Unique constraint violation');
        sendErrorResponse(res, 409, `A record with this ${target} already exists`, [
          { field: target, message: 'Already exists' },
        ]);
        return;
      }
      case 'P2025': {
        log.warn({ requestId, prismaCode: err.code }, 'Prisma record not found');
        sendErrorResponse(res, 404, 'Requested resource was not found', []);
        return;
      }
      case 'P2003': {
        log.warn(
          { requestId, prismaCode: err.code, meta: err.meta },
          'Foreign key constraint error',
        );
        sendErrorResponse(res, 400, 'Invalid reference to a related resource', []);
        return;
      }
      case 'P2034': {
        log.warn({ requestId, prismaCode: err.code }, 'Transaction conflict');
        sendErrorResponse(res, 409, 'Concurrent modification detected, please retry', []);
        return;
      }
      default: {
        log.error({ requestId, prismaCode: err.code, err }, 'Unhandled Prisma database error');
        sendErrorResponse(
          res,
          500,
          env.IS_PRODUCTION ? 'A database error occurred' : err.message,
          [],
        );
        return;
      }
    }
  }

  log.error(
    {
      requestId,
      path: req.originalUrl,
      method: req.method,
      err,
    },
    'Unhandled unexpected error',
  );

  const message = env.IS_PRODUCTION
    ? 'Internal server error'
    : err instanceof Error
      ? err.message
      : 'Internal server error';

  sendErrorResponse(res, 500, message, []);
}
