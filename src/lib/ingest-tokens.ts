import crypto from 'node:crypto';
import { executeSql } from '../db/index';

export type CanonicalIngestEndpoint = 'dr-readiness' | 'homelab-heartbeat';
export type IngestEndpointScope = CanonicalIngestEndpoint | 'all';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface ParsedIngestToken {
  tokenId: string;
  secret: string;
}

/**
 * Parses `<tokenId>.<secret>` format strictly without performing any DB or hash work.
 */
export function parseIngestToken(rawToken: string | null | undefined): ParsedIngestToken | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const trimmed = rawToken.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 2) return null;
  const [tokenId, secret] = parts;
  if (!tokenId || !secret) return null;
  if (!UUID_RE.test(tokenId)) return null;
  if (secret.length < 16 || secret.length > 256) return null;
  return { tokenId: tokenId.toLowerCase(), secret };
}

export function hashIngestSecret(secret: string): string {
  const hex = crypto.createHash('sha256').update(secret, 'utf8').digest('hex');
  return `sha256$${hex}`;
}

export function verifyIngestSecretConstantTime(secret: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('sha256$')) return false;
  const expectedHex = storedHash.slice('sha256$'.length);
  const actualHex = crypto.createHash('sha256').update(secret, 'utf8').digest('hex');
  if (expectedHex.length !== actualHex.length) return false;
  return crypto.timingSafeEqual(Buffer.from(actualHex, 'utf8'), Buffer.from(expectedHex, 'utf8'));
}

export async function mintIngestTokenServer(params: {
  label: string;
  endpoint: IngestEndpointScope;
  targetTable?: 'dr_services' | 'homelab_nodes' | null;
  targetRecordId?: string | null;
}): Promise<{ tokenId: string; plaintextToken: string; createdAt: string }> {
  const tokenId = crypto.randomUUID();
  const secret = crypto.randomBytes(24).toString('base64url');
  const tokenHash = hashIngestSecret(secret);
  const label = params.label.trim().slice(0, 80) || 'Device Token';

  if (params.targetTable && params.targetRecordId) {
    await executeSql(
      `update ingest_tokens
       set revoked_at = now()
       where target_table = $1 and target_record_id = $2::uuid and revoked_at is null`,
      [params.targetTable, params.targetRecordId],
    );
    await executeSql(
      `update "${params.targetTable}"
       set ingest_token_hash = $2, updated_at = now()
       where id = $1::uuid`,
      [params.targetRecordId, `token_id:${tokenId}`],
    );
  }

  const res = await executeSql<{ created_at: string }>(
    `insert into ingest_tokens (token_id, label, endpoint, target_table, target_record_id, token_hash)
     values ($1::uuid, $2, $3, $4, $5::uuid, $6)
     returning created_at`,
    [
      tokenId,
      label,
      params.endpoint,
      params.targetTable ?? null,
      params.targetRecordId ?? null,
      tokenHash,
    ],
  );

  return {
    tokenId,
    plaintextToken: `${tokenId}.${secret}`,
    createdAt: res.rows[0]?.created_at ?? new Date().toISOString(),
  };
}

export async function revokeIngestTokensForRecord(
  targetTable: 'dr_services' | 'homelab_nodes',
  targetRecordId: string,
): Promise<boolean> {
  await executeSql(
    `update ingest_tokens
     set revoked_at = now()
     where target_table = $1 and target_record_id = $2::uuid and revoked_at is null`,
    [targetTable, targetRecordId],
  );
  const res = await executeSql(
    `update "${targetTable}"
     set ingest_token_hash = null, updated_at = now()
     where id = $1::uuid and archived_at is null
     returning id`,
    [targetRecordId],
  );
  return res.rowCount > 0;
}

export async function revokeIngestTokenById(tokenId: string): Promise<boolean> {
  if (!UUID_RE.test(tokenId)) return false;
  const res = await executeSql<{ target_table: string | null; target_record_id: string | null }>(
    `update ingest_tokens
     set revoked_at = now()
     where token_id = $1::uuid and revoked_at is null
     returning target_table, target_record_id::text as target_record_id`,
    [tokenId],
  );
  const row = res.rows[0];
  if (row?.target_table && row?.target_record_id) {
    if (row.target_table === 'dr_services' || row.target_table === 'homelab_nodes') {
      await executeSql(
        `update "${row.target_table}" set ingest_token_hash = null, updated_at = now() where id = $1::uuid`,
        [row.target_record_id],
      );
    }
  }
  return res.rowCount > 0;
}

export interface VerifiedIngestPrincipal {
  id: string;
  tokenId: string;
  label: string;
  matchedRecordId?: string;
}

