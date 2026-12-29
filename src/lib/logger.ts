import pino from 'pino';
import { env } from '../config/env.js';

const redactPaths = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-razorpay-signature"]',
  'res.headers["set-cookie"]',
  'password',
  'newPassword',
  'currentPassword',
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  'secret',
  'apiSecret',
  'keySecret',
  'webhookSecret',
  'razorpay_signature',
  '*.password',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.apiSecret',
  '*.keySecret',
  '*.webhookSecret',
  '*.cardNumber',
  '*.cvv',
];

const transport = env.IS_DEVELOPMENT
  ? {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:standard',
        ignore: 'pid,hostname',
      },
    }
  : undefined;

export const logger = pino({
  name: env.APP_NAME,
  level: env.IS_TEST ? 'silent' : env.LOG_LEVEL,
  redact: {
    paths: redactPaths,
    censor: '[REDACTED]',
  },
  ...(transport ? { transport } : {}),
  base: {
    env: env.NODE_ENV,
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export function createModuleLogger(moduleName: string) {
  return logger.child({ module: moduleName });
}
