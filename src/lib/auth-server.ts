import crypto from 'node:crypto';
import net from 'node:net';
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  type SessionPayload,
  type SessionRole,
  verifySessionToken,
} from './auth-token';
import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const HASH_PREFIX = 'scrypt';

function scryptDerive(
  password: string,
  salt: Buffer,
  keylen: number,
  options: crypto.ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

const globalForAuth = globalThis as typeof globalThis & {
  __PR_CLAIMED_PASSWORD_HASH__?: string | null;
  __PR_PREVIEW_SESSION_ID__?: string | null;
};

/**
 * Ensures an IP string is a valid IPv4 or IPv6 literal before casting to Postgres `inet`.
 */
export function normalizeInetIp(rawIp?: string | null): string {
  const candidate = (rawIp || '').trim().replace(/^::ffff:/i, '');
  if (net.isIP(candidate) !== 0) {
    return candidate;
  }
  return '127.0.0.1';
}

/**
 * Hashes a plaintext password using salted scrypt.
 * Format: `scrypt$N$r$p$<saltBase64>$<derivedKeyBase64>`
 */
export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== 'string' || password.length < 8 || password.length > 256) {
    throw new Error('Password must be between 8 and 256 characters.');
  }
  const salt = crypto.randomBytes(16);
  const derived = await scryptDerive(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `${HASH_PREFIX}$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

/**
 * Verifies a plaintext password against a stored `scrypt$...` hash in constant time.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.trim().split('$');
  if (parts.length !== 6 || parts[0] !== HASH_PREFIX) return false;

  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  if (n < 1024 || n > 131072 || r < 1 || r > 32 || p < 1 || p > 8) return false;

  try {
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    if (salt.length < 8 || expected.length < 16) return false;

    const derived = await scryptDerive(password, salt, expected.length, {
      N: n,
      r,
      p,
      maxmem: 64 * 1024 * 1024,
    });

    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function hasExternalDatabaseUrl(): boolean {
  return Boolean(
    process.env.DATABASE_URL?.trim() ||
      process.env.DATABASE_URL_POOLED?.trim() ||
      process.env.POSTGRES_URL?.trim(),
  );
}

async function getClaimedBootstrapHash(): Promise<string | null> {
  if (globalForAuth.__PR_CLAIMED_PASSWORD_HASH__) {
    return globalForAuth.__PR_CLAIMED_PASSWORD_HASH__;
  }
  if (!hasExternalDatabaseUrl()) {
    return globalForAuth.__PR_CLAIMED_PASSWORD_HASH__ ?? null;
  }
  try {
    await ensureDatabaseMigrated();
    const res = await executeSql<{ value: string | null }>(
      'select value from app_settings where key = $1 limit 1',
      ['security.claimed_password_hash'],
    );
    const found = res.rows[0]?.value ?? null;
    if (found) {
      globalForAuth.__PR_CLAIMED_PASSWORD_HASH__ = found;
      return found;
    }
  } catch {
    // Fall back to in-memory state if DB is temporarily unreachable
  }
  return globalForAuth.__PR_CLAIMED_PASSWORD_HASH__ ?? null;
}

export interface GateStatus {
  envConfigured: boolean;
  adminConfigured: boolean;
  claimedConfigured: boolean;
  gateConfigured: boolean;
  needsFirstRunSetup: boolean;
}

export async function getPasswordGateStatus(): Promise<GateStatus> {
  const envSite =
    process.env.SITE_PASSWORD_HASH?.trim() || process.env.SITE_PASSWORD?.trim() || '';
  const envAdmin =
    process.env.ADMIN_PASSWORD_HASH?.trim() || process.env.ADMIN_PASSWORD?.trim() || '';
  const envConfigured = Boolean(envSite || envAdmin);
  const claimed = envConfigured ? null : await getClaimedBootstrapHash();
  const claimedConfigured = Boolean(claimed);
  const gateConfigured = envConfigured || claimedConfigured;
  return {
    envConfigured,
    adminConfigured: Boolean(envAdmin),
    claimedConfigured,
    gateConfigured,
    needsFirstRunSetup: !gateConfigured,
  };
}

/**
 * One-time atomic bootstrap setup when neither SITE_PASSWORD_HASH nor
 * ADMIN_PASSWORD_HASH is configured in environment variables yet.
 * Permanently locks once claimed or whenever env hashes are set.
 */
export async function claimFirstRunPassword(
  password: string,
): Promise<{ ok: boolean; error?: string }> {
  const status = await getPasswordGateStatus();
  if (status.gateConfigured) {
    return { ok: false, error: 'Password gate is already configured.' };
  }

  let hashed: string;
  try {
    hashed = await hashPassword(password);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid password.' };
  }

  if (!hasExternalDatabaseUrl()) {
    if (globalForAuth.__PR_CLAIMED_PASSWORD_HASH__) {
      return { ok: false, error: 'Password gate was already claimed.' };
    }
    globalForAuth.__PR_CLAIMED_PASSWORD_HASH__ = hashed;
    return { ok: true };
  }

  try {
    await ensureDatabaseMigrated();
    const res = await executeSql<{ key: string }>(
      `insert into app_settings (key, value, is_secret, updated_by)
       values ($1, $2, true, 'first_run_claim')
       on conflict (key) do nothing
       returning key`,
      ['security.claimed_password_hash', hashed],
    );
    if (res.rowCount === 0) {
      return { ok: false, error: 'Password gate was already claimed.' };
    }
    globalForAuth.__PR_CLAIMED_PASSWORD_HASH__ = hashed;
    return { ok: true };
  } catch {
    if (globalForAuth.__PR_CLAIMED_PASSWORD_HASH__) {
      return { ok: false, error: 'Password gate was already claimed.' };
    }
    globalForAuth.__PR_CLAIMED_PASSWORD_HASH__ = hashed;
    return { ok: true };
  }
}

function timingSafeMatchPlaintext(input: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(input, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

async function verifyEnvCredential(password: string, configuredValue: string): Promise<boolean> {
  const trimmed = configuredValue.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith(`${HASH_PREFIX}$`)) {
    return verifyPassword(password, trimmed);
  }
  return timingSafeMatchPlaintext(password, trimmed);
}

/**
 * Authenticates a login password against env-configured hashes/passwords (which always take
 * precedence) or the one-time claimed bootstrap hash.
 */
export async function authenticateGatePassword(
  password: string,
): Promise<{ ok: true; role: SessionRole } | { ok: false }> {
  if (typeof password !== 'string' || !password) return { ok: false };

  const envAdmin =
    process.env.ADMIN_PASSWORD_HASH?.trim() || process.env.ADMIN_PASSWORD?.trim() || '';
  const envSite =
    process.env.SITE_PASSWORD_HASH?.trim() || process.env.SITE_PASSWORD?.trim() || '';

  if (envAdmin && (await verifyEnvCredential(password, envAdmin))) {
    return { ok: true, role: 'admin' };
  }
  if (envSite && (await verifyEnvCredential(password, envSite))) {
    return { ok: true, role: 'user' };
  }

  if (envAdmin || envSite) {
    return { ok: false };
  }

  const claimed = await getClaimedBootstrapHash();
  if (claimed && (await verifyPassword(password, claimed))) {
    return { ok: true, role: 'admin' };
  }
  return { ok: false };
}

/**
 * Checks whether an IP is currently blocked by the Postgres `is_ip_blocked` function.
 */
export async function isDatabaseIpBlocked(rawIp: string): Promise<boolean> {
  try {
    await ensureDatabaseMigrated();
    const ip = normalizeInetIp(rawIp);
    const res = await executeSql<{ blocked: boolean }>(
      'select is_ip_blocked($1::inet) as blocked',
      [ip],
    );
    return Boolean(res.rows[0]?.blocked);
  } catch {
    return false;
  }
}

/**
 * Registers a failed login attempt via Postgres `register_login_failure(p_ip)`
 * and records rows in `auth_attempts` and `audit_log`.
 */
export async function recordDatabaseLoginFailure(
  rawIp: string,
  userAgent?: string | null,
  scope = 'site',
): Promise<{ isLocked: boolean; attemptsLeft: number }> {
  try {
    await ensureDatabaseMigrated();
    const ip = normalizeInetIp(rawIp);
    const lockRes = await executeSql<{ is_locked: boolean; attempts_left: number }>(
      'select is_locked, attempts_left from register_login_failure($1::inet)',
      [ip],
    );
    await executeSql(
      `insert into auth_attempts (ip, subnet, success, scope, user_agent)
       values (
         $1::inet,
         network(set_masklen($1::inet, case when family($1::inet) = 4 then 24 else 64 end)),
         false,
         $2,
         $3
       )`,
      [ip, scope, userAgent ?? null],
    );
    await writeDatabaseAuditLog({
      actor: 'anonymous',
      action: 'auth.login_failure',
      target: scope,
      meta: {
        isLocked: Boolean(lockRes.rows[0]?.is_locked),
        attemptsLeft: lockRes.rows[0]?.attempts_left ?? 0,
      },
      ip,
    });
    return {
      isLocked: Boolean(lockRes.rows[0]?.is_locked),
      attemptsLeft: Number(lockRes.rows[0]?.attempts_left ?? 0),
    };
  } catch {
    return { isLocked: false, attemptsLeft: 1 };
  }
}

/**
 * Registers a successful login via Postgres `register_login_success(p_ip)`,
 * creates a new row in `sessions`, and logs to `auth_attempts` + `audit_log`.
 */
export async function createDatabaseSessionOnLogin(params: {
  role: SessionRole;
  rawIp: string;
  userAgent?: string | null;
  maxAgeSeconds?: number;
  scope?: string;
}): Promise<string> {
  await ensureDatabaseMigrated();
  const ip = normalizeInetIp(params.rawIp);
  const maxAge = params.maxAgeSeconds ?? SESSION_MAX_AGE_SECONDS;
  const expiresAt = new Date(Date.now() + maxAge * 1000).toISOString();

  await executeSql('select register_login_success($1::inet)', [ip]);
  await executeSql(
    `insert into auth_attempts (ip, subnet, success, scope, user_agent)
     values (
       $1::inet,
       network(set_masklen($1::inet, case when family($1::inet) = 4 then 24 else 64 end)),
       true,
       $2,
       $3
     )`,
    [ip, params.scope ?? 'site', params.userAgent ?? null],
  );

  const sessionRes = await executeSql<{ id: string }>(
    `insert into sessions (is_admin, ip, user_agent, expires_at)
     values ($1, $2::inet, $3, $4::timestamptz)
     returning id`,
    [params.role === 'admin', ip, params.userAgent ?? null, expiresAt],
  );
  const sid = sessionRes.rows[0]?.id ?? crypto.randomUUID();

  await writeDatabaseAuditLog({
    actor: params.role,
    action: 'auth.login_success',
    target: sid,
    meta: { role: params.role },
    ip,
  });

  return sid;
}

/**
 * Revokes an active session row in `sessions` and logs the logout event.
 */
export async function revokeDatabaseSession(
  sid: string | undefined | null,
  rawIp?: string | null,
): Promise<void> {
  if (!sid) return;
  try {
    await ensureDatabaseMigrated();
    const ip = normalizeInetIp(rawIp);
    await executeSql(
      'update sessions set revoked_at = now() where id = $1::uuid and revoked_at is null',
      [sid],
    );
    await writeDatabaseAuditLog({
      actor: 'session',
      action: 'auth.logout',
      target: sid,
      meta: {},
      ip,
    });
  } catch {
    // Ignore revocation errors on already-expired sessions
  }
}

/**
 * Appends an immutable audit entry to the Postgres `audit_log` table.
 */
export async function writeDatabaseAuditLog(entry: {
  actor: string;
  action: string;
  target?: string | null;
  meta?: Record<string, unknown>;
  ip?: string | null;
}): Promise<void> {
  try {
    await ensureDatabaseMigrated();
    const ip = entry.ip ? normalizeInetIp(entry.ip) : null;
    await executeSql(
      `insert into audit_log (actor, action, target, meta, ip)
       values ($1, $2, $3, $4::jsonb, $5::inet)`,
      [
        entry.actor || 'owner',
        entry.action,
        entry.target ?? null,
        JSON.stringify(entry.meta ?? {}),
        ip,
      ],
    );
  } catch {
    // Never fail primary request if audit write encounters transient error
  }
}

/**
 * Verifies Origin / Host match (or explicit custom fetch header) on state-changing
 * cookie-authenticated API routes to prevent cross-site request forgery.
 */
export function verifySameOriginRequest(headers: Headers): boolean {
  const origin = headers.get('origin');
  const host = (headers.get('x-forwarded-host') || headers.get('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (host && originHost === host) return true;
      return false;
    } catch {
      return false;
    }
  }
  const xrw = headers.get('x-requested-with')?.toLowerCase();
  if (xrw === 'fetch' || xrw === 'xmlhttprequest') return true;
  const secFetchSite = headers.get('sec-fetch-site')?.toLowerCase();
  if (secFetchSite === 'same-origin' || secFetchSite === 'none') return true;
  return false;
}

export function extractCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) return part.slice(eq + 1).trim();
  }
  return null;
}

export async function verifyRequestSession(headers: Headers): Promise<SessionPayload | null> {
  const token = extractCookieValue(headers.get('cookie'), SESSION_COOKIE_NAME);
  return verifySessionToken(token);
}

export interface VerifiedDbSession {
  id: string;
  role: SessionRole;
  isAdmin: boolean;
}

function isGateEnforcedInEnv(): boolean {
  if (process.env.ENFORCE_PASSWORD_GATE === 'true') return true;
  if (process.env.ENFORCE_PASSWORD_GATE === 'false') return false;
  const siteHash = process.env.SITE_PASSWORD_HASH?.trim() || '';
  const adminHash = process.env.ADMIN_PASSWORD_HASH?.trim() || '';
  return siteHash.startsWith('scrypt$') || adminHash.startsWith('scrypt$');
}

/**
 * Verifies both the HMAC cookie signature AND the active unrevoked row in the
 * Postgres `sessions` table (`revoked_at is null and expires_at > now()`).
 * When the password gate is not enforced (open local/sandbox preview), provisions
 * and verifies a real preview session row in `sessions` so all database routes
 * still validate against the `sessions` table.
 */
export async function verifyDatabaseSession(
  headers: Headers,
  rawIp?: string | null,
): Promise<VerifiedDbSession | null> {
  await ensureDatabaseMigrated();
  const payload = await verifyRequestSession(headers);

  if (payload?.sid) {
    const res = await executeSql<{
      id: string;
      is_admin: boolean;
      expires_at: string;
      revoked_at: string | null;
    }>(
      `select id, is_admin, expires_at, revoked_at
       from sessions
       where id = $1::uuid
         and revoked_at is null
         and expires_at > now()
       limit 1`,
      [payload.sid],
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      role: row.is_admin ? 'admin' : payload.role,
      isAdmin: Boolean(row.is_admin),
    };
  }

  // If password gate is enforced, a missing or legacy cookie without a valid DB session row is rejected.
  if (isGateEnforcedInEnv()) {
    return null;
  }

  // Open preview mode: ensure and verify an active preview session row in `sessions`
  if (globalForAuth.__PR_PREVIEW_SESSION_ID__) {
    const check = await executeSql<{ id: string; is_admin: boolean }>(
      `select id, is_admin
       from sessions
       where id = $1::uuid
         and revoked_at is null
         and expires_at > now()
       limit 1`,
      [globalForAuth.__PR_PREVIEW_SESSION_ID__],
    );
    if (check.rows[0]) {
      return {
        id: check.rows[0].id,
        role: check.rows[0].is_admin ? 'admin' : 'user',
        isAdmin: Boolean(check.rows[0].is_admin),
      };
    }
  }

  const ip = normalizeInetIp(rawIp);
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toISOString();
  const created = await executeSql<{ id: string; is_admin: boolean }>(
    `insert into sessions (is_admin, ip, user_agent, expires_at)
     values (true, $1::inet, $2, $3::timestamptz)
     returning id, is_admin`,
    [ip, headers.get('user-agent') ?? 'preview-client', expiresAt],
  );
  const row = created.rows[0];
  if (!row) return null;
  globalForAuth.__PR_PREVIEW_SESSION_ID__ = row.id;
  return {
    id: row.id,
    role: 'admin',
    isAdmin: Boolean(row.is_admin),
  };
}

/**
 * Optional AES-256-GCM server-side configuration encryption using CONFIG_ENCRYPTION_KEY.
 */
export function encryptServerConfig(plaintext: string): string {
  const keyB64 = process.env.CONFIG_ENCRYPTION_KEY?.trim();
  if (!keyB64) throw new Error('CONFIG_ENCRYPTION_KEY is not configured.');
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) throw new Error('CONFIG_ENCRYPTION_KEY must decode to 32 bytes.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptServerConfig(envelope: string): string {
  const keyB64 = process.env.CONFIG_ENCRYPTION_KEY?.trim();
  if (!keyB64) throw new Error('CONFIG_ENCRYPTION_KEY is not configured.');
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) throw new Error('CONFIG_ENCRYPTION_KEY must decode to 32 bytes.');
  const parts = envelope.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Invalid encrypted config envelope.');
  const iv = Buffer.from(parts[1], 'base64url');
  const tag = Buffer.from(parts[2], 'base64url');
  const data = Buffer.from(parts[3], 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
