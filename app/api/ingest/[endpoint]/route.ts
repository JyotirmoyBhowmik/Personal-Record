import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { checkRateLimit } from '../../../../api/_lib/security';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import {
  getSecurityGateConfig,
  verifyPassword,
  writeDatabaseAuditLog,
} from '../../../../src/lib/auth-server';
import {
  computeDrReadinessScore,
  type DrBackupHealth,
  type DrIngestEvent,
} from '../../../../src/lib/engines/drReadinessEngine';
import {
  applyCheckSampleToMeta,
  type HomelabNodeMeta,
} from '../../../../src/lib/engines/homelabEngine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface IngestDeviceTokenRecord {
  id: string;
  label: string;
  endpoint: 'dr-readiness' | 'homelab-heartbeat' | 'dr' | 'homelab' | 'all';
  tokenHash: string;
  createdAt: string;
}

type CanonicalEndpoint = 'dr-readiness' | 'homelab-heartbeat';

function canonicalizeEndpoint(raw: string): CanonicalEndpoint | null {
  const norm = raw.trim().toLowerCase();
  if (norm === 'dr' || norm === 'dr-readiness') return 'dr-readiness';
  if (norm === 'homelab' || norm === 'homelab-heartbeat') return 'homelab-heartbeat';
  return null;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeSha256Match(rawToken: string, storedHash: string): boolean {
  if (!storedHash.startsWith('sha256$')) return false;
  const expectedHex = storedHash.slice('sha256$'.length);
  const actualHex = sha256Hex(rawToken);
  if (expectedHex.length !== actualHex.length) return false;
  return crypto.timingSafeEqual(Buffer.from(actualHex, 'utf8'), Buffer.from(expectedHex, 'utf8'));
}

function extractDeviceToken(headers: Headers): string | null {
  const headerToken = headers.get('x-device-token')?.trim();
  if (headerToken) return headerToken;
  const auth = headers.get('authorization');
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice('Bearer '.length).trim();
    if (token) return token;
  }
  return null;
}

interface VerifiedIngestPrincipal {
  id: string;
  label: string;
  matchedRecordId?: string;
}

async function verifyIngestToken(
  rawToken: string,
  canonical: CanonicalEndpoint,
): Promise<VerifiedIngestPrincipal | null> {
  await ensureDatabaseMigrated();

  // 1. Check per-record hashed ingest token in dr_services or homelab_nodes
  const tableName = canonical === 'dr-readiness' ? 'dr_services' : 'homelab_nodes';
  const labelCol = canonical === 'dr-readiness' ? 'service_name' : 'node_name';
  const candidateRows = await executeSql<{
    id: string;
    label: string;
    ingest_token_hash: string;
  }>(
    `select id::text as id, "${labelCol}" as label, ingest_token_hash
     from "${tableName}"
     where archived_at is null and ingest_token_hash is not null`,
  );

  for (const row of candidateRows.rows) {
    if (row.ingest_token_hash.startsWith('scrypt$')) {
      if (await verifyPassword(rawToken, row.ingest_token_hash)) {
        return { id: `rec:${row.id}`, label: row.label, matchedRecordId: row.id };
      }
    } else if (timingSafeSha256Match(rawToken, row.ingest_token_hash)) {
      return { id: `rec:${row.id}`, label: row.label, matchedRecordId: row.id };
    }
  }

  // 2. Fallback to global security.ingest_device_tokens in app_settings
  const res = await executeSql<{ value: string | null }>(
    'select value from app_settings where key = $1 limit 1',
    ['security.ingest_device_tokens'],
  );
  const rawJson = res.rows[0]?.value;
  if (!rawJson) return null;

  let devices: IngestDeviceTokenRecord[] = [];
  try {
    const parsed = JSON.parse(rawJson);
    if (Array.isArray(parsed)) devices = parsed as IngestDeviceTokenRecord[];
  } catch {
    return null;
  }

  for (const dev of devices) {
    if (!dev || typeof dev.tokenHash !== 'string') continue;
    const ep = dev.endpoint;
    const epMatches =
      ep === 'all' ||
      ep === canonical ||
      (canonical === 'dr-readiness' && ep === 'dr') ||
      (canonical === 'homelab-heartbeat' && ep === 'homelab');
    if (!epMatches) continue;

    if (dev.tokenHash.startsWith('scrypt$')) {
      if (await verifyPassword(rawToken, dev.tokenHash)) {
        return { id: dev.id, label: dev.label };
      }
    } else if (timingSafeSha256Match(rawToken, dev.tokenHash)) {
      return { id: dev.id, label: dev.label };
    }
  }

  return null;
}

