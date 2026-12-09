import { Pool, type QueryResult, type QueryResultRow } from 'pg';

const globalForPg = globalThis as typeof globalThis & {
  __PR_PG_POOL__?: Pool;
  __PR_PG_URL__?: string;
};

/**
 * Returns the configured Neon / PostgreSQL connection string from server-only
 * environment variables, preferring the pooled endpoint for serverless runtime.
 */
export function getDatabaseUrl(): string | null {
  const url =
    process.env.DATABASE_URL_POOLED?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    '';
  return url || null;
}

export function isDatabaseConfigured(): boolean {
  return getDatabaseUrl() !== null;
}

/**
 * Lazily creates a singleton pg.Pool. Never probes or connects at module load
 * or server startup.
 */
export function getPgPool(): Pool | null {
  const connectionString = getDatabaseUrl();
  if (!connectionString) return null;

  if (globalForPg.__PR_PG_POOL__ && globalForPg.__PR_PG_URL__ === connectionString) {
    return globalForPg.__PR_PG_POOL__;
  }

  const requiresSsl =
    connectionString.includes('sslmode=require') ||
    connectionString.includes('.neon.tech') ||
    process.env.NODE_ENV === 'production';

  const pool = new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 8_000,
    ssl: requiresSsl ? { rejectUnauthorized: true } : undefined,
  });

  pool.on('error', (err) => {
    console.error('[postgres] Idle client error:', err.message);
  });

  globalForPg.__PR_PG_POOL__ = pool;
  globalForPg.__PR_PG_URL__ = connectionString;
  return pool;
}

/**
 * Executes a strictly parameterized PostgreSQL query and wraps low-level driver
 * failures so connection strings or internal schema details never leak to callers.
 */
export async function queryPostgres<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  const pool = getPgPool();
  if (!pool) {
    throw new Error('Database is not configured.');
  }
  try {
    return await pool.query<T>(text, params);
  } catch (err) {
    console.error('[postgres] Query execution failed:', err instanceof Error ? err.message : 'unknown');
    throw new Error('Database operation failed.', { cause: err });
  }
}
