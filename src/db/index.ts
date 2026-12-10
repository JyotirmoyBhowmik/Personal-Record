import { neon, Pool as NeonPool } from '@neondatabase/serverless';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { drizzle as drizzleNeonHttp } from 'drizzle-orm/neon-http';
import { drizzle as drizzleNeonPool } from 'drizzle-orm/neon-serverless';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import * as schema from './schema';

if (typeof window !== 'undefined') {
  throw new Error('src/db/index.ts is strictly server-only and must never be imported in browser bundles.');
}

const globalForDb = globalThis as typeof globalThis & {
  __PR_NEON_POOL__?: NeonPool;
  __PR_NEON_POOL_URL__?: string;
  __PR_PGLITE__?: PGlite;
  __PR_PGLITE_READY__?: Promise<PGlite>;
};

/**
 * Resolves the server-side Neon PostgreSQL connection string.
 * Explicitly ignores any NEXT_PUBLIC_* variable.
 */
export function getNeonDatabaseUrl(preferPooled = true): string | null {
  const pooled = process.env.DATABASE_URL_POOLED?.trim() || process.env.POSTGRES_URL?.trim() || '';
  const direct =
    process.env.DATABASE_URL?.trim() ||
    process.env.DATABASE_URL_UNPOOLED?.trim() ||
    process.env.POSTGRES_URL_NON_POOLING?.trim() ||
    '';
  const chosen = preferPooled ? pooled || direct : direct || pooled;
  if (!chosen) return null;
  if (!process.env.VERCEL && !process.env.VERCEL_ENV && chosen.includes('@pglite.local')) {
    return null;
  }
  return chosen;
}

export function isNeonConfigured(): boolean {
  return getNeonDatabaseUrl() !== null;
}

/**
 * Edge-compatible HTTP Drizzle client using @neondatabase/serverless neon() HTTP driver.
 */
export function getEdgeHttpDb() {
  const url = getNeonDatabaseUrl(true);
  if (!url) {
    throw new Error('DATABASE_URL is required for Edge HTTP database access.');
  }
  const sql = neon(url);
  return drizzleNeonHttp(sql, { schema });
}

/**
 * Node-runtime pooled Drizzle client using @neondatabase/serverless Pool.
 */
export function getNeonPool(): NeonPool {
  const url = getNeonDatabaseUrl(true);
  if (!url) {
    throw new Error('DATABASE_URL is not configured.');
  }
  if (globalForDb.__PR_NEON_POOL__ && globalForDb.__PR_NEON_POOL_URL__ === url) {
    return globalForDb.__PR_NEON_POOL__;
  }
  const pool = new NeonPool({
    connectionString: url,
    max: 5,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 8_000,
  });
  globalForDb.__PR_NEON_POOL__ = pool;
  globalForDb.__PR_NEON_POOL_URL__ = url;
  return pool;
}

/**
 * Returns a singleton embedded PostgreSQL 16 (PGlite + pgcrypto) instance when
 * DATABASE_URL is not configured (e.g., local sandbox preview & CI integration tests).
 */
export async function getEmbeddedPglite(): Promise<PGlite> {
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
 * - Uses embedded PGlite PostgreSQL 16 (with pgcrypto) in local sandbox / test runs.
 */
export async function getDrizzleDb() {
  if (isNeonConfigured()) {
    const pool = getNeonPool();
    return drizzleNeonPool(pool, { schema });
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
  if (code === '57P03' || code === '08006' || code === '08001' || code === '08003') {
    return true;
  }
  return (
    msg.includes('connection terminated') ||
    msg.includes('connection reset') ||
    msg.includes('cannot connect now') ||
    msg.includes('starting up') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed')
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a parameterized SQL statement against Neon Pool (when DATABASE_URL is set)
 * or embedded PGlite Postgres, with automatic cold-start retry (Neon wakes in <300ms after idle)
 * and sanitized error wrapping so stack traces or credentials never leak.
 */
export async function executeSql<T = Record<string, unknown>>(
  sqlText: string,
  params: unknown[] = [],
): Promise<RawSqlResult<T>> {
  const maxAttempts = 3;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (isNeonConfigured()) {
        const pool = getNeonPool();
        const res = await pool.query(sqlText, params);
        return {
          rows: (res.rows ?? []) as T[],
          rowCount: res.rowCount ?? res.rows?.length ?? 0,
        };
      }
      const pg = await getEmbeddedPglite();
      const res = await pg.query<T>(sqlText, params);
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

  const rawMsg = lastErr instanceof Error ? lastErr.message : 'unknown';
  const rawCode = (lastErr as { code?: string })?.code;
  console.error('[db] SQL execution error:', rawMsg);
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
 * with cold-start retry.
 */
export async function executeMultiStatementSql(sqlScript: string): Promise<void> {
  const maxAttempts = 3;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (isNeonConfigured()) {
        const pool = getNeonPool();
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
  throw new Error('Database migration failed.', { cause: lastErr });
}
