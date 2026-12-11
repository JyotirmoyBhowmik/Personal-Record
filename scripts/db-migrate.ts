#!/usr/bin/env node
import 'dotenv/config';
import {
  executeSql,
  getNeonDatabaseUrl,
  isMigrationDatabaseConfigured,
  isPgliteAllowed,
} from '../src/db/index';
import { runDatabaseMigrations } from '../src/db/migrate';

async function main() {
  const migrationUrl = getNeonDatabaseUrl(false);
  if (!migrationUrl && !isPgliteAllowed()) {
    console.error(
      '[db:migrate] ERROR: Missing MIGRATION_DATABASE_URL / DATABASE_URL. Refusing to run without a PostgreSQL target.',
    );
    process.exit(1);
  }

  const targetHost = migrationUrl ? new URL(migrationUrl).hostname : 'embedded-pglite';
  const modeLabel = isMigrationDatabaseConfigured()
    ? process.env.MIGRATION_DATABASE_URL?.trim() || process.env.NEON_MIGRATION_DATABASE_URL?.trim()
      ? 'migration-only-connection'
      : 'direct-or-database-url'
    : 'pglite-explicit-test';

  const report = await runDatabaseMigrations({
    applySeed: true,
    forceReapply: true,
  });

  const rowsRes = await executeSql<{ filename: string; checksum: string; applied_at: string }>(
    'select filename, checksum, applied_at from schema_migrations order by filename asc',
    [],
    { preferPooled: false },
  );

  console.log(
    `[db:migrate] Completed (${report.totalFiles} migration files processed; applied=${report.applied.length}, reapplied=${report.reapplied.length}, seeded=${report.seeded}, mode=${modeLabel}, host=${targetHost}).`,
  );
  console.log('[db:migrate] schema_migrations rows:');
  for (const row of rowsRes.rows) {
    console.log(
      `  - ${row.filename} | applied_at=${new Date(row.applied_at).toISOString()} | sha256=${String(row.checksum).slice(0, 12)}...`,
    );
  }
  if (report.migratedIngestTokens && report.migratedIngestTokens.length > 0) {
    console.log('[db:migrate] Regenerated legacy ingest tokens (shown ONCE):');
    for (const tok of report.migratedIngestTokens) {
      console.log(`  - [${tok.endpoint}] ${tok.label} (${tok.tokenId}): ${tok.plaintextToken}`);
    }
  }
}

main().catch((err) => {
  console.error('[db:migrate] Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
