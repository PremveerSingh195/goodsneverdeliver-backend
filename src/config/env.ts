import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

const envFile = process.env.NODE_ENV === 'test' ? '.env.test' : '.env';
const envPath = path.resolve(process.cwd(), envFile);

if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath, override: process.env.NODE_ENV === 'test' });
} else {
  dotenv.config();
}

const optionalNonEmptyString = z
  .string()
  .optional()
  .transform((val) => (val && val.trim().length > 0 ? val.trim() : undefined));

const booleanString = z
  .enum(['true', 'false'])
  .optional()
  .default('false')
  .transform((val) => val === 'true');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    APP_NAME: z.string().min(1).default('ecommerce-backend'),
    API_PREFIX: z
      .string()
      .min(1)
      .default('/api/v1')
      .refine((v) => v.startsWith('/'), 'API_PREFIX must start with "/"'),

    FRONTEND_URL: z.url({ error: 'FRONTEND_URL must be a valid URL' }),
    CORS_ALLOWED_ORIGINS: optionalNonEmptyString,

    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    TEST_DATABASE_URL: optionalNonEmptyString,

    REDIS_URL: z.string().min(1, 'REDIS_URL is required').default('redis://localhost:6379'),
    RUN_WORKERS_IN_PROCESS: booleanString,
    ALLOW_OPTIONAL_INTEGRATIONS: booleanString,

    BETTER_AUTH_SECRET: z
      .string()
      .min(32, 'BETTER_AUTH_SECRET must be at least 32 characters long'),
    BETTER_AUTH_URL: z.url({ error: 'BETTER_AUTH_URL must be a valid URL' }),
    COOKIE_DOMAIN: optionalNonEmptyString,

    GOOGLE_CLIENT_ID: optionalNonEmptyString,
    GOOGLE_CLIENT_SECRET: optionalNonEmptyString,

    CLOUDINARY_CLOUD_NAME: optionalNonEmptyString,
    CLOUDINARY_API_KEY: optionalNonEmptyString,
    CLOUDINARY_API_SECRET: optionalNonEmptyString,
    CLOUDINARY_UPLOAD_FOLDER: z.string().min(1).default('ecommerce/products'),

    RAZORPAY_KEY_ID: optionalNonEmptyString,
    RAZORPAY_KEY_SECRET: optionalNonEmptyString,
    RAZORPAY_WEBHOOK_SECRET: optionalNonEmptyString,
    DEFAULT_CURRENCY: z.string().length(3).default('INR'),

    RESEND_API_KEY: optionalNonEmptyString,
    EMAIL_FROM: z.string().min(1).default('GoodsNeverDeliver <onboarding@resend.dev>'),

    INVENTORY_RESERVATION_TTL_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
    ABANDONED_CART_REMINDER_DELAY_MINUTES: z.coerce.number().int().min(5).max(10080).default(60),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && !data.ALLOW_OPTIONAL_INTEGRATIONS) {
      const requiredInProd: Array<[keyof typeof data, string]> = [
        ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_CLOUD_NAME is required in production'],
        ['CLOUDINARY_API_KEY', 'CLOUDINARY_API_KEY is required in production'],
        ['CLOUDINARY_API_SECRET', 'CLOUDINARY_API_SECRET is required in production'],
        ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_ID is required in production'],
        ['RAZORPAY_KEY_SECRET', 'RAZORPAY_KEY_SECRET is required in production'],
        ['RAZORPAY_WEBHOOK_SECRET', 'RAZORPAY_WEBHOOK_SECRET is required in production'],
        ['RESEND_API_KEY', 'RESEND_API_KEY is required in production'],
      ];

      for (const [key, message] of requiredInProd) {
        if (!data[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message,
          });
        }
      }
    }

    if (
      (data.GOOGLE_CLIENT_ID && !data.GOOGLE_CLIENT_SECRET) ||
      (!data.GOOGLE_CLIENT_ID && data.GOOGLE_CLIENT_SECRET)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_CLIENT_ID'],
        message: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must both be set together',
      });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const formatted = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('\n');
  console.error(`Invalid environment configuration:\n${formatted}`);
  process.exit(1);
}

const rawEnv = parsed.data;

const allowedOrigins = Array.from(
  new Set(
    [
      rawEnv.FRONTEND_URL,
      ...(rawEnv.CORS_ALLOWED_ORIGINS
        ? rawEnv.CORS_ALLOWED_ORIGINS.split(',')
            .map((origin) => origin.trim())
            .filter(Boolean)
        : []),
    ].map((origin) => origin.replace(/\/+$/, '')),
  ),
);

export const env = {
  ...rawEnv,
  ALLOWED_ORIGINS: allowedOrigins,
  IS_PRODUCTION: rawEnv.NODE_ENV === 'production',
  IS_TEST: rawEnv.NODE_ENV === 'test',
  IS_DEVELOPMENT: rawEnv.NODE_ENV === 'development',
  GOOGLE_OAUTH_ENABLED: Boolean(rawEnv.GOOGLE_CLIENT_ID && rawEnv.GOOGLE_CLIENT_SECRET),
  CLOUDINARY_ENABLED: Boolean(
    rawEnv.CLOUDINARY_CLOUD_NAME && rawEnv.CLOUDINARY_API_KEY && rawEnv.CLOUDINARY_API_SECRET,
  ),
  RAZORPAY_ENABLED: Boolean(rawEnv.RAZORPAY_KEY_ID && rawEnv.RAZORPAY_KEY_SECRET),
  RESEND_ENABLED: Boolean(rawEnv.RESEND_API_KEY),
} as const;

export type EnvConfig = typeof env;
