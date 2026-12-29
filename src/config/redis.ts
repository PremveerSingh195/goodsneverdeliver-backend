import { env } from './env.js';

export const redisConfig = {
  url: env.REDIS_URL,
  keyPrefix: env.IS_TEST ? 'ecom:test:' : 'ecom:',
  connectTimeout: 5000,
  maxRetriesPerRequest: null as null | number,
  enableReadyCheck: true,
} as const;
