import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileUp,
  Save,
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
  Label,
  Select,
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import { DEFAULT_REFERENCE_DATA, type ReferenceDataConfig } from '../../lib/admin-types';
import {
  analyzeIacDriftAndCost,
  buildIacDriftMarkdownReport,
  type CloudPricingEntry,
  type CloudProvider,
  type IacDriftFinding,
} from '../../lib/engines/iacDriftEngine';
import { downloadTextFile, formatINR, generateId } from '../../lib/utils';

interface SavedIacResource {
  id: string;
  resourceAddress: string;
  provider: CloudProvider;
  resourceType: string;
  environment: string;
  drifted: boolean;
  monthlyCostUsd: number;
  projectedCostUsd: number;
  status: 'in_sync' | 'drifted' | 'remediated' | 'ignored';
  iacSpec?: Record<string, unknown>;
  liveSpec?: Record<string, unknown>;
  finopsRecommendations?: Array<{
    kind: string;
    severity: string;
    detail: string;
    recommendedFix: string;
    monthlyWasteInr: number;
  }>;
  meta?: {
    kind?: string;
    severity?: string;
    detail?: string;
    recommendedFix?: string;
    monthlyWasteInr?: number;
  };
  tags?: string[];
  createdAt?: string;
}

const SAMPLE_PRESETS = {
  azure: {
    label: 'Azure HCL + Resource Graph',
    iac: `resource "azurerm_linux_virtual_machine" "app_vm_01" {
  sku = "B2s"
  public_ip = false
}
resource "azurerm_managed_disk" "data_disk_01" {
  sku = "Premium_LRS"
  disk_size_gb = 128
  attached = true
}
resource "azurerm_firewall" "hub_fw" {
  sku = "AZFW_VNet_Standard"
}`,
    live: JSON.stringify(
      {
        data: [
          {
            id: '/subscriptions/demo/resourceGroups/prod/providers/Microsoft.Compute/virtualMachines/app_vm_01',
            name: 'app_vm_01',
            type: 'Microsoft.Compute/virtualMachines',
            location: 'centralindia',
            sku: { name: 'Standard_D8s_v5' },
            properties: { publicIPAddress: { id: 'pip-exposed-01' } },
          },
          {
            id: '/subscriptions/demo/resourceGroups/prod/providers/Microsoft.Compute/disks/data_disk_01',
            name: 'data_disk_01',
            type: 'Microsoft.Compute/disks',
            sku: { name: 'Premium_LRS' },
            properties: { diskSizeGB: 128, diskState: 'Attached' },
          },
          {
            id: '/subscriptions/demo/resourceGroups/prod/providers/Microsoft.Compute/disks/orphan_disk_99',
            name: 'orphan_disk_99',
            type: 'Microsoft.Compute/disks',
            sku: { name: 'Premium_LRS' },
            properties: { diskSizeGB: 256, diskState: 'Unattached' },
          },
          {
            id: '/subscriptions/demo/resourceGroups/prod/providers/Microsoft.Network/publicIPAddresses/unused_pip_04',
            name: 'unused_pip_04',
            type: 'Microsoft.Network/publicIPAddresses',
            sku: { name: 'Standard' },
            properties: {},
          },
          {
            id: '/subscriptions/demo/resourceGroups/prod/providers/Microsoft.Network/azureFirewalls/hub_fw',
            name: 'hub_fw',
            type: 'Microsoft.Network/azureFirewalls',
            sku: { name: 'AZFW_VNet_Standard' },
            properties: {},
          },
        ],
      },
      null,
      2,
    ),
  },
  aws: {
    label: 'AWS Terraform State + EC2/EBS Export',
    iac: JSON.stringify(
      {
        version: 4,
        terraform_version: '1.9.0',
        resources: [
          {
            mode: 'managed',
            type: 'aws_instance',
            name: 'api_gw_01',
            instances: [
              {
                attributes: {
                  id: 'i-0a1b2c3d',
                  instance_type: 't3.medium',
                  associate_public_ip_address: false,
                },
              },
            ],
          },
          {
            mode: 'managed',
            type: 'aws_ebs_volume',
            name: 'pg_data_vol',
            instances: [
              {
                attributes: {
                  id: 'vol-001122',
                  type: 'gp3',
                  size: 200,
                  state: 'in-use',
                },
              },
            ],
          },
        ],
      },
      null,
      2,
    ),
    live: JSON.stringify(
      {
        Reservations: [
          {
            Instances: [
              {
                InstanceId: 'i-0a1b2c3d',
                InstanceType: 'm6i.large',
                PublicIpAddress: '13.234.10.21',
                AvgCpuPct: 2.8,
                Tags: [{ Key: 'Name', Value: 'api_gw_01' }],
              },
            ],
          },
        ],
        Volumes: [
          {
            VolumeId: 'vol-001122',
            VolumeType: 'gp3',
            Size: 200,
            State: 'in-use',
            Attachments: [{ InstanceId: 'i-0a1b2c3d' }],
            Tags: [{ Key: 'Name', Value: 'pg_data_vol' }],
          },
          {
            VolumeId: 'vol-orphan-88',
            VolumeType: 'gp3',
            Size: 500,
            State: 'available',
            Attachments: [],
            Tags: [{ Key: 'Name', Value: 'old_staging_disk' }],
          },
        ],
        Addresses: [{ AllocationId: 'eipalloc-unused-01', PublicIp: '3.109.12.44' }],
        Snapshots: [
          {
            SnapshotId: 'snap-legacy-2025',
            VolumeSize: 300,
            StartTime: '2025-06-01T00:00:00Z',
          },
        ],
      },
      null,
      2,
    ),
  },
};

