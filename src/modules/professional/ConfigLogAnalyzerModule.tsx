import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  FileDiff,
  FileSpreadsheet,
  FileUp,
  History,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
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
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import { callAiEndpoint } from '../../lib/aiClient';
import { parseCsv, toCsv } from '../../lib/csv';
import {
  analyzeLogs,
  diffConfigsIgnoringNoise,
  lintDeviceConfig,
  redactSensitiveLogText,
  type LogErrorCluster,
  type LogFormat,
} from '../../lib/engines/configLogEngine';
import { downloadTextFile, generateId } from '../../lib/utils';

const SAMPLE_LOG = `Dec 09 02:14:01 core-sw-01 %BGP-3-NOTIFICATION: sent to neighbor 203.0.113.2 4/0 (hold time expired) 0 bytes
Dec 09 02:14:02 core-sw-01 %BGP-5-ADJCHANGE: neighbor 203.0.113.2 Down BGP Notification sent
Dec 09 02:14:05 core-sw-01 %LINEPROTO-5-UPDOWN: Line protocol on Interface TenGigabitEthernet1/0/1, changed state to down
Dec 09 02:14:19 core-sw-01 %OSPF-5-ADJCHG: Process 10, Nbr 10.255.0.2 on Vlan100 from FULL to DOWN, Neighbor Down: Dead timer expired
Dec 09 02:15:02 edge-fw-01 %SEC-3-LOGIN_FAILED: brute-force SSH login failed from 198.51.100.77 to 10.10.2.5
Dec 09 02:15:04 edge-fw-01 %SEC-3-LOGIN_FAILED: brute-force SSH login failed from 198.51.100.88 to 10.10.2.5
Dec 09 02:15:08 edge-fw-01 %SEC-3-LOGIN_FAILED: brute-force SSH login failed from 198.51.100.99 to 10.10.2.5
Dec 09 02:15:11 edge-fw-01 %SEC-3-LOGIN_FAILED: brute-force SSH login failed from 198.51.100.41 to 10.10.2.5
Dec 09 02:15:14 edge-fw-01 %SEC-3-LOGIN_FAILED: brute-force SSH login failed from 198.51.100.55 to 10.10.2.5`;

const SAMPLE_BASELINE_CFG = `! Last configuration change at 01:12:04 IST Mon Dec 8 2026
hostname CORE-SW-01
service password-encryption
ip ssh version 2
ntp server 10.10.0.10
logging host 10.10.0.50
interface TenGigabitEthernet1/0/1
 description Uplink to DC-FW01
 switchport trunk allowed vlan 10,20,30
line vty 0 4
 transport input ssh`;

const SAMPLE_TARGET_CFG = `! Last configuration change at 02:18:45 IST Tue Dec 9 2026
hostname CORE-SW-01
no service password-encryption
snmp-server community public RO
ip http server
ip ssh version 1
interface TenGigabitEthernet1/0/1
 description Uplink to DC-FW01
 switchport trunk allowed vlan 10,20,30,240
line vty 0 4
 transport input telnet ssh`;

export interface SavedLogAnalysisRecord {
  id: string;
  title: string;
  logSource: LogFormat;
  totalLines: number;
  errorCount: number;
  warnCount: number;
  criticalCount: number;
  status: 'analyzed' | 'investigating' | 'resolved';
  clusters: LogErrorCluster[];
  rootCauseSummary: string;
  spikeCount: number;
  createdAt?: string;
  updatedAt?: string;
}

const ALLOWED_LOG_SOURCES: LogFormat[] = [
  'cisco_ios',
  'fortigate',
  'nginx',
  'apache',
  'syslog',
  'application',
];

