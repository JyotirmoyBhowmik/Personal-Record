import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import {
  LEGACY_SESSION_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  getConfiguredSessionMaxAgeSeconds,
  type SessionPayload,
  type SessionRole,
  verifySessionToken,
} from './auth-token';
import { deriveClientSubnet, normalizeInetIp } from './ip-subnet';
import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';

export { deriveClientSubnet, normalizeInetIp };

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

export interface SecurityGateConfig {
  maxLoginAttempts: number;
  failureWindowMinutes: number;
  lockoutHours: number;
  sessionLifetimeHours: number;
  cronExceptionEnabled: boolean;
  ingestExceptionEnabled: boolean;
  publicBookingExceptionEnabled: boolean;
}

export const DEFAULT_SECURITY_GATE_CONFIG: SecurityGateConfig = {
  maxLoginAttempts: 3,
  failureWindowMinutes: 60,
  lockoutHours: 24,
  sessionLifetimeHours: 12,
  cronExceptionEnabled: true, // Requirement 8: default off except the first (/api/cron/*)
  ingestExceptionEnabled: false,
  publicBookingExceptionEnabled: false,
};

export async function getSecurityGateConfig(): Promise<SecurityGateConfig> {
  try {
    await ensureDatabaseMigrated();
    const res = await executeSql<{ key: string; value: string | null }>(
      `select key, value from app_settings
       where key in (
         'security.max_login_attempts',
         'security.failure_window_minutes',
         'security.lockout_hours',
         'security.session_lifetime_hours',
         'security.exception_cron_enabled',
         'security.exception_ingest_enabled',
         'security.exception_booking_enabled'
       )`,
    );
    const map = new Map(res.rows.map((r) => [r.key, r.value ?? '']));
    const parseNum = (k: string, fallback: number, min: number, max: number) => {
      const raw = Number(map.get(k));
      return Number.isFinite(raw) && raw >= min && raw <= max ? raw : fallback;
    };
    const parseBool = (k: string, fallback: boolean) => {
      if (!map.has(k)) return fallback;
      const v = (map.get(k) || '').trim().toLowerCase();
      if (v === 'true' || v === '1') return true;
      if (v === 'false' || v === '0') return false;
      return fallback;
    };

    return {
      maxLoginAttempts: parseNum('security.max_login_attempts', 3, 1, 20),
      failureWindowMinutes: parseNum('security.failure_window_minutes', 60, 1, 1440),
      lockoutHours: parseNum('security.lockout_hours', 24, 1, 168),
      sessionLifetimeHours: parseNum('security.session_lifetime_hours', 12, 1, 720),
      cronExceptionEnabled: parseBool('security.exception_cron_enabled', true),
      ingestExceptionEnabled: parseBool('security.exception_ingest_enabled', false),
      publicBookingExceptionEnabled: parseBool('security.exception_booking_enabled', false),
    };
  } catch {
    return { ...DEFAULT_SECURITY_GATE_CONFIG };
  }
}

/**
 * Checks whether an IP is currently blocked by the Postgres `is_ip_blocked` function.
 * Uses the Neon HTTP driver (`@neondatabase/serverless`) directly when `DATABASE_URL`
 * is present, falling back to the local PGlite driver in local/test environments.
 */
