import { createApp } from './app.js';
import { env } from './config/env.js';
import { registerAllJobProducers } from './jobs/register-producers.js';
import { startWorkers, stopWorkers } from './jobs/workers/index.js';
import { logger } from './lib/logger.js';
import { connectDatabase, disconnectDatabase } from './lib/prisma.js';
import { connectRedis, disconnectRedis } from './lib/redis.js';

async function bootstrap(): Promise<void> {
  await connectDatabase();
  const redisConnected = await connectRedis();
  registerAllJobProducers();

  if (env.RUN_WORKERS_IN_PROCESS && redisConnected) {
    await startWorkers();
  }

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        env: env.NODE_ENV,
        apiPrefix: env.API_PREFIX,
        frontendUrl: env.FRONTEND_URL,
      },
      'E-commerce backend server started',
    );

    if (!env.GOOGLE_OAUTH_ENABLED) {
      logger.warn('Google OAuth credentials not configured; Google sign-in is disabled');
    }
    if (!env.CLOUDINARY_ENABLED) {
      logger.warn('Cloudinary credentials not configured; image uploads will return 502');
    }
    if (!env.RAZORPAY_ENABLED) {
      logger.warn('Razorpay credentials not configured; payment operations will fail');
    }
    if (!env.RESEND_ENABLED) {
      logger.warn('Resend API key not configured; email delivery runs in dry-run log mode');
    }
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutdown signal received; closing resources');
    server.close(() => {
      void stopWorkers()
        .then(() => Promise.allSettled([disconnectRedis(), disconnectDatabase()]))
        .then(() => {
          logger.info('HTTP server and database connections closed gracefully');
          process.exit(0);
        })
        .catch((err: unknown) => {
          logger.error({ err }, 'Error during shutdown');
          process.exit(1);
        });
    });

    setTimeout(() => {
      logger.error('Forceful shutdown after timeout');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
}

bootstrap().catch((err: unknown) => {
  logger.fatal({ err }, 'Failed to start server');
  process.exit(1);
});
