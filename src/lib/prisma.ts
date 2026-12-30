import fs from 'node:fs';
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { databaseConfig } from '../config/database.js';
import { env } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { createModuleLogger } from './logger.js';

const log = createModuleLogger('database');

const globalForPrisma = globalThis as unknown as {
  prismaPool?: pg.Pool;
  prisma?: PrismaClient;
};

function resolveCaCertPath(explicitPath?: string | null): string | null {
  const candidates = [
    ...(explicitPath ? [path.resolve(process.cwd(), explicitPath)] : []),
    path.resolve(process.cwd(), 'certs/global-bundle.pem'),
    path.resolve(import.meta.dirname, '../../certs/global-bundle.pem'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Builds a pg.Pool config with verified TLS for AWS RDS (and any sslmode=require/verify-*
 * PostgreSQL URL), resolving the AWS RDS CA bundle regardless of working directory.
 * Local non-TLS Postgres URLs (e.g. localhost/test DB) remain unaffected.
 */
function buildPoolConfig(rawUrl: string): pg.PoolConfig {
  const baseConfig: pg.PoolConfig = {
    connectionString: rawUrl,
    max: databaseConfig.poolMax,
    idleTimeoutMillis: databaseConfig.idleTimeoutMillis,
    connectionTimeoutMillis: databaseConfig.connectionTimeoutMillis,
  };

  try {
    const parsed = new URL(rawUrl);
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    const sslRootCert = parsed.searchParams.get('sslrootcert');
    const isAwsRds = parsed.hostname.endsWith('.rds.amazonaws.com');
    const wantsVerifiedSsl =
      isAwsRds || sslMode === 'verify-full' || sslMode === 'verify-ca' || sslMode === 'require';

    if (!wantsVerifiedSsl || sslMode === 'disable') {
      return baseConfig;
    }

    const caPath = resolveCaCertPath(sslRootCert);
    if (!caPath) {
      if (isAwsRds || sslMode === 'verify-full' || sslMode === 'verify-ca') {
        throw new Error(
          `AWS RDS / TLS CA certificate bundle not found (checked ${sslRootCert ?? 'certs/global-bundle.pem'})`,
        );
      }
      return {
        ...baseConfig,
        ssl: { rejectUnauthorized: true },
      };
    }

    // Strip sslmode/sslrootcert from the URL so pg-connection-string does not override the explicit ssl object.
    parsed.searchParams.delete('sslmode');
    parsed.searchParams.delete('sslrootcert');

    return {
      ...baseConfig,
      connectionString: parsed.toString(),
      ssl: {
        ca: fs.readFileSync(caPath, 'utf8'),
        rejectUnauthorized: true,
      },
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes('CA certificate bundle not found')) {
      throw err;
    }
    return baseConfig;
  }
}

const pool = globalForPrisma.prismaPool ?? new pg.Pool(buildPoolConfig(databaseConfig.url));

pool.on('error', (err) => {
  log.error({ err }, 'Unexpected PostgreSQL pool error');
});

const adapter = new PrismaPg(pool);

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter,
    transactionOptions: {
      maxWait: 15000,
      timeout: 30000,
    },
    log: env.IS_DEVELOPMENT
      ? [
          { emit: 'event', level: 'error' },
          { emit: 'event', level: 'warn' },
        ]
      : [{ emit: 'event', level: 'error' }],
  });

if (!env.IS_PRODUCTION) {
  globalForPrisma.prismaPool = pool;
  globalForPrisma.prisma = prisma;
}

export async function connectDatabase(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
  log.info('PostgreSQL database connection established');
}

export async function checkDatabaseHealth(): Promise<'up' | 'down'> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return 'up';
  } catch {
    return 'down';
  }
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
  await pool.end();
  log.info('PostgreSQL connections closed');
}
