import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import {
  getSecurityGateConfig,
  writeDatabaseAuditLog,
} from '../../../../src/lib/auth-server';
import { runDailyAlertScanAndDigest } from '../../../../src/lib/outbox-worker';
import { parseAmfiNavText } from '../../../../src/lib/engines/moneyCalculators';
import { captureNetWorthSnapshot } from '../../../../src/lib/net-worth-server';
import {
  enqueueDigestEmailServer,
  syncInAppNotificationsFromRemindersServer,
} from '../../../../src/lib/notifications-centre';
import {
  checkBackupFreshnessAndAlertServer,
  runMonthlyBackupRestoreTestServer,
  runScheduledBackupServer,
} from '../../../../src/lib/scheduled-backups';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function verifyCronBearerHeader(authHeader: string | null): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret || cronSecret.length < 16) return false;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const supplied = authHeader.slice('Bearer '.length).trim();
  if (!supplied) return false;

  const a = crypto.createHash('sha256').update(supplied, 'utf8').digest();
  const b = crypto.createHash('sha256').update(cronSecret, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

async function handleCronRequest(
  request: NextRequest,
  context: { params: Promise<{ task?: string[] }> },
) {
  const ip = getNextClientIp(request);
  const cfg = await getSecurityGateConfig();

  if (!cfg.cronExceptionEnabled) {
    return NextResponse.json(
      { error: 'Cron endpoint exception is disabled in security settings.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (!verifyCronBearerHeader(request.headers.get('authorization'))) {
    return NextResponse.json(
      { error: 'Unauthorized cron request.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await ensureDatabaseMigrated();
  const { task } = await context.params;
  const taskName = (task?.[0] || 'daily').toLowerCase();

  // Prune expired sessions
  const expiredSessions = await executeSql(
    `update sessions
     set revoked_at = now()
     where revoked_at is null and expires_at <= now()`,
  );

  if (taskName === 'digest-daily' || taskName === 'digest-weekly') {
    const frequency = taskName === 'digest-weekly' ? 'weekly' : 'daily';
    const [syncRes, digestRes] = await Promise.all([
      syncInAppNotificationsFromRemindersServer(),
      enqueueDigestEmailServer({ frequency }),
    ]);
    return NextResponse.json(
      {
        ok: true,
        task: taskName,
        syncedInApp: syncRes.syncedCount,
        digest: digestRes,
        executedAt: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (taskName === 'backup-scheduled') {
    const run = await runScheduledBackupServer({ runType: 'scheduled', ip });
    return NextResponse.json(
      {
        ok: run.status === 'success',
        task: 'backup-scheduled',
        run,
        executedAt: new Date().toISOString(),
      },
      { status: run.status === 'success' ? 200 : 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (taskName === 'backup-restore-test') {
    const restoreTest = await runMonthlyBackupRestoreTestServer({ actor: 'cron', ip });
    return NextResponse.json(
      {
        ok: restoreTest.status === 'passed',
        task: 'backup-restore-test',
        restoreTest,
        executedAt: new Date().toISOString(),
      },
      { status: restoreTest.status === 'passed' ? 200 : 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (taskName === 'daily') {
    const [digestResult, netWorthSnapshot, syncRes, v2Digest, backupFreshness] = await Promise.all([
      runDailyAlertScanAndDigest({ ip }),
      captureNetWorthSnapshot({ source: 'cron' }).catch(() => null),
      syncInAppNotificationsFromRemindersServer().catch(() => ({ syncedCount: 0 })),
      enqueueDigestEmailServer({ frequency: 'daily' }).catch(() => null),
      checkBackupFreshnessAndAlertServer({ ip }).catch(() => null),
    ]);
    return NextResponse.json(
      {
        ok: true,
        task: 'daily',
        expiredSessionsRevoked: expiredSessions.rowCount,
        syncedInAppNotifications: syncRes.syncedCount,
        digestV2: v2Digest,
        backupFreshness,
        netWorthSnapshot: netWorthSnapshot
          ? {
              id: netWorthSnapshot.id,
              snapshotMonth: netWorthSnapshot.snapshotMonth,
              netWorth: netWorthSnapshot.breakdown.netWorth,
              updatedExisting: netWorthSnapshot.updatedExisting,
            }
          : null,
        ...digestResult,
        executedAt: digestResult.scannedAt,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (taskName === 'net-worth-snapshot') {
    const snap = await captureNetWorthSnapshot({ source: 'cron' });
    await writeDatabaseAuditLog({
      actor: 'cron',
      action: 'cron.net_worth_snapshot',
      target: `net_worth_snapshots:${snap.id}`,
      meta: { snapshotMonth: snap.snapshotMonth, updatedExisting: snap.updatedExisting },
      ip,
    });
    return NextResponse.json(
      {
        ok: true,
        task: 'net-worth-snapshot',
        id: snap.id,
        snapshotMonth: snap.snapshotMonth,
        netWorth: snap.breakdown.netWorth,
        totalAssets: snap.breakdown.assets.total,
        totalLiabilities: snap.breakdown.liabilities.total,
        updatedExisting: snap.updatedExisting,
        executedAt: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (taskName === 'amfi-nav') {
    let updatedCount = 0;
    let totalSchemes = 0;
    let fallbackToManual = false;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 9000);
      const res = await fetch('https://www.amfiindia.com/spages/NAVAll.txt', {
        signal: controller.signal,
        headers: { 'User-Agent': 'Personal-Record/1.0' },
      });
      clearTimeout(timeout);
      if (res.ok) {
        const navMap = parseAmfiNavText(await res.text());
        totalSchemes = navMap.size;
        const rows = await executeSql<{ id: string; symbol: string }>(
          `select id, symbol from portfolio_holdings where archived_at is null and symbol ~ '^[0-9]{4,8}$'`,
        );
        for (const r of rows.rows) {
          const hit = navMap.get(r.symbol.trim());
          if (!hit) continue;
          await executeSql(
            `update portfolio_holdings
             set current_price = $2,
                 current_value = case when quantity > 0 then round(quantity * $2::numeric, 2) else current_value end,
                 updated_at = now()
             where id = $1::uuid`,
            [r.id, hit.nav],
          );
          updatedCount++;
        }
      } else {
        fallbackToManual = true;
      }
    } catch {
      fallbackToManual = true;
    }

    await writeDatabaseAuditLog({
      actor: 'cron',
      action: 'cron.amfi_nav',
      target: 'portfolio_holdings',
      meta: { updatedCount, totalSchemes, fallbackToManual },
      ip,
    });

    return NextResponse.json(
      {
        ok: true,
        task: 'amfi-nav',
        updatedCount,
        totalSchemes,
        fallbackToManual,
        executedAt: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (taskName === 'cert-check') {
    const { handleCheckCertRequest } = await import('../../../../api/_lib/handlers');
    const rows = await executeSql<{
      id: string;
      hostname: string;
      port: number;
      meta: Record<string, unknown> | null;
    }>(
      `select id, hostname, port, meta
       from tracked_certificates
       where archived_at is null
       limit 30`,
    );

    let checkedCount = 0;
    let changedDnsCount = 0;
    let failedCount = 0;

    for (const row of rows.rows) {
      const prevMeta = (row.meta && typeof row.meta === 'object' ? row.meta : {}) as Record<string, unknown>;
      const prevDns = prevMeta.dnsSnapshot as Record<string, string[]> | undefined;
      const result = await handleCheckCertRequest({
        hostname: row.hostname,
        port: row.port || 443,
        previousDns: prevDns,
      });

      if (result.status !== 200) {
        failedCount++;
        await executeSql(
          `update tracked_certificates set status = 'unreachable', last_checked_at = now() where id = $1::uuid`,
          [row.id],
        );
        continue;
      }

      const payload = result.json as {
        cert?: {
          issuer?: string;
          subject?: string;
          serialNumber?: string;
          validFrom?: string;
          validTo?: string;
          daysRemaining?: number;
          protocol?: string;
          cipher?: string;
          sans?: string[];
          chain?: unknown[];
        } | null;
        dns?: {
          a: string[];
          aaaa: string[];
          mx: string[];
          ns: string[];
          txt: string[];
          spf: string | null;
          dmarc: string[];
          caa: string[];
        };
        dnsChanges?: { changed: boolean; added: string[]; removed: string[] };
        rdap?: { expiresAt?: string | null; registrar?: string | null; registeredAt?: string | null };
        checkedAt?: string;
      };

      const daysRem = payload.cert?.daysRemaining ?? null;
      const nextStatus =
        daysRem === null
          ? 'unreachable'
          : daysRem <= 0
            ? 'expired'
            : daysRem <= 30
              ? 'expiring_soon'
              : 'healthy';

      const prevHistory = Array.isArray(prevMeta.history) ? prevMeta.history : [];
      const nextHistory = [
        ...prevHistory.slice(-29),
        {
          checkedAt: payload.checkedAt || new Date().toISOString(),
          daysRemaining: daysRem,
          status: nextStatus,
          dnsChanged: Boolean(payload.dnsChanges?.changed),
        },
      ];

      if (payload.dnsChanges?.changed) changedDnsCount++;

      const nextMeta = {
        ...prevMeta,
        sans: payload.cert?.sans ?? prevMeta.sans ?? [],
        chain: payload.cert?.chain ?? prevMeta.chain ?? [],
        domainExpiry: payload.rdap?.expiresAt ?? prevMeta.domainExpiry ?? null,
        registrar: payload.rdap?.registrar ?? prevMeta.registrar ?? null,
        dnsSnapshot: payload.dns ?? prevMeta.dnsSnapshot ?? null,
        lastDnsDiff: payload.dnsChanges ?? null,
        history: nextHistory,
      };

      await executeSql(
        `update tracked_certificates
         set issuer = coalesce($2, issuer),
             subject_cn = coalesce($3, subject_cn),
             serial_number = coalesce($4, serial_number),
             valid_from = coalesce($5::timestamptz, valid_from),
             valid_to = coalesce($6::timestamptz, valid_to),
             days_remaining = coalesce($7, days_remaining),
             protocol = coalesce($8, protocol),
             cipher = coalesce($9, cipher),
             caa_present = $10,
             status = $11,
             last_checked_at = now(),
             meta = $12::jsonb
         where id = $1::uuid`,
        [
          row.id,
          payload.cert?.issuer ?? null,
          payload.cert?.subject ?? null,
          payload.cert?.serialNumber ?? null,
          payload.cert?.validFrom ? new Date(payload.cert.validFrom).toISOString() : null,
          payload.cert?.validTo ? new Date(payload.cert.validTo).toISOString() : null,
          daysRem,
          payload.cert?.protocol ?? null,
          payload.cert?.cipher ?? null,
          Boolean(payload.dns?.caa?.length),
          nextStatus,
          JSON.stringify(nextMeta),
        ],
      );
      checkedCount++;
    }

    await writeDatabaseAuditLog({
      actor: 'cron',
      action: 'cron.cert_check',
      target: 'tracked_certificates',
      meta: { checkedCount, changedDnsCount, failedCount },
      ip,
    });

    return NextResponse.json(
      {
        ok: true,
        task: 'cert-check',
        checkedCount,
        changedDnsCount,
        failedCount,
        executedAt: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (taskName === 'homelab-check') {
    const { assertPublicHostname } = await import('../../../../api/_lib/security');
    const { applyCheckSampleToMeta } = await import('../../../../src/lib/engines/homelabEngine');
    const rows = await executeSql<{
      id: string;
      node_name: string;
      public_check_url: string;
      meta: Record<string, unknown> | null;
    }>(
      `select id::text as id, node_name, public_check_url, meta
       from homelab_nodes
       where archived_at is null
         and public_check_url is not null
         and length(trim(public_check_url)) > 0
       limit 30`,
    );

    let checkedCount = 0;
    let onlineCount = 0;
    let degradedCount = 0;
    let blockedSsrfCount = 0;

    for (const row of rows.rows) {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(row.public_check_url.trim());
        if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
          blockedSsrfCount++;
          continue;
        }
        await assertPublicHostname(parsedUrl.hostname);
      } catch {
        blockedSsrfCount++;
        continue;
      }

      const started = Date.now();
      let ok = false;
      let statusCode: number | undefined;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const res = await fetch(parsedUrl.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers: { 'User-Agent': 'Personal-Record-Homelab-Monitor/1.0' },
          });
          statusCode = res.status;
          ok = res.status >= 200 && res.status < 400;
        } finally {
          clearTimeout(timer);
        }
      } catch {
        ok = false;
      }

      const latencyMs = Date.now() - started;
      const nowIso = new Date().toISOString();
      const nextStatus = ok ? 'online' : 'offline';
      const nextMeta = applyCheckSampleToMeta(
        (row.meta || {}) as Parameters<typeof applyCheckSampleToMeta>[0],
        {
          timestamp: nowIso,
          ok,
          latencyMs,
          statusCode,
          source: 'http_check',
        },
        ok
          ? undefined
          : {
              kind: 'http_down',
              summary: `Public check ${parsedUrl.hostname} failed${statusCode ? ` (HTTP ${statusCode})` : ' (timeout/unreachable)'}.`,
            },
      );

      await executeSql(
        `update homelab_nodes
         set status = $2, meta = $3::jsonb, updated_at = now()
         where id = $1::uuid`,
        [row.id, nextStatus, JSON.stringify(nextMeta)],
      );

      checkedCount++;
      if (ok) onlineCount++;
      else degradedCount++;
    }

    await writeDatabaseAuditLog({
      actor: 'cron',
      action: 'cron.homelab_check',
      target: 'homelab_nodes',
      meta: { checkedCount, onlineCount, degradedCount, blockedSsrfCount },
      ip,
    });

    return NextResponse.json(
      {
        ok: true,
        task: 'homelab-check',
        checkedCount,
        onlineCount,
        degradedCount,
        blockedSsrfCount,
        executedAt: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await writeDatabaseAuditLog({
    actor: 'cron',
    action: `cron.${taskName}`,
    target: taskName,
    meta: { expiredSessionsRevoked: expiredSessions.rowCount },
    ip,
  });

  return NextResponse.json(
    {
      ok: true,
      task: taskName,
      expiredSessionsRevoked: expiredSessions.rowCount,
      executedAt: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ task?: string[] }> },
) {
  return handleCronRequest(request, context);
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ task?: string[] }> },
) {
  return handleCronRequest(request, context);
}
