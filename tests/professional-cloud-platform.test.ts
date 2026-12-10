import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { POST as ingestPost } from '../app/api/ingest/[endpoint]/route';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import {
  createOrUpsertModuleRecordServer,
  getModuleRecordServer,
} from '../src/db/repository-server';
import {
  analyzeIacDriftAndCost,
  buildIacDriftMarkdownReport,
  parseInfrastructureInput,
} from '../src/lib/engines/iacDriftEngine';
import {
  appendRunbookVersion,
  computeLineDiff,
  getRunbookReviewStatus,
  redactForRunbookAi,
  searchRunbooksBySymptom,
  type RunbookRecord,
} from '../src/lib/engines/runbookEngine';
import {
  buildDrDrillCalendar,
  computeDrReadinessScore,
  type DrServiceRecord,
} from '../src/lib/engines/drReadinessEngine';
import {
  applyCheckSampleToMeta,
  computeMonthlyPowerCostInr,
  computeRollingUptimePct,
  evaluateHeartbeatFreshness,
  generateHomelabBashAgent,
  generateHomelabPythonAgent,
} from '../src/lib/engines/homelabEngine';
import { runDailyAlertScanAndDigest, setMockOutboxTransport } from '../src/lib/outbox-worker';

describe('Professional Cloud & Platform — Engines', () => {
  it('parses Terraform state v4, Terraform plan JSON, Azure Resource Graph, and AWS exports with Admin cloudPricing', () => {
    const tfState = JSON.stringify({
      version: 4,
      resources: [
        {
          mode: 'managed',
          type: 'aws_instance',
          name: 'api_node',
          instances: [
            {
              attributes: {
                id: 'i-1234',
                instance_type: 't3.medium',
                associate_public_ip_address: false,
              },
            },
          ],
        },
      ],
    });

    const awsLive = JSON.stringify({
      Reservations: [
        {
          Instances: [
            {
              InstanceId: 'i-1234',
              InstanceType: 'm6i.large',
              PublicIpAddress: '13.234.10.21',
              AvgCpuPct: 2.1,
              Tags: [{ Key: 'Name', Value: 'api_node' }],
            },
          ],
        },
      ],
      Volumes: [
        {
          VolumeId: 'vol-orphan',
          VolumeType: 'gp3',
          Size: 200,
          State: 'available',
          Attachments: [],
          Tags: [{ Key: 'Name', Value: 'orphan_vol' }],
        },
      ],
      Addresses: [{ AllocationId: 'eipalloc-idle', PublicIp: '3.109.10.5' }],
      Snapshots: [
        {
          SnapshotId: 'snap-old',
          VolumeSize: 150,
          StartTime: '2024-01-01T00:00:00Z',
        },
      ],
    });

    const customPricing = [
      { provider: 'AWS' as const, sku: 't3.medium (ap-south-1)', vcpu: 2, ramGb: 4, monthlyUsd: 30, monthlyInr: 2520 },
      { provider: 'AWS' as const, sku: 'm6i.large (ap-south-1)', vcpu: 2, ramGb: 8, monthlyUsd: 80, monthlyInr: 6720 },
    ];

    const summary = analyzeIacDriftAndCost(tfState, awsLive, customPricing);
    expect(summary.detectedIacFormat).toBe('Terraform State JSON (v4)');
    expect(summary.detectedLiveFormat).toBe('AWS Export JSON');
    expect(summary.driftedCount).toBeGreaterThanOrEqual(2); // SKU drift + public IP exposure
    expect(summary.shadowCount).toBeGreaterThanOrEqual(3); // orphan vol + idle eip + old snapshot
    expect(summary.wasteCount).toBeGreaterThanOrEqual(3); // idle VM + unattached vol + unassociated EIP + old snap
    expect(summary.totalMonthlyWasteUsd).toBeGreaterThan(50);
    expect(summary.totalMonthlyWasteInr).toBeGreaterThan(4000);

    const md = buildIacDriftMarkdownReport(summary);
    expect(md).toContain('IaC Drift & Cloud Cost Guard Report');
    expect(md).toContain('aws_instance.api_node');

    // Azure Resource Graph & Terraform Plan JSON parsing
    const azureParsed = parseInfrastructureInput(
      JSON.stringify({
        data: [
          {
            id: '/sub/rg/disk1',
            name: 'disk1',
            type: 'Microsoft.Compute/disks',
            sku: { name: 'Premium_LRS' },
            properties: { diskSizeGB: 128, diskState: 'Unattached' },
          },
        ],
      }),
    );
    expect(azureParsed.format).toBe('Azure Resource Graph JSON');
    expect(azureParsed.resources[0].attached).toBe(false);

    const tfPlanParsed = parseInfrastructureInput(
      JSON.stringify({
        planned_values: {
          root_module: {
            resources: [
              {
                address: 'azurerm_linux_virtual_machine.web',
                type: 'azurerm_linux_virtual_machine',
                name: 'web',
                values: { vm_size: 'B2s' },
              },
            ],
          },
        },
      }),
    );
    expect(tfPlanParsed.format).toBe('Terraform Plan JSON');
    expect(tfPlanParsed.resources[0].sku).toBe('B2s');
  });

  it('supports typo-tolerant trigram runbook search, version diffing, 180-day review check, and local redaction', () => {
    const runbooks: RunbookRecord[] = [
      {
        id: 'rb-1',
        slug: 'bgp-flap',
        title: 'BGP Neighbor Flapping on Primary ISP',
        serviceName: 'Edge Router',
        severityTier: 'sev1',
        kind: 'Runbook',
        summary: 'bgp flap, hold timer expired, packet loss',
        symptoms: 'bgp flap, hold timer expired, packet loss',
        bodyMarkdown: '## Detection\nCheck show bgp summary',
        status: 'active',
        lastReviewedAt: '2025-01-01T00:00:00Z',
        versions: [],
        tags: ['network'],
      },
      {
        id: 'rb-2',
        slug: 'dns-servfail',
        title: 'Core DNS Resolver SERVFAIL Surge',
        serviceName: 'Unbound DNS',
        severityTier: 'sev2',
        kind: 'Runbook',
        summary: 'servfail, dnssec validation failure',
        symptoms: 'servfail, dnssec validation failure',
        bodyMarkdown: '## Detection\nFlush negative cache',
        status: 'active',
        lastReviewedAt: new Date().toISOString(),
        versions: [],
        tags: ['dns'],
      },
    ];

    // Typo query "servfal" still matches Core DNS Resolver SERVFAIL Surge
    const typoHits = searchRunbooksBySymptom(runbooks, 'servfal');
    expect(typoHits.length).toBeGreaterThan(0);
    expect(typoHits[0].runbook.id).toBe('rb-2');

    // Review freshness
    const staleStatus = getRunbookReviewStatus(runbooks[0].lastReviewedAt, new Date('2026-06-01T00:00:00Z').getTime());
    expect(staleStatus.isStale).toBe(true);
    expect(staleStatus.tone).toBe('danger');

    // Versioning & diff
    const versions = appendRunbookVersion([], {
      title: runbooks[0].title,
      symptoms: runbooks[0].symptoms,
      bodyMarkdown: 'Line A\nLine B',
    }, 'Initial revision');
    expect(versions).toHaveLength(1);
    expect(versions[0].version).toBe(1);

    const diff = computeLineDiff('Line A\nLine B', 'Line A\nLine C');
    expect(diff.some((d) => d.kind === 'removed' && d.text === 'Line B')).toBe(true);
    expect(diff.some((d) => d.kind === 'added' && d.text === 'Line C')).toBe(true);

    // Local redaction before AI
    const red = redactForRunbookAi('Host 10.20.30.40 failed with Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def');
    expect(red.redactions).toBeGreaterThanOrEqual(1);
    expect(red.redacted).not.toContain('10.20.30.40');
  });

  it('computes explainable weighted DR readiness scores and builds drill calendars', () => {
    const nowMs = new Date('2026-06-01T00:00:00Z').getTime();

    const compliant = computeDrReadinessScore(
      {
        targetRtoMinutes: 30,
        actualRtoMinutes: 18,
        targetRpoMinutes: 15,
        actualRpoMinutes: 5,
        lastDrillDate: '2026-04-15',
        backupHealth: 'Verified',
        hasIngestToken: true,
        runbookRef: 'rb-ad-failover',
      },
      nowMs,
    );
    expect(compliant.totalScore).toBe(100);
    expect(compliant.status).toBe('compliant');
    expect(compliant.factors).toHaveLength(5);

    const breached = computeDrReadinessScore(
      {
        targetRtoMinutes: 30,
        actualRtoMinutes: 95,
        targetRpoMinutes: 10,
        actualRpoMinutes: 45,
        lastDrillDate: '2025-01-01',
        backupHealth: 'Failed',
      },
      nowMs,
    );
    expect(breached.status).toBe('breached');
    expect(breached.rtoBreached).toBe(true);
    expect(breached.rpoBreached).toBe(true);
    expect(breached.totalScore).toBeLessThan(35);

    const untested = computeDrReadinessScore(
      {
        targetRtoMinutes: 60,
        actualRtoMinutes: null,
        targetRpoMinutes: 15,
        actualRpoMinutes: null,
        lastDrillDate: null,
        backupHealth: 'Unknown',
      },
      nowMs,
    );
    expect(untested.status).toBe('untested');

    const calendar = buildDrDrillCalendar(
      [
        {
          id: '1',
          serviceName: 'Later App',
          tier: 'tier_1_business_critical',
          targetRtoMinutes: 60,
          actualRtoMinutes: 30,
          targetRpoMinutes: 15,
          actualRpoMinutes: 10,
          readinessScore: 95,
          lastDrillDate: '2026-05-01',
          nextDrillDate: '2026-08-01',
          status: 'compliant',
          drillNotes: '',
          dependencies: [],
          backupHealth: 'Verified',
          tags: [],
        },
        {
          id: '2',
          serviceName: 'Overdue App',
          tier: 'tier_0_mission_critical',
          targetRtoMinutes: 15,
          actualRtoMinutes: 12,
          targetRpoMinutes: 5,
          actualRpoMinutes: 5,
          readinessScore: 80,
          lastDrillDate: '2025-11-01',
          nextDrillDate: '2026-05-01',
          status: 'at_risk',
          drillNotes: '',
          dependencies: [],
          backupHealth: 'Verified',
          tags: [],
        },
      ] as DrServiceRecord[],
      nowMs,
    );
    expect(calendar[0].serviceName).toBe('Overdue App');
    expect(calendar[0].overdue).toBe(true);
  });

  it('calculates homelab power cost, rolling uptime, heartbeat freshness, incident auto-resolution, and agent scripts', () => {
    expect(computeMonthlyPowerCostInr(100, 8.5)).toBe(612);
    expect(computeRollingUptimePct([], 30)).toBeNull();

    const nowMs = new Date('2026-06-01T12:00:00Z').getTime();
    const uptime = computeRollingUptimePct(
      [
        { timestamp: '2026-06-01T11:00:00Z', ok: true, source: 'heartbeat' },
        { timestamp: '2026-06-01T11:15:00Z', ok: true, source: 'heartbeat' },
        { timestamp: '2026-06-01T11:30:00Z', ok: false, source: 'heartbeat' },
        { timestamp: '2026-06-01T11:45:00Z', ok: true, source: 'heartbeat' },
      ],
      30,
      nowMs,
    );
    expect(uptime).toBe(75);

    const staleHb = evaluateHeartbeatFreshness('2026-06-01T11:00:00Z', 15, nowMs);
    expect(staleHb.stale).toBe(true);
    expect(staleHb.minutesAgo).toBe(60);

    // Outage opens incident -> recovery auto-resolves it
    const downMeta = applyCheckSampleToMeta(
      {},
      { timestamp: '2026-06-01T11:30:00Z', ok: false, source: 'http_check', statusCode: 503 },
      { kind: 'http_down', summary: 'HTTP 503' },
      nowMs,
    );
    expect(downMeta.incidents?.length).toBe(1);
    expect(downMeta.incidents?.[0].resolvedAt).toBeNull();

    const recoveredMeta = applyCheckSampleToMeta(
      downMeta,
      { timestamp: '2026-06-01T11:45:00Z', ok: true, source: 'heartbeat' },
      undefined,
      nowMs,
    );
    expect(recoveredMeta.incidents?.[0].resolvedAt).toBe('2026-06-01T11:45:00Z');

    const bash = generateHomelabBashAgent({
      endpointUrl: 'https://personal.jyotirmoyb.com/api/ingest/homelab',
      nodeName: 'pve-01',
    });
    expect(bash).toContain('#!/usr/bin/env bash');
    expect(bash).toContain('/api/ingest/homelab');

    const py = generateHomelabPythonAgent({
      endpointUrl: 'https://personal.jyotirmoyb.com/api/ingest/homelab',
      nodeName: 'pve-01',
    });
    expect(py).toContain('#!/usr/bin/env python3');
    expect(py).toContain('urllib.request');
  });
});

