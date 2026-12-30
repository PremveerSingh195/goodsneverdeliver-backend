import { env } from './env.js';

export const databaseConfig = {
  url: env.IS_TEST && env.TEST_DATABASE_URL ? env.TEST_DATABASE_URL : env.DATABASE_URL,
  poolMax: env.IS_PRODUCTION ? 20 : 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000,
} as const;
