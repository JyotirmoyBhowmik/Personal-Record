import React, { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { GitCompare, Save } from 'lucide-react';
import { toast } from 'sonner';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, Input, Label, Textarea } from '../../components/ui/primitives';
import { FirewallReviewerModule } from '../professional/FirewallReviewerModule';
import { ConfigLogAnalyzerModule } from '../professional/ConfigLogAnalyzerModule';
import { StructuredCollectionPanel } from '../shared/StructuredRecordModule';
import { apiFetch } from '../../lib/csrf-client';
import { generateId } from '../../lib/utils';

type ConfigTab = 'firewall' | 'lint-diff' | 'logs';

function resolveConfigTab(search: string): ConfigTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'lint-diff') return 'lint-diff';
  if (tab === 'logs') return 'logs';
  return 'firewall';
}

const ConfigLintDiffPanel: React.FC = () => {
  const [title, setTitle] = useState('Baseline vs Candidate Config');
  const [vendor, setVendor] = useState('cisco_ios');
  const [baseline, setBaseline] = useState('');
  const [target, setTarget] = useState('');
  const [saving, setSaving] = useState(false);

  const diffResult = useMemo(() => {
    const leftLines = baseline.split(/\r?\n/);
    const rightLines = target.split(/\r?\n/);
    const leftSet = new Set(leftLines.map((l) => l.trim()).filter(Boolean));
    const rightSet = new Set(rightLines.map((l) => l.trim()).filter(Boolean));
    const added = rightLines.filter((l) => l.trim() && !leftSet.has(l.trim()));
    const removed = leftLines.filter((l) => l.trim() && !rightSet.has(l.trim()));
    const lintWarnings: string[] = [];
    for (const line of rightLines) {
      const lower = line.toLowerCase();
      if (lower.includes('0.0.0.0/0') || lower.includes('permit any any')) {
        lintWarnings.push(`Broad ANY rule: ${line.trim()}`);
      }
      if (lower.includes('telnet') || lower.includes('http ') || lower.includes('snmp-server community public')) {
        lintWarnings.push(`Insecure legacy protocol/community: ${line.trim()}`);
      }
    }
    return { added, removed, lintWarnings };
  }, [baseline, target]);

  const saveReport = async () => {
    if (!baseline.trim() && !target.trim()) {
      toast.error('Paste baseline or candidate configuration first.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch('/api/config-analyzer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: generateId(),
          analysisKind: 'config_lint_diff',
          title: title.trim() || 'Config Lint & Diff',
          vendorOrFormat: vendor,
          ruleOrLineCount: target.split(/\r?\n/).length,
          criticalCount: diffResult.lintWarnings.length,
          highOrErrorCount: diffResult.removed.length,
          warnCount: diffResult.added.length,
          riskScore: Math.min(100, diffResult.lintWarnings.length * 25),
          status: diffResult.lintWarnings.length > 0 ? 'open' : 'remediated',
          baselineSnapshot: baseline,
          targetSnapshot: target,
          findings: diffResult.lintWarnings.map((w) => ({ severity: 'high', message: w })),
          summary: `+${diffResult.added.length} added / -${diffResult.removed.length} removed / ${diffResult.lintWarnings.length} lint findings`,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast.success('Config diff & lint report saved to Postgres');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save report.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitCompare className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">
              Configuration Lint & Structural Diff
            </h2>
          </div>
          <Button type="button" size="sm" onClick={() => void saveReport()} disabled={saving}>
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? 'Saving...' : 'Save Diff Report'}</span>
          </Button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label htmlFor="diff-title">Report Title</Label>
            <Input id="diff-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="diff-vendor">Format / Vendor</Label>
            <Input id="diff-vendor" value={vendor} onChange={(e) => setVendor(e.target.value)} />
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
        {(baseline.trim() || target.trim()) && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <Card className="p-3 bg-emerald-500/10 border-emerald-500/30">
              <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                Added Lines ({diffResult.added.length})
              </div>
              <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px]">
                {diffResult.added.slice(0, 10).join('\n') || 'None'}
              </pre>
            </Card>
            <Card className="p-3 bg-rose-500/10 border-rose-500/30">
              <div className="font-semibold text-rose-700 dark:text-rose-400">
                Removed Lines ({diffResult.removed.length})
              </div>
              <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px]">
                {diffResult.removed.slice(0, 10).join('\n') || 'None'}
              </pre>
            </Card>
            <Card className="p-3 bg-amber-500/10 border-amber-500/30">
              <div className="font-semibold text-amber-700 dark:text-amber-400">
                Lint Warnings ({diffResult.lintWarnings.length})
              </div>
              <ul className="mt-1 list-disc pl-4 space-y-0.5">
                {diffResult.lintWarnings.length === 0 ? (
                  <li>No insecure directives detected</li>
                ) : (
                  diffResult.lintWarnings.map((w, idx) => <li key={idx}>{w}</li>)
                )}
              </ul>
            </Card>
          </div>
        )}
      </Card>

      <StructuredCollectionPanel
        apiSlug="config-analyzer"
        isSensitive
        itemLabel="Config Report"
        primaryField="title"
        subtitleField="analysisKind"
        fields={[
          { key: 'title', label: 'Report Title', kind: 'text', required: true },
          { key: 'vendorOrFormat', label: 'Vendor / Format', kind: 'text', defaultValue: 'generic' },
          { key: 'riskScore', label: 'Risk Score', kind: 'number', defaultValue: 0 },
          { key: 'summary', label: 'Summary', kind: 'textarea' },
        ]}
        metrics={[
          { label: 'Saved Reports', compute: (rows) => String(rows.length) },
        ]}
      />
    </div>
  );
};

export const ConfigAnalyzerWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveConfigTab(location.search);

  return (
    <ModuleShell moduleId="config-analyzer">
      <EmbeddedModuleProvider>
        {activeTab === 'firewall' && <FirewallReviewerModule />}
        {activeTab === 'lint-diff' && <ConfigLintDiffPanel />}
        {activeTab === 'logs' && <ConfigLogAnalyzerModule />}
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default ConfigAnalyzerWorkspace;
