import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  FileUp,
  History,
  Play,
  Printer,
  Save,
  ShieldAlert,
  Trash2,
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

const SAMPLES: Record<string, { label: string; config: string }> = {
  'Palo Alto XML': {
    label: 'Palo Alto XML',
    config: `<rules>
  <entry name="Allow-Internet-SSH">
    <from><member>untrust</member></from>
    <source><member>0.0.0.0/0</member></source>
    <destination><member>10.10.20.15</member></destination>
    <service><member>22</member></service>
    <action>allow</action>
    <log-end>no</log-end>
  </entry>
  <entry name="Allow-Any-Temporary">
    <from><member>untrust</member></from>
    <source><member>any</member></source>
    <destination><member>any</member></destination>
    <service><member>any</member></service>
    <action>allow</action>
    <description>Temp migration rule 2023</description>
    <log-end>yes</log-end>
  </entry>
  <entry name="Deny-Bad-Host">
    <from><member>untrust</member></from>
    <source><member>203.0.113.45</member></source>
    <destination><member>10.10.20.15</member></destination>
    <service><member>443</member></service>
    <action>deny</action>
    <log-end>yes</log-end>
    <description>CHG-4102 block scanner</description>
  </entry>
</rules>`,
  },
  'Palo Alto Set': {
    label: 'Palo Alto set-format',
    config: `set rulebase security rules "Allow-Corp-Broad" from untrust
set rulebase security rules "Allow-Corp-Broad" source [ 10.0.0.0/8 ]
set rulebase security rules "Allow-Corp-Broad" destination [ 10.20.5.0/24 ]
set rulebase security rules "Allow-Corp-Broad" service [ 443 5432 ]
set rulebase security rules "Allow-Corp-Broad" action allow
set rulebase security rules "Allow-Corp-Broad" log-end yes
set rulebase security rules "Allow-Corp-Broad" description "CHG-2201 App to DB"
set rulebase security rules "Shadowed-Deny-DB" from untrust
set rulebase security rules "Shadowed-Deny-DB" source [ 10.1.2.0/24 ]
set rulebase security rules "Shadowed-Deny-DB" destination [ 10.20.5.10 ]
set rulebase security rules "Shadowed-Deny-DB" service [ 5432 ]
set rulebase security rules "Shadowed-Deny-DB" action deny
set rulebase security rules "Shadowed-Deny-DB" log-end no`,
  },
  FortiGate: {
    label: 'FortiGate CLI',
    config: `config firewall policy
  edit 1
    set name "Allow-Internet-RDP"
    set srcintf "wan1"
    set srcaddr "0.0.0.0/0"
    set dstaddr "10.50.2.10"
    set action accept
    set service "RDP"
    set logtraffic disable
  next
  edit 2
    set name "Legacy-Telnet"
    set srcaddr "10.50.0.0/16"
    set dstaddr "10.50.9.4"
    set action accept
    set service "TELNET"
    set comments "Temporary switch migration"
    set logtraffic all
  next
  edit 3
    set name "Disabled-Rule"
    set srcaddr "all"
    set dstaddr "all"
    set action accept
    set status disable
    set service "ALL"
  next
end`,
  },
  'Azure NSG': {
    label: 'Azure NSG JSON',
    config: JSON.stringify(
      {
        name: 'prod-web-nsg',
        properties: {
          securityRules: [
            {
              name: 'Allow-SSH-From-Anywhere',
              properties: {
                priority: 100,
                direction: 'Inbound',
                access: 'Allow',
                protocol: 'Tcp',
                sourceAddressPrefix: '0.0.0.0/0',
                destinationAddressPrefix: '10.20.1.0/24',
                destinationPortRange: '22',
              },
            },
            {
              name: 'Allow-All-Internal',
              properties: {
                priority: 200,
                direction: 'Inbound',
                access: 'Allow',
                protocol: '*',
                sourceAddressPrefix: '*',
                destinationAddressPrefix: '*',
                destinationPortRange: '*',
                description: 'Broad catch-all',
              },
            },
            {
              name: 'Deny-RDP-Later',
              properties: {
                priority: 300,
                direction: 'Inbound',
                access: 'Deny',
                protocol: 'Tcp',
                sourceAddressPrefix: '0.0.0.0/0',
                destinationAddressPrefix: '10.20.1.10',
                destinationPortRange: '3389',
                description: 'CHG-1102 block RDP',
              },
            },
          ],
        },
      },
      null,
      2,
    ),
  },
  'AWS SG': {
    label: 'AWS SG JSON',
    config: JSON.stringify(
      {
        SecurityGroups: [
          {
            GroupId: 'sg-0a1b2c3d',
            GroupName: 'prod-db-sg',
            IpPermissions: [
              {
                IpProtocol: 'tcp',
                FromPort: 5432,
                ToPort: 5432,
                IpRanges: [{ CidrIp: '0.0.0.0/0', Description: '' }],
              },
              {
                IpProtocol: 'tcp',
                FromPort: 443,
                ToPort: 443,
                IpRanges: [{ CidrIp: '10.0.0.0/8', Description: 'Internal HTTPS' }],
              },
            ],
          },
        ],
      },
      null,
      2,
    ),
  },
};