function mapRowToLogAnalysis(row: Record<string, unknown>): SavedLogAnalysisRecord {
  const meta = (row.meta && typeof row.meta === 'object' ? row.meta : {}) as Record<string, unknown>;
  const rawSource = String(row.logSource || row.log_source || 'syslog') as LogFormat;
  return {
    id: String(row.id || generateId()),
    title: String(row.title || 'Untitled Log Analysis'),
    logSource: ALLOWED_LOG_SOURCES.includes(rawSource) ? rawSource : 'syslog',
    totalLines: Number(row.totalLines ?? row.total_lines ?? 0),
    errorCount: Number(row.errorCount ?? row.error_count ?? 0),
    warnCount: Number(row.warnCount ?? row.warn_count ?? 0),
    criticalCount: Number(row.criticalCount ?? row.critical_count ?? 0),
    status: (['analyzed', 'investigating', 'resolved'].includes(String(row.status || ''))
      ? String(row.status)
      : 'analyzed') as SavedLogAnalysisRecord['status'],
    clusters: Array.isArray(row.clusters) ? (row.clusters as LogErrorCluster[]) : [],
    rootCauseSummary: String(row.rootCauseSummary || row.root_cause_summary || ''),
    spikeCount: Number(meta.spikeCount ?? 0),
    createdAt: typeof row.createdAt === 'string' ? row.createdAt : undefined,
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : undefined,
  };
}

function mapLogAnalysisToApi(rec: SavedLogAnalysisRecord): Record<string, unknown> {
  return {
    id: rec.id,
    title: rec.title,
    logSource: rec.logSource,
    totalLines: rec.totalLines,
    errorCount: rec.errorCount,
    warnCount: rec.warnCount,
    criticalCount: rec.criticalCount,
    status: rec.status,
    topOffenders: rec.clusters.slice(0, 5),
    clusters: rec.clusters.slice(0, 20),
    rootCauseSummary: rec.rootCauseSummary,
    meta: { spikeCount: rec.spikeCount },
  };
}

