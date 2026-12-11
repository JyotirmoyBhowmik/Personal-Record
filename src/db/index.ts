import { neon, Pool as NeonPool } from '@neondatabase/serverless';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { drizzle as drizzleNeonHttp } from 'drizzle-orm/neon-http';
import { drizzle as drizzleNeonPool } from 'drizzle-orm/neon-serverless';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import * as schema from './schema';
import { recordDbQueryLatency } from '../lib/observability';

if (typeof window !== 'undefined') {
  throw new Error('src/db/index.ts is strictly server-only and must never be imported in browser bundles.');
}

export class DatabaseUnavailableError extends Error {
  readonly code = 'DB_UNAVAILABLE';
  readonly status = 503;

  constructor(message = 'Database unavailable or DATABASE_URL is missing.', options?: ErrorOptions) {
    super(message, options);
    this.name = 'DatabaseUnavailableError';
  }
}

export function isDatabaseUnavailableError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DatabaseUnavailableError) return true;
  const anyErr = err as { code?: string; status?: number; cause?: unknown };
  if (anyErr.code === 'DB_UNAVAILABLE' || anyErr.status === 503) return true;
  if (anyErr.cause) return isDatabaseUnavailableError(anyErr.cause);
  return false;
}

/**
 * Embedded PGlite is ONLY permitted in explicit Vitest unit/integration tests
 * or local E2E runs with PR_ALLOW_PGLITE=1. Production and standard servers NEVER
 * silently fall back to PGlite.
 */
export function isPgliteAllowed(): boolean {
  return process.env.VITEST === 'true' || process.env.PR_ALLOW_PGLITE === '1';
}

const globalForDb = globalThis as typeof globalThis & {
  __PR_NEON_POOLS__?: Map<string, NeonPool>;
  __PR_PGLITE__?: PGlite;
  __PR_PGLITE_READY__?: Promise<PGlite>;
};

/**
 * Resolves the server-side Neon PostgreSQL connection string.
 * Explicitly ignores any NEXT_PUBLIC_* variable.
 * When `preferPooled = false` (DDL migrations), prefers direct / migration-only URLs first.
 */
export function getNeonDatabaseUrl(preferPooled = true): string | null {
  const pooled = process.env.DATABASE_URL_POOLED?.trim() || process.env.POSTGRES_URL?.trim() || '';
  const direct =
    process.env.DATABASE_URL?.trim() ||
    process.env.DATABASE_URL_UNPOOLED?.trim() ||
    process.env.POSTGRES_URL_NON_POOLING?.trim() ||
    '';
  const migrationOnly =
    process.env.MIGRATION_DATABASE_URL?.trim() ||
    process.env.NEON_MIGRATION_DATABASE_URL?.trim() ||
    '';

  const chosen = preferPooled
    ? pooled || direct || migrationOnly
    : migrationOnly ||
      process.env.DATABASE_URL_UNPOOLED?.trim() ||
      process.env.POSTGRES_URL_NON_POOLING?.trim() ||
      direct ||
      pooled;

  if (!chosen) return null;
  if (chosen.includes('@pglite.local')) {
    return null;
  }
  return chosen;
}

export function isNeonConfigured(): boolean {
  return getNeonDatabaseUrl(true) !== null;
}

export function isMigrationDatabaseConfigured(): boolean {
  return getNeonDatabaseUrl(false) !== null;
}

export function isDatabaseRuntimeReady(): boolean {
  return isNeonConfigured() || isPgliteAllowed();
}

/**
 * Edge-compatible HTTP Drizzle client using @neondatabase/serverless neon() HTTP driver.
 */
export function getEdgeHttpDb() {
  const url = getNeonDatabaseUrl(true);
  if (!url) {
    throw new DatabaseUnavailableError('DATABASE_URL is required for Edge HTTP database access.');
  }
  const sql = neon(url);
  return drizzleNeonHttp(sql, { schema });
}

/**
 * Node-runtime pooled Drizzle client using @neondatabase/serverless Pool.
 */
export function getNeonPool(preferPooled = true): NeonPool {
  const url = getNeonDatabaseUrl(preferPooled);
  if (!url) {
    throw new DatabaseUnavailableError('DATABASE_URL is not configured.');
  }
  if (!globalForDb.__PR_NEON_POOLS__) {
    globalForDb.__PR_NEON_POOLS__ = new Map();
  }
  const existing = globalForDb.__PR_NEON_POOLS__.get(url);
  if (existing) {
    return existing;
  }
  const pool = new NeonPool({
    connectionString: url,
    max: preferPooled ? 5 : 2,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 8_000,
  });
  globalForDb.__PR_NEON_POOLS__.set(url, pool);
  return pool;
}

/**
 * Returns a singleton embedded PostgreSQL 16 (PGlite + pgcrypto) instance strictly
 * when VITEST=true or PR_ALLOW_PGLITE=1 is set.
 */
export async function getEmbeddedPglite(): Promise<PGlite> {
  if (!isPgliteAllowed()) {
    throw new DatabaseUnavailableError('DATABASE_URL is missing and silent PGlite fallback is disabled.');
  }
  if (globalForDb.__PR_PGLITE__) {
    return globalForDb.__PR_PGLITE__;
  }
  if (!globalForDb.__PR_PGLITE_READY__) {
    globalForDb.__PR_PGLITE_READY__ = (async () => {
      const pg = await PGlite.create({
        extensions: { pgcrypto },
      });
      globalForDb.__PR_PGLITE__ = pg;
      return pg;
    })();
  }
  return globalForDb.__PR_PGLITE_READY__;
}

