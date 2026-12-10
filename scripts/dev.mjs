#!/usr/bin/env node
/**
 * Launches Next.js dev server on port 3000 while gracefully ignoring any
 * Vite-style CLI flags (such as --host=0.0.0.0) passed by hosting harnesses.
 *
 * When running locally outside Vercel (`!process.env.VERCEL && !process.env.VERCEL_ENV`),
 * ensures all 5 fail-closed gate variables in the child process environment are well-formed
 * so the local dev server serves the `/lock` screen (HTTP 200) instead of HTTP 503.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';

const port = process.env.PORT || '3000';
const isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);

function deriveLocalScryptHash(password, saltSeed) {
  const salt = Buffer.alloc(16, saltSeed);
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${derived.toString('base64')}`;
}

function isValidScryptFormat(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  const parts = raw.trim().split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[4], 'base64');
    const hash = Buffer.from(parts[5], 'base64');
    return salt.length >= 8 && hash.length >= 16;
  } catch {
    return false;
  }
}

function isValidBase64Key32(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    return Buffer.from(raw.trim(), 'base64').length === 32;
  } catch {
    return false;
  }
}

const childEnv = { ...process.env };

if (!isVercel) {
  if (!childEnv.SESSION_SECRET || childEnv.SESSION_SECRET.trim().length < 16) {
    childEnv.SESSION_SECRET = 'local_dev_container_session_secret_32_bytes_min';
  }
  if (!isValidScryptFormat(childEnv.SITE_PASSWORD_HASH)) {
    childEnv.SITE_PASSWORD_HASH = deriveLocalScryptHash('LocalDevSitePass!2026', 0x21);
  }
  if (!isValidScryptFormat(childEnv.ADMIN_PASSWORD_HASH)) {
    childEnv.ADMIN_PASSWORD_HASH = deriveLocalScryptHash('LocalDevAdminPass!2026', 0x42);
  }
  if (!isValidBase64Key32(childEnv.CONFIG_ENCRYPTION_KEY)) {
    childEnv.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 0x33).toString('base64');
  }
  if (
    !childEnv.DATABASE_URL ||
    (!childEnv.DATABASE_URL.startsWith('postgres://') &&
      !childEnv.DATABASE_URL.startsWith('postgresql://'))
  ) {
    childEnv.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
  }
  if (!childEnv.CRON_SECRET || childEnv.CRON_SECRET.trim().length < 16) {
    childEnv.CRON_SECRET = 'local_dev_container_cron_secret_32_bytes_minimum';
  }
}

const nextBin = path.resolve(
  process.cwd(),
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'next.cmd' : 'next',
);

const child = spawn(nextBin, ['dev', '-H', '0.0.0.0', '-p', String(port)], {
  stdio: 'inherit',
  env: childEnv,
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    child.kill(sig);
  });
}

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
