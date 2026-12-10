import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  Download,
  FileUp,
  History,
  Pencil,
  Play,
  Printer,
  Save,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Select,
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import {
  auditFirewallConfig,
  buildFirewallAuditMarkdown,
  type FirewallFinding,
  type FirewallFormat,
} from '../../lib/engines/firewallParser';
import { useDbModuleCollection, type DbCollectionItem } from '../../hooks/useDbModuleCollection';
import { toCsv } from '../../lib/csv';
import { downloadTextFile, formatDate, generateId } from '../../lib/utils';

interface SavedFirewallReview extends DbCollectionItem {
  id: string;
  rulesetName: string;
  platform: string;
  detectedFormat: string;
  ruleCount: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  riskScore: number;
  status: 'open' | 'remediated' | 'accepted_risk';
  savedRawConfig: boolean;
  rawRules?: string;
  findings: FirewallFinding[];
  createdAt?: string;
}

function mapRowToReview(row: Record<string, unknown>): SavedFirewallReview {
  const findings = Array.isArray(row.findings) ? (row.findings as FirewallFinding[]) : [];
  const meta =
    row.meta && typeof row.meta === 'object' ? (row.meta as Record<string, unknown>) : {};
  const mediumCount =
    typeof row.mediumCount === 'number'
      ? row.mediumCount
      : typeof meta.mediumCount === 'number'
        ? meta.mediumCount
        : findings.filter((f) => f.severity === 'Medium').length;
  const lowCount =
    typeof row.lowCount === 'number'
      ? row.lowCount
      : typeof meta.lowCount === 'number'
        ? meta.lowCount
        : findings.filter((f) => f.severity === 'Low').length;
  return {
    id: String(row.id || generateId()),
    rulesetName: String(row.rulesetName || row.ruleset_name || 'Untitled Ruleset'),
    platform: String(row.platform || 'generic'),
    detectedFormat: String(row.detectedFormat || meta.detectedFormat || row.platform || 'generic'),
    ruleCount: Number(row.ruleCount ?? row.rule_count ?? 0),
    criticalCount: Number(row.criticalCount ?? row.critical_count ?? 0),
    highCount: Number(row.highCount ?? row.high_count ?? 0),
    mediumCount,
    lowCount,
    riskScore: Number(row.riskScore ?? row.risk_score ?? 0),
    status: String(row.status || 'open') as SavedFirewallReview['status'],
    savedRawConfig: Boolean(row.rawRules || row.raw_rules || meta.savedRawConfig),
    rawRules:
      typeof (row.rawRules ?? row.raw_rules) === 'string'
        ? String(row.rawRules ?? row.raw_rules)
        : undefined,
    findings,
    archived: Boolean(row.archivedAt ?? row.archived_at ?? row.archived),
    createdAt: String(row.createdAt || row.created_at || new Date().toISOString()),
  };
}

function mapReviewToPayload(item: SavedFirewallReview): Record<string, unknown> {
  return {
    id: item.id,
    rulesetName: item.rulesetName,
    platform: item.platform,
    ruleCount: item.ruleCount,
    criticalCount: item.criticalCount,
    highCount: item.highCount,
    riskScore: item.riskScore,
    status: item.status,
    rawRules: item.savedRawConfig ? item.rawRules ?? null : null,
    findings: item.findings,
    meta: {
      detectedFormat: item.detectedFormat,
      mediumCount: item.mediumCount,
      lowCount: item.lowCount,
      savedRawConfig: item.savedRawConfig,
    },
  };
}