function mapRowToReview(row: Record<string, unknown>): SavedFirewallReview {
  const findings = Array.isArray(row.findings) ? (row.findings as FirewallFinding[]) : [];
  const mediumCount =
    typeof row.mediumCount === 'number'
      ? row.mediumCount
      : findings.filter((f) => f.severity === 'Medium').length;
  const lowCount =
    typeof row.lowCount === 'number'
      ? row.lowCount
      : findings.filter((f) => f.severity === 'Low').length;
  return {
    id: String(row.id || generateId()),
    rulesetName: String(row.rulesetName || row.ruleset_name || 'Untitled Ruleset'),
    platform: String(row.platform || 'generic'),
    detectedFormat: String(row.detectedFormat || row.platform || 'generic'),
    ruleCount: Number(row.ruleCount ?? row.rule_count ?? 0),
    criticalCount: Number(row.criticalCount ?? row.critical_count ?? 0),
    highCount: Number(row.highCount ?? row.high_count ?? 0),
    mediumCount,
    lowCount,
    riskScore: Number(row.riskScore ?? row.risk_score ?? 0),
    status: (String(row.status || 'open') as SavedFirewallReview['status']),
    savedRawConfig: Boolean(row.rawRules || row.raw_rules),
    rawRules: typeof (row.rawRules ?? row.raw_rules) === 'string' ? String(row.rawRules ?? row.raw_rules) : undefined,
    findings,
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
  const { items: history, createItem, updateItem, deleteItem, importItems } =
    useDbModuleCollection<SavedFirewallReview>({
      moduleId: 'firewall-reviewer',
      apiSlug: 'firewall-reviewer',
      fromApiRow: mapRowToReview,
      toApiPayload: mapReviewToPayload,
    });

  const [rulesetName, setRulesetName] = useState('prod-web-nsg');
  const [rawConfig, setRawConfig] = useState(SAMPLES['Azure NSG'].config);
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

      {/* Input & Vendor Sample Loader */}
      <Card className="no-print p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {Object.entries(SAMPLES).map(([key, sample]) => (
              <Button
                key={key}
                variant="outline"
                size="sm"
                onClick={() => {
                  setFormat('auto');
                  setRulesetName(key.toLowerCase().replace(/\s+/g, '-'));
                  setRawConfig(sample.config);
                }}
              >
                {sample.label}
              </Button>
            ))}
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
        <div className="border-b border-border px-5 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">
              Saved Review History ({history.length})
            </h2>
          </div>
          <span className="text-xs text-muted-foreground">Stored in Postgres · Raw config omitted unless opted-in</span>
        </div>
        {history.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            No saved reviews yet. Click &ldquo;Save Review to History&rdquo; above to keep an audit trail.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {history.map((rev) => (
              <div
                key={rev.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="font-semibold text-foreground flex flex-wrap items-center gap-2">
                    <span>{rev.rulesetName}</span>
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
                <div className="flex items-center gap-2">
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
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </ModuleShell>
  );
};