export async function isDatabaseIpBlocked(rawIp: string): Promise<boolean> {
  const ip = normalizeInetIp(rawIp);
  const directUrl = process.env.DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim();
  if (directUrl) {
    try {
      const sql = neon(directUrl);
      const rows = (await sql.query('select is_ip_blocked($1::inet) as blocked', [ip])) as Array<{
        blocked?: boolean;
      }>;
      return Boolean(rows[0]?.blocked);
    } catch {
      // Fall through to pooled / PGlite driver
    }
  }
  try {
    await ensureDatabaseMigrated();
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
 * Registers a failed login attempt via Postgres `register_login_failure(p_ip, p_max, p_window, p_block)`
 * using parameters from `app_settings` (defaults: 3 attempts, 1-hour window, 24-hour base lock,
 * escalating by strike count up to 7 days = 168 hours), and records `auth_attempts` + `audit_log`.
 */
export async function recordDatabaseLoginFailure(
  rawIp: string,
  userAgent?: string | null,
  scope = 'site',
): Promise<{ isLocked: boolean; attemptsLeft: number; strikeCount: number; lockHours: number }> {
  try {
    await ensureDatabaseMigrated();
    const ip = normalizeInetIp(rawIp);
    const subnet = deriveClientSubnet(ip);
    const cfg = await getSecurityGateConfig();

    // Check existing strike count on this subnet to compute escalated lock duration (capped at 168h / 7 days)
    const strikeRes = await executeSql<{ strike_count: number }>(
      'select strike_count from ip_blocks where subnet = $1::cidr limit 1',
      [subnet],
    );
    const priorStrikes = Number(strikeRes.rows[0]?.strike_count ?? 0);
    const escalatedHours = Math.min(
      cfg.lockoutHours * Math.pow(2, Math.max(0, priorStrikes)),
      168,
    );

    const windowInterval = `${cfg.failureWindowMinutes} minutes`;
    const blockInterval = `${escalatedHours} hours`;

    const lockRes = await executeSql<{ is_locked: boolean; attempts_left: number }>(
      'select is_locked, attempts_left from register_login_failure($1::inet, $2::int, $3::interval, $4::interval)',
      [ip, cfg.maxLoginAttempts, windowInterval, blockInterval],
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

    const isLocked = Boolean(lockRes.rows[0]?.is_locked);
    const attemptsLeft = Number(lockRes.rows[0]?.attempts_left ?? 0);

    await writeDatabaseAuditLog({
      actor: 'anonymous',
      action: isLocked ? 'auth.subnet_locked' : 'auth.login_failure',
      target: subnet,
      meta: {
        scope,
        isLocked,
        attemptsLeft,
        lockHours: escalatedHours,
      },
      ip,
    });

    return {
      isLocked,
      attemptsLeft,
      strikeCount: isLocked ? priorStrikes + 1 : priorStrikes,
      lockHours: escalatedHours,
    };
  } catch {
    return { isLocked: false, attemptsLeft: 1, strikeCount: 0, lockHours: 24 };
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
}): Promise<{ sid: string; maxAgeSeconds: number }> {
  await ensureDatabaseMigrated();
  const ip = normalizeInetIp(params.rawIp);
  const cfg = await getSecurityGateConfig();
  const maxAge =
    params.maxAgeSeconds ?? getConfiguredSessionMaxAgeSeconds(cfg.sessionLifetimeHours);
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

  if (params.role === 'admin') {
    const elevatedUntil = Date.now() + ADMIN_ELEVATION_TTL_MS;
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ($1, $2, false, 'admin', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [`security.admin_elevation.${sid}`, String(elevatedUntil)],
    );
  }

  await writeDatabaseAuditLog({
    actor: params.role,
    action: 'auth.login_success',
    target: sid,
    meta: { role: params.role, lifetimeHours: Math.round(maxAge / 3600) },
    ip,
  });

  return { sid, maxAgeSeconds: maxAge };
}

export const ADMIN_ELEVATION_TTL_MS = 15 * 60 * 1000; // 15 minutes of activity

export async function verifyAdminPasswordCredential(password: string): Promise<boolean> {
  if (typeof password !== 'string' || !password) return false;
  const envAdmin =
    process.env.ADMIN_PASSWORD_HASH?.trim() || process.env.ADMIN_PASSWORD?.trim() || '';
  if (envAdmin) {
    return verifyEnvCredential(password, envAdmin);
  }
  const envSite =
    process.env.SITE_PASSWORD_HASH?.trim() || process.env.SITE_PASSWORD?.trim() || '';
  if (envSite) {
    return verifyEnvCredential(password, envSite);
  }
  const claimed = await getClaimedBootstrapHash();
  if (claimed) {
    return verifyPassword(password, claimed);
  }
  return false;
}

export interface AdminElevationStatus {
  elevated: boolean;
  expired: boolean;
  expiresAt: string | null;
  remainingSeconds: number;
  adminPasswordConfigured: boolean;
}

/**
 * Checks whether a session currently holds an active 15-minute admin elevation.
 * Slides the 15-minute window forward on activity when `touchActivity` is true.
 */
export async function verifyAdminElevation(
  sessionId: string,
  options?: { nowMs?: number; touchActivity?: boolean },
): Promise<AdminElevationStatus> {
  await ensureDatabaseMigrated();
  const now = options?.nowMs ?? Date.now();
  const touchActivity = options?.touchActivity ?? true;
  const adminPasswordConfigured = Boolean(
    process.env.ADMIN_PASSWORD_HASH?.trim() || process.env.ADMIN_PASSWORD?.trim(),
  );

  const sessionRes = await executeSql<{ id: string; is_admin: boolean }>(
    `select id, is_admin
     from sessions
     where id = $1::uuid
       and revoked_at is null
       and expires_at > now()
     limit 1`,
    [sessionId],
  );
  const sessionRow = sessionRes.rows[0];
  if (!sessionRow) {
    return {
      elevated: false,
      expired: false,
      expiresAt: null,
      remainingSeconds: 0,
      adminPasswordConfigured,
    };
  }

  const settingKey = `security.admin_elevation.${sessionId}`;
  const elevRes = await executeSql<{ value: string | null }>(
    'select value from app_settings where key = $1 limit 1',
    [settingKey],
  );
  const rawExpiry = elevRes.rows[0]?.value ? Number(elevRes.rows[0].value) : null;

  if (rawExpiry !== null && Number.isFinite(rawExpiry)) {
    if (now > rawExpiry) {
      // Elevation expired after 15 minutes of inactivity
      await executeSql('update sessions set is_admin = false where id = $1::uuid', [sessionId]);
      await executeSql('delete from app_settings where key = $1', [settingKey]);
      return {
        elevated: false,
        expired: true,
        expiresAt: null,
        remainingSeconds: 0,
        adminPasswordConfigured,
      };
    }

    const nextExpiry = touchActivity ? now + ADMIN_ELEVATION_TTL_MS : rawExpiry;
    if (touchActivity) {
      await executeSql(
        `insert into app_settings (key, value, is_secret, updated_by, updated_at)
         values ($1, $2, false, 'admin', now())
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [settingKey, String(nextExpiry)],
      );
      if (!sessionRow.is_admin) {
        await executeSql('update sessions set is_admin = true where id = $1::uuid', [sessionId]);
      }
    }

    return {
      elevated: true,
      expired: false,
      expiresAt: new Date(nextExpiry).toISOString(),
      remainingSeconds: Math.max(0, Math.round((nextExpiry - now) / 1000)),
      adminPasswordConfigured,
    };
  }

  // If ADMIN_PASSWORD_HASH is explicitly configured, require explicit elevation row
  if (adminPasswordConfigured) {
    if (sessionRow.is_admin) {
      const nextExpiry = now + ADMIN_ELEVATION_TTL_MS;
      await executeSql(
        `insert into app_settings (key, value, is_secret, updated_by, updated_at)
         values ($1, $2, false, 'admin', now())
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [settingKey, String(nextExpiry)],
      );
      return {
        elevated: true,
        expired: false,
        expiresAt: new Date(nextExpiry).toISOString(),
        remainingSeconds: Math.round(ADMIN_ELEVATION_TTL_MS / 1000),
        adminPasswordConfigured,
      };
    }
    return {
      elevated: false,
      expired: false,
      expiresAt: null,
      remainingSeconds: 0,
      adminPasswordConfigured,
    };
  }

  // Preview / single-password mode: initialize 15-minute window if session is admin
  if (sessionRow.is_admin) {
    const nextExpiry = now + ADMIN_ELEVATION_TTL_MS;
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ($1, $2, false, 'admin', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [settingKey, String(nextExpiry)],
    );
    return {
      elevated: true,
      expired: false,
      expiresAt: new Date(nextExpiry).toISOString(),
      remainingSeconds: Math.round(ADMIN_ELEVATION_TTL_MS / 1000),
      adminPasswordConfigured,
    };
  }

  return {
    elevated: false,
    expired: false,
    expiresAt: null,
    remainingSeconds: 0,
    adminPasswordConfigured,
  };
}

/**
 * Elevates an existing site session to admin for 15 minutes of activity by checking
 * against ADMIN_PASSWORD_HASH. Failed attempts count toward the same subnet lockout.
 */
export async function elevateSessionToAdmin(params: {
  sessionId: string;
  password: string;
  rawIp: string;
  userAgent?: string | null;
  nowMs?: number;
}): Promise<{
  ok: boolean;
  isLocked?: boolean;
  attemptsLeft?: number;
  expiresAt?: string;
  remainingSeconds?: number;
  error?: string;
}> {
  await ensureDatabaseMigrated();
  const ip = normalizeInetIp(params.rawIp);

  if (await isDatabaseIpBlocked(ip)) {
    return {
      ok: false,
      isLocked: true,
      attemptsLeft: 0,
      error: 'This network subnet is temporarily locked due to repeated failed attempts.',
    };
  }

  const valid = await verifyAdminPasswordCredential(params.password);
  if (!valid) {
    const failure = await recordDatabaseLoginFailure(ip, params.userAgent ?? null, 'admin');
    return {
      ok: false,
      isLocked: failure.isLocked,
      attemptsLeft: failure.attemptsLeft,
      error: failure.isLocked
        ? 'Too many failed admin attempts. Subnet is now locked.'
        : 'Incorrect admin password.',
    };
  }

  const now = params.nowMs ?? Date.now();
  const elevatedUntil = now + ADMIN_ELEVATION_TTL_MS;
  const settingKey = `security.admin_elevation.${params.sessionId}`;

  await executeSql('select register_login_success($1::inet)', [ip]);
  await executeSql(
    `insert into auth_attempts (ip, subnet, success, scope, user_agent)
     values (
       $1::inet,
       network(set_masklen($1::inet, case when family($1::inet) = 4 then 24 else 64 end)),
       true,
       'admin',
       $2
     )`,
    [ip, params.userAgent ?? null],
  );
  await executeSql('update sessions set is_admin = true where id = $1::uuid', [params.sessionId]);
  await executeSql(
    `insert into app_settings (key, value, is_secret, updated_by, updated_at)
     values ($1, $2, false, 'admin', now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [settingKey, String(elevatedUntil)],
  );

  await writeDatabaseAuditLog({
    actor: 'admin',
    action: 'auth.admin_elevated',
    target: params.sessionId,
    meta: { ttlMinutes: 15 },
    ip,
  });

  return {
    ok: true,
    expiresAt: new Date(elevatedUntil).toISOString(),
    remainingSeconds: Math.round(ADMIN_ELEVATION_TTL_MS / 1000),
  };
}

export async function revokeAdminElevation(
  sessionId: string,
  rawIp?: string | null,
): Promise<void> {
  await ensureDatabaseMigrated();
  await executeSql('update sessions set is_admin = false where id = $1::uuid', [sessionId]);
  await executeSql('delete from app_settings where key = $1', [
    `security.admin_elevation.${sessionId}`,
  ]);
  await writeDatabaseAuditLog({
    actor: 'admin',
    action: 'auth.admin_elevation_dropped',
    target: sessionId,
    ip: rawIp ? normalizeInetIp(rawIp) : null,
  });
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
    await executeSql('delete from app_settings where key = $1', [
      `security.admin_elevation.${sid}`,
    ]);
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

export function extractSessionTokenFromCookieHeader(cookieHeader: string | null): string | null {
  return (
    extractCookieValue(cookieHeader, SESSION_COOKIE_NAME) ??
    extractCookieValue(cookieHeader, LEGACY_SESSION_COOKIE_NAME)
  );
}

export async function verifyRequestSession(headers: Headers): Promise<SessionPayload | null> {
  const token = extractSessionTokenFromCookieHeader(headers.get('cookie'));
  return verifySessionToken(token);
}

export interface VerifiedDbSession {
  id: string;
  role: SessionRole;
  isAdmin: boolean;
}

export function isGateEnforcedInEnv(): boolean {
  const rawFlag = process.env.ENFORCE_PASSWORD_GATE?.trim().toLowerCase();
  if (rawFlag === 'true' || rawFlag === '1' || rawFlag === 'yes' || rawFlag === 'on') {
    return true;
  }
  const siteHash =
    process.env.SITE_PASSWORD_HASH?.trim() || process.env.SITE_PASSWORD?.trim() || '';
  const adminHash =
    process.env.ADMIN_PASSWORD_HASH?.trim() || process.env.ADMIN_PASSWORD?.trim() || '';
  const hasAnyCredential = Boolean(siteHash || adminHash);

  if (process.env.VERCEL === '1' || process.env.VERCEL_ENV) {
    return true;
  }
  if (rawFlag === 'false' || rawFlag === '0' || rawFlag === 'off') {
    return false;
  }
  return hasAnyCredential;
}

/**
 * Verifies both the HS256 JWT cookie signature AND the active unrevoked row in the
 * Postgres `sessions` table (`revoked_at is null and expires_at > now()`).
 * Every `/api` route handler calls this to enforce Requirement 4.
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
  const expiresAt = new Date(
    Date.now() + getConfiguredSessionMaxAgeSeconds() * 1000,
  ).toISOString();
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
 * AES-256-GCM server-side configuration encryption using CONFIG_ENCRYPTION_KEY.
 * Format: `v1:iv:tag:ciphertext`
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
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptServerConfig(envelope: string): string {
  const keyB64 = process.env.CONFIG_ENCRYPTION_KEY?.trim();
  if (!keyB64) throw new Error('CONFIG_ENCRYPTION_KEY is not configured.');
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) throw new Error('CONFIG_ENCRYPTION_KEY must decode to 32 bytes.');
  const parts = envelope.includes(':') ? envelope.split(':') : envelope.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Invalid encrypted config envelope.');
  const iv = Buffer.from(parts[1], 'base64url');
  const tag = Buffer.from(parts[2], 'base64url');
  const data = Buffer.from(parts[3], 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