/**
 * Returns the active Drizzle ORM instance for Node route handlers:
 * - Uses @neondatabase/serverless pooled connection when DATABASE_URL / DATABASE_URL_POOLED is present.
 * - Uses embedded PGlite PostgreSQL 16 ONLY when VITEST=true or PR_ALLOW_PGLITE=1.
 */
export async function getDrizzleDb() {
  if (isNeonConfigured()) {
    const pool = getNeonPool(true);
    return drizzleNeonPool(pool, { schema });
  }
  if (!isPgliteAllowed()) {
    throw new DatabaseUnavailableError('DATABASE_URL is not configured.');
  }
  const pg = await getEmbeddedPglite();
  return drizzlePglite(pg, { schema });
}

export interface RawSqlResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

function isTransientColdStartError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const code = (err as { code?: string })?.code ?? '';
  if (
    code === '57P03' ||
    code === '08006' ||
    code === '08001' ||
    code === '08003' ||
    code === '08004' ||
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT'
  ) {
    return true;
  }
  return (
    msg.includes('connection terminated') ||
    msg.includes('connection reset') ||
    msg.includes('cannot connect now') ||
    msg.includes('starting up') ||
    msg.includes('econnreset') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed') ||
    msg.includes('error connecting to database') ||
    msg.includes('password authentication failed')
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface SqlExecOptions {
  preferPooled?: boolean;
}

/**
 * Executes a parameterized SQL statement against Neon Pool (when DATABASE_URL is set)
 * or embedded PGlite (only when VITEST=true / PR_ALLOW_PGLITE=1).
 * Throws DatabaseUnavailableError (503) if DATABASE_URL is missing in production or DB is unreachable.
 */
export async function executeSql<T = Record<string, unknown>>(
  sqlText: string,
  params: unknown[] = [],
  options?: SqlExecOptions,
): Promise<RawSqlResult<T>> {
  const preferPooled = options?.preferPooled ?? true;
  const maxAttempts = 3;
  let lastErr: unknown;

  const hasNeon = getNeonDatabaseUrl(preferPooled) !== null;
  if (!hasNeon && !isPgliteAllowed()) {
    throw new DatabaseUnavailableError('DATABASE_URL is not configured. Database operations are refused.');
  }

  const queryStartedAt = performance.now();
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (hasNeon) {
        const pool = getNeonPool(preferPooled);
        const res = await pool.query(sqlText, params);
        recordDbQueryLatency({
          durationMs: performance.now() - queryStartedAt,
          sqlText,
          ok: true,
        });
        return {
          rows: (res.rows ?? []) as T[],
          rowCount: res.rowCount ?? res.rows?.length ?? 0,
        };
      }
      const pg = await getEmbeddedPglite();
      const res = await pg.query<T>(sqlText, params);
      recordDbQueryLatency({
        durationMs: performance.now() - queryStartedAt,
        sqlText,
        ok: true,
      });
      return {
        rows: res.rows ?? [],
        rowCount: res.affectedRows ?? res.rows?.length ?? 0,
      };
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isTransientColdStartError(err)) {
        await sleepMs(attempt * 150);
        continue;
      }
      break;
    }
  }

  recordDbQueryLatency({
    durationMs: performance.now() - queryStartedAt,
    sqlText,
    ok: false,
  });

  if (lastErr instanceof DatabaseUnavailableError) {
    throw lastErr;
  }

  const rawMsg = lastErr instanceof Error ? lastErr.message : 'unknown';
  const rawCode = (lastErr as { code?: string })?.code;
  console.error('[db] SQL execution error:', rawMsg);

  if (isTransientColdStartError(lastErr)) {
    throw new DatabaseUnavailableError('Database is unreachable.', { cause: lastErr });
  }
  if (rawCode === '23P01' || rawMsg.includes('Double-booking prevented')) {
    const conflictErr = new Error(
      'Double-booking prevented: appointment time window overlaps an existing appointment.',
      { cause: lastErr },
    ) as Error & { code?: string };
    conflictErr.code = '23P01';
    throw conflictErr;
  }
  throw new Error('Database operation failed.', { cause: lastErr });
}

/**
 * Executes multi-statement raw SQL (used by migration runner for db/migrations/*.sql)
 * with cold-start retry and migration-only connection support.
 */
export async function executeMultiStatementSql(
  sqlScript: string,
  options?: SqlExecOptions,
): Promise<void> {
  const preferPooled = options?.preferPooled ?? true;
  const maxAttempts = 3;
  let lastErr: unknown;

  const hasNeon = getNeonDatabaseUrl(preferPooled) !== null;
  if (!hasNeon && !isPgliteAllowed()) {
    throw new DatabaseUnavailableError('DATABASE_URL is not configured. Database migration refused.');
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (hasNeon) {
        const pool = getNeonPool(preferPooled);
        await pool.query(sqlScript);
        return;
      }
      const pg = await getEmbeddedPglite();
      await pg.exec(sqlScript);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isTransientColdStartError(err)) {
        await sleepMs(attempt * 150);
        continue;
      }
      break;
    }
  }

  console.error(
    '[db] Multi-statement SQL error:',
    lastErr instanceof Error ? lastErr.message : 'unknown',
  );
  if (isTransientColdStartError(lastErr)) {
    throw new DatabaseUnavailableError('Database is unreachable during migration.', { cause: lastErr });
  }
  throw new Error('Database migration failed.', { cause: lastErr });
}
