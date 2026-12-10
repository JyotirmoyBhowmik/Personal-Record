export type DrTier =
  | 'tier_0_mission_critical'
  | 'tier_1_business_critical'
  | 'tier_2_operational'
  | 'tier_3_best_effort';

export type DrStatus = 'compliant' | 'at_risk' | 'breached' | 'untested';
export type DrBackupHealth = 'Verified' | 'Warning' | 'Failed' | 'Unknown';

export interface DrScoreFactor {
  key: 'rto' | 'rpo' | 'drill_recency' | 'backup_health' | 'automation';
  label: string;
  earned: number;
  max: number;
  rationale: string;
  tone: 'ok' | 'warn' | 'danger';
}

export interface DrReadinessEvaluation {
  totalScore: number;
  status: DrStatus;
  daysSinceLastDrill: number | null;
  rtoBreached: boolean;
  rpoBreached: boolean;
  factors: DrScoreFactor[];
}

export interface DrIngestEvent {
  receivedAt: string;
  source: string;
  actualRtoMinutes?: number | null;
  actualRpoMinutes?: number | null;
  backupHealth?: DrBackupHealth;
  note?: string;
}

export interface DrServiceRecord {
  id: string;
  serviceName: string;
  tier: DrTier;
  targetRtoMinutes: number;
  actualRtoMinutes: number | null;
  targetRpoMinutes: number;
  actualRpoMinutes: number | null;
  readinessScore: number;
  lastDrillDate: string | null;
  nextDrillDate: string | null;
  status: DrStatus;
  drillNotes: string;
  dependencies: string[];
  backupHealth: DrBackupHealth;
  runbookRef?: string;
  hasIngestToken?: boolean;
  ingestHistory?: DrIngestEvent[];
  tags: string[];
}

export function formatTierLabel(tier: DrTier): string {
  switch (tier) {
    case 'tier_0_mission_critical':
      return 'Tier-0 Mission Critical';
    case 'tier_1_business_critical':
      return 'Tier-1 Business Critical';
    case 'tier_2_operational':
      return 'Tier-2 Operational';
    case 'tier_3_best_effort':
      return 'Tier-3 Best Effort';
  }
}

/**
 * Computes an explainable 0–100 DR readiness score with explicit weighted factors:
 * - RTO Compliance: 30 pts
 * - RPO Compliance: 25 pts
 * - Drill Recency (<= 90d full, <= 180d partial, > 180d stale): 20 pts
 * - Backup Health Verification: 15 pts
 * - Runbook / Automation Webhook Coverage: 10 pts
 */
