import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  CheckCircle2,
  GitCompare,
  History,
  MinusCircle,
  PlusCircle,
  Save,
  ShieldAlert,
} from 'lucide-react';
import { toast } from 'sonner';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, Input, Label, Select, Textarea } from '../../components/ui/primitives';
import { FirewallReviewerModule } from '../professional/FirewallReviewerModule';
import { ConfigLogAnalyzerModule } from '../professional/ConfigLogAnalyzerModule';
import { apiFetch } from '../../lib/csrf-client';
import { generateId } from '../../lib/utils';
import {
  buildSavedReviewPayload,
  compareConfigReviews,
  runConfigLintDiffAnalysis,
  runFirewallUnifiedAnalysis,
  runLogUnifiedAnalysis,
  type ConfigAnalyzerTab,
  type SavedConfigReview,
} from './configAnalyzerEngine';
import type { FirewallFormat } from '../../lib/engines/firewallParser';
import type { LogFormat } from '../../lib/engines/configLogEngine';
import { buildRiskPayloadFromConfigReview } from '../../lib/engines/professionalModulesEngine';

function resolveConfigTab(search: string): ConfigAnalyzerTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'lint-diff') return 'lint-diff';
  if (tab === 'logs') return 'logs';
  return 'firewall';
}

const ConfigLintDiffPanel: React.FC<{ onSaved: () => void }> = ({ onSaved }) => {
  const [title, setTitle] = useState('Baseline vs Candidate Config');
  const [vendor, setVendor] = useState('cisco_ios');
  const [baseline, setBaseline] = useState('');
  const [target, setTarget] = useState('');
  const [ignoreNoise, setIgnoreNoise] = useState(true);
  const [includeRawConfig, setIncludeRawConfig] = useState(false);
  const [saving, setSaving] = useState(false);

  const report = useMemo(() => {
    if (!baseline.trim() && !target.trim()) return null;
    return runConfigLintDiffAnalysis({ baseline, target, vendor, ignoreNoise });
  }, [baseline, target, vendor, ignoreNoise]);

  const saveReview = async () => {
    if (!report) {
      toast.error('Paste baseline or candidate configuration first.');
      return;
    }
    setSaving(true);
    try {
      const payload = buildSavedReviewPayload({
        id: generateId(),
        title,
        report,
        includeRawConfig,
        baselineRaw: baseline,
        targetRaw: target,
      });
      const res = await apiFetch('/api/config-analyzer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast.success(
        includeRawConfig
          ? 'Review saved with opted-in raw config snapshots.'
          : 'Review saved (findings only; raw configs omitted).',
      );
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save review.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitCompare className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">
            Configuration Lint &amp; Noise-Free Structural Diff (Browser-Only)
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={ignoreNoise}
              onChange={(e) => setIgnoreNoise(e.target.checked)}
              className="rounded border-border"
            />
            Ignore comments/timestamps
          </label>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={includeRawConfig}
              onChange={(e) => setIncludeRawConfig(e.target.checked)}
              className="rounded border-border"
            />
            Include raw config on save
          </label>
          <Button type="button" size="sm" onClick={() => void saveReview()} disabled={saving}>
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? 'Saving...' : 'Save Review'}</span>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label htmlFor="diff-title">Review Title</Label>
          <Input id="diff-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="diff-vendor">Vendor / Format</Label>
          <Select id="diff-vendor" value={vendor} onChange={(e) => setVendor(e.target.value)}>
            <option value="cisco_ios">Cisco IOS</option>
            <option value="palo_alto">Palo Alto PAN-OS</option>
            <option value="fortinet">FortiGate CLI</option>
            <option value="azure_nsg">Azure NSG</option>
            <option value="aws_sg">AWS Security Group</option>
            <option value="generic">Generic Device Config</option>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div>
          <Label htmlFor="diff-baseline">Baseline Config</Label>
          <Textarea
            id="diff-baseline"
            rows={8}
            value={baseline}
            onChange={(e) => setBaseline(e.target.value)}
            placeholder="Paste running / golden baseline configuration..."
            className="font-mono text-xs"
          />
        </div>
        <div>
          <Label htmlFor="diff-target">Target / Proposed Config</Label>
          <Textarea
            id="diff-target"
            rows={8}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="Paste proposed candidate configuration..."
            className="font-mono text-xs"
          />
        </div>
      </div>

      {report && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge tone="neutral">Risk Score: {report.riskScore}/100</Badge>
            <Badge tone="ok">+{report.configDiff?.addedCount ?? 0} added</Badge>
            <Badge tone="danger">-{report.configDiff?.removedCount ?? 0} removed</Badge>
            <Badge tone="warn">{report.findings.length} lint findings</Badge>
          </div>
          {report.findings.length > 0 && (
            <div className="space-y-1.5">
              {report.findings.map((f) => (
                <div
                  key={f.fingerprint}
                  className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs flex flex-col gap-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{f.title}</span>
                    <div className="flex items-center gap-2">
                      <Badge tone={f.severity === 'critical' || f.severity === 'high' ? 'danger' : 'warn'}>
                        {f.severity.toUpperCase()}
                      </Badge>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[11px]"
                        onClick={async () => {
                          try {
                            const payload = buildRiskPayloadFromConfigReview({
                              reviewId: generateId(),
                              reviewTitle: title.trim() || `Config Lint (${vendor})`,
                              vendorOrFormat: vendor,
                              findingTitle: f.title,
                              findingSeverity: f.severity,
                              findingDetail: f.detail,
                              remediation: f.remediation,
                            });
                            const res = await apiFetch('/api/risk-compliance', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify(payload),
                            });
                            if (!res.ok) throw new Error(`HTTP ${res.status}`);
                            toast.success('Risk finding created in Risk & Compliance.');
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : 'Unable to create risk entry.');
                          }
                        }}
                      >
                        Create Risk Finding
                      </Button>
                    </div>
                  </div>
                  <p className="text-muted-foreground">{f.detail}</p>
                  <p className="text-emerald-700 dark:text-emerald-400">Fix: {f.remediation}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
};

const QuickSaveAndCompareBar: React.FC<{
  activeTab: ConfigAnalyzerTab;
  savedReviews: SavedConfigReview[];
  onRefresh: () => void;
}> = ({ activeTab, savedReviews, onRefresh }) => {
  const [quickTitle, setQuickTitle] = useState('');
  const [quickRaw, setQuickRaw] = useState('');
  const [fwFormat, setFwFormat] = useState<FirewallFormat>('auto');
  const [logFormat, setLogFormat] = useState<'auto' | LogFormat>('auto');
  const [includeRawConfig, setIncludeRawConfig] = useState(false);
  const [saving, setSaving] = useState(false);

  const [baselineId, setBaselineId] = useState('');
  const [candidateId, setCandidateId] = useState('');

  useEffect(() => {
    if (savedReviews.length >= 2 && !baselineId && !candidateId) {
      setCandidateId(savedReviews[0].id);
      setBaselineId(savedReviews[1].id);
    }
  }, [savedReviews, baselineId, candidateId]);

  const comparison = useMemo(() => {
    const base = savedReviews.find((r) => r.id === baselineId);
    const cand = savedReviews.find((r) => r.id === candidateId);
    if (!base || !cand || base.id === cand.id) return null;
    return compareConfigReviews(base, cand);
  }, [savedReviews, baselineId, candidateId]);

  const handleQuickSave = async () => {
    if (!quickRaw.trim()) {
      toast.error('Paste a config or log snippet into the quick review box to save normalized findings.');
      return;
    }
    setSaving(true);
    try {
      const report =
        activeTab === 'logs'
          ? runLogUnifiedAnalysis(quickRaw)
          : runFirewallUnifiedAnalysis(quickRaw, fwFormat);
      const payload = buildSavedReviewPayload({
        id: generateId(),
        title: quickTitle.trim() || `${activeTab === 'logs' ? 'Log' : 'Firewall'} Review (${report.vendorOrFormat})`,
        report,
        includeRawConfig,
        targetRaw: quickRaw,
      });
      const res = await apiFetch('/api/config-analyzer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast.success(
        includeRawConfig
          ? 'Normalized review saved (raw config included).'
          : 'Normalized review saved (findings only; raw config not stored).',
      );
      setQuickTitle('');
      setQuickRaw('');
      onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save review.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {activeTab !== 'lint-diff' && (
        <Card className="p-4 space-y-3 border-primary/20 bg-primary/[0.02]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-semibold text-foreground">
                Save Normalized Review (Findings-Only by Default)
              </h3>
            </div>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={includeRawConfig}
                onChange={(e) => setIncludeRawConfig(e.target.checked)}
                className="rounded border-border"
              />
              Include raw config snapshot (opt-in)
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Input
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              placeholder="Review label (e.g. Core-FW Q4 Audit)"
            />
            {activeTab === 'firewall' ? (
              <Select value={fwFormat} onChange={(e) => setFwFormat(e.target.value as FirewallFormat)}>
                <option value="auto">Auto-Detect (Palo Alto / FortiGate / Azure / AWS / Cisco IOS)</option>
                <option value="cisco-ios">Cisco IOS ACL</option>
                <option value="paloalto-xml">Palo Alto XML</option>
                <option value="paloalto-set">Palo Alto Set CLI</option>
                <option value="paloalto-csv">Palo Alto CSV</option>
                <option value="fortinet">FortiGate CLI</option>
                <option value="azure-nsg">Azure NSG JSON</option>
                <option value="aws-sg">AWS SG JSON</option>
              </Select>
            ) : (
              <Select value={logFormat} onChange={(e) => setLogFormat(e.target.value as 'auto' | LogFormat)}>
                <option value="auto">Auto-Detect Logs</option>
                <option value="cisco_ios">Cisco IOS</option>
                <option value="fortigate">FortiGate</option>
                <option value="nginx">nginx</option>
                <option value="apache">Apache</option>
                <option value="syslog">Syslog</option>
                <option value="application">JSON / App Logs</option>
              </Select>
            )}
            <Button type="button" size="sm" onClick={() => void handleQuickSave()} disabled={saving}>
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Review'}</span>
            </Button>
          </div>
          <Textarea
            rows={3}
            value={quickRaw}
            onChange={(e) => setQuickRaw(e.target.value)}
            placeholder={
              activeTab === 'firewall'
                ? 'Paste Palo Alto, FortiGate, Azure NSG, AWS SG, or Cisco IOS ACL here to parse in-browser and save normalized findings...'
                : 'Paste syslog / Cisco IOS / FortiGate / nginx logs here to parse in-browser and save normalized findings...'
            }
            className="font-mono text-xs"
          />
        </Card>
      )}

      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">
              Compare Two Saved Reviews ({savedReviews.length} saved)
            </h3>
          </div>
          <span className="text-xs text-muted-foreground">
            Shows New, Fixed, and Unchanged findings across review snapshots
          </span>
        </div>

        {savedReviews.length < 2 ? (
          <p className="text-xs text-muted-foreground">
            Save at least two reviews to compare findings (New / Fixed / Unchanged).
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="compare-baseline">Baseline Review (Older)</Label>
                <Select
                  id="compare-baseline"
                  value={baselineId}
                  onChange={(e) => setBaselineId(e.target.value)}
                >
                  <option value="">Select baseline...</option>
                  {savedReviews.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title} ({r.vendorOrFormat || r.analysisKind || 'review'})
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="compare-candidate">Candidate Review (Newer)</Label>
                <Select
                  id="compare-candidate"
                  value={candidateId}
                  onChange={(e) => setCandidateId(e.target.value)}
                >
                  <option value="">Select candidate...</option>
                  {savedReviews.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title} ({r.vendorOrFormat || r.analysisKind || 'review'})
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {comparison && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-400">
                    <PlusCircle className="h-3.5 w-3.5" />
                    <span>New Findings ({comparison.summary.addedCount})</span>
                  </div>
                  {comparison.added.length === 0 ? (
                    <p className="text-muted-foreground">No new findings introduced.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {comparison.added.map((f) => (
                        <li key={f.fingerprint} className="leading-snug flex items-start justify-between gap-2">
                          <span>
                            <span className="font-medium text-foreground">[{f.severity.toUpperCase()}]</span> {f.title}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-[10px] shrink-0"
                            onClick={async () => {
                              const cand = savedReviews.find((r) => r.id === candidateId);
                              try {
                                const payload = buildRiskPayloadFromConfigReview({
                                  reviewId: cand?.id || candidateId,
                                  reviewTitle: cand?.title || 'Config Review',
                                  vendorOrFormat: cand?.vendorOrFormat || undefined,
                                  findingTitle: f.title,
                                  findingSeverity: f.severity,
                                  findingDetail: f.detail,
                                  remediation: f.remediation,
                                });
                                const res = await apiFetch('/api/risk-compliance', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify(payload),
                                });
                                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                                toast.success('Finding promoted to Risk & Compliance.');
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : 'Unable to create risk entry.');
                              }
                            }}
                          >
                            + Risk
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Fixed Findings ({comparison.summary.fixedCount})</span>
                  </div>
                  {comparison.fixed.length === 0 ? (
                    <p className="text-muted-foreground">No baseline findings remediated yet.</p>
                  ) : (
                    <ul className="space-y-1">
                      {comparison.fixed.map((f) => (
                        <li key={f.fingerprint} className="leading-snug">
                          <span className="font-medium text-foreground">[{f.severity.toUpperCase()}]</span> {f.title}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-lg border border-border/60 bg-muted/30 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    <MinusCircle className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Unchanged ({comparison.summary.unchangedCount})</span>
                  </div>
                  {comparison.unchanged.length === 0 ? (
                    <p className="text-muted-foreground">No overlapping findings.</p>
                  ) : (
                    <ul className="space-y-1">
                      {comparison.unchanged.map((f) => (
                        <li key={f.fingerprint} className="leading-snug text-muted-foreground">
                          [{f.severity.toUpperCase()}] {f.title}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
};

export const ConfigAnalyzerWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveConfigTab(location.search);
  const [savedReviews, setSavedReviews] = useState<SavedConfigReview[]>([]);

  const loadSavedReviews = useCallback(async () => {
    try {
      const res = await apiFetch('/api/config-analyzer?pageSize=50');
      if (!res.ok) return;
      const json = await res.json();
      const rows = Array.isArray(json.items) ? json.items : Array.isArray(json.data) ? json.data : [];
      setSavedReviews(rows);
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    void loadSavedReviews();
  }, [loadSavedReviews]);

  return (
    <ModuleShell moduleId="config-analyzer">
      <EmbeddedModuleProvider>
        <div className="space-y-6">
          {activeTab === 'firewall' && <FirewallReviewerModule />}
          {activeTab === 'lint-diff' && <ConfigLintDiffPanel onSaved={() => void loadSavedReviews()} />}
          {activeTab === 'logs' && <ConfigLogAnalyzerModule />}
          <QuickSaveAndCompareBar
            activeTab={activeTab}
            savedReviews={savedReviews}
            onRefresh={() => void loadSavedReviews()}
          />
        </div>
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default ConfigAnalyzerWorkspace;
