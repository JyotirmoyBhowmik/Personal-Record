import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit } from '../../../../api/_lib/security';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import {
  getSecurityGateConfig,
  verifyPassword,
  writeDatabaseAuditLog,
} from '../../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface IngestDeviceTokenRecord {
  id: string;
  label: string;
  endpoint: 'dr-readiness' | 'homelab-heartbeat' | 'all';
  tokenHash: string;
  createdAt: string;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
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

async function verifyDeviceTokenForEndpoint(
  rawToken: string,
  endpoint: string,
): Promise<IngestDeviceTokenRecord | null> {
  await ensureDatabaseMigrated();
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
    if (dev.endpoint !== 'all' && dev.endpoint !== endpoint) continue;

    if (dev.tokenHash.startsWith('scrypt$')) {
      if (await verifyPassword(rawToken, dev.tokenHash)) {
        return dev;
      }
    } else if (dev.tokenHash.startsWith('sha256$')) {
      const expectedHex = dev.tokenHash.slice('sha256$'.length);
      const actualHex = sha256Hex(rawToken);
      if (
        expectedHex.length === actualHex.length &&
        crypto.timingSafeEqual(Buffer.from(actualHex, 'utf8'), Buffer.from(expectedHex, 'utf8'))
      ) {
        return dev;
      }
    }
  }

  return null;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ endpoint: string }> },
) {
  const ip = getNextClientIp(request);
  const { endpoint } = await context.params;
  const normalizedEndpoint = endpoint.trim().toLowerCase();

  if (normalizedEndpoint !== 'dr-readiness' && normalizedEndpoint !== 'homelab-heartbeat') {
    return NextResponse.json(
      { error: 'Unknown ingest endpoint.' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const rlIp = checkRateLimit(ip, `ingest-ip:${normalizedEndpoint}`, 30, 60_000);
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

  const device = await verifyDeviceTokenForEndpoint(rawToken, normalizedEndpoint);
  if (!device) {
    return NextResponse.json(
      { error: 'Invalid device token.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const rlDevice = checkRateLimit(device.id, `ingest-dev:${device.id}`, 20, 60_000);
  if (!rlDevice.allowed) {
    return NextResponse.json(
      { error: 'Device rate limit exceeded.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON payload.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (normalizedEndpoint === 'homelab-heartbeat') {
    const nodeName = String(body.node_name || body.nodeName || device.label).slice(0, 120);
    const cpuUsage = Math.min(Math.max(Number(body.cpu_usage_pct ?? body.cpuUsagePct ?? 0) || 0, 0), 100);
    const ramUsed = Math.max(Number(body.ram_used_gb ?? body.ramUsedGb ?? 0) || 0, 0);
    const uptimeHours = Math.max(Number(body.uptime_hours ?? body.uptimeHours ?? 0) || 0, 0);

    await executeSql(
      `insert into homelab_nodes (node_name, node_role, cpu_usage_pct, ram_used_gb, uptime_hours, status)
       values ($1, 'proxmox_host', $2, $3, $4, 'online')`,
      [nodeName, cpuUsage, ramUsed, uptimeHours],
    );
  } else {
    const serviceName = String(body.service_name || body.serviceName || device.label).slice(0, 120);
    const readinessScore = Math.min(
      Math.max(Number(body.readiness_score ?? body.readinessScore ?? 100) || 100, 0),
      100,
    );
    await executeSql(
      `insert into dr_services (service_name, readiness_score, status, last_drill_date)
       values ($1, $2, 'compliant', current_date)`,
      [serviceName, readinessScore],
    );
  }

  await writeDatabaseAuditLog({
    actor: `device:${device.id}`,
    action: `ingest.${normalizedEndpoint}`,
    target: device.label,
    meta: { deviceId: device.id },
    ip,
  });

  return NextResponse.json(
    { ok: true, endpoint: normalizedEndpoint, deviceId: device.id },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