/**
 * Verifies a `<tokenId>.<secret>` device token via single primary-key lookup and
 * single constant-time hash comparison. Malformed or unknown tokens return null
 * without performing any hash work.
 */
export async function verifyIngestTokenServer(
  rawToken: string,
  canonical: CanonicalIngestEndpoint,
): Promise<VerifiedIngestPrincipal | null> {
  const parsed = parseIngestToken(rawToken);
  if (!parsed) {
    return null;
  }

  const res = await executeSql<{
    token_id: string;
    label: string;
    endpoint: string;
    target_table: string | null;
    target_record_id: string | null;
    token_hash: string;
  }>(
    `select token_id::text as token_id, label, endpoint, target_table, target_record_id::text as target_record_id, token_hash
     from ingest_tokens
     where token_id = $1::uuid and revoked_at is null
     limit 1`,
    [parsed.tokenId],
  );

  const row = res.rows[0];
  if (!row) {
    return null;
  }

  const ep = row.endpoint;
  const endpointMatches = ep === 'all' || ep === canonical;
  if (!endpointMatches) {
    return null;
  }

  if (!verifyIngestSecretConstantTime(parsed.secret, row.token_hash)) {
    return null;
  }

  await executeSql('update ingest_tokens set last_used_at = now() where token_id = $1::uuid', [
    row.token_id,
  ]);

  return {
    id: row.target_record_id ? `rec:${row.target_record_id}` : row.token_id,
    tokenId: row.token_id,
    label: row.label,
    ...(row.target_record_id ? { matchedRecordId: row.target_record_id } : {}),
  };
}

export interface MigratedIngestTokenNotice {
  tokenId: string;
  label: string;
  endpoint: IngestEndpointScope;
  plaintextToken: string;
}

/**
 * Regenerates any legacy pre-0023 ingest tokens (`dr_services`, `homelab_nodes`,
 * or `app_settings['security.ingest_device_tokens']`) into `<tokenId>.<secret>` rows
 * in `ingest_tokens` and persists a one-time notice for `/admin/security`.
 */
export async function migrateLegacyIngestTokens(): Promise<MigratedIngestTokenNotice[]> {
  const migrated: MigratedIngestTokenNotice[] = [];

  for (const spec of [
    { table: 'dr_services' as const, endpoint: 'dr-readiness' as const, labelCol: 'service_name' },
    { table: 'homelab_nodes' as const, endpoint: 'homelab-heartbeat' as const, labelCol: 'node_name' },
  ]) {
    const res = await executeSql<{ id: string; label: string; ingest_token_hash: string }>(
      `select id::text as id, "${spec.labelCol}" as label, ingest_token_hash
       from "${spec.table}"
       where archived_at is null
         and ingest_token_hash is not null
         and ingest_token_hash not like 'token_id:%'`,
    );
    for (const row of res.rows) {
      const minted = await mintIngestTokenServer({
        label: row.label,
        endpoint: spec.endpoint,
        targetTable: spec.table,
        targetRecordId: row.id,
      });
      migrated.push({
        tokenId: minted.tokenId,
        label: row.label,
        endpoint: spec.endpoint,
        plaintextToken: minted.plaintextToken,
      });
    }
  }

  const legacyRes = await executeSql<{ value: string | null }>(
    `select value from app_settings where key = 'security.ingest_device_tokens' limit 1`,
  );
  const rawLegacy = legacyRes.rows[0]?.value;
  if (rawLegacy) {
    try {
      const list = JSON.parse(rawLegacy);
      if (Array.isArray(list)) {
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as { label?: string; endpoint?: string };
          const ep: IngestEndpointScope =
            obj.endpoint === 'dr-readiness' || obj.endpoint === 'dr'
              ? 'dr-readiness'
              : obj.endpoint === 'homelab-heartbeat' || obj.endpoint === 'homelab'
                ? 'homelab-heartbeat'
                : 'all';
          const label = String(obj.label || 'Migrated Agent').slice(0, 80);
          const minted = await mintIngestTokenServer({ label, endpoint: ep });
          migrated.push({
            tokenId: minted.tokenId,
            label,
            endpoint: ep,
            plaintextToken: minted.plaintextToken,
          });
        }
      }
    } catch {
      // Ignore malformed legacy JSON
    }
    await executeSql(`delete from app_settings where key = 'security.ingest_device_tokens'`);
  }

  if (migrated.length > 0) {
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('security.migrated_ingest_tokens_once', $1, true, 'migration-0023', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [JSON.stringify(migrated)],
    );
  }

  return migrated;
}
