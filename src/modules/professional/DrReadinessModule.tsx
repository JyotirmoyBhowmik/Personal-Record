import React, { useMemo, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  KeyRound,
  Plus,
  Printer,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Select,
  StatusText,
} from '../../components/ui/primitives';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import {
  buildDrDrillCalendar,
  buildDrExecutiveMarkdown,
  computeDrReadinessScore,
  formatTierLabel,
  type DrBackupHealth,
  type DrIngestEvent,
  type DrServiceRecord,
  type DrTier,
} from '../../lib/engines/drReadinessEngine';
import { downloadTextFile, formatDate, generateId } from '../../lib/utils';

function mapRawToDrService(raw: Record<string, unknown>): DrServiceRecord {
  const meta = (raw.meta && typeof raw.meta === 'object' ? raw.meta : {}) as Record<string, unknown>;
  const targetRtoMinutes = Number(raw.targetRtoMinutes ?? raw.target_rto_minutes ?? raw.targetRtoMin ?? 60) || 60;
  const actualRtoRaw = raw.actualRtoMinutes ?? raw.actual_rto_minutes ?? raw.actualRtoMin;
  const actualRtoMinutes = actualRtoRaw === null || actualRtoRaw === undefined || actualRtoRaw === '' ? null : Number(actualRtoRaw);
  const targetRpoMinutes = Number(raw.targetRpoMinutes ?? raw.target_rpo_minutes ?? raw.targetRpoMin ?? 15) || 15;
  const actualRpoRaw = raw.actualRpoMinutes ?? raw.actual_rpo_minutes ?? raw.actualRpoMin;
  const actualRpoMinutes = actualRpoRaw === null || actualRpoRaw === undefined || actualRpoRaw === '' ? null : Number(actualRpoRaw);
  const lastDrillDate =
    typeof raw.lastDrillDate === 'string'
      ? raw.lastDrillDate.slice(0, 10)
      : typeof raw.last_drill_date === 'string'
        ? raw.last_drill_date.slice(0, 10)
        : typeof raw.lastFailoverTest === 'string'
          ? raw.lastFailoverTest.slice(0, 10)
          : null;
  const nextDrillDate =
    typeof raw.nextDrillDate === 'string'
      ? raw.nextDrillDate.slice(0, 10)
      : typeof raw.next_drill_date === 'string'
        ? raw.next_drill_date.slice(0, 10)
        : null;
  const backupHealth = (String(meta.backupHealth || raw.backupHealth || 'Verified') as DrBackupHealth);
  const runbookRef = typeof meta.runbookRef === 'string' ? meta.runbookRef : typeof raw.runbookRef === 'string' ? raw.runbookRef : '';
  const hasIngestToken = Boolean(raw.hasIngestToken);
  const drillNotes = String(raw.drillNotes || raw.drill_notes || '');

  const evaluation = computeDrReadinessScore({
    targetRtoMinutes,
    actualRtoMinutes,
    targetRpoMinutes,
    actualRpoMinutes,
    lastDrillDate,
    backupHealth,
    hasIngestToken,
    runbookRef,
    drillNotes,
  });

  const rawTier = String(raw.tier || 'tier_1_business_critical');
  const tier: DrTier =
    rawTier === 'Tier-0' || rawTier === 'tier_0_mission_critical'
      ? 'tier_0_mission_critical'
      : rawTier === 'Tier-2' || rawTier === 'tier_2_operational'
        ? 'tier_2_operational'
        : rawTier === 'Tier-3' || rawTier === 'tier_3_best_effort'
          ? 'tier_3_best_effort'
          : 'tier_1_business_critical';

  return {
    id: String(raw.id || generateId()),
    serviceName: String(raw.serviceName || raw.service_name || raw.name || 'Unnamed Workload'),
    tier,
    targetRtoMinutes,
    actualRtoMinutes,
    targetRpoMinutes,
    actualRpoMinutes,
    readinessScore: evaluation.totalScore,
    lastDrillDate,
    nextDrillDate,
    status: evaluation.status,
    drillNotes,
    dependencies: Array.isArray(raw.dependencies) ? raw.dependencies.map(String) : [],
    backupHealth,
    runbookRef,
    hasIngestToken,
    ingestHistory: Array.isArray(meta.ingestHistory) ? (meta.ingestHistory as DrIngestEvent[]) : [],
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
  };
}

