#!/usr/bin/env node
import 'dotenv/config';
import { unlockBlockedSubnet } from '../src/db/migrate';

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const cidr = args[0]?.trim();
  if (!cidr) {
    console.error('Usage: npm run db:unlock -- <cidr>  (e.g. npm run db:unlock -- 203.0.113.0/24)');
    process.exit(1);
  }

  const result = await unlockBlockedSubnet(cidr, 'manual');
  if (result.released) {
    console.log(`[db:unlock] Released blocked subnet ${result.subnet} (released_by='manual').`);
  } else {
    console.log(
      `[db:unlock] No active block found for subnet ${result.subnet} (failure counter cleared).`,
    );
  }
}

main().catch((err) => {
  console.error('[db:unlock] Failed to unlock subnet:', err instanceof Error ? err.message : err);
  process.exit(1);
});
