import fs from 'node:fs';
import path from 'node:path';
import { toNodeHandler } from 'better-auth/node';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { parse as parseYaml } from 'yaml';
import { env } from './config/env.js';
import { auth } from './lib/auth.js';
import { csrfOriginProtection } from './middleware/csrf.middleware.js';
import { errorMiddleware, notFoundHandler } from './middleware/error.middleware.js';
import {
  authRateLimiter,
  globalRateLimiter,
  passwordResetRateLimiter,
} from './middleware/rate-limit.middleware.js';
import {
  correlationIdMiddleware,
  requestLoggerMiddleware,
} from './middleware/request-logger.middleware.js';
import { apiRouter } from './routes/index.js';
import { ForbiddenError } from './utils/errors.js';

function loadOpenApiSpec(): Record<string, unknown> {
  const candidates = [
    path.resolve(process.cwd(), 'docs/openapi.yaml'),
    path.resolve(import.meta.dirname, '../../docs/openapi.yaml'),
  ];
  const openApiPath = candidates.find((candidate) => fs.existsSync(candidate));
  if (!openApiPath) {
    throw new Error('OpenAPI specification file docs/openapi.yaml was not found');
  }
  const rawYaml = fs.readFileSync(openApiPath, 'utf8');
  return parseYaml(rawYaml) as Record<string, unknown>;
}

export function createApp(): Express {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(correlationIdMiddleware);
  app.use(requestLoggerMiddleware);

  const defaultHelmet = helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });

  app.use((req, res, next) => {
    if (req.path.startsWith('/api-docs')) {
      next();
      return;
    }
    defaultHelmet(req, res, next);
  });

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        const normalized = origin.replace(/\/+$/, '');
        if (env.ALLOWED_ORIGINS.includes(normalized)) {
          callback(null, true);
          return;
        }
        callback(new ForbiddenError(`Origin ${origin} is not allowed by CORS`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Request-Id',
        'Idempotency-Key',
        'X-Cart-Token',
      ],
      exposedHeaders: ['X-Request-Id'],
    }),
  );

  // Better Auth MUST be mounted before express.json() so it handles raw request streams.
  const betterAuthHandler = toNodeHandler(auth);
  // Safe session/health reads use globalRateLimiter so SSR & header checks never hit strict login limits.
  app.get('/api/auth/get-session', globalRateLimiter, async (req, res) => {
    await betterAuthHandler(req, res);
  });
  app.get('/api/auth/ok', globalRateLimiter, async (req, res) => {
    await betterAuthHandler(req, res);
  });
  app.get('/api/auth/list-accounts', globalRateLimiter, async (req, res) => {
    await betterAuthHandler(req, res);
  });
  app.post('/api/auth/request-password-reset', passwordResetRateLimiter);
  app.post('/api/auth/reset-password', passwordResetRateLimiter);
  app.post('/api/auth/send-verification-email', passwordResetRateLimiter);
  app.all('/api/auth/*splat', authRateLimiter, async (req, res) => {
    await betterAuthHandler(req, res);
  });

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(cookieParser());

  // Interactive OpenAPI / Swagger UI documentation
  const openApiSpec = loadOpenApiSpec();
  app.get('/api-docs.json', (_req, res) => {
    res.json(openApiSpec);
  });
  app.use(
    '/api-docs',
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, {
      customSiteTitle: 'E-Commerce Backend API Docs',
    }),
  );

  app.use(env.API_PREFIX, globalRateLimiter, csrfOriginProtection, apiRouter);

  app.use(notFoundHandler);
  app.use(errorMiddleware);

  return app;
}