const homelabPayloadSchema = z.object({
  node_name: z.string().max(120).optional(),
  nodeName: z.string().max(120).optional(),
  cpu_usage_pct: z.coerce.number().min(0).max(100).optional(),
  cpuUsagePct: z.coerce.number().min(0).max(100).optional(),
  ram_used_gb: z.coerce.number().min(0).max(65536).optional(),
  ramUsedGb: z.coerce.number().min(0).max(65536).optional(),
  ram_total_gb: z.coerce.number().min(0).max(65536).optional(),
  ramTotalGb: z.coerce.number().min(0).max(65536).optional(),
  storage_used_tb: z.coerce.number().min(0).max(10000).optional(),
  storageUsedTb: z.coerce.number().min(0).max(10000).optional(),
  storage_total_tb: z.coerce.number().min(0).max(10000).optional(),
  storageTotalTb: z.coerce.number().min(0).max(10000).optional(),
  power_watts: z.coerce.number().min(0).max(50000).optional(),
  powerWatts: z.coerce.number().min(0).max(50000).optional(),
  uptime_hours: z.coerce.number().min(0).max(1_000_000).optional(),
  uptimeHours: z.coerce.number().min(0).max(1_000_000).optional(),
  status: z.enum(['online', 'degraded', 'maintenance', 'offline']).optional(),
  services: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        port: z.number().int().min(1).max(65535).optional(),
        status: z.enum(['up', 'degraded', 'down']).default('up'),
      }),
    )
    .max(50)
    .optional(),
});