export function computeDrReadinessScore(
  input: {
    targetRtoMinutes: number;
    actualRtoMinutes: number | null | undefined;
    targetRpoMinutes: number;
    actualRpoMinutes: number | null | undefined;
    lastDrillDate: string | null | undefined;
    backupHealth?: DrBackupHealth;
    hasIngestToken?: boolean;
    runbookRef?: string;
    drillNotes?: string;
  },
  nowMs: number = Date.now(),
): DrReadinessEvaluation {
  const factors: DrScoreFactor[] = [];

  // 1. RTO (30 pts)
  const targetRto = Math.max(1, Number(input.targetRtoMinutes) || 60);
  const actualRto =
    input.actualRtoMinutes === null || input.actualRtoMinutes === undefined
      ? null
      : Number(input.actualRtoMinutes);
  let rtoEarned = 0;
  let rtoBreached = false;
  if (actualRto === null || !Number.isFinite(actualRto)) {
    factors.push({
      key: 'rto',
      label: 'RTO Compliance',
      earned: 0,
      max: 30,
      rationale: 'No measured failover RTO recorded yet.',
      tone: 'danger',
    });
  } else if (actualRto <= targetRto) {
    rtoEarned = 30;
    factors.push({
      key: 'rto',
      label: 'RTO Compliance',
      earned: 30,
      max: 30,
      rationale: `Measured ${actualRto}m meets target <= ${targetRto}m.`,
      tone: 'ok',
    });
  } else {
    rtoBreached = true;
    const ratio = targetRto / actualRto;
    rtoEarned = Math.max(0, Math.round(30 * Math.max(0, ratio - 0.25)));
    factors.push({
      key: 'rto',
      label: 'RTO Compliance',
      earned: rtoEarned,
      max: 30,
      rationale: `Breached: actual ${actualRto}m exceeds target ${targetRto}m (+${actualRto - targetRto}m).`,
      tone: 'danger',
    });
  }

  // 2. RPO (25 pts)
  const targetRpo = Math.max(0, Number(input.targetRpoMinutes) || 15);
  const actualRpo =
    input.actualRpoMinutes === null || input.actualRpoMinutes === undefined
      ? null
      : Number(input.actualRpoMinutes);
  let rpoEarned = 0;
  let rpoBreached = false;
  if (actualRpo === null || !Number.isFinite(actualRpo)) {
    factors.push({
      key: 'rpo',
      label: 'RPO Compliance',
      earned: 0,
      max: 25,
      rationale: 'No measured data-loss window (RPO) recorded yet.',
      tone: 'danger',
    });
  } else if (actualRpo <= targetRpo) {
    rpoEarned = 25;
    factors.push({
      key: 'rpo',
      label: 'RPO Compliance',
      earned: 25,
      max: 25,
      rationale: `Measured ${actualRpo}m meets target <= ${targetRpo}m.`,
      tone: 'ok',
    });
  } else {
    rpoBreached = true;
    const denom = Math.max(1, actualRpo);
    const ratio = Math.max(0, targetRpo / denom);
    rpoEarned = Math.max(0, Math.round(25 * Math.max(0, ratio - 0.2)));
    factors.push({
      key: 'rpo',
      label: 'RPO Compliance',
      earned: rpoEarned,
      max: 25,
      rationale: `Breached: actual ${actualRpo}m exceeds target ${targetRpo}m.`,
      tone: 'danger',
    });
  }

  // 3. Drill Recency (20 pts)
  let drillEarned = 0;
  let daysSinceLastDrill: number | null = null;
  if (input.lastDrillDate) {
    const ms = new Date(input.lastDrillDate).getTime();
    if (Number.isFinite(ms)) {
      daysSinceLastDrill = Math.max(0, Math.floor((nowMs - ms) / (24 * 3600 * 1000)));
    }
  }
  if (daysSinceLastDrill === null) {
    factors.push({
      key: 'drill_recency',
      label: 'Failover Drill Recency',
      earned: 0,
      max: 20,
      rationale: 'No failover drill date logged.',
      tone: 'danger',
    });
  } else if (daysSinceLastDrill <= 90) {
    drillEarned = 20;
    factors.push({
      key: 'drill_recency',
      label: 'Failover Drill Recency',
      earned: 20,
      max: 20,
      rationale: `Tested ${daysSinceLastDrill}d ago (within 90d cadence).`,
      tone: 'ok',
    });
  } else if (daysSinceLastDrill <= 180) {
    drillEarned = 14;
    factors.push({
      key: 'drill_recency',
      label: 'Failover Drill Recency',
      earned: 14,
      max: 20,
      rationale: `Tested ${daysSinceLastDrill}d ago (within 180d policy).`,
      tone: 'ok',
    });
  } else if (daysSinceLastDrill <= 365) {
    drillEarned = 6;
    factors.push({
      key: 'drill_recency',
      label: 'Failover Drill Recency',
      earned: 6,
      max: 20,
      rationale: `Stale: last drill was ${daysSinceLastDrill}d ago (>180d overdue).`,
      tone: 'warn',
    });
  } else {
    drillEarned = 0;
    factors.push({
      key: 'drill_recency',
      label: 'Failover Drill Recency',
      earned: 0,
      max: 20,
      rationale: `Critically stale: ${daysSinceLastDrill}d since last failover test.`,
      tone: 'danger',
    });
  }

  // 4. Backup Health (15 pts)
  const backup = input.backupHealth || 'Unknown';
  let backupEarned = 0;
  if (backup === 'Verified') {
    backupEarned = 15;
    factors.push({
      key: 'backup_health',
      label: 'Backup Verification',
      earned: 15,
      max: 15,
      rationale: 'Restore integrity verified.',
      tone: 'ok',
    });
  } else if (backup === 'Warning') {
    backupEarned = 7;
    factors.push({
      key: 'backup_health',
      label: 'Backup Verification',
      earned: 7,
      max: 15,
      rationale: 'Backup completed with warnings — manual check required.',
      tone: 'warn',
    });
  } else {
    factors.push({
      key: 'backup_health',
      label: 'Backup Verification',
      earned: 0,
      max: 15,
      rationale: backup === 'Failed' ? 'Latest backup/restore check FAILED.' : 'Backup verification unknown.',
      tone: 'danger',
    });
  }

  // 5. Runbook & Webhook Automation (10 pts)
  const hasRunbook = Boolean(input.runbookRef && input.runbookRef.trim());
  const hasWebhook = Boolean(input.hasIngestToken);
  const hasNotes = Boolean(input.drillNotes && input.drillNotes.trim());
  let autoEarned = 0;
  if (hasRunbook && hasWebhook) {
    autoEarned = 10;
  } else if (hasRunbook || hasWebhook) {
    autoEarned = 7;
  } else if (hasNotes) {
    autoEarned = 4;
  }
  factors.push({
    key: 'automation',
    label: 'Runbook & Webhook Automation',
    earned: autoEarned,
    max: 10,
    rationale:
      hasRunbook && hasWebhook
        ? 'Linked DR runbook + automated ingest token configured.'
        : hasRunbook
          ? 'Runbook linked; add ingest webhook token for automated CI/backup reporting.'
          : hasWebhook
            ? 'Automated ingest webhook active; link a recovery runbook for full credit.'
            : 'No linked runbook or ingest webhook configured.',
    tone: autoEarned >= 7 ? 'ok' : autoEarned >= 4 ? 'warn' : 'danger',
  });

  const totalScore = Math.max(
    0,
    Math.min(100, rtoEarned + rpoEarned + drillEarned + backupEarned + autoEarned),
  );

  let status: DrStatus;
  if (actualRto === null && actualRpo === null && daysSinceLastDrill === null) {
    status = 'untested';
  } else if (rtoBreached || rpoBreached || backup === 'Failed' || totalScore < 55) {
    status = 'breached';
  } else if ((daysSinceLastDrill !== null && daysSinceLastDrill > 180) || totalScore < 80) {
    status = 'at_risk';
  } else {
    status = 'compliant';
  }

  return {
    totalScore,
    status,
    daysSinceLastDrill,
    rtoBreached,
    rpoBreached,
    factors,
  };
}

