import crypto from 'node:crypto';
import {
  SESSION_COOKIE_NAME,
  type SessionPayload,
  type SessionRole,
  verifySessionToken,
} from './auth-token';
import { isDatabaseConfigured, queryPostgres } from './postgres';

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
  __PR_AUTH_TABLE_READY__?: boolean;
};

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

async function ensureAuthStateTable(): Promise<boolean> {
  if (!isDatabaseConfigured()) return false;
  if (globalForAuth.__PR_AUTH_TABLE_READY__) return true;
  try {
    await queryPostgres(
      `CREATE TABLE IF NOT EXISTS app_auth_state (
         id TEXT PRIMARY KEY,
         password_hash TEXT NOT NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`,
    );
    globalForAuth.__PR_AUTH_TABLE_READY__ = true;
    return true;
  } catch {
    return false;
  }
}

async function getClaimedBootstrapHash(): Promise<string | null> {
  if (globalForAuth.__PR_CLAIMED_PASSWORD_HASH__) {
    return globalForAuth.__PR_CLAIMED_PASSWORD_HASH__;
  }
  if (await ensureAuthStateTable()) {
    try {
      const res = await queryPostgres<{ password_hash: string }>(
        'SELECT password_hash FROM app_auth_state WHERE id = $1 LIMIT 1',
        ['site_owner'],
      );
      const found = res.rows[0]?.password_hash ?? null;
      if (found) {
        globalForAuth.__PR_CLAIMED_PASSWORD_HASH__ = found;
        return found;
      }
    } catch {
      // Fall back to in-memory state if DB is temporarily unreachable
    }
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
  const envSite = process.env.SITE_PASSWORD_HASH?.trim() || '';
  const envAdmin = process.env.ADMIN_PASSWORD_HASH?.trim() || '';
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
export async function claimFirstRunPassword(password: string): Promise<{ ok: boolean; error?: string }> {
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

  if (await ensureAuthStateTable()) {
    try {
      const res = await queryPostgres<{ id: string }>(
        `INSERT INTO app_auth_state (id, password_hash)
         VALUES ($1, $2)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        ['site_owner', hashed],
      );
      if (res.rowCount === 0) {
        return { ok: false, error: 'Password gate was already claimed.' };
      }
      globalForAuth.__PR_CLAIMED_PASSWORD_HASH__ = hashed;
      return { ok: true };
    } catch {
      return { ok: false, error: 'Could not save initial password to database.' };
    }
  }

  if (globalForAuth.__PR_CLAIMED_PASSWORD_HASH__) {
    return { ok: false, error: 'Password gate was already claimed.' };
  }
  globalForAuth.__PR_CLAIMED_PASSWORD_HASH__ = hashed;
  return { ok: true };
}

/**
 * Authenticates a login password against env-configured hashes (which always take
 * precedence) or the one-time claimed bootstrap hash.
 */
export async function authenticateGatePassword(
  password: string,
): Promise<{ ok: true; role: SessionRole } | { ok: false }> {
  if (typeof password !== 'string' || !password) return { ok: false };

  const envAdmin = process.env.ADMIN_PASSWORD_HASH?.trim();
  const envSite = process.env.SITE_PASSWORD_HASH?.trim();

  if (envAdmin && (await verifyPassword(password, envAdmin))) {
    return { ok: true, role: 'admin' };
  }
  if (envSite && (await verifyPassword(password, envSite))) {
    return { ok: true, role: 'user' };
  }

  // Env configuration always overrides any previously claimed bootstrap hash.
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
 * Verifies Origin / Host match (or explicit custom fetch header) on state-changing
 * cookie-authenticated API routes to prevent cross-site request forgery.
 */
export function verifySameOriginRequest(headers: Headers): boolean {
  const origin = headers.get('origin');
  const host = (headers.get('x-forwarded-host') || headers.get('host') || '').split(',')[0].trim().toLowerCase();
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (host && originHost === host) return true;
      return false;
    } catch {
      return false;
    }
  }
  // Non-browser or same-origin callers without Origin must pass X-Requested-With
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
