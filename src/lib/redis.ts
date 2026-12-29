import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { redisConfig } from '../config/redis.js';
import { createModuleLogger } from './logger.js';

const log = createModuleLogger('redis');

let redisAvailable = false;

function createRedisClient(
  name: string,
  options?: { maxRetriesPerRequest?: number | null },
): Redis {
  const client = new Redis(redisConfig.url, {
    lazyConnect: true,
    connectTimeout: redisConfig.connectTimeout,
    maxRetriesPerRequest: options?.maxRetriesPerRequest ?? 1,
    enableReadyCheck: true,
    retryStrategy: (times: number) => {
      if (env.IS_TEST && times > 2) {
        return null;
      }
      return Math.min(times * 500, 10000);
    },
  });

  client.on('connect', () => {
    log.debug({ client: name }, 'Redis TCP connection established');
  });

  client.on('ready', () => {
    redisAvailable = true;
    log.info({ client: name }, 'Redis client ready');
  });

  client.on('error', (err: Error) => {
    redisAvailable = false;
    log.warn({ client: name, err: err.message }, 'Redis connection error (degraded mode active)');
  });

  client.on('close', () => {
    redisAvailable = false;
    log.debug({ client: name }, 'Redis connection closed');
  });

  return client;
}

export const redis = createRedisClient('cache');

/**
 * Dedicated connection factory for BullMQ (requires `maxRetriesPerRequest: null`).
 */
export function createBullMQConnectionOptions(): {
  host: string;
  port: number;
  password?: string;
  username?: string;
  db?: number;
  tls?: Record<string, unknown>;
  maxRetriesPerRequest: null;
  enableReadyCheck: boolean;
} {
  const parsed = new URL(redisConfig.url);
  const dbPath = parsed.pathname.replace('/', '');
  const db = dbPath ? Number.parseInt(dbPath, 10) : 0;

  return {
    host: parsed.hostname || '127.0.0.1',
    port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(Number.isFinite(db) && db > 0 ? { db } : {}),
    ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  };
}

export function isRedisAvailable(): boolean {
  return redisAvailable && redis.status === 'ready';
}

export async function connectRedis(): Promise<boolean> {
  if (redis.status === 'ready') {
    redisAvailable = true;
    return true;
  }
  try {
    await redis.connect();
    await redis.ping();
    redisAvailable = true;
    return true;
  } catch (err) {
    redisAvailable = false;
    log.warn(
      { err: err instanceof Error ? err.message : err },
      'Unable to connect to Redis on startup; continuing without cache',
    );
    return false;
  }
}

export async function checkRedisHealth(): Promise<'up' | 'down'> {
  if (redis.status !== 'ready') {
    return 'down';
  }
  try {
    const pong = await redis.ping();
    return pong === 'PONG' ? 'up' : 'down';
  } catch {
    return 'down';
  }
}

export async function disconnectRedis(): Promise<void> {
  if (redis.status === 'end' || redis.status === 'wait') {
    return;
  }
  try {
    await redis.quit();
  } catch {
    redis.disconnect();
  }
}

function buildKey(key: string): string {
  return `${redisConfig.keyPrefix}${key}`;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  if (!isRedisAvailable()) {
    return null;
  }
  try {
    const raw = await redis.get(buildKey(key));
    if (!raw) {
      return null;
    }
    return JSON.parse(raw) as T;
  } catch (err) {
    log.warn({ key, err: err instanceof Error ? err.message : err }, 'Redis cacheGet failed');
    return null;
  }
}

export async function cacheSet<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
  if (!isRedisAvailable()) {
    return;
  }
  try {
    const serialized = JSON.stringify(value);
    await redis.set(buildKey(key), serialized, 'EX', ttlSeconds);
  } catch (err) {
    log.warn({ key, err: err instanceof Error ? err.message : err }, 'Redis cacheSet failed');
  }
}

export async function cacheDelete(...keys: string[]): Promise<void> {
  if (!isRedisAvailable() || keys.length === 0) {
    return;
  }
  try {
    const prefixed = keys.map(buildKey);
    await redis.del(...prefixed);
  } catch (err) {
    log.warn({ keys, err: err instanceof Error ? err.message : err }, 'Redis cacheDelete failed');
  }
}

export async function cacheDeleteByPattern(pattern: string): Promise<void> {
  if (!isRedisAvailable()) {
    return;
  }
  const fullPattern = buildKey(pattern);
  try {
    let cursor = '0';
    do {
      const [nextCursor, foundKeys] = await redis.scan(cursor, 'MATCH', fullPattern, 'COUNT', 100);
      cursor = nextCursor;
      if (foundKeys.length > 0) {
        await redis.del(...foundKeys);
      }
    } while (cursor !== '0');
  } catch (err) {
    log.warn(
      { pattern, err: err instanceof Error ? err.message : err },
      'Redis cacheDeleteByPattern failed',
    );
  }
}
