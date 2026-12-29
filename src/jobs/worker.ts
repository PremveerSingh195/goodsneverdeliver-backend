import { logger } from '../lib/logger.js';
import { connectDatabase, disconnectDatabase } from '../lib/prisma.js';
import { connectRedis, disconnectRedis } from '../lib/redis.js';
import { startWorkers, stopWorkers } from './workers/index.js';

async function bootstrapWorker(): Promise<void> {
  await connectDatabase();
  const redisConnected = await connectRedis();
  if (!redisConnected) {
    throw new Error('Redis connection is required to run BullMQ background workers');
  }

  await startWorkers();
  logger.info('Standalone BullMQ worker process is running');

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Worker shutdown signal received');
    void stopWorkers()
      .then(() => Promise.allSettled([disconnectRedis(), disconnectDatabase()]))
      .then(() => {
        logger.info('Worker process exited cleanly');
        process.exit(0);
      })
      .catch((err: unknown) => {
        logger.error({ err }, 'Error shutting down worker process');
        process.exit(1);
      });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrapWorker().catch((err: unknown) => {
  logger.fatal({ err }, 'Failed to start BullMQ worker process');
  process.exit(1);
});