export interface DrCalendarItem {
  serviceId: string;
  serviceName: string;
  tier: DrTier;
  nextDrillDate: string;
  daysUntilDue: number;
  overdue: boolean;
}

export function buildDrDrillCalendar(
  services: DrServiceRecord[],
  nowMs: number = Date.now(),
): DrCalendarItem[] {
  return services
    .map((s) => {
      let nextDate = s.nextDrillDate;
      if (!nextDate && s.lastDrillDate) {
        const d = new Date(s.lastDrillDate);
        if (Number.isFinite(d.getTime())) {
          d.setDate(d.getDate() + (s.tier === 'tier_0_mission_critical' ? 90 : 180));
          nextDate = d.toISOString().slice(0, 10);
        }
      }
      if (!nextDate) {
        nextDate = new Date(nowMs).toISOString().slice(0, 10);
      }
      const daysUntilDue = Math.ceil(
        (new Date(nextDate).getTime() - nowMs) / (24 * 3600 * 1000),
      );
      return {
        serviceId: s.id,
        serviceName: s.serviceName,
        tier: s.tier,
        nextDrillDate: nextDate,
        daysUntilDue,
        overdue: daysUntilDue <= 0,
      };
    })
    .sort((a, b) => a.daysUntilDue - b.daysUntilDue);
}

export function buildDrExecutiveMarkdown(services: DrServiceRecord[]): string {
  const avgScore =
    services.length > 0
      ? Math.round(services.reduce((sum, s) => sum + s.readinessScore, 0) / services.length)
      : 0;
  const breached = services.filter((s) => s.status === 'breached').length;
  const atRisk = services.filter((s) => s.status === 'at_risk').length;

  const lines = [
    '# Disaster Recovery (DR) Readiness Executive Report',
    '',
    `- **Generated:** ${new Date().toISOString().slice(0, 10)}`,
    `- **Workloads Tracked:** ${services.length}`,
    `- **Portfolio Readiness Score:** ${avgScore}/100`,
    `- **Breached:** ${breached} · **At Risk:** ${atRisk}`,
    '',
    '| Workload | Tier | Score | Status | RTO (Act/Tgt) | RPO (Act/Tgt) | Last Drill | Next Drill | Backup |',
    '|---|---|---|---|---|---|---|---|---|',
    ...services.map(
      (s) =>
        `| ${s.serviceName.replace(/\|/g, '/')} | ${formatTierLabel(s.tier)} | ${s.readinessScore}/100 | ${s.status} | ${s.actualRtoMinutes ?? '—'}m / ${s.targetRtoMinutes}m | ${s.actualRpoMinutes ?? '—'}m / ${s.targetRpoMinutes}m | ${s.lastDrillDate || 'Never'} | ${s.nextDrillDate || 'Unscheduled'} | ${s.backupHealth} |`,
    ),
  ];
  return lines.join('\n');
}
