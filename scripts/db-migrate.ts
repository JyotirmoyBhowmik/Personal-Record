#!/usr/bin/env node
import 'dotenv/config';
import { runDatabaseMigrations } from '../src/db/migrate';

async function main() {
  const report = await runDatabaseMigrations({
    applySeed: true,
    forceReapply: true,
  });
  console.log(
    `[db:migrate] Completed (${report.totalFiles} migration files processed; applied=${report.applied.length}, reapplied=${report.reapplied.length}, seeded=${report.seeded}).`,
  );
}

main().catch((err) => {
  console.error('[db:migrate] Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
