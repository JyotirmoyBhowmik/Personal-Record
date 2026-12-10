#!/usr/bin/env node
/**
 * Secret Leak Scanner for built client bundles and static public assets.
 * Runs automatically as part of `npm run build` (`next build && node scripts/scan-build-secrets.mjs`).
 * Exits non-zero if any secret pattern, sensitive env var value, or secret NEXT_PUBLIC_* variable is found.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SCAN_DIRS = ['dist/static', '.next/static', 'public'];
const SKIP_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
]);

// Patterns required to trigger immediate build failure
const LITERAL_CHECKS = [
  { name: 'postgres-uri', regex: /\bpostgres(?:ql)?:\/\/[^\s"'`<>]+/gi },
  { name: 'scrypt-hash', regex: /\bscrypt\$[A-Za-z0-9+/=_:-]+/g },
  { name: 'resend-key', regex: /\bre_[A-Za-z0-9_-]{16,}/g },
  { name: 'session-secret-identifier', regex: /\bSESSION_SECRET\b/g },
  { name: 'config-enc-key-identifier', regex: /\bCONFIG_ENCRYPTION_KEY\b/g },
];

// Standalone high-entropy base64 string check (>= 44 base64 chars with '=' padding OR mixed case+digits+symbols inside quotes)
// Excludes data URIs (data:image/..., data:font/...), webpack/turbopack identifiers, and SHA integrity hashes.
const QUOTED_B64_RE = /(["'`])([A-Za-z0-9+/]{44,}={0,2})\1/g;

function isLikelySecretBase64(token, contextBefore) {
  if (/data:(?:image|font|application\/octet-stream);base64,/i.test(contextBefore)) {
    return false;
  }
  if (/integrity|sha(?:256|384|512)-/i.test(contextBefore)) {
    return false;
  }
  // Ignore the standard Base64 encoding alphabet table embedded by compression/crypto helpers
  if (token.startsWith('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/')) {
    return false;
  }
  // Ignore pure lowercase/uppercase identifiers or camelCase symbols without digits+mixed case+base64 punctuation
  const hasUpper = /[A-Z]/.test(token);
  const hasLower = /[a-z]/.test(token);
  const hasDigit = /[0-9]/.test(token);
  const hasB64Sym = /[+/=]/.test(token);
  // Require either padded base64 ending in '=' OR long (>= 44) mixed uppercase+lowercase+digit+(+/=)
  if (token.endsWith('=') && hasUpper && hasLower && hasDigit) return true;
  if (token.length >= 64 && hasUpper && hasLower && hasDigit && hasB64Sym) return true;
  return false;
}

const RUNTIME_SECRET_ENVS = [
  'DATABASE_URL',
  'DATABASE_URL_POOLED',
  'MIGRATION_DATABASE_URL',
  'NEON_MIGRATION_DATABASE_URL',
  'DATABASE_URL_UNPOOLED',
  'SESSION_SECRET',
  'CONFIG_ENCRYPTION_KEY',
  'CRON_SECRET',
  'SITE_PASSWORD_HASH',
  'ADMIN_PASSWORD_HASH',
  'RESEND_API_KEY',
  'GEMINI_API_KEY',
  'SMTP_PASS',
  'TELEGRAM_BOT_TOKEN',
];

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!SKIP_EXTS.has(ext)) {
        out.push(full);
      }
    }
  }
  return out;
}

function checkNextPublicEnvVars() {
  const errors = [];
  const nextPublicEntries = Object.entries(process.env).filter(([k]) => k.startsWith('NEXT_PUBLIC_'));

  // Also inspect .env* files if present locally to ensure no secret NEXT_PUBLIC_* definitions exist
  for (const envFile of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    const full = path.join(ROOT, envFile);
    if (!fs.existsSync(full)) continue;
    const raw = fs.readFileSync(full, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const k = trimmed.slice(0, eqIdx).trim();
      const v = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
      if (k.startsWith('NEXT_PUBLIC_') && !nextPublicEntries.some(([ek]) => ek === k)) {
        nextPublicEntries.push([k, v]);
      }
    }
  }

// Public client-side CAPTCHA site keys are intentionally public (not secrets),
// though their values are still scanned for accidental secret literals below.
const ALLOWED_PUBLIC_SITE_KEY_VARS = new Set([
  'NEXT_PUBLIC_TURNSTILE_SITE_KEY',
  'NEXT_PUBLIC_HCAPTCHA_SITE_KEY',
]);

  for (const [k, rawVal] of nextPublicEntries) {
    const v = rawVal || '';
    if (
      !ALLOWED_PUBLIC_SITE_KEY_VARS.has(k) &&
      /(SECRET|PASSWORD|TOKEN|KEY|HASH|DATABASE|DSN|PRIVATE|CREDENTIAL)/i.test(k)
    ) {
      errors.push(`Forbidden NEXT_PUBLIC_ variable name "${k}" looks like a secret.`);
    }
    if (
      /postgres(?:ql)?:\/\//i.test(v) ||
      v.includes('scrypt$') ||
      /\bre_[A-Za-z0-9_-]{16,}/.test(v) ||
      /\bAIza[0-9A-Za-z_-]{20,}/.test(v)
    ) {
      errors.push(`NEXT_PUBLIC_ variable "${k}" contains a secret-like value.`);
    }
  }
  return { count: nextPublicEntries.length, errors };
}

export function runBuildSecretScan(rootDir = ROOT) {
  const findings = [];
  const scannedDirs = [];

  const envSecretMap = new Map();
  for (const envName of RUNTIME_SECRET_ENVS) {
    if (process.env[envName]?.trim()) envSecretMap.set(envName, process.env[envName].trim());
  }
  for (const envFile of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    const full = path.join(rootDir, envFile);
    if (!fs.existsSync(full)) continue;
    for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const k = trimmed.slice(0, eqIdx).trim();
      const v = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
      if (RUNTIME_SECRET_ENVS.includes(k) && v && !envSecretMap.has(k)) {
        envSecretMap.set(k, v);
      }
    }
  }

  for (const rel of SCAN_DIRS) {
    const abs = path.join(rootDir, rel);
    if (!fs.existsSync(abs)) continue;
    scannedDirs.push(rel);
    const files = walkFiles(abs);

    for (const file of files) {
      const relFile = path.relative(rootDir, file).replace(/\\/g, '/');
      const content = fs.readFileSync(file, 'utf8');

      for (const check of LITERAL_CHECKS) {
        check.regex.lastIndex = 0;
        if (check.regex.test(content)) {
          findings.push(`${relFile}: matched ${check.name}`);
        }
      }

      for (const [envName, val] of envSecretMap.entries()) {
        if (val && val.length >= 12 && content.includes(val)) {
          findings.push(`${relFile}: leaked value of env ${envName}`);
        }
      }

      QUOTED_B64_RE.lastIndex = 0;
      let match;
      while ((match = QUOTED_B64_RE.exec(content)) !== null) {
        const token = match[2];
        const ctxStart = Math.max(0, match.index - 48);
        const contextBefore = content.slice(ctxStart, match.index);
        if (isLikelySecretBase64(token, contextBefore)) {
          findings.push(`${relFile}: suspicious long base64 literal (${token.slice(0, 12)}... len=${token.length})`);
          break;
        }
      }
    }
  }

  const nextPublicCheck = checkNextPublicEnvVars();
  for (const err of nextPublicCheck.errors) {
    findings.push(err);
  }

  return { scannedDirs, findings, nextPublicCount: nextPublicCheck.count };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]).endsWith('scan-build-secrets.mjs');
if (isCli) {
  const { scannedDirs, findings } = runBuildSecretScan();
  if (!scannedDirs.some((d) => d.includes('static'))) {
    console.error('[scan-build-secrets] FAIL: No built static directory (dist/static or .next/static) found.');
    process.exit(1);
  }
  if (findings.length > 0) {
    console.error('[scan-build-secrets] FAILED — potential secret leak(s) detected:');
    for (const f of findings) console.error('  -', f);
    process.exit(1);
  }
  console.log(`[scan-build-secrets] OK: Scanned [${scannedDirs.join(', ')}] — 0 leaks found.`);
}
