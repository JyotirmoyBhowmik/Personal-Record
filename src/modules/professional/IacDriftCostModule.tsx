import React, { useMemo, useState } from 'react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Label, StatusText, Textarea } from '../../components/ui/primitives';
import { formatINR } from '../../lib/utils';

interface InfraResource {
  id: string;
  type: string;
  sku?: string;
  attached?: boolean;
  publicIp?: boolean;
  monthlyCostInr?: number;
  tags?: Record<string, string>;
}

const SAMPLE_IAC = `resource "azurerm_linux_virtual_machine" "app_vm_01" {
  sku = "Standard_D2s_v5"
  public_ip = false
  monthly_cost_inr = 6800
}
resource "azurerm_managed_disk" "data_disk_01" {
  sku = "Premium_LRS"
  attached = true
  monthly_cost_inr = 2100
}
resource "azurerm_firewall" "hub_fw" {
  sku = "AZFW_VNet_Standard"
  monthly_cost_inr = 78000
}`;

const SAMPLE_LIVE = JSON.stringify(
  [
    { id: 'app_vm_01', type: 'azurerm_linux_virtual_machine', sku: 'Standard_D8s_v5', attached: true, publicIp: true, monthlyCostInr: 27_200 },
    { id: 'data_disk_01', type: 'azurerm_managed_disk', sku: 'Premium_LRS', attached: true, monthlyCostInr: 2_100 },
    { id: 'orphan_disk_99', type: 'azurerm_managed_disk', sku: 'Premium_LRS', attached: false, monthlyCostInr: 4_800 },
    { id: 'unused_pip_04', type: 'azurerm_public_ip', sku: 'Standard', attached: false, publicIp: true, monthlyCostInr: 350 },
    { id: 'hub_fw', type: 'azurerm_firewall', sku: 'AZFW_VNet_Standard', monthlyCostInr: 78_000 },
  ],
  null,
  2,
);

function parseIacBlocks(text: string): InfraResource[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : parsed.resources || [];
    } catch {
      return [];
    }
  }
  // Parse Terraform HCL resource blocks or Bicep resource statements
  const resources: InfraResource[] = [];
  const tfRe = /resource\s+"([^"]+)"\s+"([^"]+)"\s*\{([\s\S]*?)\}/g;
  let m: RegExpExecArray | null;
  while ((m = tfRe.exec(trimmed)) !== null) {
    const [, type, id, body] = m;
    const sku = body.match(/(?:sku|instance_type|vm_size)\s*=\s*"([^"]+)"/i)?.[1];
    const attached = !/attached\s*=\s*false/i.test(body);
    const publicIp = /public_ip\s*=\s*true/i.test(body);
    const cost = Number(body.match(/monthly_cost_inr\s*=\s*([0-9.]+)/i)?.[1] || 0);
    resources.push({ id, type, sku, attached, publicIp, monthlyCostInr: cost });
  }
  const bicepRe = /resource\s+(\w+)\s+'([^']+)'\s*=\s*\{([\s\S]*?)\}/g;
  while ((m = bicepRe.exec(trimmed)) !== null) {
    const [, id, type, body] = m;
    const sku = body.match(/name:\s*'([^']+)'/i)?.[1];
    resources.push({ id, type, sku, attached: true, publicIp: false, monthlyCostInr: 0 });
  }
  return resources;
}

