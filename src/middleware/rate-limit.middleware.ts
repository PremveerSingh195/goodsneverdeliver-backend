import type { Request } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { TooManyRequestsError } from '../utils/errors.js';

function createRateLimiter(options: {
  windowMs: number;
  limit: number;
  message: string;
  keyPrefix: string;
}) {
  return rateLimit({
    windowMs: options.windowMs,
    limit: env.IS_TEST ? 10000 : options.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
      const userId = req.user?.id;
      if (userId) {
        return `${options.keyPrefix}:u:${userId}`;
      }
      const rawIp = req.ip ?? req.socket.remoteAddress ?? '127.0.0.1';
      return `${options.keyPrefix}:ip:${ipKeyGenerator(rawIp)}`;
    },
    handler: (_req, _res, next) => {
      next(new TooManyRequestsError(options.message));
    },
  });
}

export const globalRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 300,
  message: 'Too many requests from this client, please try again shortly.',
  keyPrefix: 'global',
});

export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  message: 'Too many authentication attempts, please wait 15 minutes and try again.',
  keyPrefix: 'auth',
});

export const passwordResetRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 5,
  message: 'Too many password reset requests, please try again later.',
  keyPrefix: 'pwd-reset',
});

export const paymentRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  message: 'Too many payment requests, please try again shortly.',
  keyPrefix: 'payment',
});
