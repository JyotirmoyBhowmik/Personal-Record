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
import { executeSql, getNeonDatabaseUrl } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import { isLocalDevNoGateAllowed } from './gate-decision';
import {
  isSensitiveModuleSlug,
  type ModuleOverrideEntry,
} from './sensitive-modules';

export { deriveClientSubnet, normalizeInetIp };

export const SENSITIVE_UNLOCK_TTL_MS = 5 * 60 * 1000; // 5 minutes idle
export const SENSITIVE_UNLOCK_SETTING_KEY = 'security.sensitive_unlock_hash';
export const SITE_PASSWORD_HINT_SETTING_KEY = 'security.site_password_hint';

export function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const hmacKey = crypto.randomBytes(32);
  const macA = crypto.createHmac('sha256', hmacKey).update(a, 'utf8').digest();
  const macB = crypto.createHmac('sha256', hmacKey).update(b, 'utf8').digest();
  return crypto.timingSafeEqual(macA, macB);
}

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

async function hashSecretWithScrypt(secret: string, minLength: number, label: string): Promise<string> {
  if (typeof secret !== 'string' || secret.length < minLength || secret.length > 256) {
    throw new Error(`${label} must be between ${minLength} and 256 characters.`);
  }
  const salt = crypto.randomBytes(16);
  const derived = await scryptDerive(secret, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `${HASH_PREFIX}$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

/**
 * Hashes a plaintext password using salted scrypt.
 * Format: `scrypt$N$r$p$<saltBase64>$<derivedKeyBase64>`
 */
export async function hashPassword(password: string): Promise<string> {
  return hashSecretWithScrypt(password, 8, 'Password');
}

/**
 * Hashes a Level 2 sensitive module unlock code (4 to 256 characters) using salted scrypt.
 */
export async function hashUnlockCode(code: string): Promise<string> {
  return hashSecretWithScrypt(code, 4, 'Unlock code');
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
  return getNeonDatabaseUrl() !== null;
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
  const directUrl = getNeonDatabaseUrl(false);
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
export async function authenticateSitePasswordOnly(
  password: string,
): Promise<{ ok: true; role: SessionRole } | { ok: false }> {
  if (typeof password !== 'string' || !password) return { ok: false };
  const envSite =
    process.env.SITE_PASSWORD_HASH?.trim() || process.env.SITE_PASSWORD?.trim() || '';
  const envAdmin =
    process.env.ADMIN_PASSWORD_HASH?.trim() || process.env.ADMIN_PASSWORD?.trim() || '';
  if (envSite) {
    return (await verifyEnvCredential(password, envSite)) ? { ok: true, role: 'user' } : { ok: false };
  }
  if (envAdmin) {
    return { ok: false };
  }
  const claimed = await getClaimedBootstrapHash();
  if (claimed && (await verifyPassword(password, claimed))) {
    return { ok: true, role: 'admin' };
  }
  return { ok: false };
}

export async function createDatabaseSessionOnLogin(params: {
  role: SessionRole;
  rawIp: string;
  userAgent?: string | null;
  maxAgeSeconds?: number;
  scope?: string;
}): Promise<{ sid: string; maxAgeSeconds: number; csrfToken: string }> {
  await ensureDatabaseMigrated();
  const ip = normalizeInetIp(params.rawIp);
  const cfg = await getSecurityGateConfig();
  const maxAge =
    params.maxAgeSeconds ?? getConfiguredSessionMaxAgeSeconds(cfg.sessionLifetimeHours);
  const expiresAt = new Date(Date.now() + maxAge * 1000).toISOString();
  const csrfToken = generateCsrfToken();
  const elevatedUntilMs = params.role === 'admin' ? Date.now() + ADMIN_ELEVATION_TTL_MS : null;
  const elevatedUntilIso = elevatedUntilMs ? new Date(elevatedUntilMs).toISOString() : null;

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
    `insert into sessions (is_admin, csrf_token, sensitive_unlocked_until, admin_elevated_until, ip, user_agent, expires_at)
     values ($1, $2, null, $3::timestamptz, $4::inet, $5, $6::timestamptz)
     returning id`,
    [params.role === 'admin', csrfToken, elevatedUntilIso, ip, params.userAgent ?? null, expiresAt],
  );
  const sid = sessionRes.rows[0]?.id ?? crypto.randomUUID();

  if (elevatedUntilMs !== null) {
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ($1, $2, false, 'admin', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [`security.admin_elevation.${sid}`, String(elevatedUntilMs)],
    );
  }

  await writeDatabaseAuditLog({
    actor: params.role,
    action: 'auth.login_success',
    target: sid,
    meta: { role: params.role, level: params.role === 'admin' ? 3 : 1, lifetimeHours: Math.round(maxAge / 3600) },
    ip,
  });

  return { sid, maxAgeSeconds: maxAge, csrfToken };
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
    // Fail closed: never allow site password to masquerade as admin credential when SITE_PASSWORD_HASH is set.
    return false;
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
 * Never grants elevation from `sessions.is_admin` without an active expiry window.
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

  const sessionRes = await executeSql<{
    id: string;
    is_admin: boolean;
    admin_elevated_until: string | null;
  }>(
    `select id, is_admin, admin_elevated_until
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
  const appSettingExpiry = elevRes.rows[0]?.value ? Number(elevRes.rows[0].value) : null;
  const columnExpiry = sessionRow.admin_elevated_until
    ? Date.parse(sessionRow.admin_elevated_until)
    : null;
  const rawExpiry =
    appSettingExpiry !== null && Number.isFinite(appSettingExpiry)
      ? appSettingExpiry
      : columnExpiry !== null && Number.isFinite(columnExpiry)
        ? columnExpiry
        : null;

  if (rawExpiry !== null && Number.isFinite(rawExpiry)) {
    if (now > rawExpiry) {
      await executeSql(
        'update sessions set is_admin = false, admin_elevated_until = null where id = $1::uuid',
        [sessionId],
      );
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
      await executeSql(
        'update sessions set is_admin = true, admin_elevated_until = $2::timestamptz where id = $1::uuid',
        [sessionId, new Date(nextExpiry).toISOString()],
      );
    }

    return {
      elevated: true,
      expired: false,
      expiresAt: new Date(nextExpiry).toISOString(),
      remainingSeconds: Math.max(0, Math.round((nextExpiry - now) / 1000)),
      adminPasswordConfigured,
    };
  }

  if (sessionRow.is_admin || sessionRow.admin_elevated_until) {
    await executeSql(
      'update sessions set is_admin = false, admin_elevated_until = null where id = $1::uuid',
      [sessionId],
    );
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
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'auth.admin_elevate_failed',
      target: params.sessionId,
      meta: { isLocked: failure.isLocked, attemptsLeft: failure.attemptsLeft },
      ip,
    });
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
  await executeSql(
    'update sessions set is_admin = true, admin_elevated_until = $2::timestamptz where id = $1::uuid',
    [params.sessionId, new Date(elevatedUntil).toISOString()],
  );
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
  await executeSql(
    'update sessions set is_admin = false, admin_elevated_until = null where id = $1::uuid',
    [sessionId],
  );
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
 * Step-up re-authentication for destructive/security/export admin operations.
 * Even inside an active 15-minute elevation window, re-verifies ADMIN_PASSWORD_HASH.
 * Wrong step-up attempts count toward the same subnet lockout.
 */
export async function verifyAdminStepUp(params: {
  sessionId: string;
  password: string;
  rawIp: string;
  userAgent?: string | null;
  action: string;
  target?: string | null;
}): Promise<{
  ok: boolean;
  status?: 403 | 423;
  code?: string;
  isLocked?: boolean;
  attemptsLeft?: number;
  error?: string;
}> {
  await ensureDatabaseMigrated();
  const ip = normalizeInetIp(params.rawIp);

  const elevation = await verifyAdminElevation(params.sessionId, { touchActivity: true });
  if (!elevation.elevated) {
    return {
      ok: false,
      status: 403,
      code: elevation.expired ? 'ADMIN_ELEVATION_EXPIRED' : 'ADMIN_ELEVATION_REQUIRED',
      error: elevation.expired
        ? 'Admin elevation expired after 15 minutes of inactivity.'
        : 'Admin elevation required.',
    };
  }

  if (await isDatabaseIpBlocked(ip)) {
    return {
      ok: false,
      status: 423,
      code: 'SUBNET_LOCKED',
      isLocked: true,
      attemptsLeft: 0,
      error: 'This network subnet is temporarily locked due to repeated failed attempts.',
    };
  }

  if (typeof params.password !== 'string' || !params.password) {
    return {
      ok: false,
      status: 403,
      code: 'STEP_UP_REQUIRED',
      error: 'Step-up re-authentication required: enter your admin password.',
    };
  }

  const valid = await verifyAdminPasswordCredential(params.password);
  if (!valid) {
    const failure = await recordDatabaseLoginFailure(ip, params.userAgent ?? null, 'step-up');
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'admin.step_up_failed',
      target: params.target ?? params.action,
      meta: { action: params.action, isLocked: failure.isLocked, attemptsLeft: failure.attemptsLeft },
      ip,
    });
    return {
      ok: false,
      status: failure.isLocked ? 423 : 403,
      code: failure.isLocked ? 'SUBNET_LOCKED' : 'STEP_UP_INVALID',
      isLocked: failure.isLocked,
      attemptsLeft: failure.attemptsLeft,
      error: failure.isLocked
        ? 'Too many failed admin password attempts. Subnet is now locked.'
        : 'Step-up re-authentication failed: incorrect admin password.',
    };
  }

  await executeSql('select register_login_success($1::inet)', [ip]);
  await executeSql(
    `insert into auth_attempts (ip, subnet, success, scope, user_agent)
     values (
       $1::inet,
       network(set_masklen($1::inet, case when family($1::inet) = 4 then 24 else 64 end)),
       true,
       'step-up',
       $2
     )`,
    [ip, params.userAgent ?? null],
  );
  await writeDatabaseAuditLog({
    actor: 'admin',
    action: 'admin.step_up_verified',
    target: params.target ?? params.action,
    meta: { action: params.action },
    ip,
  });

  return { ok: true };
}