export const IacDriftCostModule: React.FC = () => {
  const [iacText, setIacText] = useState(SAMPLE_IAC);
  const [liveText, setLiveText] = useState(SAMPLE_LIVE);

  const analysis = useMemo(() => {
    const declared = parseIacBlocks(iacText);
    let live: InfraResource[] = [];
    try {
      const parsed = JSON.parse(liveText);
      live = Array.isArray(parsed) ? parsed : parsed.resources || [];
    } catch {
      live = [];
    }

    const declaredMap = new Map(declared.map((r) => [r.id, r]));
    const liveMap = new Map(live.map((r) => [r.id, r]));

    const findings: {
      resource: string;
      kind: 'Configuration Drift' | 'Unmanaged Shadow Resource' | 'Missing In Live' | 'Cost Waste';
      severity: 'Critical' | 'High' | 'Medium';
      detail: string;
      monthlyWasteInr: number;
    }[] = [];

    for (const l of live) {
      const d = declaredMap.get(l.id);
      if (!d) {
        findings.push({
          resource: `${l.type}.${l.id}`,
          kind: 'Unmanaged Shadow Resource',
          severity: 'High',
          detail: 'Exists in live cloud state but is missing from Terraform/Bicep definitions (ClickOps drift).',
          monthlyWasteInr: l.attached === false ? l.monthlyCostInr || 0 : 0,
        });
      } else {
        if (d.sku && l.sku && d.sku !== l.sku) {
          const delta = Math.max(0, (l.monthlyCostInr || 0) - (d.monthlyCostInr || 0));
          findings.push({
            resource: `${l.type}.${l.id}`,
            kind: 'Configuration Drift',
            severity: 'High',
            detail: `SKU drifted from declared "${d.sku}" to live "${l.sku}".`,
            monthlyWasteInr: delta,
          });
        }
        if (d.publicIp === false && l.publicIp === true) {
          findings.push({
            resource: `${l.type}.${l.id}`,
            kind: 'Configuration Drift',
            severity: 'Critical',
            detail: 'Public IP attached in live environment although IaC enforces public_ip = false.',
            monthlyWasteInr: 350,
          });
        }
      }

      if (l.attached === false) {
        findings.push({
          resource: `${l.type}.${l.id}`,
          kind: 'Cost Waste',
          severity: 'Medium',
          detail: 'Unattached / orphaned cloud resource still accruing monthly billing.',
          monthlyWasteInr: l.monthlyCostInr || 0,
        });
      }
    }

    for (const d of declared) {
      if (!liveMap.has(d.id)) {
        findings.push({
          resource: `${d.type}.${d.id}`,
          kind: 'Missing In Live',
          severity: 'Medium',
          detail: 'Defined in IaC repository but absent from uploaded live state.',
          monthlyWasteInr: 0,
        });
      }
    }

    const potentialSavingsInr = findings.reduce((s, f) => s + f.monthlyWasteInr, 0);
    return { declaredCount: declared.length, liveCount: live.length, findings, potentialSavingsInr };
  }, [iacText, liveText]);

  return (
    <ModuleShell moduleId="iac-drift-cost" exportData={analysis}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">IaC Declared Resources</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{analysis.declaredCount}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Live State Resources</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{analysis.liveCount}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Drift &amp; Waste Findings</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{analysis.findings.length}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Est. Monthly Savings</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatINR(analysis.potentialSavingsInr)}/mo
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5 space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="iac-def" className="mb-0">Terraform HCL / Bicep / Desired JSON</Label>
            <Button variant="ghost" size="sm" onClick={() => setIacText(SAMPLE_IAC)}>
              Reset Sample
            </Button>
          </div>
          <Textarea id="iac-def" rows={9} className="font-mono text-xs" value={iacText} onChange={(e) => setIacText(e.target.value)} />
        </Card>
        <Card className="p-5 space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="iac-live" className="mb-0">Live Cloud State Export (JSON)</Label>
            <Button variant="ghost" size="sm" onClick={() => setLiveText(SAMPLE_LIVE)}>
              Reset Sample
            </Button>
          </div>
          <Textarea id="iac-live" rows={9} className="font-mono text-xs" value={liveText} onChange={(e) => setLiveText(e.target.value)} />
        </Card>
      </div>

      {analysis.findings.length === 0 ? (
        <EmptyState title="Zero drift detected" description="Declared infrastructure matches the live cloud state with no orphaned billing waste." />
      ) : (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold text-foreground">Drift &amp; Cost Guard Findings</h2>
          </div>
          <div className="divide-y divide-border">
            {analysis.findings.map((f, i) => (
              <div key={i} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-foreground">{f.resource}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-muted-foreground">{f.kind}</span>
                    <span aria-hidden="true">·</span>
                    <StatusText tone={f.severity === 'Critical' ? 'danger' : 'warn'}>{f.severity}</StatusText>
                  </div>
                  <p className="text-xs text-muted-foreground">{f.detail}</p>
                </div>
                {f.monthlyWasteInr > 0 && (
                  <div className="font-mono text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-400 shrink-0">
                    Waste: {formatINR(f.monthlyWasteInr)}/mo
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}
    </ModuleShell>
  );
};
