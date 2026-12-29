import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const rawUrl = process.env.DATABASE_URL;
const env = { ...process.env };

if (rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const sslRootCert = parsed.searchParams.get('sslrootcert');
    const isAwsRds = parsed.hostname.endsWith('.rds.amazonaws.com');

    if (sslRootCert) {
      const resolvedCert = path.resolve(process.cwd(), sslRootCert);
      if (fs.existsSync(resolvedCert)) {
        env.NODE_EXTRA_CA_CERTS = resolvedCert;
      }
      // Prisma Studio 7 forwards unknown query params (like sslrootcert) to Postgres as startup GUCs (42704).
      parsed.searchParams.delete('sslrootcert');
      if (parsed.searchParams.get('sslmode') === 'verify-full' || parsed.searchParams.get('sslmode') === 'verify-ca') {
        parsed.searchParams.set('sslmode', 'require');
      }
      env.DATABASE_URL = parsed.toString();
    } else if (isAwsRds) {
      const fallbackCert = path.resolve(process.cwd(), 'certs/global-bundle.pem');
      if (fs.existsSync(fallbackCert)) {
        env.NODE_EXTRA_CA_CERTS = fallbackCert;
      }
    }
  } catch {
    // Fall back to original DATABASE_URL if parsing fails
  }
}

const prismaBin = path.resolve(process.cwd(), 'node_modules/.bin/prisma');
const child = spawn(prismaBin, ['studio', ...process.argv.slice(2)], {
  env,
  stdio: 'inherit',
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