describe('Professional Cloud & Platform — Postgres, Ingest Webhooks & Outbox Alerts', () => {
  beforeAll(async () => {
    await ensureDatabaseMigrated();
    setMockOutboxTransport({
      async sendEmail() {
        return { messageId: 'mock-msg-cloud-platform' };
      },
    });
  });

  it('masks ingest_token_hash in CRUD responses and enforces zero-trust hashed tokens on /api/ingest/dr and /api/ingest/homelab', async () => {
    const drRec = await createOrUpsertModuleRecordServer('dr-readiness', {
      serviceName: 'Core Payments DR',
      tier: 'tier_0_mission_critical',
      targetRtoMinutes: 30,
      actualRtoMinutes: 45,
      targetRpoMinutes: 10,
      actualRpoMinutes: 10,
      status: 'breached',
    });

    const rawDrToken = `pr_dr_test_${crypto.randomBytes(12).toString('hex')}`;
    const drHash = `sha256$${crypto.createHash('sha256').update(rawDrToken, 'utf8').digest('hex')}`;
    await executeSql('update dr_services set ingest_token_hash = $2 where id = $1::uuid', [
      drRec.id,
      drHash,
    ]);

    // Verify CRUD response NEVER exposes ingest_token_hash
    const loadedDr = await getModuleRecordServer('dr-readiness', String(drRec.id));
    expect(loadedDr?.hasIngestToken).toBe(true);
    expect(loadedDr?.ingest_token_hash).toBeUndefined();
    expect(loadedDr?.ingestTokenHash).toBeUndefined();

    // 1. Disabled ingest exception -> 403
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by)
       values ('security.exception_ingest_enabled', 'false', false, 'test')
       on conflict (key) do update set value = excluded.value`,
    );
    const disabledRes = await ingestPost(
      new NextRequest('http://localhost:3000/api/ingest/dr', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawDrToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ actual_rto_minutes: 15, actual_rpo_minutes: 5 }),
      }),
      { params: Promise.resolve({ endpoint: 'dr' }) },
    );
    expect(disabledRes.status).toBe(403);

    // Enable ingest exception
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by)
       values ('security.exception_ingest_enabled', 'true', false, 'test')
       on conflict (key) do update set value = excluded.value`,
    );

    // 2. Wrong token -> 401
    const badRes = await ingestPost(
      new NextRequest('http://localhost:3000/api/ingest/dr', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer invalid-token-xyz',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ actual_rto_minutes: 15 }),
      }),
      { params: Promise.resolve({ endpoint: 'dr' }) },
    );
    expect(badRes.status).toBe(401);

    // 3. Valid DR token -> updates record & recomputes compliant readiness score
    const okDrRes = await ingestPost(
      new NextRequest('http://localhost:3000/api/ingest/dr', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawDrToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          actual_rto_minutes: 12,
          actual_rpo_minutes: 4,
          backup_health: 'Verified',
          drill_notes: 'CI automated DR drill succeeded',
        }),
      }),
      { params: Promise.resolve({ endpoint: 'dr' }) },
    );
    expect(okDrRes.status).toBe(200);
    const okDrJson = (await okDrRes.json()) as { ok: boolean; status: string; readinessScore: number };
    expect(okDrJson.ok).toBe(true);
    expect(okDrJson.status).toBe('compliant');
    expect(okDrJson.readinessScore).toBeGreaterThanOrEqual(90);

    // 4. Valid Homelab token -> updates telemetry, sets last_heartbeat_at, auto-resolves incident
    const hlRec = await createOrUpsertModuleRecordServer('homelab-dashboard', {
      nodeName: 'pve-rack-01',
      nodeRole: 'proxmox_host',
      ramTotalGb: 64,
      storageTotalTb: 8,
      status: 'offline',
      meta: {
        incidents: [
          {
            id: 'inc-prev',
            openedAt: '2026-05-01T00:00:00Z',
            resolvedAt: null,
            kind: 'heartbeat_missed',
            summary: 'Missed heartbeat',
          },
        ],
      },
    });
    const rawHlToken = `pr_hl_test_${crypto.randomBytes(12).toString('hex')}`;
    const hlHash = `sha256$${crypto.createHash('sha256').update(rawHlToken, 'utf8').digest('hex')}`;
    await executeSql('update homelab_nodes set ingest_token_hash = $2 where id = $1::uuid', [
      hlRec.id,
      hlHash,
    ]);

    const okHlRes = await ingestPost(
      new NextRequest('http://localhost:3000/api/ingest/homelab', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawHlToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          cpu_usage_pct: 24.5,
          ram_used_gb: 31.2,
          storage_used_tb: 3.4,
          uptime_hours: 720,
          status: 'online',
        }),
      }),
      { params: Promise.resolve({ endpoint: 'homelab' }) },
    );
    expect(okHlRes.status).toBe(200);

    const updatedHl = await getModuleRecordServer('homelab-dashboard', String(hlRec.id));
    expect(updatedHl?.status).toBe('online');
    expect(Number(updatedHl?.cpuUsagePct)).toBeCloseTo(24.5, 1);
    expect(updatedHl?.lastHeartbeatAt).toBeTruthy();
    const incidents = (updatedHl?.meta as { incidents?: Array<{ resolvedAt?: string | null }> })?.incidents || [];
    expect(incidents[0]?.resolvedAt).toBeTruthy();
  });

  it('queues outbox alerts for stale runbooks (>180d), breached/overdue DR drills, and missed homelab heartbeats', async () => {
    await executeSql(
      `insert into sre_runbooks (slug, title, service_name, severity_tier, status, last_reviewed_at)
       values ('stale-rb', 'Legacy Firewall Failover', 'Edge FW', 'sev1', 'active', '2024-01-01T00:00:00Z')`,
    );
    await executeSql(
      `insert into dr_services (service_name, tier, target_rto_minutes, actual_rto_minutes, status, next_drill_date)
       values ('Billing DB', 'tier_0_mission_critical', 15, 45, 'breached', '2025-01-01')`,
    );
    await executeSql(
      `insert into homelab_nodes (node_name, node_role, status, last_heartbeat_at)
       values ('nas-silent-01', 'nas', 'online', '2025-01-01T00:00:00Z')`,
    );

    const digest = await runDailyAlertScanAndDigest({
      nowMs: new Date('2026-06-01T12:00:00Z').getTime(),
    });

    const categories = digest.alerts.map((a) => a.category);
    expect(categories).toContain('Stale Runbook Review');
    expect(categories).toContain('DR Readiness Breached');
    expect(categories).toContain('Homelab Missed Heartbeat');
  });
});