export const FirewallReviewerModule: React.FC = () => {
  const [historySearch, setHistorySearch] = useState('');
  const [showArchivedHistory, setShowArchivedHistory] = useState(false);
  const [editingReviewId, setEditingReviewId] = useState<string | null>(null);
  const [editReviewName, setEditReviewName] = useState('');

  const { items: history, createItem, updateItem, archiveItem, deleteItem, importItems, reload } =
    useDbModuleCollection<SavedFirewallReview>({
      moduleId: 'firewall-reviewer',
      apiSlug: 'firewall-reviewer',
      fromApiRow: mapRowToReview,
      toApiPayload: mapReviewToPayload,
      includeArchived: showArchivedHistory,
    });

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return history.filter((r) => {
      if (showArchivedHistory ? !r.archived : r.archived) return false;
      if (!q) return true;
      return (
        r.rulesetName.toLowerCase().includes(q) ||
        r.detectedFormat.toLowerCase().includes(q) ||
        r.status.toLowerCase().includes(q)
      );
    });
  }, [history, showArchivedHistory, historySearch]);

  const [rulesetName, setRulesetName] = useState('');
  const [rawConfig, setRawConfig] = useState('');
  const [format, setFormat] = useState<FirewallFormat>('auto');
  const [saveRawConfig, setSaveRawConfig] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<'All' | 'Critical' | 'High' | 'Medium' | 'Low'>('All');
  const fileRef = useRef<HTMLInputElement>(null);

  const audit = useMemo(() => auditFirewallConfig(rawConfig, format), [rawConfig, format]);

  const filteredFindings = useMemo(
    () =>
      severityFilter === 'All'
        ? audit.findings
        : audit.findings.filter((f) => f.severity === severityFilter),
    [audit.findings, severityFilter],
  );

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setRulesetName(f.name.replace(/\.[^.]+$/, ''));
    setRawConfig(await f.text());
    setFormat('auto');
    if (fileRef.current) fileRef.current.value = '';
    toast.success(`Parsed ${f.name} locally in browser.`);
  };

  const handleSaveReview = async () => {
    if (audit.rules.length === 0) {
      toast.error('Parse at least one firewall rule before saving a review.');
      return;
    }
    await createItem({
      rulesetName: rulesetName.trim() || `Review ${new Date().toISOString().slice(0, 10)}`,
      platform: audit.dbPlatform,
      detectedFormat: audit.detectedFormat,
      ruleCount: audit.summary.totalRules,
      criticalCount: audit.summary.critical,
      highCount: audit.summary.high,
      mediumCount: audit.summary.medium,
      lowCount: audit.summary.low,
      riskScore: audit.riskScore,
      status: 'open',
      savedRawConfig: saveRawConfig,
      rawRules: saveRawConfig ? rawConfig : undefined,
      findings: audit.findings,
    });
    toast.success(
      saveRawConfig
        ? 'Review and raw config saved to database.'
        : 'Review history saved (raw config excluded for privacy).',
    );
  };

  const handleExportMarkdown = () => {
    const md = buildFirewallAuditMarkdown(rulesetName || 'Firewall Audit', audit);
    downloadTextFile(`${(rulesetName || 'firewall-audit').replace(/\s+/g, '-')}.md`, md, 'text/markdown');
    toast.success('Exported Markdown audit report.');
  };

  const handleExportFindingsCsv = () => {
    const csv = toCsv(
      audit.findings.map((f) => ({
        ruleIndex: f.ruleIndex,
        ruleName: f.ruleName,
        severity: f.severity,
        category: f.category,
        explanation: f.explanation,
        remediation: f.remediation,
      })),
    );
    downloadTextFile(`${(rulesetName || 'firewall-findings').replace(/\s+/g, '-')}.csv`, csv, 'text/csv');
    toast.success('Exported findings CSV.');
  };

  return (
    <ModuleShell
      moduleId="firewall-reviewer"
      exportData={{ currentAudit: audit, savedReviews: history }}
      onImportData={(inc) => {
        if (inc && typeof inc === 'object' && Array.isArray((inc as { savedReviews?: unknown[] }).savedReviews)) {
          const rows = ((inc as { savedReviews: Record<string, unknown>[] }).savedReviews).map(mapRowToReview);
          void importItems(rows).then((n) => toast.success(`Imported ${n} saved firewall review(s).`));
        } else if (Array.isArray(inc)) {
          const rows = (inc as Record<string, unknown>[]).map(mapRowToReview);
          void importItems(rows).then((n) => toast.success(`Imported ${n} saved firewall review(s).`));
        }
      }}
      getCsvRows={() =>
        audit.findings.map((f) => ({
          ruleset: rulesetName,
          ruleIndex: f.ruleIndex,
          ruleName: f.ruleName,
          severity: f.severity,
          category: f.category,
          explanation: f.explanation,
          remediation: f.remediation,
        }))
      }
      actions={
        <>
          <Button variant="outline" size="sm" onClick={handleExportMarkdown}>
            <Download className="h-3.5 w-3.5" />
            Markdown
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportFindingsCsv}>
            <Download className="h-3.5 w-3.5" />
            Findings CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" />
            PDF
          </Button>
        </>
      }
    >
      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Risk Score</div>
          <div
            className={`mt-1 text-lg font-bold font-mono tabular-nums ${
              audit.riskScore >= 60
                ? 'text-red-600 dark:text-red-400'
                : audit.riskScore >= 25
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {audit.riskScore}/100
          </div>
          <div className="text-[11px] text-muted-foreground">{audit.detectedFormat}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Rules Parsed</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{audit.summary.totalRules}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Critical</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
            {audit.summary.critical}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">High</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {audit.summary.high}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Medium</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{audit.summary.medium}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Low / Hygiene</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{audit.summary.low}</div>
        </Card>
      </div>

      {/* Firewall Config Input & Upload */}
      <Card className="no-print p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-muted-foreground">
            Upload or paste Palo Alto XML/set/CSV, FortiGate CLI, Azure NSG JSON, or AWS Security Group JSON.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Firewall export format"
              value={format}
              onChange={(e) => setFormat(e.target.value as FirewallFormat)}
              className="h-9 w-48 text-xs"
            >
              <option value="auto">Auto-detect format</option>
              <option value="paloalto-xml">Palo Alto XML</option>
              <option value="paloalto-set">Palo Alto set-format</option>
              <option value="paloalto-csv">Palo Alto CSV</option>
              <option value="fortinet">FortiGate CLI</option>
              <option value="azure-nsg">Azure NSG JSON</option>
              <option value="aws-sg">AWS Security Group JSON</option>
            </Select>
            <input
              ref={fileRef}
              type="file"
              accept=".json,.csv,.xml,.conf,.txt,.cfg"
              onChange={(e) => void handleUpload(e)}
              className="hidden"
            />
            <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
              <FileUp className="h-3.5 w-3.5" />
              Upload Export
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div className="sm:col-span-2">
            <Label htmlFor="fw-name">Ruleset / Firewall Name</Label>
            <Input
              id="fw-name"
              value={rulesetName}
              onChange={(e) => setRulesetName(e.target.value)}
              placeholder="e.g. dc-blr-fw01-prod"
            />
          </div>
          <div className="flex flex-col sm:items-end gap-2">
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={saveRawConfig}
                onChange={(e) => setSaveRawConfig(e.target.checked)}
                className="accent-primary"
              />
              Also store raw config in DB (off by default)
            </label>
            <Button size="sm" className="w-full sm:w-auto" onClick={() => void handleSaveReview()}>
              <Save className="h-3.5 w-3.5" />
              Save Review to History
            </Button>
          </div>
        </div>

        <div>
          <Label htmlFor="fw-input">
            Firewall Policy Export (Parsed 100% locally in your browser — raw config is never uploaded unless you opt in)
          </Label>
          <Textarea
            id="fw-input"
            rows={8}
            className="font-mono text-xs"
            value={rawConfig}
            onChange={(e) => setRawConfig(e.target.value)}
            placeholder="Paste Palo Alto XML/set/CSV, FortiGate CLI, Azure NSG JSON, or AWS Security Group JSON..."
          />
        </div>
      </Card>

      {/* Findings List */}
      {audit.findings.length === 0 ? (
        <EmptyState
          title={audit.rules.length > 0 ? 'No policy issues flagged' : 'No firewall rules parsed yet'}
          description={
            audit.rules.length > 0
              ? 'All parsed rules passed permissive, shadowing, overlap, logging, and hygiene checks.'
              : 'Upload or paste a firewall export above to audit it locally.'
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-semibold text-foreground">
                Audit Findings ({filteredFindings.length})
              </h2>
            </div>
            <div className="no-print flex items-center gap-1.5">
              {(['All', 'Critical', 'High', 'Medium', 'Low'] as const).map((sev) => (
                <Button
                  key={sev}
                  variant={severityFilter === sev ? 'default' : 'ghost'}
                  size="sm"
                  onClick={() => setSeverityFilter(sev)}
                >
                  {sev}
                </Button>
              ))}
            </div>
          </div>
          <div className="divide-y divide-border">
            {filteredFindings.map((f) => {
              const tone =
                f.severity === 'Critical'
                  ? 'danger'
                  : f.severity === 'High' || f.severity === 'Medium'
                    ? 'warn'
                    : 'neutral';
              return (
                <div key={f.id} className="p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-foreground">
                      #{f.ruleIndex} · {f.ruleName}
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-muted-foreground">{f.category}</span>
                      <span aria-hidden="true">·</span>
                      <StatusText tone={tone}>{f.severity}</StatusText>
                    </div>
                  </div>
                  <p className="text-xs text-foreground leading-relaxed">{f.explanation}</p>
                  <p className="text-xs text-muted-foreground">
                    <strong>Suggested Fix:</strong> {f.remediation}
                  </p>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Normalized Rule Table */}
      {audit.rules.length > 0 && (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3.5 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">
              Normalized Rule Model ({audit.rules.length})
            </h2>
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Play className="h-3 w-3" />
              In-browser parser
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                  <th className="px-3 py-2 text-left font-medium">#</th>
                  <th className="px-3 py-2 text-left font-medium">Name</th>
                  <th className="px-3 py-2 text-left font-medium">Action</th>
                  <th className="px-3 py-2 text-left font-medium">Source</th>
                  <th className="px-3 py-2 text-left font-medium">Destination</th>
                  <th className="px-3 py-2 text-left font-medium">Service / Port</th>
                  <th className="px-3 py-2 text-left font-medium">Hits</th>
                  <th className="px-3 py-2 text-left font-medium">Log</th>
                  <th className="px-3 py-2 text-left font-medium">State</th>
                  <th className="px-3 py-2 text-left font-medium">Comment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono">
                {audit.rules.map((r) => (
                  <tr key={r.id} className="hover:bg-muted/30">
                    <td className="px-3 py-2 tabular-nums">{r.index}</td>
                    <td className="px-3 py-2 font-sans font-medium text-foreground">{r.name}</td>
                    <td className="px-3 py-2 uppercase">{r.action}</td>
                    <td className="px-3 py-2">{r.source}</td>
                    <td className="px-3 py-2">{r.destination}</td>
                    <td className="px-3 py-2">{r.port}</td>
                    <td className="px-3 py-2 tabular-nums">{r.hitCount ?? '—'}</td>
                    <td className="px-3 py-2 font-sans">
                      {r.logging === undefined ? '—' : r.logging ? 'On' : 'Off'}
                    </td>
                    <td className="px-3 py-2 font-sans">
                      <StatusText tone={r.enabled ? 'ok' : 'neutral'}>
                        {r.enabled ? 'Enabled' : 'Disabled'}
                      </StatusText>
                    </td>
                    <td className="px-3 py-2 font-sans text-muted-foreground max-w-[180px] truncate">
                      {r.comment || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Saved Review History (Postgres-backed) */}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">
              Saved Review History ({filteredHistory.length})
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                aria-label="Search firewall reviews"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search reviews..."
                className="pl-7 h-8 w-44 text-xs"
              />
            </div>
            <Button
              size="sm"
              variant={showArchivedHistory ? 'default' : 'outline'}
              onClick={() => {
                const next = !showArchivedHistory;
                setShowArchivedHistory(next);
                void reload({ includeArchived: next });
              }}
            >
              {showArchivedHistory ? 'Viewing Archived' : 'Show Archived'}
            </Button>
          </div>
        </div>
        {filteredHistory.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            {history.length === 0
              ? 'No data yet. Parse a firewall ruleset above and click "Save Review to History" to persist it.'
              : 'No matching reviews in this view.'}
          </div>
        ) : (
          <div className="divide-y divide-border">
            {filteredHistory.map((rev) => {
              const isEditing = editingReviewId === rev.id;
              return (
                <div
                  key={rev.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="font-semibold text-foreground flex flex-wrap items-center gap-2">
                      {isEditing ? (
                        <Input
                          aria-label={`Edit ruleset name for ${rev.rulesetName}`}
                          value={editReviewName}
                          onChange={(e) => setEditReviewName(e.target.value)}
                          className="h-7 text-xs w-44"
                        />
                      ) : (
                        <span>{rev.rulesetName}</span>
                      )}
                      <span className="font-mono text-[11px] text-muted-foreground">{rev.detectedFormat}</span>
                      <StatusText tone={rev.riskScore >= 60 ? 'danger' : rev.riskScore >= 25 ? 'warn' : 'ok'}>
                        Score {rev.riskScore}/100
                      </StatusText>
                    </div>
                    <div className="text-muted-foreground">
                      {rev.ruleCount} rules · {rev.criticalCount} Crit · {rev.highCount} High · {rev.findings.length} findings ·{' '}
                      {rev.savedRawConfig ? 'Raw config saved' : 'Summary only'} ·{' '}
                      {rev.createdAt ? formatDate(rev.createdAt.slice(0, 10)) : 'Today'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isEditing ? (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={async () => {
                            if (!editReviewName.trim()) return;
                            await updateItem(rev.id, { rulesetName: editReviewName.trim() });
                            setEditingReviewId(null);
                            toast.success('Updated firewall review.');
                          }}
                          aria-label={`Save review ${rev.rulesetName}`}
                        >
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setEditingReviewId(null)}
                          aria-label="Cancel review edit"
                        >
                          <X className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </>
                    ) : (
                      <>
                        <Select
                          aria-label={`Status for ${rev.rulesetName}`}
                          value={rev.status}
                          onChange={(e) =>
                            void updateItem(rev.id, {
                              status: e.target.value as SavedFirewallReview['status'],
                            })
                          }
                          className="h-8 w-36 text-xs"
                        >
                          <option value="open">Open</option>
                          <option value="remediated">Remediated</option>
                          <option value="accepted_risk">Accepted Risk</option>
                        </Select>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditingReviewId(rev.id);
                            setEditReviewName(rev.rulesetName);
                          }}
                          aria-label={`Edit review ${rev.rulesetName}`}
                        >
                          <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void archiveItem(rev.id, !rev.archived)}
                          aria-label={rev.archived ? `Restore review ${rev.rulesetName}` : `Archive review ${rev.rulesetName}`}
                        >
                          {rev.archived ? (
                            <ArchiveRestore className="h-3.5 w-3.5 text-primary" />
                          ) : (
                            <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                          )}
                        </Button>
                        {rev.rawRules && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setRulesetName(rev.rulesetName);
                              setRawConfig(rev.rawRules || '');
                              setFormat('auto');
                              toast.info('Loaded saved raw config into editor.');
                            }}
                          >
                            Load
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void deleteItem(rev.id)}
                          aria-label={`Delete review ${rev.rulesetName}`}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </ModuleShell>
  );
};
