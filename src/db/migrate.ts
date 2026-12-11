import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { executeMultiStatementSql, executeSql } from './index';
import { migrateLegacyIngestTokens, type MigratedIngestTokenNotice } from '../lib/ingest-tokens';

export interface MigrationRunReport {
  applied: string[];
  reapplied: string[];
  totalFiles: number;
  seeded: boolean;
  migratedIngestTokens?: MigratedIngestTokenNotice[];
}

const globalForMigration = globalThis as typeof globalThis & {
  __PR_MIGRATIONS_BOOTSTRAPPED__?: Promise<MigrationRunReport>;
};

function computeSha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Applies all numbered SQL files in db/migrations/*.sql in ascending order
 * and records every applied file in the `schema_migrations` table.
 * Because every migration is required to be 100% idempotent (IF NOT EXISTS),
 * `forceReapply: true` re-executes all migration files and updates `applied_at`.
 */
export async function runDatabaseMigrations(options?: {
  migrationsDir?: string;
  seedFile?: string;
  applySeed?: boolean;
  forceReapply?: boolean;
}): Promise<MigrationRunReport> {
  const rootDir = process.cwd();
  const migrationsDir = options?.migrationsDir ?? path.join(rootDir, 'db', 'migrations');
  const seedFile = options?.seedFile ?? path.join(rootDir, 'db', 'seed.sql');
  const applySeed = options?.applySeed ?? true;
  const forceReapply = options?.forceReapply ?? true;

  await executeMultiStatementSql(
    `
    create extension if not exists pgcrypto;
    create table if not exists schema_migrations (
      filename text primary key,
      checksum text not null,
      applied_at timestamptz not null default now()
    );
  `,
    { preferPooled: false },
  );

  const existingRes = await executeSql<{ filename: string; checksum: string }>(
    'select filename, checksum from schema_migrations order by filename asc',
    [],
    { preferPooled: false },
  );
  const existingMap = new Map(existingRes.rows.map((r) => [r.filename, r.checksum]));

  const entries = await fs.readdir(/*turbopackIgnore: true*/ migrationsDir);
  const sqlFiles = entries
    .filter((f) => /^\d{4}_.+\.sql$/i.test(f))
    .sort((a, b) => a.localeCompare(b));

  const applied: string[] = [];
  const reapplied: string[] = [];

  for (const filename of sqlFiles) {
    const fullPath = path.join(/*turbopackIgnore: true*/ migrationsDir, filename);
    const sqlContent = await fs.readFile(/*turbopackIgnore: true*/ fullPath, 'utf8');
    const checksum = computeSha256(sqlContent);
    const alreadyExists = existingMap.has(filename);

    if (alreadyExists && !forceReapply && existingMap.get(filename) === checksum) {
      continue;
    }

    await executeMultiStatementSql(sqlContent, { preferPooled: false });
    await executeSql(
      `insert into schema_migrations (filename, checksum, applied_at)
       values ($1, $2, now())
       on conflict (filename) do update set
         checksum = excluded.checksum,
         applied_at = now()`,
      [filename, checksum],
      { preferPooled: false },
    );

    if (alreadyExists) {
      reapplied.push(filename);
    } else {
      applied.push(filename);
    }
  }

  let seeded = false;
  if (applySeed) {
    try {
      const seedSql = await fs.readFile(/*turbopackIgnore: true*/ seedFile, 'utf8');
      if (seedSql.trim()) {
        await executeMultiStatementSql(seedSql, { preferPooled: false });
        seeded = true;
      }
    } catch {
      seeded = false;
    }
  }

  let migratedIngestTokens: MigratedIngestTokenNotice[] = [];
  try {
    migratedIngestTokens = await migrateLegacyIngestTokens();
  } catch {
    // Non-fatal if tables are not present yet in isolated test subsets
  }

  return {
    applied,
    reapplied,
    totalFiles: sqlFiles.length,
    seeded,
    ...(migratedIngestTokens.length > 0 ? { migratedIngestTokens } : {}),
  };
}

/**
 * Ensures the database schema is migrated once per server process lifecycle.
 */
export async function ensureDatabaseMigrated(): Promise<MigrationRunReport> {
  if (!globalForMigration.__PR_MIGRATIONS_BOOTSTRAPPED__) {
    globalForMigration.__PR_MIGRATIONS_BOOTSTRAPPED__ = runDatabaseMigrations({
      applySeed: true,
      forceReapply: false,
    });
  }
  return globalForMigration.__PR_MIGRATIONS_BOOTSTRAPPED__;
}

/**
 * Releases a blocked CIDR subnet directly in ip_blocks (emergency unlock).
 */
export async function unlockBlockedSubnet(
  cidr: string,
  releasedBy = 'manual',
): Promise<{ released: boolean; subnet: string; rowCount: number }> {
  await ensureDatabaseMigrated();
  const normalized = cidr.trim();
  if (!normalized) {
    throw new Error('CIDR subnet is required (e.g. 203.0.113.0/24).');
  }
  const res = await executeSql<{ subnet: string }>(
    `update ip_blocks
     set released_at = now(), released_by = $2
     where subnet = $1::cidr
     returning subnet::text as subnet`,
    [normalized, releasedBy],
  );
  await executeSql('delete from ip_failures where subnet = $1::cidr', [normalized]);
  return {
    released: res.rowCount > 0,
    subnet: res.rows[0]?.subnet ?? normalized,
    rowCount: res.rowCount,
  };
}