function mapRawToSaved(raw: Record<string, unknown>): SavedIacResource {
  const meta = (raw.meta && typeof raw.meta === 'object' ? raw.meta : {}) as SavedIacResource['meta'];
  const recs = Array.isArray(raw.finopsRecommendations || raw.finops_recommendations)
    ? ((raw.finopsRecommendations || raw.finops_recommendations) as SavedIacResource['finopsRecommendations'])
    : [];
  return {
    id: String(raw.id || generateId()),
    resourceAddress: String(raw.resourceAddress || raw.resource_address || 'unknown.resource'),
    provider: (String(raw.provider || 'aws') as CloudProvider),
    resourceType: String(raw.resourceType || raw.resource_type || 'cloud_resource'),
    environment: String(raw.environment || 'production'),
    drifted: Boolean(raw.drifted),
    monthlyCostUsd: Number(raw.monthlyCostUsd ?? raw.monthly_cost_usd ?? 0) || 0,
    projectedCostUsd: Number(raw.projectedCostUsd ?? raw.projected_cost_usd ?? 0) || 0,
    status: (String(raw.status || 'drifted') as SavedIacResource['status']),
    iacSpec: (raw.iacSpec || raw.iac_spec || {}) as Record<string, unknown>,
    liveSpec: (raw.liveSpec || raw.live_spec || {}) as Record<string, unknown>,
    finopsRecommendations: recs,
    meta,
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : typeof raw.created_at === 'string' ? raw.created_at : undefined,
  };
}

