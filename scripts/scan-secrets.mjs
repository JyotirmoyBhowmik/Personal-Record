#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT_DIR = process.cwd();

const IGNORED_DIRS = new Set([
  'node_modules',
  '.next',
  'dist',
  'build',
  'coverage',
  '.git',
  '.aistudio',
  '.antigravity',
  '.vscode',
  'test-results',
  'playwright-report',
  'blob-report',
]);

// Synthetic test fixture files that intentionally contain fake scanner sample strings
const ALLOWLIST_FIXTURE_FILES = new Set([
  'src/lib/engines/secretsEngine.ts',
  'src/modules/professional/SecretsScannerModule.tsx',
  'tests/professional-network-security.test.ts',
  'tests/final-go-live-audit.test.ts',
  'scripts/scan-secrets.mjs',
]);

const SECRET_RULES = [
  {
    id: 'aws-access-key',
    label: 'AWS Access Key ID',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  },
  {
    id: 'github-pat',
    label: 'GitHub Personal Access Token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255}\b/,
  },
  {
    id: 'google-api-key',
    label: 'Google / Gemini API Key',
    regex: /\bAIza[0-9A-Za-z\-_]{35}\b/,
  },
  {
    id: 'private-key-pem',
    label: 'PEM Private Key Header',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PRIVATE )?PRIVATE KEY-----/,
  },
  {
    id: 'postgres-live-uri',
    label: 'Hardcoded Postgres Connection URI with password',
    regex: /postgres(?:ql)?:\/\/[^:\s'"]+:[^@\s'"]+@ep-[a-z0-9-]+\.[a-z0-9-]+\.aws\.neon\.tech/i,
  },
  {
    id: 'slack-token',
    label: 'Slack Bot/User Token',
    regex: /\bxox[baprs]-[0-9]{10,13}-[0-9]{10,13}-[a-zA-Z0-9]{24,34}\b/,
  },
];

function walkFiles(dir, fileList = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, fileList);
    } else if (entry.isFile()) {
      fileList.push(fullPath);
    }
  }
  return fileList;
}

function isLocalGitignoredEnvFile(rootDir, relPath) {
  if (process.env.CI) return false;
  if (relPath !== '.env' && relPath !== '.env.local') return false;
  if (!fs.existsSync(path.join(rootDir, '.git'))) return true;

  try {
    execFileSync('git', ['ls-files', '--error-unmatch', relPath], {
      cwd: rootDir,
      stdio: 'ignore',
    });
    // Tracked by Git -> violation!
    return false;
  } catch (err) {
    // If git binary is missing from PATH (e.g. Windows Vitest), verify .gitignore excludes .env*
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      try {
        const gi = fs.readFileSync(path.join(rootDir, '.gitignore'), 'utf8');
        return /^\.env\*?$/m.test(gi);
      } catch {
        return false;
      }
    }
    // Not tracked; confirm it is ignored by .gitignore
    try {
      execFileSync('git', ['check-ignore', '-q', relPath], {
        cwd: rootDir,
        stdio: 'ignore',
      });
      return true;
    } catch {
      return false;
    }
  }
}

export function runSecretScan(rootDir = ROOT_DIR) {
  const files = walkFiles(rootDir);
  const violations = [];

  for (const fullPath of files) {
    const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
    const baseName = path.basename(relPath);

    // 1. Fail if any .env file other than .env.example is tracked or present in CI
    if (baseName.startsWith('.env') && baseName !== '.env.example') {
      if (isLocalGitignoredEnvFile(rootDir, relPath)) {
        continue;
      }
      violations.push({
        file: relPath,
        rule: 'tracked-env-file',
        detail: `Tracked or local environment file "${relPath}" must not exist in repository.`,
      });
      continue;
    }

    if (ALLOWLIST_FIXTURE_FILES.has(relPath)) continue;
    if (/\.(?:png|jpg|jpeg|webp|ico|woff2?|ttf|zip|lock)$/i.test(relPath)) continue;

    let content = '';
    try {
      content = fs.readFileSync(fullPath, 'utf8');
    } catch {
      continue;
    }

    for (const rule of SECRET_RULES) {
      if (rule.regex.test(content)) {
        violations.push({
          file: relPath,
          rule: rule.id,
          detail: `Matched ${rule.label}`,
        });
      }
    }
  }

  return {
    scannedCount: files.length,
    violations,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = runSecretScan();
  if (result.violations.length > 0) {
    console.error(`[scan:secrets] FAILED — ${result.violations.length} secret violation(s) found:`);
    for (const v of result.violations) {
      console.error(`  - ${v.file} [${v.rule}]: ${v.detail}`);
    }
    process.exit(1);
  }
  console.log(`[scan:secrets] OK — scanned ${result.scannedCount} files, 0 secrets or .env leaks found.`);
}