const drPayloadSchema = z.object({
  service_name: z.string().max(120).optional(),
  serviceName: z.string().max(120).optional(),
  actual_rto_minutes: z.coerce.number().int().min(0).max(100000).optional(),
  actualRtoMinutes: z.coerce.number().int().min(0).max(100000).optional(),
  actual_rpo_minutes: z.coerce.number().int().min(0).max(100000).optional(),
  actualRpoMinutes: z.coerce.number().int().min(0).max(100000).optional(),
  readiness_score: z.coerce.number().min(0).max(100).optional(),
  readinessScore: z.coerce.number().min(0).max(100).optional(),
  last_drill_date: z.string().max(32).optional(),
  lastDrillDate: z.string().max(32).optional(),
  backup_health: z.enum(['Verified', 'Warning', 'Failed', 'Unknown']).optional(),
  backupHealth: z.enum(['Verified', 'Warning', 'Failed', 'Unknown']).optional(),
  drill_notes: z.string().max(4000).optional(),
  drillNotes: z.string().max(4000).optional(),
  source: z.string().max(80).optional(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ endpoint: string }> },
) {
  const ip = getNextClientIp(request);
  const { endpoint } = await context.params;
  const canonical = canonicalizeEndpoint(endpoint);

  if (!canonical) {
    return NextResponse.json(
      { error: 'Unknown ingest endpoint.' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const rlIp = checkRateLimit(ip, `ingest-ip:${canonical}`, 30, 60_000);
  if (!rlIp.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(rlIp.retryAfterSec),
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  const cfg = await getSecurityGateConfig();
  if (!cfg.ingestExceptionEnabled) {
    return NextResponse.json(
      { error: 'Machine ingest endpoints are disabled in security settings.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const rawToken = extractDeviceToken(request.headers);
  if (!rawToken) {
    return NextResponse.json(
      { error: 'Device token required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const principal = await verifyIngestToken(rawToken, canonical);
  if (!principal) {
    return NextResponse.json(
      { error: 'Invalid device token.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const rlDevice = checkRateLimit(principal.id, `ingest-dev:${principal.id}`, 20, 60_000);
  if (!rlDevice.allowed) {
    return NextResponse.json(
      { error: 'Device rate limit exceeded.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON payload.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const nowIso = new Date().toISOString();

  if (canonical === 'homelab-heartbeat') {
    const parsed = homelabPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid homelab heartbeat payload.', details: parsed.error.flatten() },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const d = parsed.data;
    const nodeName = (d.node_name || d.nodeName || principal.label).slice(0, 120);
    const cpuUsage = d.cpu_usage_pct ?? d.cpuUsagePct ?? 0;
    const ramUsed = d.ram_used_gb ?? d.ramUsedGb ?? 0;
    const ramTotal = d.ram_total_gb ?? d.ramTotalGb;
    const storageUsed = d.storage_used_tb ?? d.storageUsedTb;
    const storageTotal = d.storage_total_tb ?? d.storageTotalTb;
    const powerWatts = d.power_watts ?? d.powerWatts;
    const uptimeHours = d.uptime_hours ?? d.uptimeHours ?? 0;
    const status = d.status ?? 'online';

    const existing = principal.matchedRecordId
      ? await executeSql<{ id: string; meta: HomelabNodeMeta | null }>(
          `select id::text as id, meta from homelab_nodes where id = $1::uuid limit 1`,
          [principal.matchedRecordId],
        )
      : await executeSql<{ id: string; meta: HomelabNodeMeta | null }>(
          `select id::text as id, meta from homelab_nodes where archived_at is null and lower(node_name) = lower($1) limit 1`,
          [nodeName],
        );

    const prevMeta = (existing.rows[0]?.meta || {}) as HomelabNodeMeta;
    const nextMeta = applyCheckSampleToMeta(
      prevMeta,
      {
        timestamp: nowIso,
        ok: status === 'online' || status === 'maintenance',
        source: 'heartbeat',
      },
      status === 'offline' || status === 'degraded'
        ? { kind: 'high_load', summary: `Node reported status "${status}" via push heartbeat.` }
        : undefined,
    );

    if (existing.rows[0]?.id) {
      await executeSql(
        `update homelab_nodes
         set cpu_usage_pct = $2,
             ram_used_gb = $3,
             ram_total_gb = coalesce($4, ram_total_gb),
             storage_used_tb = coalesce($5, storage_used_tb),
             storage_total_tb = coalesce($6, storage_total_tb),
             power_watts = coalesce($7, power_watts),
             uptime_hours = $8,
             status = $9,
             services = coalesce($10::jsonb, services),
             last_heartbeat_at = now(),
             meta = $11::jsonb,
             updated_at = now()
         where id = $1::uuid`,
        [
          existing.rows[0].id,
          cpuUsage,
          ramUsed,
          ramTotal ?? null,
          storageUsed ?? null,
          storageTotal ?? null,
          powerWatts ?? null,
          uptimeHours,
          status,
          d.services ? JSON.stringify(d.services) : null,
          JSON.stringify(nextMeta),
        ],
      );
    } else {
      await executeSql(
        `insert into homelab_nodes (
           node_name, node_role, cpu_usage_pct, ram_used_gb, ram_total_gb,
           storage_used_tb, storage_total_tb, power_watts, uptime_hours,
           status, services, last_heartbeat_at, meta
         )
         values ($1, 'proxmox_host', $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, now(), $11::jsonb)`,
        [
          nodeName,
          cpuUsage,
          ramUsed,
          ramTotal ?? Math.max(ramUsed, 16),
          storageUsed ?? 0,
          storageTotal ?? 1,
          powerWatts ?? 45,
          uptimeHours,
          status,
          JSON.stringify(d.services ?? []),
          JSON.stringify(nextMeta),
        ],
      );
    }

    await writeDatabaseAuditLog({
      actor: `device:${principal.id}`,
      action: `ingest.${canonical}`,
      target: nodeName,
      meta: { deviceId: principal.id, status, cpuUsage },
      ip,
    });

    return NextResponse.json(
      {
        ok: true,
        endpoint: canonical,
        deviceId: principal.id,
        nodeName,
        uptimePct30d: nextMeta.uptimePct30d ?? 100,
        receivedAt: nowIso,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // DR Readiness ingest
  const parsed = drPayloadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid DR ingest payload.', details: parsed.error.flatten() },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const d = parsed.data;
  const serviceName = (d.service_name || d.serviceName || principal.label).slice(0, 120);
  const actualRto = d.actual_rto_minutes ?? d.actualRtoMinutes;
  const actualRpo = d.actual_rpo_minutes ?? d.actualRpoMinutes;
  const backupHealth = (d.backup_health ?? d.backupHealth) as DrBackupHealth | undefined;
  const drillDate = (d.last_drill_date ?? d.lastDrillDate)?.slice(0, 10) || nowIso.slice(0, 10);
  const drillNotes = d.drill_notes ?? d.drillNotes;

  const existing = principal.matchedRecordId
    ? await executeSql<{
        id: string;
        target_rto_minutes: number;
        actual_rto_minutes: number | null;
        target_rpo_minutes: number;
        actual_rpo_minutes: number | null;
        last_drill_date: string | null;
        drill_notes: string | null;
        meta: Record<string, unknown> | null;
      }>(
        `select id::text as id, target_rto_minutes, actual_rto_minutes, target_rpo_minutes,
                actual_rpo_minutes, last_drill_date::text as last_drill_date, drill_notes, meta
         from dr_services where id = $1::uuid limit 1`,
        [principal.matchedRecordId],
      )
    : await executeSql<{
        id: string;
        target_rto_minutes: number;
        actual_rto_minutes: number | null;
        target_rpo_minutes: number;
        actual_rpo_minutes: number | null;
        last_drill_date: string | null;
        drill_notes: string | null;
        meta: Record<string, unknown> | null;
      }>(
        `select id::text as id, target_rto_minutes, actual_rto_minutes, target_rpo_minutes,
                actual_rpo_minutes, last_drill_date::text as last_drill_date, drill_notes, meta
         from dr_services where archived_at is null and lower(service_name) = lower($1) limit 1`,
        [serviceName],
      );

  const row = existing.rows[0];
  const prevMeta = (row?.meta && typeof row.meta === 'object' ? row.meta : {}) as Record<string, unknown>;
  const resolvedBackupHealth: DrBackupHealth =
    backupHealth ?? (prevMeta.backupHealth as DrBackupHealth) ?? 'Verified';
  const resolvedRto = actualRto ?? row?.actual_rto_minutes ?? 30;
  const resolvedRpo = actualRpo ?? row?.actual_rpo_minutes ?? 10;

  const evaluation = computeDrReadinessScore({
    targetRtoMinutes: row?.target_rto_minutes ?? 60,
    actualRtoMinutes: resolvedRto,
    targetRpoMinutes: row?.target_rpo_minutes ?? 15,
    actualRpoMinutes: resolvedRpo,
    lastDrillDate: drillDate,
    backupHealth: resolvedBackupHealth,
    hasIngestToken: true,
    runbookRef: typeof prevMeta.runbookRef === 'string' ? prevMeta.runbookRef : undefined,
    drillNotes: drillNotes ?? row?.drill_notes ?? undefined,
  });

  const finalScore = d.readiness_score ?? d.readinessScore ?? evaluation.totalScore;
  const prevEvents = Array.isArray(prevMeta.ingestHistory)
    ? (prevMeta.ingestHistory as DrIngestEvent[])
    : [];
  const nextEvents: DrIngestEvent[] = [
    {
      receivedAt: nowIso,
      source: d.source || principal.label,
      actualRtoMinutes: resolvedRto,
      actualRpoMinutes: resolvedRpo,
      backupHealth: resolvedBackupHealth,
      note: drillNotes,
    },
    ...prevEvents,
  ].slice(0, 30);

  const nextMeta = {
    ...prevMeta,
    backupHealth: resolvedBackupHealth,
    lastIngestedAt: nowIso,
    ingestHistory: nextEvents,
  };

  if (row?.id) {
    await executeSql(
      `update dr_services
       set actual_rto_minutes = $2,
           actual_rpo_minutes = $3,
           readiness_score = $4,
           last_drill_date = $5::date,
           status = $6,
           drill_notes = coalesce($7, drill_notes),
           meta = $8::jsonb,
           updated_at = now()
       where id = $1::uuid`,
      [
        row.id,
        resolvedRto,
        resolvedRpo,
        finalScore,
        drillDate,
        evaluation.status,
        drillNotes ?? null,
        JSON.stringify(nextMeta),
      ],
    );
  } else {
    await executeSql(
      `insert into dr_services (
         service_name, actual_rto_minutes, actual_rpo_minutes,
         readiness_score, last_drill_date, status, drill_notes, meta
       )
       values ($1, $2, $3, $4, $5::date, $6, $7, $8::jsonb)`,
      [
        serviceName,
        resolvedRto,
        resolvedRpo,
        finalScore,
        drillDate,
        evaluation.status,
        drillNotes ?? null,
        JSON.stringify(nextMeta),
      ],
    );
  }

  await writeDatabaseAuditLog({
    actor: `device:${principal.id}`,
    action: `ingest.${canonical}`,
    target: serviceName,
    meta: { deviceId: principal.id, readinessScore: finalScore, status: evaluation.status },
    ip,
  });

  return NextResponse.json(
    {
      ok: true,
      endpoint: canonical,
      deviceId: principal.id,
      serviceName,
      readinessScore: finalScore,
      status: evaluation.status,
      receivedAt: nowIso,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
