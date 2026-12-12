import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Issue 1 — Lockfile & CI Parity', () => {
  it('commits package-lock.json synced with package.json, removes bun.lock, and passes verify:lockfile + npm ci --dry-run', () => {
    const root = process.cwd();
    expect(fs.existsSync(path.join(root, 'bun.lock'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'package-lock.json'))).toBe(true);

    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      overrides?: Record<string, string>;
    };
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')) as {
      lockfileVersion: number;
      packages?: Record<
        string,
        {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
          overrides?: Record<string, string>;
        }
      >;
    };

    expect(lock.lockfileVersion).toBeGreaterThanOrEqual(2);
    const rootLock = lock.packages?.[''] ?? {};
    expect(rootLock.dependencies).toEqual(pkg.dependencies);
    expect(rootLock.devDependencies).toEqual(pkg.devDependencies);
    for (const key of Object.keys(pkg.overrides ?? {})) {
      expect(lock.packages?.[`node_modules/${key}`]).toBeDefined();
    }

    // Confirm check-lockfile script passes and all 4 CI jobs invoke it + npm ci
    const checkOut = execSync('node scripts/check-lockfile.mjs', {
      cwd: root,
      encoding: 'utf8',
    });
    expect(checkOut).toContain('OK:');

    const ciYaml = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
    expect(ciYaml.match(/npm run verify:lockfile/g)?.length).toBe(4);
    expect(ciYaml.match(/npm ci --no-audit --no-fund/g)?.length).toBe(4);
  });
});
