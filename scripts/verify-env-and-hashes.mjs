#!/usr/bin/env node
/**
 * Environment & Password Hash Validator (Zero-Secret Output).
 *
 * Reads an optional pulled .env file (e.g. from `vercel env pull .env.tmp.prod --environment=production`)
 * or process.env, validates every required variable name and scrypt hash format, prints ONLY
 * variable names and VALID / INVALID / PASS / FAIL status (never secret values), and immediately
 * unlinks the temporary file if `--delete-after` is passed.
 *
 * Usage:
 *   vercel env pull .env.tmp.prod --environment=production --yes
 *   npm run verify:env -- .env.tmp.prod --delete-after
 */
import fs from 'node:fs';
import path from 'node:path';

export function parseEnvFile(content) {
  const map = new Map();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    map.set(key, val);
  }
  return map;
}

export function validateScryptHashFormat(rawHash) {
  if (typeof rawHash !== 'string' || !rawHash.trim()) {
    return { valid: false, reason: 'missing or empty' };
  }
  const trimmed = rawHash.trim();
  const parts = trimmed.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return {
      valid: false,
      reason: 'does not match scrypt$N$r$p$saltB64$hashB64 (6 $-delimited segments)',
    };
  }
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (
    !Number.isInteger(n) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    n < 1024 ||
    n > 131072 ||
    r < 1 ||
    r > 32 ||
    p < 1 ||
    p > 8
  ) {
    return { valid: false, reason: 'invalid scrypt cost parameters (N/r/p)' };
  }
  try {
    const salt = Buffer.from(parts[4], 'base64');
    const derived = Buffer.from(parts[5], 'base64');
    if (salt.length < 8 || derived.length < 16) {
      return { valid: false, reason: 'decoded salt or hash buffer too short' };
    }
    return { valid: true, reason: 'valid scrypt$N$r$p$salt$hash format' };
  } catch {
    return { valid: false, reason: 'invalid base64 encoding in salt or hash' };
  }
}

export function verifyEnvAndHashes(envMap) {
  const get = (k) => (envMap instanceof Map ? envMap.get(k) : envMap[k]) ?? '';

  const requiredNames = [
    'DATABASE_URL',
    'ENFORCE_PASSWORD_GATE',
    'SITE_PASSWORD_HASH',
    'ADMIN_PASSWORD_HASH',
    'SESSION_SECRET',
    'CONFIG_ENCRYPTION_KEY',
    'CRON_SECRET',
  ];

  const results = [];
  for (const name of requiredNames) {
    const val = String(get(name) || '').trim();
    if (!val) {
      results.push({ name, status: 'FAIL', detail: 'missing or empty' });
      continue;
    }
    if (name === 'DATABASE_URL') {
      const ok = val.startsWith('postgres://') || val.startsWith('postgresql://');
      results.push({
        name,
        status: ok ? 'PASS' : 'FAIL',
        detail: ok ? 'valid PostgreSQL URI scheme' : 'must start with postgres:// or postgresql://',
      });
    } else if (name === 'ENFORCE_PASSWORD_GATE') {
      const low = val.toLowerCase();
      const ok = low === 'true' || low === '1' || low === 'yes' || low === 'on';
      results.push({
        name,
        status: ok ? 'PASS' : 'FAIL',
        detail: ok ? 'gate enabled' : 'must be set to "true"',
      });
    } else if (name === 'SITE_PASSWORD_HASH' || name === 'ADMIN_PASSWORD_HASH') {
      const check = validateScryptHashFormat(val);
      results.push({
        name,
        status: check.valid ? 'VALID' : 'INVALID',
        detail: check.reason,
      });
    } else if (name === 'CONFIG_ENCRYPTION_KEY') {
      const buf = Buffer.from(val, 'base64');
      const ok = buf.length === 32;
      results.push({
        name,
        status: ok ? 'PASS' : 'FAIL',
        detail: ok ? 'decodes to 32 bytes (base64)' : `decodes to ${buf.length} bytes (expected 32-byte base64)`,
      });
    } else if (name === 'SESSION_SECRET' || name === 'CRON_SECRET') {
      const ok = val.length >= 16;
      results.push({
        name,
        status: ok ? 'PASS' : 'FAIL',
        detail: ok ? 'length >= 16 chars' : 'too short (minimum 16 chars)',
      });
    } else {
      results.push({ name, status: 'PASS', detail: 'present' });
    }
  }

  const siteHash = String(get('SITE_PASSWORD_HASH') || '').trim();
  const adminHash = String(get('ADMIN_PASSWORD_HASH') || '').trim();
  const hashesDistinct = Boolean(siteHash && adminHash && siteHash !== adminHash);
  results.push({
    name: 'SITE_VS_ADMIN_HASH_DISTINCT',
    status: hashesDistinct ? 'VALID' : 'INVALID',
    detail: hashesDistinct
      ? 'SITE_PASSWORD_HASH and ADMIN_PASSWORD_HASH are distinct'
      : 'SITE_PASSWORD_HASH and ADMIN_PASSWORD_HASH must both exist and differ',
  });

  const allValid = results.every((r) => r.status === 'PASS' || r.status === 'VALID');
  return { allValid, results };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const deleteAfter = args.includes('--delete-after');
  const fileArg = args.find((a) => !a.startsWith('--'));

  let envMap = new Map(Object.entries(process.env));
  let resolvedPath = null;

  if (fileArg) {
    resolvedPath = path.resolve(process.cwd(), fileArg);
    if (!fs.existsSync(resolvedPath)) {
      console.error(`[verify:env] File not found: ${fileArg}`);
      process.exit(1);
    }
    try {
      const content = fs.readFileSync(resolvedPath, 'utf8');
      envMap = parseEnvFile(content);
    } finally {
      if (deleteAfter && resolvedPath && fs.existsSync(resolvedPath)) {
        fs.unlinkSync(resolvedPath);
        console.log(`[verify:env] Deleted temporary file: ${fileArg}`);
      }
    }
  }

  const report = verifyEnvAndHashes(envMap);
  console.log('Variable / Check                     | Status  | Detail');
  console.log('-------------------------------------+---------+---------------------------------------------');
  for (const row of report.results) {
    console.log(
      `${row.name.padEnd(36)} | ${row.status.padEnd(7)} | ${row.detail}`,
    );
  }

  if (!report.allValid) {
    process.exit(1);
  }
}