export const ConfigLogAnalyzerModule: React.FC = () => {
  const {
    items: history,
    createItem,
    deleteItem,
    importItems,
  } = useDbModuleCollection<SavedLogAnalysisRecord>({
    moduleId: 'config-log-analyzer',
    toApiPayload: mapLogAnalysisToApi,
    fromApiRow: mapRowToLogAnalysis,
  });

  const [tab, setTab] = useState<'logs' | 'diff' | 'lint' | 'history'>('logs');
  const [analysisTitle, setAnalysisTitle] = useState('Core Switch BGP & SSH Incident');
  const [logs, setLogs] = useState(SAMPLE_LOG);
  const [redactBeforeAi, setRedactBeforeAi] = useState(true);
  const [aiAnalysis, setAiAnalysis] = useState('');
  const [aiLoading, setAiLoading] = useState(false);

  const [baselineCfg, setBaselineCfg] = useState(SAMPLE_BASELINE_CFG);
  const [targetCfg, setTargetCfg] = useState(SAMPLE_TARGET_CFG);
  const [diffChangesOnly, setDiffChangesOnly] = useState(false);

  const [lintCfg, setLintCfg] = useState(SAMPLE_TARGET_CFG);

  const logFileRef = useRef<HTMLInputElement>(null);
  const csvImportRef = useRef<HTMLInputElement>(null);

  const logResult = useMemo(() => analyzeLogs(logs), [logs]);
  const redactionPreview = useMemo(() => redactSensitiveLogText(logs), [logs]);
  const diffResult = useMemo(
    () => diffConfigsIgnoringNoise(baselineCfg, targetCfg),
    [baselineCfg, targetCfg],
  );
  const lintFindings = useMemo(() => lintDeviceConfig(lintCfg), [lintCfg]);

  const maxBucketTotal = useMemo(
    () => Math.max(1, ...logResult.timeline.map((b) => b.total)),
    [logResult.timeline],
  );

  const handleUploadLogFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setAnalysisTitle(f.name);
    setLogs(await f.text());
    toast.success(`Loaded ${f.name} locally.`);
    if (logFileRef.current) logFileRef.current.value = '';
  };

  const runAiDiagnosis = async () => {
    if (!logs.trim()) return;
    setAiLoading(true);
    const payload = redactBeforeAi ? redactionPreview.redacted : logs;
    const res = await callAiEndpoint('log_analyzer', payload);
    setAiAnalysis(
      res.text ||
        'Local analysis complete above. Configure a Gemini API key in Admin Settings to enable AI correlation and CLI remediation commands.',
    );
    setAiLoading(false);
  };

  const handleSaveAnalysis = async () => {
    const summaryText =
      aiAnalysis.trim() ||
      logResult.localCauses.join(' ') ||
      `Detected ${logResult.counts.error + logResult.counts.critical} errors across ${logResult.clusters.length} cluster(s).`;

    await createItem({
      title: analysisTitle.trim() || `Log Analysis (${logResult.detectedFormat})`,
      logSource: logResult.detectedFormat,
      totalLines: logResult.totalLines,
      errorCount: logResult.counts.error,
      warnCount: logResult.counts.warn,
      criticalCount: logResult.counts.critical,
      status: 'analyzed',
      clusters: logResult.clusters.slice(0, 15),
      rootCauseSummary: summaryText,
      spikeCount: logResult.spikes.length,
    });
    toast.success('Saved log analysis summary (raw log excluded).');
  };

  const handleExportCsv = () => {
    const rows = history.map((h) => ({
      id: h.id,
      title: h.title,
      logSource: h.logSource,
      totalLines: h.totalLines,
      criticalCount: h.criticalCount,
      errorCount: h.errorCount,
      warnCount: h.warnCount,
      spikeCount: h.spikeCount,
      status: h.status,
      rootCauseSummary: h.rootCauseSummary,
      createdAt: h.createdAt || '',
    }));
    downloadTextFile('log-analyses.csv', toCsv(rows), 'text/csv;charset=utf-8');
    toast.success(`Exported ${rows.length} saved analysis record(s).`);
  };

  const handleImportCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = parseCsv(String(reader.result || ''));
        const incoming: SavedLogAnalysisRecord[] = parsed.map((r) => ({
          id: r.id || generateId(),
          title: r.title || 'Imported Log Analysis',
          logSource: ALLOWED_LOG_SOURCES.includes(r.logSource as LogFormat)
            ? (r.logSource as LogFormat)
            : 'syslog',
          totalLines: Number(r.totalLines) || 0,
          criticalCount: Number(r.criticalCount) || 0,
          errorCount: Number(r.errorCount) || 0,
          warnCount: Number(r.warnCount) || 0,
          spikeCount: Number(r.spikeCount) || 0,
          status: (['analyzed', 'investigating', 'resolved'].includes(r.status)
            ? r.status
            : 'analyzed') as SavedLogAnalysisRecord['status'],
          clusters: [],
          rootCauseSummary: r.rootCauseSummary || '',
        }));
        const count = await importItems(incoming);
        toast.success(`Imported ${count} log analysis record(s).`);
      } catch {
        toast.error('Invalid CSV format.');
      }
      if (csvImportRef.current) csvImportRef.current.value = '';
    };
    reader.readAsText(f);
  };

  return (
    <ModuleShell
      moduleId="config-log-analyzer"
      exportData={{ history, currentSummary: { ...logResult, entries: undefined }, lintFindings }}
      onImportData={(inc) => {
        if (Array.isArray(inc)) {
          void importItems(inc as SavedLogAnalysisRecord[]).then((c) =>
            toast.success(`Imported ${c} analysis record(s).`),
          );
        } else if (inc && typeof inc === 'object' && 'history' in inc && Array.isArray((inc as { history: unknown }).history)) {
          void importItems((inc as { history: SavedLogAnalysisRecord[] }).history).then((c) =>
            toast.success(`Imported ${c} analysis record(s).`),
          );
        }
      }}
      actions={
        <>
          <input
            ref={csvImportRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleImportCsv}
          />
          <Button variant="outline" size="sm" onClick={() => csvImportRef.current?.click()}>
            <Upload className="h-3.5 w-3.5" />
            Import CSV
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportCsv} disabled={!history.length}>
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export CSV
          </Button>
        </>
      }
    >
      {/* Mode Navigation */}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={tab === 'logs' ? 'default' : 'outline'} onClick={() => setTab('logs')}>
          <Activity className="h-3.5 w-3.5" />
          Log Analyzer
        </Button>
        <Button size="sm" variant={tab === 'diff' ? 'default' : 'outline'} onClick={() => setTab('diff')}>
          <FileDiff className="h-3.5 w-3.5" />
          Config Diff ({diffResult.addedCount + diffResult.removedCount})
        </Button>
        <Button size="sm" variant={tab === 'lint' ? 'default' : 'outline'} onClick={() => setTab('lint')}>
          <ShieldAlert className="h-3.5 w-3.5" />
          Config Linter ({lintFindings.length})
        </Button>
        <Button size="sm" variant={tab === 'history' ? 'default' : 'outline'} onClick={() => setTab('history')}>
          <History className="h-3.5 w-3.5" />
          Saved History ({history.length})
        </Button>
      </div>

      {/* TAB 1: LOG ANALYZER */}
      {tab === 'logs' && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Card className="p-3.5">
              <div className="text-[11px] text-muted-foreground">Detected Format</div>
              <div className="mt-1 text-sm font-bold font-mono uppercase">{logResult.detectedFormat}</div>
            </Card>
            <Card className="p-3.5">
              <div className="text-[11px] text-muted-foreground">Parsed Entries</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums">{logResult.totalLines}</div>
            </Card>
            <Card className="p-3.5">
              <div className="text-[11px] text-muted-foreground">Critical + Errors</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
                {logResult.counts.critical + logResult.counts.error}
              </div>
            </Card>
            <Card className="p-3.5">
              <div className="text-[11px] text-muted-foreground">Error Clusters</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums">{logResult.clusters.length}</div>
            </Card>
            <Card className="p-3.5 col-span-2 lg:col-span-1">
              <div className="text-[11px] text-muted-foreground">Spikes / Unique IPs</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums">
                {logResult.spikes.length} / {logResult.uniqueIps.length}
              </div>
            </Card>
          </div>

          <Card className="p-5 space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex-1 min-w-[200px]">
                <Label htmlFor="log-title">Analysis Label</Label>
                <Input
                  id="log-title"
                  value={analysisTitle}
                  onChange={(e) => setAnalysisTitle(e.target.value)}
                  placeholder="Incident or device label"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  ref={logFileRef}
                  type="file"
                  accept=".log,.txt,.cfg,.conf"
                  className="hidden"
                  onChange={(e) => void handleUploadLogFile(e)}
                />
                <Button size="sm" variant="outline" onClick={() => logFileRef.current?.click()}>
                  <FileUp className="h-3.5 w-3.5" />
                  Load Log File
                </Button>
                <Button size="sm" variant="outline" onClick={() => void handleSaveAnalysis()}>
                  <Save className="h-3.5 w-3.5" />
                  Save Summary
                </Button>
                <Button size="sm" onClick={() => void runAiDiagnosis()} disabled={aiLoading}>
                  <Sparkles className="h-3.5 w-3.5" />
                  {aiLoading ? 'Analyzing...' : 'AI Root Cause'}
                </Button>
              </div>
            </div>

            <div>
              <Label htmlFor="log-in">
                Paste Cisco IOS, FortiGate, Syslog, nginx/Apache, or Application Stack Traces (parsed in browser)
              </Label>
              <Textarea
                id="log-in"
                rows={8}
                className="font-mono text-xs"
                value={logs}
                onChange={(e) => setLogs(e.target.value)}
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
              <input
                type="checkbox"
                checked={redactBeforeAi}
                onChange={(e) => setRedactBeforeAi(e.target.checked)}
                className="accent-primary"
              />
              <span>
                Redact IPs, emails, internal hostnames, and tokens before sending to optional AI summary
                {redactBeforeAi ? ` (${redactionPreview.replacements} values will be masked)` : ' (disabled)'}
              </span>
            </label>
          </Card>

          {/* Timeline & Spike Chart */}
          {logResult.timeline.length > 0 && (
            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">
                  Event Timeline &amp; Spike Detection
                </h2>
                {logResult.spikes.length > 0 ? (
                  <Badge tone="danger">{logResult.spikes.length} Spike(s) Detected</Badge>
                ) : (
                  <Badge tone="ok">Steady Rate</Badge>
                )}
              </div>
              <div className="space-y-2">
                {logResult.timeline.slice(0, 12).map((b) => {
                  const totalPct = Math.max(4, Math.round((b.total / maxBucketTotal) * 100));
                  const errPct = b.total > 0 ? Math.round((b.errors / b.total) * 100) : 0;
                  return (
                    <div key={b.bucket} className="grid grid-cols-12 items-center gap-2 text-xs">
                      <div className="col-span-4 sm:col-span-3 font-mono text-[11px] text-muted-foreground truncate">
                        {b.bucket}
                      </div>
                      <div className="col-span-6 sm:col-span-7 h-4 rounded bg-muted/50 overflow-hidden">
                        <div
                          className="h-full bg-primary/35 relative"
                          style={{ width: `${totalPct}%` }}
                        >
                          <div
                            className={`h-full ${b.isSpike ? 'bg-red-600' : 'bg-amber-500'}`}
                            style={{ width: `${errPct}%` }}
                          />
                        </div>
                      </div>
                      <div className="col-span-2 text-right font-mono text-[11px] tabular-nums">
                        {b.errors}e / {b.total}
                        {b.isSpike ? ' !' : ''}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {/* Error Clusters + Root Cause */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-3">
              <h2 className="text-sm font-semibold text-foreground">
                Normalized Error &amp; Warning Clusters ({logResult.clusters.length})
              </h2>
              {logResult.clusters.length === 0 ? (
                <StatusText tone="ok">No error or warning clusters found.</StatusText>
              ) : (
                <div className="divide-y divide-border text-xs">
                  {logResult.clusters.slice(0, 10).map((c, idx) => (
                    <div key={idx} className="py-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <Badge tone={c.severity === 'critical' || c.severity === 'error' ? 'danger' : 'warn'}>
                          {c.count}x · {c.severity.toUpperCase()}
                        </Badge>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          First at L{c.firstLine}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-foreground break-all">
                        {c.signature}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <div className="space-y-4">
              <Card className="p-5 space-y-3">
                <h2 className="text-sm font-semibold text-foreground">Instant Local Root-Cause Hints</h2>
                {logResult.localCauses.length === 0 ? (
                  <StatusText tone="neutral">
                    No deterministic network/OS signature matched. Use AI Root Cause for unstructured logs.
                  </StatusText>
                ) : (
                  <ul className="list-disc pl-5 space-y-1.5 text-xs text-foreground">
                    {logResult.localCauses.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card className="p-5 space-y-3">
                <h2 className="text-sm font-semibold text-foreground">Optional AI Root-Cause Summary</h2>
                {aiAnalysis ? (
                  <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-foreground">
                    {aiAnalysis}
                  </pre>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Click &ldquo;AI Root Cause&rdquo; above to correlate clustered events. Sensitive IPs, emails, hostnames, and tokens are redacted locally before sending.
                  </p>
                )}
              </Card>
            </div>
          </div>
        </>
      )}

      {/* TAB 2: CONFIG DIFF */}
      {tab === 'diff' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-2">
              <Label htmlFor="cfg-base">Baseline / Pre-Change Config</Label>
              <Textarea
                id="cfg-base"
                rows={10}
                className="font-mono text-xs"
                value={baselineCfg}
                onChange={(e) => setBaselineCfg(e.target.value)}
              />
            </Card>
            <Card className="p-4 space-y-2">
              <Label htmlFor="cfg-target">Target / Running Config</Label>
              <Textarea
                id="cfg-target"
                rows={10}
                className="font-mono text-xs"
                value={targetCfg}
                onChange={(e) => setTargetCfg(e.target.value)}
              />
            </Card>
          </div>

          <Card className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-foreground">
                  Noise-Free Config Diff (Comments &amp; Timestamps Ignored)
                </h2>
                <Badge tone="ok">+{diffResult.addedCount} added</Badge>
                <Badge tone="danger">-{diffResult.removedCount} removed</Badge>
                <Badge tone="neutral">{diffResult.unchangedCount} unchanged</Badge>
              </div>
              <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={diffChangesOnly}
                  onChange={(e) => setDiffChangesOnly(e.target.checked)}
                  className="accent-primary"
                />
                Show changes only
              </label>
            </div>

            <div className="rounded-lg border border-border overflow-x-auto font-mono text-xs divide-y divide-border/50">
              {diffResult.lines
                .filter((l) => !diffChangesOnly || l.type !== 'same')
                .map((l, i) => (
                  <div
                    key={i}
                    className={`px-3 py-1.5 whitespace-pre-wrap break-all ${
                      l.type === 'added'
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : l.type === 'removed'
                          ? 'bg-red-500/10 text-red-700 dark:text-red-300'
                          : 'text-muted-foreground'
                    }`}
                  >
                    <span className="inline-block w-5 select-none font-bold">
                      {l.type === 'added' ? '+' : l.type === 'removed' ? '-' : ' '}
                    </span>
                    {l.text}
                  </div>
                ))}
            </div>
          </Card>
        </div>
      )}

      {/* TAB 3: CONFIG LINTER */}
      {tab === 'lint' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-3">
            <Label htmlFor="cfg-lint">
              Paste Router, Switch, or Firewall Config for Security Baseline Lint (In-Browser)
            </Label>
            <Textarea
              id="cfg-lint"
              rows={9}
              className="font-mono text-xs"
              value={lintCfg}
              onChange={(e) => setLintCfg(e.target.value)}
            />
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">
              Security Baseline Findings ({lintFindings.length})
            </h2>
            {lintFindings.length === 0 ? (
              <StatusText tone="ok">
                No baseline security issues detected (Telnet, weak SNMP, HTTP mgmt, weak passwords, SSHv1, missing syslog/NTP).
              </StatusText>
            ) : (
              <div className="space-y-2.5">
                {lintFindings.map((f) => (
                  <div
                    key={f.id}
                    className="rounded-lg border border-border p-3 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge
                          tone={
                            f.severity === 'Critical' || f.severity === 'High'
                              ? 'danger'
                              : 'warn'
                          }
                        >
                          {f.severity}
                        </Badge>
                        <span className="font-semibold text-foreground">{f.rule}</span>
                      </div>
                      {f.line && (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          Line {f.line}
                        </span>
                      )}
                    </div>
                    <p className="text-foreground">{f.detail}</p>
                    <p className="text-muted-foreground">Fix: {f.remediation}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 4: SAVED HISTORY */}
      {tab === 'history' && (
        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-semibold text-foreground">
            Saved Log Analyses ({history.length})
          </h2>
          {history.length === 0 ? (
            <EmptyState
              title="No saved log analyses yet"
              description="Analyze a log snippet on the Log Analyzer tab and click Save Summary to persist findings without storing raw logs."
            />
          ) : (
            <div className="divide-y divide-border text-xs">
              {history.map((h) => (
                <div
                  key={h.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">{h.title}</span>
                      <Badge tone="neutral">{h.logSource}</Badge>
                      <Badge tone={h.errorCount + h.criticalCount > 0 ? 'danger' : 'ok'}>
                        {h.criticalCount + h.errorCount} err / {h.warnCount} warn
                      </Badge>
                      {h.spikeCount > 0 && <Badge tone="warn">{h.spikeCount} spikes</Badge>}
                    </div>
                    <p className="text-muted-foreground line-clamp-2">{h.rootCauseSummary}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {h.createdAt && (
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {h.createdAt.slice(0, 10)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        void deleteItem(h.id);
                        toast.success('Deleted saved analysis.');
                      }}
                      className="text-muted-foreground hover:text-destructive p-1 cursor-pointer"
                      aria-label="Delete saved analysis"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </ModuleShell>
  );
};