export const DrReadinessModule: React.FC = () => {
  const {
    items: rawItems,
    createItem,
    updateItem,
    deleteItem,
    importItems,
    reload,
  } = useDbModuleCollection<{ id: string } & Record<string, unknown>>({
    moduleId: 'dr-readiness',
  });
  const services = useMemo(() => rawItems.map(mapRawToDrService), [rawItems]);

  const [activeTab, setActiveTab] = useState<'workloads' | 'calendar' | 'ingest'>('workloads');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [mintedToken, setMintedToken] = useState<{
    serviceId: string;
    serviceName: string;
    token: string;
    endpointPath: string;
  } | null>(null);
  const [mintingId, setMintingId] = useState<string | null>(null);

  const [form, setForm] = useState({
    serviceName: '',
    tier: 'tier_1_business_critical' as DrTier,
    targetRtoMinutes: 60,
    actualRtoMinutes: 45,
    targetRpoMinutes: 15,
    actualRpoMinutes: 10,
    lastDrillDate: new Date().toISOString().slice(0, 10),
    nextDrillDate: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString().slice(0, 10),
    backupHealth: 'Verified' as DrBackupHealth,
    runbookRef: '',
    drillNotes: '',
  });

  const stats = useMemo(() => {
    const avgScore =
      services.length > 0
        ? Math.round(services.reduce((sum, s) => sum + s.readinessScore, 0) / services.length)
        : 0;
    const breached = services.filter((s) => s.status === 'breached').length;
    const atRisk = services.filter((s) => s.status === 'at_risk' || s.status === 'untested').length;
    const verified = services.filter((s) => s.backupHealth === 'Verified').length;
    return { avgScore, breached, atRisk, verified };
  }, [services]);

  const calendar = useMemo(() => buildDrDrillCalendar(services), [services]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.serviceName.trim()) return;
    const evalRes = computeDrReadinessScore({
      targetRtoMinutes: form.targetRtoMinutes,
      actualRtoMinutes: form.actualRtoMinutes,
      targetRpoMinutes: form.targetRpoMinutes,
      actualRpoMinutes: form.actualRpoMinutes,
      lastDrillDate: form.lastDrillDate || null,
      backupHealth: form.backupHealth,
      runbookRef: form.runbookRef,
      drillNotes: form.drillNotes,
    });
    await createItem({
      id: generateId(),
      serviceName: form.serviceName.trim(),
      tier: form.tier,
      targetRtoMinutes: form.targetRtoMinutes,
      actualRtoMinutes: form.actualRtoMinutes,
      targetRpoMinutes: form.targetRpoMinutes,
      actualRpoMinutes: form.actualRpoMinutes,
      readinessScore: evalRes.totalScore,
      lastDrillDate: form.lastDrillDate || null,
      nextDrillDate: form.nextDrillDate || null,
      status: evalRes.status,
      drillNotes: form.drillNotes.trim(),
      meta: {
        backupHealth: form.backupHealth,
        runbookRef: form.runbookRef.trim(),
      },
      tags: [form.tier],
    });
    setForm((f) => ({ ...f, serviceName: '', runbookRef: '', drillNotes: '' }));
    toast.success('Workload DR profile saved to Postgres.');
  };

  const handleBackupHealthChange = async (svc: DrServiceRecord, nextHealth: DrBackupHealth) => {
    const evalRes = computeDrReadinessScore({
      targetRtoMinutes: svc.targetRtoMinutes,
      actualRtoMinutes: svc.actualRtoMinutes,
      targetRpoMinutes: svc.targetRpoMinutes,
      actualRpoMinutes: svc.actualRpoMinutes,
      lastDrillDate: svc.lastDrillDate,
      backupHealth: nextHealth,
      hasIngestToken: svc.hasIngestToken,
      runbookRef: svc.runbookRef,
      drillNotes: svc.drillNotes,
    });
    await updateItem(svc.id, {
      readinessScore: evalRes.totalScore,
      status: evalRes.status,
      meta: {
        backupHealth: nextHealth,
        runbookRef: svc.runbookRef || '',
        ingestHistory: svc.ingestHistory || [],
      },
    });
  };

  const handleMintToken = async (svc: DrServiceRecord) => {
    setMintingId(svc.id);
    try {
      const res = await fetch('/api/ingest-token', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({ target: 'dr', recordId: svc.id }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        token?: string;
        endpointPath?: string;
        error?: string;
      };
      if (!res.ok || !data.token) {
        toast.error(data.error || 'Failed to generate ingest token.');
        return;
      }
      setMintedToken({
        serviceId: svc.id,
        serviceName: svc.serviceName,
        token: data.token,
        endpointPath: data.endpointPath || '/api/ingest/dr',
      });
      await reload();
      toast.success('Generated per-app DR ingest token (shown once).');
    } finally {
      setMintingId(null);
    }
  };

  const handleRevokeToken = async (svc: DrServiceRecord) => {
    const res = await fetch('/api/ingest-token', {
      method: 'DELETE',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
      body: JSON.stringify({ target: 'dr', recordId: svc.id }),
    });
    if (res.ok) {
      if (mintedToken?.serviceId === svc.id) setMintedToken(null);
      await reload();
      toast.success(`Revoked ingest token for ${svc.serviceName}.`);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://personal.jyotirmoyb.com';

  const csvRows = useMemo(
    () =>
      services.map((s) => ({
        id: s.id,
        serviceName: s.serviceName,
        tier: s.tier,
        readinessScore: s.readinessScore,
        status: s.status,
        targetRtoMinutes: s.targetRtoMinutes,
        actualRtoMinutes: s.actualRtoMinutes ?? '',
        targetRpoMinutes: s.targetRpoMinutes,
        actualRpoMinutes: s.actualRpoMinutes ?? '',
        lastDrillDate: s.lastDrillDate ?? '',
        nextDrillDate: s.nextDrillDate ?? '',
        backupHealth: s.backupHealth,
        runbookRef: s.runbookRef ?? '',
        drillNotes: s.drillNotes,
      })),
    [services],
  );

  const handleImportArray = (inc: unknown[]) => {
    const normalized = inc.map((row) => {
      const mapped = mapRawToDrService(row as Record<string, unknown>);
      return {
        id: mapped.id,
        serviceName: mapped.serviceName,
        tier: mapped.tier,
        targetRtoMinutes: mapped.targetRtoMinutes,
        actualRtoMinutes: mapped.actualRtoMinutes,
        targetRpoMinutes: mapped.targetRpoMinutes,
        actualRpoMinutes: mapped.actualRpoMinutes,
        readinessScore: mapped.readinessScore,
        lastDrillDate: mapped.lastDrillDate,
        nextDrillDate: mapped.nextDrillDate,
        status: mapped.status,
        drillNotes: mapped.drillNotes,
        meta: {
          backupHealth: mapped.backupHealth,
          runbookRef: mapped.runbookRef || '',
        },
      };
    });
    void importItems(normalized);
    toast.success(`Imported ${normalized.length} DR workload profile(s).`);
  };

  return (
    <ModuleShell
      moduleId="dr-readiness"
      exportData={services}
      getCsvRows={() => csvRows}
      onImportCsv={(rows) => handleImportArray(rows)}
      onImportData={(inc) => {
        if (Array.isArray(inc)) handleImportArray(inc);
      }}
      actions={
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              downloadTextFile(
                `dr-readiness-report-${new Date().toISOString().slice(0, 10)}.md`,
                buildDrExecutiveMarkdown(services),
                'text/markdown',
              )
            }
          >
            <Download className="h-3.5 w-3.5" />
            Markdown
          </Button>
          <Button variant="secondary" size="sm" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" />
            Print / PDF
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Portfolio Readiness</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {stats.avgScore}/100
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {services.length} workload(s) tracked
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Breached Workloads</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
            {stats.breached}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">RTO/RPO or backup failure</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">At Risk / Untested</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {stats.atRisk}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">Stale drill or score &lt;80</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Verified Backups</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {stats.verified}/{services.length}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">Restore integrity checked</div>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={activeTab === 'workloads' ? 'default' : 'secondary'}
          onClick={() => setActiveTab('workloads')}
        >
          Workloads &amp; Weighted Scores
        </Button>
        <Button
          size="sm"
          variant={activeTab === 'calendar' ? 'default' : 'secondary'}
          onClick={() => setActiveTab('calendar')}
        >
          <Calendar className="h-3.5 w-3.5" />
          Drill Calendar ({calendar.filter((c) => c.overdue).length} overdue)
        </Button>
        <Button
          size="sm"
          variant={activeTab === 'ingest' ? 'default' : 'secondary'}
          onClick={() => setActiveTab('ingest')}
        >
          <KeyRound className="h-3.5 w-3.5" />
          Automated Ingest Webhooks
        </Button>
      </div>

      {activeTab === 'workloads' && (
        <>
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-foreground mb-3">Register Workload DR Profile</h2>
            <form onSubmit={(e) => void handleAdd(e)} className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 items-end">
              <div className="col-span-2">
                <Label htmlFor="dr-name">Application / Service</Label>
                <Input
                  id="dr-name"
                  value={form.serviceName}
                  onChange={(e) => setForm({ ...form, serviceName: e.target.value })}
                  placeholder="e.g. Core Identity & AD"
                  required
                />
              </div>
              <div>
                <Label htmlFor="dr-tier">Tier</Label>
                <Select
                  id="dr-tier"
                  value={form.tier}
                  onChange={(e) => setForm({ ...form, tier: e.target.value as DrTier })}
                >
                  <option value="tier_0_mission_critical">Tier-0 Mission Critical</option>
                  <option value="tier_1_business_critical">Tier-1 Business Critical</option>
                  <option value="tier_2_operational">Tier-2 Operational</option>
                  <option value="tier_3_best_effort">Tier-3 Best Effort</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="dr-trto">Target RTO (m)</Label>
                <Input
                  id="dr-trto"
                  type="number"
                  min={1}
                  value={form.targetRtoMinutes}
                  onChange={(e) => setForm({ ...form, targetRtoMinutes: Number(e.target.value) || 1 })}
                />
              </div>
              <div>
                <Label htmlFor="dr-arto">Actual RTO (m)</Label>
                <Input
                  id="dr-arto"
                  type="number"
                  min={0}
                  value={form.actualRtoMinutes}
                  onChange={(e) => setForm({ ...form, actualRtoMinutes: Number(e.target.value) || 0 })}
                />
              </div>
              <div>
                <Label htmlFor="dr-trpo">Target RPO (m)</Label>
                <Input
                  id="dr-trpo"
                  type="number"
                  min={0}
                  value={form.targetRpoMinutes}
                  onChange={(e) => setForm({ ...form, targetRpoMinutes: Number(e.target.value) || 0 })}
                />
              </div>
              <div>
                <Label htmlFor="dr-arpo">Actual RPO (m)</Label>
                <Input
                  id="dr-arpo"
                  type="number"
                  min={0}
                  value={form.actualRpoMinutes}
                  onChange={(e) => setForm({ ...form, actualRpoMinutes: Number(e.target.value) || 0 })}
                />
              </div>
              <div>
                <Label htmlFor="dr-last">Last Failover</Label>
                <Input
                  id="dr-last"
                  type="date"
                  value={form.lastDrillDate}
                  onChange={(e) => setForm({ ...form, lastDrillDate: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="dr-next">Next Drill</Label>
                <Input
                  id="dr-next"
                  type="date"
                  value={form.nextDrillDate}
                  onChange={(e) => setForm({ ...form, nextDrillDate: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="dr-backup">Backup Health</Label>
                <Select
                  id="dr-backup"
                  value={form.backupHealth}
                  onChange={(e) => setForm({ ...form, backupHealth: e.target.value as DrBackupHealth })}
                >
                  <option value="Verified">Verified</option>
                  <option value="Warning">Warning</option>
                  <option value="Failed">Failed</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="dr-rb">Linked Runbook</Label>
                <Input
                  id="dr-rb"
                  value={form.runbookRef}
                  onChange={(e) => setForm({ ...form, runbookRef: e.target.value })}
                  placeholder="slug or URL"
                />
              </div>
              <Button type="submit" className="w-full">
                <Plus className="h-4 w-4" />
                Add Workload
              </Button>
            </form>
          </Card>

          {services.length === 0 ? (
            <EmptyState
              title="No DR workloads registered"
              description="Add critical applications with RTO/RPO targets to compute explainable readiness scores."
            />
          ) : (
            <Card className="overflow-hidden">
              <div className="divide-y divide-border">
                {services.map((svc) => {
                  const evalRes = computeDrReadinessScore({
                    targetRtoMinutes: svc.targetRtoMinutes,
                    actualRtoMinutes: svc.actualRtoMinutes,
                    targetRpoMinutes: svc.targetRpoMinutes,
                    actualRpoMinutes: svc.actualRpoMinutes,
                    lastDrillDate: svc.lastDrillDate,
                    backupHealth: svc.backupHealth,
                    hasIngestToken: svc.hasIngestToken,
                    runbookRef: svc.runbookRef,
                    drillNotes: svc.drillNotes,
                  });
                  const expanded = expandedId === svc.id;
                  return (
                    <div key={svc.id} className="p-4 space-y-3">
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-sm text-foreground">{svc.serviceName}</span>
                            <Badge tone={svc.status === 'compliant' ? 'ok' : svc.status === 'breached' ? 'danger' : 'warn'}>
                              {svc.readinessScore}/100 · {svc.status}
                            </Badge>
                            <span className="text-xs text-muted-foreground">{formatTierLabel(svc.tier)}</span>
                            {svc.hasIngestToken && <Badge tone="neutral">Webhook Active</Badge>}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-muted-foreground">
                            <span>
                              RTO:{' '}
                              <StatusText tone={evalRes.rtoBreached ? 'danger' : 'ok'}>
                                {svc.actualRtoMinutes ?? '—'}m / {svc.targetRtoMinutes}m
                              </StatusText>
                            </span>
                            <span>
                              RPO:{' '}
                              <StatusText tone={evalRes.rpoBreached ? 'danger' : 'ok'}>
                                {svc.actualRpoMinutes ?? '—'}m / {svc.targetRpoMinutes}m
                              </StatusText>
                            </span>
                            <span>Last Drill: {svc.lastDrillDate ? formatDate(svc.lastDrillDate) : 'Never'}</span>
                            <span>Next: {svc.nextDrillDate ? formatDate(svc.nextDrillDate) : 'Unscheduled'}</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Select
                            aria-label={`Backup health for ${svc.serviceName}`}
                            value={svc.backupHealth}
                            onChange={(e) =>
                              void handleBackupHealthChange(svc, e.target.value as DrBackupHealth)
                            }
                            className="h-8 text-xs w-28"
                          >
                            <option value="Verified">Verified</option>
                            <option value="Warning">Warning</option>
                            <option value="Failed">Failed</option>
                          </Select>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setExpandedId(expanded ? null : svc.id)}
                          >
                            Score Breakdown
                            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete ${svc.serviceName}`}
                            onClick={() => void deleteItem(svc.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        </div>
                      </div>

                      {expanded && (
                        <div className="rounded-md border border-border bg-muted/30 p-3.5 space-y-2">
                          <div className="text-xs font-semibold text-foreground">
                            Explainable Weighted Readiness Score ({evalRes.totalScore}/100)
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-2.5">
                            {evalRes.factors.map((f) => (
                              <div key={f.key} className="rounded border border-border bg-card p-2.5 space-y-1">
                                <div className="flex items-center justify-between text-xs font-medium">
                                  <span>{f.label}</span>
                                  <StatusText tone={f.tone}>
                                    {f.earned}/{f.max}
                                  </StatusText>
                                </div>
                                <p className="text-[11px] text-muted-foreground leading-snug">{f.rationale}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </>
      )}

      {activeTab === 'calendar' && (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold text-foreground">Upcoming &amp; Overdue Failover Drill Schedule</h2>
          </div>
          {calendar.length === 0 ? (
            <div className="p-6 text-xs text-muted-foreground">No workloads scheduled yet.</div>
          ) : (
            <div className="divide-y divide-border">
              {calendar.map((item) => (
                <div key={item.serviceId} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-foreground">{item.serviceName}</div>
                    <div className="text-xs text-muted-foreground">{formatTierLabel(item.tier)}</div>
                  </div>
                  <div className="text-right font-mono text-xs">
                    <div>{formatDate(item.nextDrillDate)}</div>
                    <StatusText tone={item.overdue ? 'danger' : item.daysUntilDue <= 14 ? 'warn' : 'ok'}>
                      {item.overdue
                        ? `Overdue by ${Math.abs(item.daysUntilDue)}d`
                        : `Due in ${item.daysUntilDue}d`}
                    </StatusText>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {activeTab === 'ingest' && (
        <div className="space-y-4">
          <Card className="p-4 border-amber-500/30 bg-amber-500/5 text-xs space-y-1">
            <div className="font-semibold text-foreground flex items-center gap-1.5">
              <ShieldAlert className="h-4 w-4 text-amber-600" />
              Per-Application Automated DR Ingest (Zero-Trust)
            </div>
            <p className="text-muted-foreground">
              Tokens are stored as SHA-256 hashes in Postgres and shown only once. Machine ingest requires{' '}
              <span className="font-mono text-foreground">security.exception_ingest_enabled</span> to be enabled in Admin → Security.
            </p>
          </Card>

          {mintedToken && (
            <Card className="p-4 border-emerald-500/40 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-semibold text-foreground">
                  New Ingest Token for {mintedToken.serviceName} (Copy now — shown once!)
                </div>
                <Button variant="ghost" size="sm" onClick={() => setMintedToken(null)}>
                  Dismiss
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Input readOnly value={mintedToken.token} className="font-mono text-xs" />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    void navigator.clipboard.writeText(mintedToken.token);
                    toast.success('Token copied to clipboard.');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </Button>
              </div>
              <pre className="rounded bg-muted/50 p-3 font-mono text-[11px] overflow-x-auto">
{`curl -X POST "${origin}${mintedToken.endpointPath}" \\
  -H "Authorization: Bearer ${mintedToken.token}" \\
  -H "Content-Type: application/json" \\
  -d '{"actual_rto_minutes": 18, "actual_rpo_minutes": 5, "backup_health": "Verified", "drill_notes": "Automated CI restore test passed"}'`}
              </pre>
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="divide-y divide-border">
              {services.map((svc) => (
                <div key={svc.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-foreground">{svc.serviceName}</div>
                    <div className="text-xs text-muted-foreground">
                      Token status:{' '}
                      <StatusText tone={svc.hasIngestToken ? 'ok' : 'neutral'}>
                        {svc.hasIngestToken ? 'Configured (SHA-256 hashed)' : 'Not configured'}
                      </StatusText>
                      {svc.ingestHistory && svc.ingestHistory.length > 0 && (
                        <> · Last push: {formatDate(svc.ingestHistory[0].receivedAt)}</>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={mintingId === svc.id}
                      onClick={() => void handleMintToken(svc)}
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      {svc.hasIngestToken ? 'Rotate Token' : 'Generate Token'}
                    </Button>
                    {svc.hasIngestToken && (
                      <Button size="sm" variant="ghost" onClick={() => void handleRevokeToken(svc)}>
                        Revoke
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </ModuleShell>
  );
};
