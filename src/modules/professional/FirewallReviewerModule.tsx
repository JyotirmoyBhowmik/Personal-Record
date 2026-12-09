import React, { useMemo, useRef, useState } from 'react';
import { FileUp, Play, ShieldAlert } from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Label, Select, StatusText, Textarea } from '../../components/ui/primitives';
import { auditFirewallConfig, type FirewallFormat } from '../../lib/engines/firewallParser';

const SAMPLES: Record<string, string> = {
  'Azure NSG': JSON.stringify(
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
            },
          },
        ],
      },
    },
    null,
    2,
  ),
  'Palo Alto CSV': `Name,Source,Destination,Service,Action,Hit Count,Disabled
Allow-HTTPS-Web,any,10.10.20.15,443,allow,48210,no
Allow-Any-Legacy,0.0.0.0/0,any,any,allow,12,no
Block-Bad-Subnets,198.51.100.0/24,10.10.20.15,443,deny,0,no
Old-Vendor-VPN,203.0.113.5,10.10.5.5,22,allow,0,yes`,
  'Fortinet CLI': `config firewall policy
  edit 1
    set name "Allow-Internet-RDP"
    set srcaddr "all"
    set dstaddr "10.50.2.10"
    set action accept
    set service "RDP"
  next
  edit 2
    set name "Legacy-Telnet"
    set srcaddr "10.50.0.0/16"
    set dstaddr "10.50.9.4"
    set action accept
    set service "TELNET"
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
  'AWS SG': JSON.stringify(
    {
      SecurityGroups: [
        {
          GroupId: 'sg-0a1b2c3d',
          GroupName: 'prod-db-sg',
          IpPermissions: [
            { IpProtocol: 'tcp', FromPort: 5432, ToPort: 5432, IpRanges: [{ CidrIp: '0.0.0.0/0' }] },
            { IpProtocol: 'tcp', FromPort: 443, ToPort: 443, IpRanges: [{ CidrIp: '10.0.0.0/8' }] },
          ],
        },
      ],
    },
    null,
    2,
  ),
};

export const FirewallReviewerModule: React.FC = () => {
  const [rawConfig, setRawConfig] = useState(SAMPLES['Azure NSG']);
  const [format, setFormat] = useState<FirewallFormat>('auto');
  const fileRef = useRef<HTMLInputElement>(null);

  const audit = useMemo(() => auditFirewallConfig(rawConfig, format), [rawConfig, format]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setRawConfig(await f.text());
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <ModuleShell
      moduleId="firewall-reviewer"
      exportData={audit}
    >
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Rules Parsed</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{audit.summary.totalRules}</div>
          <div className="text-[11px] text-muted-foreground">{audit.detectedFormat}</div>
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

      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {Object.keys(SAMPLES).map((k) => (
              <Button key={k} variant="outline" size="sm" onClick={() => { setFormat('auto'); setRawConfig(SAMPLES[k]); }}>
                Load {k}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Select
              aria-label="Firewall export format"
              value={format}
              onChange={(e) => setFormat(e.target.value as FirewallFormat)}
              className="h-9 w-44 text-xs"
            >
              <option value="auto">Auto-detect format</option>
              <option value="paloalto-csv">Palo Alto CSV</option>
              <option value="paloalto-xml">Palo Alto XML</option>
              <option value="fortinet">Fortinet FortiGate CLI</option>
              <option value="azure-nsg">Azure NSG JSON</option>
              <option value="aws-sg">AWS Security Group JSON</option>
            </Select>
            <input ref={fileRef} type="file" accept=".json,.csv,.xml,.conf,.txt" onChange={(e) => void handleUpload(e)} className="hidden" />
            <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
              <FileUp className="h-3.5 w-3.5" />
              Upload Export
            </Button>
          </div>
        </div>

        <div>
          <Label htmlFor="fw-input">Firewall Policy Export (Parsed 100% locally in your browser)</Label>
          <Textarea
            id="fw-input"
            rows={8}
            className="font-mono text-xs"
            value={rawConfig}
            onChange={(e) => setRawConfig(e.target.value)}
            placeholder="Paste Palo Alto CSV/XML, FortiGate CLI, Azure NSG JSON, or AWS Security Group JSON..."
          />
        </div>
      </Card>

      {audit.findings.length === 0 ? (
        <EmptyState
          title={audit.rules.length > 0 ? 'No policy issues flagged' : 'No firewall rules parsed yet'}
          description={
            audit.rules.length > 0
              ? 'All parsed rules passed permissive, shadowing, and hygiene checks.'
              : 'Upload or paste a firewall rule export above to run an instant audit.'
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3.5 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">Audit Findings ({audit.findings.length})</h2>
          </div>
          <div className="divide-y divide-border">
            {audit.findings.map((f, idx) => {
              const tone =
                f.severity === 'Critical'
                  ? 'danger'
                  : f.severity === 'High' || f.severity === 'Medium'
                    ? 'warn'
                    : 'neutral';
              return (
                <div key={idx} className="p-4 space-y-1.5">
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
                    <strong>Remediation:</strong> {f.remediation}
                  </p>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {audit.rules.length > 0 && (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3.5 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Normalized Rule Table</h2>
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Play className="h-3 w-3" />
              Client-side engine
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                  <th className="px-4 py-2 text-left font-medium">#</th>
                  <th className="px-4 py-2 text-left font-medium">Name</th>
                  <th className="px-4 py-2 text-left font-medium">Action</th>
                  <th className="px-4 py-2 text-left font-medium">Source</th>
                  <th className="px-4 py-2 text-left font-medium">Destination</th>
                  <th className="px-4 py-2 text-left font-medium">Port / Service</th>
                  <th className="px-4 py-2 text-left font-medium">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono">
                {audit.rules.map((r) => (
                  <tr key={r.index} className="hover:bg-muted/30">
                    <td className="px-4 py-2 tabular-nums">{r.index}</td>
                    <td className="px-4 py-2 font-sans font-medium text-foreground">{r.name}</td>
                    <td className="px-4 py-2 uppercase">{r.action}</td>
                    <td className="px-4 py-2">{r.source}</td>
                    <td className="px-4 py-2">{r.destination}</td>
                    <td className="px-4 py-2">{r.port}</td>
                    <td className="px-4 py-2 font-sans">
                      <StatusText tone={r.enabled ? 'ok' : 'neutral'}>{r.enabled ? 'Enabled' : 'Disabled'}</StatusText>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </ModuleShell>
  );
};
