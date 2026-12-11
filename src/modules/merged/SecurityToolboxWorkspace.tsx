import React, { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Calculator } from 'lucide-react';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { Card, Input, Label } from '../../components/ui/primitives';
import { PhishingCheckerModule } from '../professional/PhishingCheckerModule';
import { SecretsScannerModule } from '../professional/SecretsScannerModule';

type SecurityToolboxTab = 'phishing' | 'secrets' | 'utilities';

function resolveToolboxTab(search: string): SecurityToolboxTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'secrets') return 'secrets';
  if (tab === 'utilities') return 'utilities';
  return 'phishing';
}

function decodeJwtPart(segment: string): string {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), '='));
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return 'Invalid base64url JSON segment';
  }
}

const SecurityUtilitiesPanel: React.FC = () => {
  const [jwtInput, setJwtInput] = useState('');
  const [cidrInput, setCidrInput] = useState('192.168.10.0/24');

  const decodedJwt = useMemo(() => {
    const parts = jwtInput.trim().split('.');
    if (parts.length < 2) return null;
    return {
      header: decodeJwtPart(parts[0]),
      payload: decodeJwtPart(parts[1]),
    };
  }, [jwtInput]);

  const cidrInfo = useMemo(() => {
    const match = cidrInput.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);
    if (!match) return null;
    const octets = match.slice(1, 5).map(Number);
    const prefix = Number(match[5]);
    if (octets.some((o) => o < 0 || o > 255) || prefix < 0 || prefix > 32) return null;
    const ipInt =
      (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    const net = (ipInt & mask) >>> 0;
    const bcast = (net | (~mask >>> 0)) >>> 0;
    const toIp = (n: number) =>
      `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
    const total = Math.pow(2, 32 - prefix);
    const usable = prefix >= 31 ? total : Math.max(0, total - 2);
    return {
      network: toIp(net),
      broadcast: toIp(bcast),
      netmask: toIp(mask),
      usableHosts: usable,
      firstHost: prefix >= 31 ? toIp(net) : toIp(net + 1),
      lastHost: prefix >= 31 ? toIp(bcast) : toIp(bcast - 1),
    };
  }, [cidrInput]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <Card className="p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Calculator className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold text-foreground">IPv4 CIDR Calculator</h3>
        </div>
        <div>
          <Label htmlFor="cidr-calc">IPv4 CIDR</Label>
          <Input
            id="cidr-calc"
            value={cidrInput}
            onChange={(e) => setCidrInput(e.target.value)}
            placeholder="10.20.0.0/22"
          />
        </div>
        {cidrInfo ? (
          <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground pt-1">
            <div>Network: <strong className="text-foreground font-mono">{cidrInfo.network}</strong></div>
            <div>Broadcast: <strong className="text-foreground font-mono">{cidrInfo.broadcast}</strong></div>
            <div>Netmask: <strong className="text-foreground font-mono">{cidrInfo.netmask}</strong></div>
            <div>Usable Hosts: <strong className="text-foreground font-mono">{cidrInfo.usableHosts}</strong></div>
            <div className="col-span-2">
              Range: <strong className="text-foreground font-mono">{cidrInfo.firstHost} – {cidrInfo.lastHost}</strong>
            </div>
          </div>
        ) : (
          <p className="text-xs text-destructive">Enter a valid IPv4 CIDR block (e.g. 10.0.0.0/24).</p>
        )}
      </Card>

      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-semibold text-foreground">Client-Side JWT Claims Inspector</h3>
        <p className="text-xs text-muted-foreground">
          Decodes JWT header and claims locally in memory without sending tokens to external services.
        </p>
        <Input
          value={jwtInput}
          onChange={(e) => setJwtInput(e.target.value)}
          placeholder="Paste header.payload.signature..."
          className="font-mono text-xs"
        />
        {decodedJwt && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <pre className="rounded bg-muted p-2 text-[11px] font-mono overflow-auto max-h-40">
              {decodedJwt.header}
            </pre>
            <pre className="rounded bg-muted p-2 text-[11px] font-mono overflow-auto max-h-40">
              {decodedJwt.payload}
            </pre>
          </div>
        )}
      </Card>
    </div>
  );
};

export const SecurityToolboxWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveToolboxTab(location.search);

  return (
    <ModuleShell moduleId="security-toolbox">
      <EmbeddedModuleProvider>
        {activeTab === 'phishing' && <PhishingCheckerModule />}
        {activeTab === 'secrets' && <SecretsScannerModule />}
        {activeTab === 'utilities' && <SecurityUtilitiesPanel />}
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default SecurityToolboxWorkspace;
