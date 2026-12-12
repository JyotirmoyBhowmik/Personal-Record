#!/usr/bin/env node
/**
 * Verifies package-lock.json exists, has valid lockfileVersion >= 2,
 * contains no bun.lock conflict, and stays strictly in sync with package.json
 * (checked both structurally and via `npm ci --dry-run`).
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pkgPath = path.join(root, 'package.json');
const lockPath = path.join(root, 'package-lock.json');
const bunLockPath = path.join(root, 'bun.lock');

if (fs.existsSync(bunLockPath)) {
  console.error('[verify:lockfile] ERROR: Legacy bun.lock detected. Remove bun.lock and commit package-lock.json.');
  process.exit(1);
}

if (!fs.existsSync(lockPath)) {
  console.error('[verify:lockfile] ERROR: package-lock.json is missing. Run `npm install` and commit it.');
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));

if (!lock.lockfileVersion || lock.lockfileVersion < 2) {
  console.error(`[verify:lockfile] ERROR: Unexpected lockfileVersion: ${lock.lockfileVersion}`);
  process.exit(1);
}

const rootEntry = lock.packages?.[''] ?? {};
const sections = ['dependencies', 'devDependencies'];
for (const section of sections) {
  const pkgMap = pkg[section] ?? {};
  const lockMap = rootEntry[section] ?? {};
  const pkgKeys = Object.keys(pkgMap).sort();
  const lockKeys = Object.keys(lockMap).sort();
  if (JSON.stringify(pkgKeys) !== JSON.stringify(lockKeys)) {
    console.error(`[verify:lockfile] ERROR: package.json "${section}" keys differ from package-lock.json.`);
    console.error('  package.json:', pkgKeys);
    console.error('  lockfile:    ', lockKeys);
    process.exit(1);
  }
  for (const key of pkgKeys) {
    if (pkgMap[key] !== lockMap[key]) {
      console.error(
        `[verify:lockfile] ERROR: Version spec mismatch for ${section}.${key}: package.json has "${pkgMap[key]}" vs package-lock.json "${lockMap[key]}".`,
      );
      process.exit(1);
    }
  }
}

for (const [key, spec] of Object.entries(pkg.overrides ?? {})) {
  if (rootEntry.overrides && rootEntry.overrides[key] !== spec) {
    console.error(
      `[verify:lockfile] ERROR: Override mismatch for ${key}: package.json has "${spec}" vs package-lock.json "${rootEntry.overrides[key]}".`,
    );
    process.exit(1);
  }
  const lockedPkg = lock.packages?.[`node_modules/${key}`];
  if (!lockedPkg?.version) {
    console.error(
      `[verify:lockfile] ERROR: Overridden package "${key}" is missing from package-lock.json.`,
    );
    process.exit(1);
  }
}

try {
  execSync('npm ci --dry-run --no-audit --no-fund', {
    cwd: root,
    stdio: 'pipe',
    encoding: 'utf8',
  });
} catch (err) {
  console.error('[verify:lockfile] ERROR: `npm ci --dry-run` failed — package.json and package-lock.json are out of sync.');
  if (err && typeof err === 'object' && 'stderr' in err) {
    console.error(String(err.stderr));
  }
  process.exit(1);
}

console.log(
  `[verify:lockfile] OK: package-lock.json (v${lock.lockfileVersion}) matches package.json across all dependencies and passes \`npm ci --dry-run\`.`,
);
