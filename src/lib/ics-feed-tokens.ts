import crypto from 'node:crypto';
import { executeSql } from '../db';
import { ensureDatabaseMigrated } from '../db/migrate';

/**
 * 256-bit random token manager for optional ICS subscription feeds.
 * - Tokens are 32 cryptographically random bytes (256 bits) encoded as base64url (43 chars).
 * - Only the SHA-256 hex digest is stored in `calendar_feed_tokens`.
 * - Plaintext token is returned ONCE on creation/rotation and never stored or retrievable again.
 * - Verification uses constant-time comparison (`crypto.timingSafeEqual`).
 */

export interface IcsFeedTokenRecord {
  id: string;
  label: string;
  tokenPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export function hashIcsFeedToken(plaintextToken: string): string {
  return crypto.createHash('sha256').update(plaintextToken, 'utf8').digest('hex');
}

export function generateIcsFeedTokenSecret(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function timingSafeHashEquals(aHex: string, bHex: string): boolean {
  if (!aHex || !bHex || aHex.length !== bHex.length) return false;
  try {
    const aBuf = Buffer.from(aHex, 'hex');
    const bBuf = Buffer.from(bHex, 'hex');
    if (aBuf.length !== bBuf.length || aBuf.length === 0) return false;
    return crypto.timingSafeEqual(aBuf, bBuf);
  } catch {
    return false;
  }
}

export async function getActiveIcsFeedTokenMeta(): Promise<IcsFeedTokenRecord | null> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{
    id: string;
    label: string;
    token_prefix: string;
    created_at: string;
    last_used_at: string | null;
    revoked_at: string | null;
  }>(
    `select id, label, token_prefix, created_at::text, last_used_at::text, revoked_at::text
     from calendar_feed_tokens
     where revoked_at is null
     order by created_at desc
     limit 1`,
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    label: row.label,
    tokenPrefix: row.token_prefix,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  };
}

/**
 * Rotate or create the single active ICS subscription feed token.
 * Revokes any previously active tokens atomically, inserts the new hashed 256-bit token,
 * and returns the plaintext token ONCE.
 */
export async function mintOrRotateIcsFeedToken(label = 'Calendar Subscription Feed'): Promise<{
  record: IcsFeedTokenRecord;
  plaintextToken: string;
}> {
  await ensureDatabaseMigrated();
  const safeLabel = String(label || 'Calendar Subscription Feed').trim().slice(0, 100);
  const plaintextToken = generateIcsFeedTokenSecret();
  const tokenHash = hashIcsFeedToken(plaintextToken);
  const tokenPrefix = plaintextToken.slice(0, 6);

  await executeSql(
    `update calendar_feed_tokens set revoked_at = now() where revoked_at is null`,
  );

  const inserted = await executeSql<{
    id: string;
    label: string;
    token_prefix: string;
    created_at: string;
    last_used_at: string | null;
    revoked_at: string | null;
  }>(
    `insert into calendar_feed_tokens (label, token_hash, token_prefix)
     values ($1, $2, $3)
     returning id, label, token_prefix, created_at::text, last_used_at::text, revoked_at::text`,
    [safeLabel, tokenHash, tokenPrefix],
  );

  const row = inserted.rows[0];
  return {
    record: {
      id: row.id,
      label: row.label,
      tokenPrefix: row.token_prefix,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
      revokedAt: row.revoked_at,
    },
    plaintextToken,
  };
}

export async function revokeAllIcsFeedTokens(): Promise<number> {
  await ensureDatabaseMigrated();
  const res = await executeSql(
    `update calendar_feed_tokens set revoked_at = now() where revoked_at is null`,
  );
  return res.rowCount;
}

/**
 * Verifies an incoming 256-bit ICS feed token against active hashed rows using
 * constant-time digest comparison and updates `last_used_at` on success.
 */
export async function verifyIcsFeedToken(rawToken: string): Promise<{
  ok: boolean;
  tokenId?: string;
}> {
  const cleaned = String(rawToken || '')
    .trim()
    .replace(/\.ics$/i, '');
  // 32 bytes base64url is 43 chars; reject anything malformed immediately
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(cleaned)) {
    return { ok: false };
  }

  await ensureDatabaseMigrated();
  const candidateHash = hashIcsFeedToken(cleaned);

  const res = await executeSql<{ id: string; token_hash: string }>(
    `select id, token_hash
     from calendar_feed_tokens
     where revoked_at is null
     order by created_at desc
     limit 5`,
  );

  for (const row of res.rows) {
    if (timingSafeHashEquals(row.token_hash, candidateHash)) {
      await executeSql(
        `update calendar_feed_tokens set last_used_at = now() where id = $1::uuid`,
        [row.id],
      );
      return { ok: true, tokenId: row.id };
    }
  }

  return { ok: false };
}