export interface Level2UnlockStatus {
  unlocked: boolean;
  expired: boolean;
  configured: boolean;
  expiresAt: string | null;
  remainingSeconds: number;
}

async function getSensitiveUnlockHash(): Promise<string | null> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{ value: string | null }>(
    'select value from app_settings where key = $1 limit 1',
    [SENSITIVE_UNLOCK_SETTING_KEY],
  );
  const val = res.rows[0]?.value?.trim();
  return val || null;
}

export async function isSensitiveUnlockCodeConfigured(): Promise<boolean> {
  const stored = await getSensitiveUnlockHash();
  return Boolean(stored);
}

/**
 * Sets or replaces the Level 2 sensitive-module unlock code (scrypt hash stored in Postgres).
 * Must be called only after Level 3 + step-up authentication.
 */
export async function setSensitiveUnlockCode(params: {
  newCode: string;
  ip?: string | null;
  sessionId?: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  await ensureDatabaseMigrated();
  const code = typeof params.newCode === 'string' ? params.newCode : '';
  if (code.length < 4 || code.length > 256) {
    return { ok: false, error: 'Sensitive unlock code must be between 4 and 256 characters.' };
  }

  const sameAsSite = (await authenticateSitePasswordOnly(code)).ok;
  if (sameAsSite) {
    return {
      ok: false,
      error: 'Sensitive unlock code must be separate from your Level 1 site password.',
    };
  }
  const sameAsAdmin = await verifyAdminPasswordCredential(code);
  if (sameAsAdmin) {
    return {
      ok: false,
      error: 'Sensitive unlock code must be separate from your Level 3 admin password.',
    };
  }

  const hash = await hashUnlockCode(code);
  await executeSql(
    `insert into app_settings (key, value, is_secret, updated_by, updated_at)
     values ($1, $2, true, 'admin', now())
     on conflict (key) do update set value = excluded.value, is_secret = true, updated_at = now()`,
    [SENSITIVE_UNLOCK_SETTING_KEY, hash],
  );

  // Force all existing sessions to re-verify using the new Level 2 unlock code
  await executeSql('update sessions set sensitive_unlocked_until = null');
  await executeSql(`delete from app_settings where key like 'security.level2_unlock.%'`);

  await writeDatabaseAuditLog({
    actor: 'admin',
    action: 'level2.unlock_code_updated',
    target: 'sensitive_unlock_code',
    meta: { sessionId: params.sessionId ?? null },
    ip: params.ip ? normalizeInetIp(params.ip) : null,
  });

  return { ok: true };
}

/**
 * Verifies the Level 2 sensitive-module unlock code against the DB hash
 * and unlocks sensitive modules for 5 minutes of inactivity.
 */
export async function verifyAndUnlockSensitiveModules(params: {
  sessionId: string;
  code: string;
  rawIp: string;
  userAgent?: string | null;
  nowMs?: number;
}): Promise<{
  ok: boolean;
  status?: number;
  code?: string;
  expiresAt?: string;
  remainingSeconds?: number;
  retryAfterSeconds?: number;
  error?: string;
}> {
  await ensureDatabaseMigrated();
  const ip = normalizeInetIp(params.rawIp);
  const now = params.nowMs ?? Date.now();

  const storedHash = await getSensitiveUnlockHash();
  if (!storedHash) {
    return {
      ok: false,
      status: 403,
      code: 'SENSITIVE_CODE_UNCONFIGURED',
      error: 'Sensitive module unlock code is not set. Configure it in Admin -> Security.',
    };
  }

  const throttleKey = `security.level2_throttle.${params.sessionId}`;
  const throttleRes = await executeSql<{ value: string | null }>(
    'select value from app_settings where key = $1 limit 1',
    [throttleKey],
  );
  let throttle: { count: number; blockedUntil: number } = { count: 0, blockedUntil: 0 };
  if (throttleRes.rows[0]?.value) {
    try {
      const parsed = JSON.parse(throttleRes.rows[0].value) as { count?: number; blockedUntil?: number };
      throttle = {
        count: Number(parsed.count ?? 0),
        blockedUntil: Number(parsed.blockedUntil ?? 0),
      };
    } catch {
      throttle = { count: 0, blockedUntil: 0 };
    }
  }

  if (throttle.blockedUntil > now) {
    const retryAfterSeconds = Math.max(1, Math.ceil((throttle.blockedUntil - now) / 1000));
    return {
      ok: false,
      status: 429,
      code: 'LEVEL2_RATE_LIMITED',
      retryAfterSeconds,
      error: `Too many incorrect unlock codes. Try again in ${retryAfterSeconds}s.`,
    };
  }

  const valid = await verifyPassword(params.code, storedHash);
  if (!valid) {
    const nextCount = throttle.count + 1;
    const blockedUntil = nextCount >= 5 ? now + 120_000 : 0;
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ($1, $2, false, 'security', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [throttleKey, JSON.stringify({ count: nextCount, blockedUntil })],
    );
    await executeSql(
      `insert into auth_attempts (ip, subnet, success, scope, user_agent)
       values (
         $1::inet,
         network(set_masklen($1::inet, case when family($1::inet) = 4 then 24 else 64 end)),
         false,
         'sensitive',
         $2
       )`,
      [ip, params.userAgent ?? null],
    );
    await writeDatabaseAuditLog({
      actor: 'user',
      action: 'level2.unlock_failed',
      target: 'sensitive-modules',
      meta: { sessionId: params.sessionId, attempts: nextCount },
      ip,
    });
    return {
      ok: false,
      status: blockedUntil > 0 ? 429 : 401,
      code: blockedUntil > 0 ? 'LEVEL2_RATE_LIMITED' : 'SENSITIVE_CODE_INVALID',
      retryAfterSeconds: blockedUntil > 0 ? 120 : undefined,
      error:
        blockedUntil > 0
          ? 'Too many incorrect unlock codes. Locked for 2 minutes.'
          : 'Incorrect sensitive module unlock code.',
    };
  }

  await executeSql('delete from app_settings where key = $1', [throttleKey]);
  const unlockedUntil = now + SENSITIVE_UNLOCK_TTL_MS;
  await executeSql(
    'update sessions set sensitive_unlocked_until = $2::timestamptz where id = $1::uuid',
    [params.sessionId, new Date(unlockedUntil).toISOString()],
  );
  await executeSql(
    `insert into app_settings (key, value, is_secret, updated_by, updated_at)
     values ($1, $2, false, 'security', now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [`security.level2_unlock.${params.sessionId}`, String(unlockedUntil)],
  );
  await executeSql(
    `insert into auth_attempts (ip, subnet, success, scope, user_agent)
     values (
       $1::inet,
       network(set_masklen($1::inet, case when family($1::inet) = 4 then 24 else 64 end)),
       true,
       'sensitive',
       $2
     )`,
    [ip, params.userAgent ?? null],
  );
  await writeDatabaseAuditLog({
    actor: 'user',
    action: 'level2.unlocked',
    target: 'sensitive-modules',
    meta: { sessionId: params.sessionId, ttlMinutes: 5 },
    ip,
  });

  return {
    ok: true,
    expiresAt: new Date(unlockedUntil).toISOString(),
    remainingSeconds: Math.round(SENSITIVE_UNLOCK_TTL_MS / 1000),
  };
}

/**
 * Checks whether Level 2 sensitive modules are unlocked for the session (5-minute idle timeout).
 * Slides the 5-minute window forward on activity when `touchActivity` is true.
 */
export async function verifyLevel2Access(
  sessionId: string,
  options?: { nowMs?: number; touchActivity?: boolean },
): Promise<Level2UnlockStatus> {
  await ensureDatabaseMigrated();
  const now = options?.nowMs ?? Date.now();
  const touchActivity = options?.touchActivity ?? true;
  const configured = await isSensitiveUnlockCodeConfigured();

  const sessionRes = await executeSql<{
    id: string;
    sensitive_unlocked_until: string | null;
  }>(
    `select id, sensitive_unlocked_until
     from sessions
     where id = $1::uuid
       and revoked_at is null
       and expires_at > now()
     limit 1`,
    [sessionId],
  );
  const sessionRow = sessionRes.rows[0];
  if (!sessionRow || !configured) {
    return {
      unlocked: false,
      expired: false,
      configured,
      expiresAt: null,
      remainingSeconds: 0,
    };
  }

  const settingKey = `security.level2_unlock.${sessionId}`;
  const res = await executeSql<{ value: string | null }>(
    'select value from app_settings where key = $1 limit 1',
    [settingKey],
  );
  const appExpiry = res.rows[0]?.value ? Number(res.rows[0].value) : null;
  const colExpiry = sessionRow.sensitive_unlocked_until
    ? Date.parse(sessionRow.sensitive_unlocked_until)
    : null;
  const rawExpiry =
    appExpiry !== null && Number.isFinite(appExpiry)
      ? appExpiry
      : colExpiry !== null && Number.isFinite(colExpiry)
        ? colExpiry
        : null;

  if (rawExpiry === null || !Number.isFinite(rawExpiry)) {
    return {
      unlocked: false,
      expired: false,
      configured,
      expiresAt: null,
      remainingSeconds: 0,
    };
  }

  if (now > rawExpiry) {
    await executeSql('update sessions set sensitive_unlocked_until = null where id = $1::uuid', [
      sessionId,
    ]);
    await executeSql('delete from app_settings where key = $1', [settingKey]);
    await writeDatabaseAuditLog({
      actor: 'system',
      action: 'level2.idle_expired',
      target: sessionId,
    });
    return {
      unlocked: false,
      expired: true,
      configured,
      expiresAt: null,
      remainingSeconds: 0,
    };
  }

  const nextExpiry = touchActivity ? now + SENSITIVE_UNLOCK_TTL_MS : rawExpiry;
  if (touchActivity) {
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ($1, $2, false, 'security', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [settingKey, String(nextExpiry)],
    );
    await executeSql(
      'update sessions set sensitive_unlocked_until = $2::timestamptz where id = $1::uuid',
      [sessionId, new Date(nextExpiry).toISOString()],
    );
  }

  return {
    unlocked: true,
    expired: false,
    configured,
    expiresAt: new Date(nextExpiry).toISOString(),
    remainingSeconds: Math.max(0, Math.round((nextExpiry - now) / 1000)),
  };
}

export async function lockSensitiveModules(
  sessionId: string,
  rawIp?: string | null,
): Promise<void> {
  await ensureDatabaseMigrated();
  await executeSql('update sessions set sensitive_unlocked_until = null where id = $1::uuid', [
    sessionId,
  ]);
  await executeSql('delete from app_settings where key = $1', [
    `security.level2_unlock.${sessionId}`,
  ]);
  await writeDatabaseAuditLog({
    actor: 'user',
    action: 'level2.locked',
    target: sessionId,
    ip: rawIp ? normalizeInetIp(rawIp) : null,
  });
}

export async function getSitePasswordHint(): Promise<string> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{ value: string | null }>(
    'select value from app_settings where key = $1 limit 1',
    [SITE_PASSWORD_HINT_SETTING_KEY],
  );
  return res.rows[0]?.value?.trim() || '';
}

export async function setSitePasswordHint(params: {
  hint: string;
  ip?: string | null;
}): Promise<{ ok: true; hint: string } | { ok: false; error: string }> {
  await ensureDatabaseMigrated();
  const cleanHint = typeof params.hint === 'string' ? params.hint.trim() : '';
  if (cleanHint.length > 160) {
    return { ok: false, error: 'Password hint must be at most 160 characters.' };
  }
  if (cleanHint && (await authenticateSitePasswordOnly(cleanHint)).ok) {
    return { ok: false, error: 'Site password hint cannot be identical to the site password.' };
  }
  await executeSql(
    `insert into app_settings (key, value, is_secret, updated_by, updated_at)
     values ($1, $2, false, 'admin', now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [SITE_PASSWORD_HINT_SETTING_KEY, cleanHint],
  );
  await writeDatabaseAuditLog({
    actor: 'admin',
    action: 'security.site_hint_updated',
    target: 'site_password_hint',
    meta: { configured: Boolean(cleanHint) },
    ip: params.ip ? normalizeInetIp(params.ip) : null,
  });
  return { ok: true, hint: cleanHint };
}

export async function getModuleOverridesServer(): Promise<Record<string, ModuleOverrideEntry>> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{ value: string | null }>(
    'select value from app_settings where key = $1 limit 1',
    ['registry.module_overrides'],
  );
  const raw = res.rows[0]?.value;
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, ModuleOverrideEntry>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function isModuleSensitiveOnServer(slug: string): Promise<boolean> {
  const overrides = await getModuleOverridesServer();
  return isSensitiveModuleSlug(slug, overrides);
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
      'update sessions set revoked_at = now(), sensitive_unlocked_until = null, admin_elevated_until = null where id = $1::uuid and revoked_at is null',
      [sid],
    );
    await executeSql('delete from app_settings where key = $1 or key = $2 or key = $3', [
      `security.admin_elevation.${sid}`,
      `security.level2_unlock.${sid}`,
      `security.level2_throttle.${sid}`,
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
 * Strictly verifies matching Origin header against request Host on state-changing requests
 * to enforce same-origin checks (blocks missing, null, or cross-origin Origin headers).
 */
export function verifySameOriginRequest(headers: Headers, requestUrl?: string): boolean {
  const origin = headers.get('origin')?.trim();
  if (!origin || origin === 'null') {
    return false;
  }

  let fallbackHost = '';
  if (requestUrl) {
    try {
      fallbackHost = new URL(requestUrl).host;
    } catch {
      fallbackHost = '';
    }
  }

  const host = (headers.get('x-forwarded-host') || headers.get('host') || fallbackHost || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (!host) {
    return false;
  }

  try {
    const originHost = new URL(origin).host.toLowerCase();
    return originHost === host;
  } catch {
    return false;
  }
}

export function verifyCsrfTokenForSession(
  headers: Headers,
  expectedCsrfToken: string,
  bodyCsrfToken?: string | null,
): boolean {
  if (!expectedCsrfToken || expectedCsrfToken.length < 16) {
    return false;
  }
  const provided =
    headers.get('x-csrf-token')?.trim() ||
    (typeof bodyCsrfToken === 'string' ? bodyCsrfToken.trim() : '');
  if (!provided) {
    return false;
  }
  return timingSafeEqualStrings(provided, expectedCsrfToken);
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
  csrfToken: string;
}

export function isGateEnforcedInEnv(): boolean {
  return !isLocalDevNoGateAllowed(process.env);
}

export async function isDatabaseSessionActive(sessionId: string): Promise<boolean> {
  if (!sessionId || typeof sessionId !== 'string') return false;
  await ensureDatabaseMigrated();
  const res = await executeSql<{ id: string }>(
    `select id from sessions
     where id = $1::uuid
       and revoked_at is null
       and expires_at > now()
     limit 1`,
    [sessionId],
  );
  return res.rows.length > 0;
}

export async function isPublicBookingExceptionEnabled(): Promise<boolean> {
  try {
    const cfg = await getSecurityGateConfig();
    return Boolean(cfg.publicBookingExceptionEnabled);
  } catch {
    return false;
  }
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
      csrf_token: string | null;
      expires_at: string;
      revoked_at: string | null;
    }>(
      `select id, is_admin, csrf_token, expires_at, revoked_at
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
    let csrfToken = row.csrf_token?.trim() || '';
    if (!csrfToken) {
      csrfToken = generateCsrfToken();
      await executeSql('update sessions set csrf_token = $2 where id = $1::uuid', [
        row.id,
        csrfToken,
      ]);
    }
    return {
      id: row.id,
      role: row.is_admin ? 'admin' : payload.role,
      isAdmin: Boolean(row.is_admin),
      csrfToken,
    };
  }

  // If password gate is enforced, a missing or legacy cookie without a valid DB session row is rejected.
  if (isGateEnforcedInEnv()) {
    return null;
  }

  // Open preview mode: ensure and verify an active preview session row in `sessions`
  if (globalForAuth.__PR_PREVIEW_SESSION_ID__) {
    const check = await executeSql<{ id: string; is_admin: boolean; csrf_token: string | null }>(
      `select id, is_admin, csrf_token
       from sessions
       where id = $1::uuid
         and revoked_at is null
         and expires_at > now()
       limit 1`,
      [globalForAuth.__PR_PREVIEW_SESSION_ID__],
    );
    if (check.rows[0]) {
      let csrfToken = check.rows[0].csrf_token?.trim() || '';
      if (!csrfToken) {
        csrfToken = generateCsrfToken();
        await executeSql('update sessions set csrf_token = $2 where id = $1::uuid', [
          check.rows[0].id,
          csrfToken,
        ]);
      }
      return {
        id: check.rows[0].id,
        role: check.rows[0].is_admin ? 'admin' : 'user',
        isAdmin: Boolean(check.rows[0].is_admin),
        csrfToken,
      };
    }
  }

  const ip = normalizeInetIp(rawIp);
  const expiresAt = new Date(
    Date.now() + getConfiguredSessionMaxAgeSeconds() * 1000,
  ).toISOString();
  const previewCsrf = generateCsrfToken();
  const created = await executeSql<{ id: string; is_admin: boolean; csrf_token: string | null }>(
    `insert into sessions (is_admin, csrf_token, ip, user_agent, expires_at)
     values (true, $1, $2::inet, $3, $4::timestamptz)
     returning id, is_admin, csrf_token`,
    [previewCsrf, ip, headers.get('user-agent') ?? 'preview-client', expiresAt],
  );
  const row = created.rows[0];
  if (!row) return null;
  globalForAuth.__PR_PREVIEW_SESSION_ID__ = row.id;
  return {
    id: row.id,
    role: 'admin',
    isAdmin: Boolean(row.is_admin),
    csrfToken: row.csrf_token || previewCsrf,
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
