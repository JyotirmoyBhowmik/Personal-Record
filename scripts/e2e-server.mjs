#!/usr/bin/env node
/**
 * Starts the built Next.js server (`next start`) for Playwright E2E tests.
 * - When NEON_PREVIEW_DATABASE_URL / PLAYWRIGHT_DATABASE_URL is present (CI Neon branch),
 *   runs `db:migrate` against that preview branch and starts Next.js against it.
 * - Otherwise (local sandbox without NEON_API_KEY), isolates all DB env vars to PGlite test
 *   mode (`PR_ALLOW_PGLITE=1`) so the developer's `.env` production Neon database is never touched.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

function hashScrypt(secret) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(secret, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${derived.toString('base64')}`;
}

const port = process.env.E2E_PORT || '3105';
const sitePass = process.env.E2E_SITE_PASSWORD || 'E2eSitePass!2026';
const adminPass = process.env.E2E_ADMIN_PASSWORD || 'E2eAdminPass!2026';
const previewUrl =
  process.env.NEON_PREVIEW_DATABASE_URL?.trim() ||
  process.env.PLAYWRIGHT_DATABASE_URL?.trim() ||
  '';

const hasLocalEnvFile = ['.env', '.env.local', '.env.production', '.env.production.local'].some((f) =>
  fs.existsSync(path.resolve(f)),
);
const maybeEscapeForNextEnv = (val) => (hasLocalEnvFile ? val.replace(/\$/g, '\\$') : val);

const childEnv = {
  ...process.env,
  NODE_ENV: 'production',
  PORT: port,
  ENFORCE_PASSWORD_GATE: '1',
  LOGIN_FIXED_DELAY_MS: '5',
  SITE_PASSWORD_HASH: maybeEscapeForNextEnv(hashScrypt(sitePass)),
  ADMIN_PASSWORD_HASH: maybeEscapeForNextEnv(hashScrypt(adminPass)),
  SESSION_SECRET:
    process.env.E2E_SESSION_SECRET || 'e2e_playwright_session_secret_minimum_32_characters_ok',
  CONFIG_ENCRYPTION_KEY:
    process.env.E2E_CONFIG_ENCRYPTION_KEY || Buffer.alloc(32, 9).toString('base64'),
  CRON_SECRET:
    process.env.E2E_CRON_SECRET || 'e2e_playwright_cron_secret_minimum_32_characters_ok',
};

if (previewUrl) {
  childEnv.DATABASE_URL = previewUrl;
  childEnv.DATABASE_URL_POOLED = previewUrl;
  childEnv.DATABASE_URL_UNPOOLED = previewUrl;
  childEnv.MIGRATION_DATABASE_URL = previewUrl;
  childEnv.NEON_MIGRATION_DATABASE_URL = '';
  childEnv.PR_ALLOW_PGLITE = '0';
  console.log(`[e2e-server] Target DB: Neon preview branch (${new URL(previewUrl).hostname})`);
} else {
  const sentinel = 'postgresql://pglite@pglite.local:5432/e2e_test';
  childEnv.DATABASE_URL = sentinel;
  childEnv.DATABASE_URL_POOLED = sentinel;
  childEnv.DATABASE_URL_UNPOOLED = sentinel;
  childEnv.MIGRATION_DATABASE_URL = sentinel;
  childEnv.NEON_MIGRATION_DATABASE_URL = sentinel;
  childEnv.POSTGRES_URL = sentinel;
  childEnv.PR_ALLOW_PGLITE = '1';
  console.log('[e2e-server] Target DB: Isolated local E2E PostgreSQL (PR_ALLOW_PGLITE=1; .env Neon untouched)');
}

const nextBin = path.resolve('node_modules', 'next', 'dist', 'bin', 'next');
if (!fs.existsSync(path.resolve('dist')) && !fs.existsSync(path.resolve('.next'))) {
  console.error('[e2e-server] Missing built Next.js output (`dist/`). Run `npm run build` first.');
  process.exit(1);
}

if (previewUrl) {
  const tsxBin = path.resolve('node_modules', 'tsx', 'dist', 'cli.mjs');
  const migRes = spawnSync(process.execPath, [tsxBin, 'scripts/db-migrate.ts'], {
    env: childEnv,
    stdio: 'inherit',
  });
  if (migRes.status !== 0) {
    process.exit(migRes.status ?? 1);
  }
}

const server = spawn(process.execPath, [nextBin, 'start', '-p', port, '-H', 'localhost'], {
  env: childEnv,
  stdio: 'inherit',
});

const shutdown = () => {
  if (!server.killed) server.kill('SIGTERM');
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.on('exit', (code) => {
  process.exit(code ?? 0);
});