export const IacDriftCostModule: React.FC = () => {
  const {
    items: rawSaved,
    createItem,
    updateItem,
    deleteItem,
    importItems,
  } = useDbModuleCollection<{ id: string } & Record<string, unknown>>({
    moduleId: 'iac-drift-cost',
  });
  const savedItems = useMemo(() => rawSaved.map(mapRawToSaved), [rawSaved]);

  const [pricing, setPricing] = useState<CloudPricingEntry[]>(DEFAULT_REFERENCE_DATA.cloudPricing);
  const [pricingSource, setPricingSource] = useState<'admin' | 'default'>('default');
  const [environment, setEnvironment] = useState('production');
  const [iacText, setIacText] = useState(SAMPLE_PRESETS.azure.iac);
  const [liveText, setLiveText] = useState(SAMPLE_PRESETS.azure.live);
  const [activeTab, setActiveTab] = useState<'analyzer' | 'saved'>('analyzer');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/reference-data', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { referenceData?: ReferenceDataConfig } | null) => {
        if (!active) return;
        const list = data?.referenceData?.cloudPricing;
        if (Array.isArray(list) && list.length > 0) {
          setPricing(list);
          setPricingSource('admin');
        }
      })
      .catch(() => {
        // Use built-in defaults offline
      });
    return () => {
      active = false;
    };
  }, []);

  const analysis = useMemo(
    () => analyzeIacDriftAndCost(iacText, liveText, pricing),
    [iacText, liveText, pricing],
  );

  const handleFileUpload = (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'iac' | 'live',
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      toast.error('File exceeds 4 MB browser parser limit.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (target === 'iac') setIacText(text);
      else setLiveText(text);
      toast.success(`Loaded ${file.name} locally in browser.`);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSaveFindings = async () => {
    if (analysis.findings.length === 0) {
      toast.info('No drift or waste findings to save.');
      return;
    }
    setSaving(true);
    try {
      for (const f of analysis.findings) {
        const record: Record<string, unknown> = {
          id: generateId(),
          resourceAddress: f.resourceAddress,
          provider: f.provider,
          resourceType: f.resourceType,
          environment,
          drifted: f.kind !== 'Cost Waste',
          monthlyCostUsd: f.monthlyWasteUsd,
          projectedCostUsd: 0,
          status: 'drifted',
          iacSpec: { declaredSku: f.declaredSku || null },
          liveSpec: { liveSku: f.liveSku || null },
          finopsRecommendations: [
            {
              kind: f.kind,
              severity: f.severity,
              detail: f.detail,
              recommendedFix: f.recommendedFix,
              monthlyWasteInr: f.monthlyWasteInr,
            },
          ],
          meta: {
            kind: f.kind,
            severity: f.severity,
            detail: f.detail,
            recommendedFix: f.recommendedFix,
            monthlyWasteInr: f.monthlyWasteInr,
          },
          tags: [f.provider, f.kind.toLowerCase().replace(/\s+/g, '-'), environment],
        };
        await createItem(record as { id: string } & Record<string, unknown>);
      }
      toast.success(`Saved ${analysis.findings.length} finding(s) to Postgres (raw IaC files never uploaded).`);
      setActiveTab('saved');
    } catch {
      toast.error('Failed to save findings.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportMarkdown = () => {
    const md = buildIacDriftMarkdownReport(analysis);
    downloadTextFile(`iac-drift-report-${new Date().toISOString().slice(0, 10)}.md`, md, 'text/markdown');
    toast.success('Exported Markdown drift & cost report.');
  };

  const csvRows = useMemo<Array<Record<string, unknown>>>(() => {
    if (savedItems.length > 0) {
      return savedItems.map((item) => ({
        id: item.id,
        resourceAddress: item.resourceAddress,
        provider: item.provider,
        resourceType: item.resourceType,
        environment: item.environment,
        status: item.status,
        kind: item.meta?.kind || 'Configuration Drift',
        severity: item.meta?.severity || 'Medium',
        monthlyWasteUsd: item.monthlyCostUsd,
        monthlyWasteInr: item.meta?.monthlyWasteInr ?? Math.round(item.monthlyCostUsd * 84),
        detail: item.meta?.detail || '',
        recommendedFix: item.meta?.recommendedFix || '',
      }));
    }
    return analysis.findings.map((f) => ({
      id: f.id,
      resourceAddress: f.resourceAddress,
      provider: f.provider,
      resourceType: f.resourceType,
      environment,
      status: 'drifted',
      kind: f.kind,
      severity: f.severity,
      monthlyWasteUsd: f.monthlyWasteUsd,
      monthlyWasteInr: f.monthlyWasteInr,
      detail: f.detail,
      recommendedFix: f.recommendedFix,
    }));
  }, [savedItems, analysis.findings, environment]);

  const openSavedWasteUsd = useMemo(
    () =>
      savedItems
        .filter((s) => s.status === 'drifted')
        .reduce((sum, s) => sum + Number(s.monthlyCostUsd || 0), 0),
    [savedItems],
  );

  const handleImportArray = (inc: unknown[]) => {
    const normalized = inc.map((row) => {
      const r = row as Record<string, unknown>;
      return {
        id: String(r.id || generateId()),
        resourceAddress: String(r.resourceAddress || r.resource_address || 'imported.resource'),
        provider: String(r.provider || 'aws'),
        resourceType: String(r.resourceType || r.resource_type || 'cloud_resource'),
        environment: String(r.environment || 'production'),
        drifted: r.drifted !== undefined ? Boolean(r.drifted) : true,
        monthlyCostUsd: Number(r.monthlyCostUsd ?? r.monthlyWasteUsd ?? r.monthly_cost_usd ?? 0) || 0,
        projectedCostUsd: Number(r.projectedCostUsd ?? 0) || 0,
        status: String(r.status || 'drifted'),
        meta: {
          kind: String(r.kind || (r.meta as Record<string, unknown>)?.kind || 'Configuration Drift'),
          severity: String(r.severity || (r.meta as Record<string, unknown>)?.severity || 'Medium'),
          detail: String(r.detail || (r.meta as Record<string, unknown>)?.detail || ''),
          recommendedFix: String(r.recommendedFix || (r.meta as Record<string, unknown>)?.recommendedFix || ''),
          monthlyWasteInr: Number(r.monthlyWasteInr ?? (r.meta as Record<string, unknown>)?.monthlyWasteInr ?? 0) || 0,
        },
      };
    });
    void importItems(normalized);
    toast.success(`Imported ${normalized.length} IaC drift record(s).`);
  };

  return (
    <ModuleShell
      moduleId="iac-drift-cost"
      exportData={savedItems}
      getCsvRows={() => csvRows}
      onImportCsv={(rows) => handleImportArray(rows)}
      onImportData={(inc) => {
        if (Array.isArray(inc)) handleImportArray(inc);
      }}
      actions={
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={handleExportMarkdown}>
            <Download className="h-3.5 w-3.5" />
            Markdown
          </Button>
          <Button size="sm" onClick={() => void handleSaveFindings()} disabled={saving || analysis.findings.length === 0}>
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : `Save Findings (${analysis.findings.length})`}
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Parsed (IaC / Live)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {analysis.declaredCount} / {analysis.liveCount}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5 truncate">
            Pricing: {pricingSource === 'admin' ? 'Admin Reference Table' : 'Built-in Default'}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Drift &amp; Waste Findings</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {analysis.findings.length}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {analysis.driftedCount} drift · {analysis.shadowCount} shadow · {analysis.wasteCount} waste
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Est. Monthly Savings</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatINR(analysis.totalMonthlyWasteInr)}/mo
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5 font-mono">
            ${analysis.totalMonthlyWasteUsd.toFixed(2)}/mo · {formatINR(analysis.totalAnnualWasteInr)}/yr
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Saved Open Findings</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {savedItems.filter((i) => i.status === 'drifted').length} / {savedItems.length}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5 font-mono">
            ${openSavedWasteUsd.toFixed(2)}/mo tracked
          </div>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={activeTab === 'analyzer' ? 'default' : 'secondary'}
            onClick={() => setActiveTab('analyzer')}
          >
            In-Browser Analyzer
          </Button>
          <Button
            size="sm"
            variant={activeTab === 'saved' ? 'default' : 'secondary'}
            onClick={() => setActiveTab('saved')}
          >
            Saved Backlog ({savedItems.length})
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">Environment:</span>
          <Select
            aria-label="Target environment"
            value={environment}
            onChange={(e) => setEnvironment(e.target.value)}
            className="h-8 w-32 text-xs"
          >
            <option value="production">production</option>
            <option value="staging">staging</option>
            <option value="sandbox">sandbox</option>
          </Select>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setIacText(SAMPLE_PRESETS.azure.iac);
              setLiveText(SAMPLE_PRESETS.azure.live);
            }}
          >
            Azure Sample
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setIacText(SAMPLE_PRESETS.aws.iac);
              setLiveText(SAMPLE_PRESETS.aws.live);
            }}
          >
            AWS State Sample
          </Button>
        </div>
      </div>

      {activeTab === 'analyzer' ? (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Label htmlFor="iac-def" className="mb-0">
                    Declared IaC (Terraform State/Plan JSON, HCL, or Bicep)
                  </Label>
                  <div className="text-[11px] text-muted-foreground">
                    Detected: <span className="font-mono text-foreground">{analysis.detectedIacFormat}</span> · parsed locally
                  </div>
                </div>
                <label className="inline-flex items-center gap-1.5 cursor-pointer rounded-md border border-border bg-secondary px-2.5 py-1.5 text-xs font-medium hover:bg-secondary/80">
                  <FileUp className="h-3.5 w-3.5" />
                  Load File
                  <input
                    type="file"
                    accept=".tf,.tfstate,.json,.bicep,.txt"
                    className="hidden"
                    onChange={(e) => handleFileUpload(e, 'iac')}
                  />
                </label>
              </div>
              <Textarea
                id="iac-def"
                rows={10}
                className="font-mono text-xs"
                value={iacText}
                onChange={(e) => setIacText(e.target.value)}
              />
            </Card>

            <Card className="p-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Label htmlFor="iac-live" className="mb-0">
                    Live Cloud Export (Azure Resource Graph / AWS EC2-EBS-ELB JSON)
                  </Label>
                  <div className="text-[11px] text-muted-foreground">
                    Detected: <span className="font-mono text-foreground">{analysis.detectedLiveFormat}</span> · stays on device
                  </div>
                </div>
                <label className="inline-flex items-center gap-1.5 cursor-pointer rounded-md border border-border bg-secondary px-2.5 py-1.5 text-xs font-medium hover:bg-secondary/80">
                  <FileUp className="h-3.5 w-3.5" />
                  Load File
                  <input
                    type="file"
                    accept=".json,.txt"
                    className="hidden"
                    onChange={(e) => handleFileUpload(e, 'live')}
                  />
                </label>
              </div>
              <Textarea
                id="iac-live"
                rows={10}
                className="font-mono text-xs"
                value={liveText}
                onChange={(e) => setLiveText(e.target.value)}
              />
            </Card>
          </div>

          {analysis.findings.length === 0 ? (
            <EmptyState
              title="Zero drift or billing waste detected"
              description="Declared IaC resources align cleanly with the live cloud inventory."
            />
          ) : (
            <Card className="overflow-hidden">
              <div className="border-b border-border px-5 py-3.5 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">
                  Drift &amp; FinOps Waste Findings ({analysis.findings.length})
                </h2>
                <span className="text-xs text-muted-foreground">
                  Only normalized findings are saved when you click Save Findings
                </span>
              </div>
              <div className="divide-y divide-border">
                {analysis.findings.map((f: IacDriftFinding) => (
                  <div key={f.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <Badge tone={f.severity === 'Critical' ? 'danger' : f.severity === 'High' ? 'warn' : 'neutral'}>
                          {f.severity}
                        </Badge>
                        <span className="font-mono font-semibold text-foreground">{f.resourceAddress}</span>
                        <span className="text-muted-foreground">· {f.kind}</span>
                        <span className="text-muted-foreground uppercase">· {f.provider}</span>
                      </div>
                      <p className="text-xs text-foreground/90">{f.detail}</p>
                      <p className="text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">Suggested Fix:</span> {f.recommendedFix}
                      </p>
                    </div>
                    {f.monthlyWasteInr > 0 && (
                      <div className="text-right shrink-0">
                        <div className="font-mono text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                          {formatINR(f.monthlyWasteInr)}/mo
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          ${f.monthlyWasteUsd.toFixed(2)}/mo
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      ) : savedItems.length === 0 ? (
        <EmptyState
          title="No saved IaC drift backlog yet"
          description="Analyze your Terraform/Azure/AWS exports and save findings to track remediation over time."
          action={
            <Button size="sm" onClick={() => setActiveTab('analyzer')}>
              Open Analyzer
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Resource</th>
                  <th className="px-4 py-2.5 text-left font-medium">Finding &amp; Fix</th>
                  <th className="px-4 py-2.5 text-right font-medium">Est. Waste</th>
                  <th className="px-4 py-2.5 text-left font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {savedItems.map((item) => {
                  const rec = item.finopsRecommendations?.[0];
                  const detail = item.meta?.detail || rec?.detail || '';
                  const fix = item.meta?.recommendedFix || rec?.recommendedFix || '';
                  const wasteInr = item.meta?.monthlyWasteInr ?? rec?.monthlyWasteInr ?? Math.round(item.monthlyCostUsd * 84);
                  return (
                    <tr key={item.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3 align-top">
                        <div className="font-mono text-xs font-semibold text-foreground">{item.resourceAddress}</div>
                        <div className="text-[11px] text-muted-foreground uppercase mt-0.5">
                          {item.provider} · {item.environment}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top text-xs space-y-1 max-w-md">
                        <div className="font-medium text-foreground">
                          {item.meta?.kind || rec?.kind || 'Drift'} · {item.meta?.severity || rec?.severity || 'Medium'}
                        </div>
                        {detail && <div className="text-muted-foreground">{detail}</div>}
                        {fix && <div className="text-muted-foreground italic">{fix}</div>}
                      </td>
                      <td className="px-4 py-3 align-top text-right font-mono text-xs tabular-nums">
                        <div>{formatINR(wasteInr)}/mo</div>
                        <div className="text-[11px] text-muted-foreground">${Number(item.monthlyCostUsd || 0).toFixed(2)}</div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <StatusText
                          tone={
                            item.status === 'remediated' || item.status === 'in_sync'
                              ? 'ok'
                              : item.status === 'ignored'
                                ? 'neutral'
                                : 'warn'
                          }
                        >
                          {item.status}
                        </StatusText>
                      </td>
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {item.status !== 'remediated' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              title="Mark remediated"
                              onClick={() => void updateItem(item.id, { status: 'remediated', drifted: false })}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            </Button>
                          )}
                          {item.status !== 'ignored' && item.status !== 'remediated' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              title="Ignore finding"
                              onClick={() => void updateItem(item.id, { status: 'ignored', drifted: false })}
                            >
                              <ShieldAlert className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete ${item.resourceAddress}`}
                            onClick={() => void deleteItem(item.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </ModuleShell>
  );
};
