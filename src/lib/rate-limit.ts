import net from 'node:net';
import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import { deriveClientSubnet } from './ip-subnet';

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  count: number;
}

/**
 * Atomic PostgreSQL-backed fixed-window rate limiter (`rate_limits` table).
 * Performs a single `INSERT ... ON CONFLICT DO UPDATE` upsert per request.
 */
export async function checkDatabaseRateLimit(
  clientKeyOrIp: string,
  route: string,
  maxRequests = 30,
  windowMs = 60_000,
): Promise<RateLimitResult> {
  await ensureDatabaseMigrated();

  const rawClient = (clientKeyOrIp || '').trim();
  const isIp = net.isIP(rawClient) !== 0;
  const subnet = isIp ? deriveClientSubnet(rawClient) : '0.0.0.0/32';
  const dbKey = isIp ? route : `${route}:${rawClient || 'anon'}`;

  const nowMs = Date.now();
  const bucketMs = Math.max(1000, windowMs);
  const windowStartMs = Math.floor(nowMs / bucketMs) * bucketMs;
  const windowEndMs = windowStartMs + bucketMs;
  const windowStartIso = new Date(windowStartMs).toISOString();

  const res = await executeSql<{ count: number }>(
    `insert into rate_limits (key, subnet, window_start, count)
     values ($1, $2::cidr, $3::timestamptz, 1)
     on conflict (key, subnet, window_start) do update
       set count = rate_limits.count + 1
     returning count`,
    [dbKey, subnet, windowStartIso],
  );

  const count = Number(res.rows[0]?.count ?? 1);
  if (count > maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((windowEndMs - nowMs) / 1000));
    return { allowed: false, retryAfterSec, count };
  }

  return { allowed: true, retryAfterSec: 0, count };
}

/**
 * Purges expired rate-limit buckets (invoked by daily cron).
 */
export async function purgeExpiredRateLimits(olderThanMinutes = 120): Promise<number> {
  await ensureDatabaseMigrated();
  const cutoffIso = new Date(Date.now() - Math.max(5, olderThanMinutes) * 60_000).toISOString();
  const res = await executeSql(
    'delete from rate_limits where window_start < $1::timestamptz',
    [cutoffIso],
  );
  return res.rowCount;
}

export async function clearDatabaseRateLimitsForTests(): Promise<void> {
  await ensureDatabaseMigrated();
  await executeSql('delete from rate_limits');
}
