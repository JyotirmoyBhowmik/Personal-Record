import React, { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Calculator,
  Clock,
  FileKey2,
  Hash,
  KeyRound,
  Layers,
  Lock,
  Regex,
} from 'lucide-react';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Card, Input, Label, Textarea } from '../../components/ui/primitives';
import { PhishingCheckerModule } from '../professional/PhishingCheckerModule';
import { SecretsScannerModule } from '../professional/SecretsScannerModule';
import {
  allocateVlsm,
  calculateCidr,
  checkSubnetOverlaps,
  computeSha256Hex,
  decodeBase64,
  decodeHex,
  decodeJwtToken,
  decodePemInput,
  decodeUrl,
  encodeBase64,
  encodeHex,
  encodeUrl,
  evaluatePasswordStrength,
  explainCronExpression,
  testRegexPattern,
  type DecodedPemInfo,
} from './securityToolboxEngine';

type SecurityToolboxTab = 'phishing' | 'secrets' | 'utilities';
type UtilityToolId =
  | 'cidr-vlsm'
  | 'overlap'
  | 'jwt'
  | 'hash-encode'
  | 'pem-cert'
  | 'regex'
  | 'cron'
  | 'password';

function resolveToolboxTab(search: string): SecurityToolboxTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'secrets') return 'secrets';
  if (tab === 'utilities') return 'utilities';
  return 'phishing';
}

const TOOL_ITEMS: Array<{ id: UtilityToolId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'cidr-vlsm', label: 'CIDR & VLSM', icon: Calculator },
  { id: 'overlap', label: 'Subnet Overlap', icon: Layers },
  { id: 'jwt', label: 'JWT Decoder', icon: KeyRound },
  { id: 'hash-encode', label: 'Hash & Encode', icon: Hash },
  { id: 'pem-cert', label: 'PEM / CSR / Cert', icon: FileKey2 },
  { id: 'regex', label: 'Regex Tester', icon: Regex },
  { id: 'cron', label: 'Cron Explainer', icon: Clock },
  { id: 'password', label: 'Password Strength', icon: Lock },
];

const SecurityUtilitiesPanel: React.FC = () => {
  const [activeTool, setActiveTool] = useState<UtilityToolId>('cidr-vlsm');

  // 1. CIDR & VLSM
  const [cidrInput, setCidrInput] = useState('10.20.0.0/22');
  const [vlsmSpec, setVlsmSpec] = useState('LAN:120\nServers:60\nMgmt:14\nDMZ:6');

  // 2. Subnet Overlap
  const [overlapInput, setOverlapInput] = useState('10.0.0.0/16\n10.0.10.0/24\n192.168.1.0/24\n10.0.10.128/25');

  // 3. JWT Decoder
  const [jwtInput, setJwtInput] = useState('');

  // 4. Hash & Encoding
  const [encodeInput, setEncodeInput] = useState('Personal-Record');
  const [sha256Out, setSha256Out] = useState('');

  // 5. PEM / CSR / Cert
  const [pemInput, setPemInput] = useState('');
  const [pemResult, setPemResult] = useState<DecodedPemInfo | null>(null);

  // 6. Regex Tester
  const [regexPattern, setRegexPattern] = useState('\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b');
  const [regexFlags, setRegexFlags] = useState('g');
  const [regexSample, setRegexSample] = useState('Gateway 10.0.0.1 routed packet to 198.51.100.42 via 172.16.4.10');

  // 7. Cron Explainer
  const [cronInput, setCronInput] = useState('*/15 9-17 * * 1-5');

  // 8. Password Strength
  const [passwordInput, setPasswordInput] = useState('');

  useEffect(() => {
    let active = true;
    void computeSha256Hex(encodeInput).then((hex) => {
      if (active) setSha256Out(hex);
    });
    return () => {
      active = false;
    };
  }, [encodeInput]);

  useEffect(() => {
    if (!pemInput.trim()) {
      setPemResult(null);
      return;
    }
    let active = true;
    void decodePemInput(pemInput).then((info) => {
      if (active) setPemResult(info);
    });
    return () => {
      active = false;
    };
  }, [pemInput]);

  const cidrInfo = useMemo(() => calculateCidr(cidrInput), [cidrInput]);
  const vlsmResult = useMemo(() => {
    const reqs = vlsmSpec
      .split(/\r?\n/)
      .map((line) => {
        const [name, hostsStr] = line.split(/[:=,]/);
        return { name: (name || '').trim(), hosts: Number((hostsStr || '').trim()) };
      })
      .filter((r) => r.name && Number.isFinite(r.hosts) && r.hosts > 0);
    return allocateVlsm(cidrInput, reqs);
  }, [cidrInput, vlsmSpec]);

  const overlapResult = useMemo(() => checkSubnetOverlaps(overlapInput), [overlapInput]);
  const jwtResult = useMemo(() => (jwtInput.trim() ? decodeJwtToken(jwtInput) : null), [jwtInput]);
  const regexResult = useMemo(
    () => testRegexPattern(regexPattern, regexFlags, regexSample),
    [regexPattern, regexFlags, regexSample],
  );
  const cronResult = useMemo(() => explainCronExpression(cronInput), [cronInput]);
  const passwordResult = useMemo(() => evaluatePasswordStrength(passwordInput), [passwordInput]);

  const safeDecode = (fn: (s: string) => string, val: string) => {
    try {
      return fn(val);
    } catch {
      return '— (not valid encoded input)';
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-3 flex flex-wrap items-center justify-between gap-2 border-primary/20 bg-primary/[0.02]">
        <div className="flex flex-wrap gap-1.5">
          {TOOL_ITEMS.map((t) => {
            const Icon = t.icon;
            const selected = activeTool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTool(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors border ${
                  selected
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-background text-foreground border-border hover:bg-muted'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
        <Badge tone="ok">100% Browser-Only · Zero Server Calls</Badge>
      </Card>

      {activeTool === 'cidr-vlsm' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-4 space-y-3">
            <h3 className="text-sm font-semibold text-foreground">IPv4 CIDR Calculator</h3>
            <div>
              <Label htmlFor="tb-cidr">Base IPv4 CIDR</Label>
              <Input id="tb-cidr" value={cidrInput} onChange={(e) => setCidrInput(e.target.value)} />
            </div>
            {cidrInfo ? (
              <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                <div>Network: <strong className="text-foreground font-mono">{cidrInfo.network}</strong></div>
                <div>Broadcast: <strong className="text-foreground font-mono">{cidrInfo.broadcast}</strong></div>
                <div>Netmask: <strong className="text-foreground font-mono">{cidrInfo.netmask}</strong></div>
                <div>Wildcard: <strong className="text-foreground font-mono">{cidrInfo.wildcardMask}</strong></div>
                <div>Usable Hosts: <strong className="text-foreground font-mono">{cidrInfo.usableHosts.toLocaleString()}</strong></div>
                <div>Total IPs: <strong className="text-foreground font-mono">{cidrInfo.totalAddresses.toLocaleString()}</strong></div>
                <div className="col-span-2">
                  Usable Range: <strong className="text-foreground font-mono">{cidrInfo.firstHost} – {cidrInfo.lastHost}</strong>
                </div>
              </div>
            ) : (
              <p className="text-xs text-rose-600">Enter a valid IPv4 CIDR (e.g. 10.20.0.0/22).</p>
            )}
          </Card>

          <Card className="p-4 space-y-3">
            <h3 className="text-sm font-semibold text-foreground">VLSM Subnet Allocator</h3>
            <div>
              <Label htmlFor="tb-vlsm">Requirements (one per line: Name:Hosts)</Label>
              <Textarea
                id="tb-vlsm"
                rows={4}
                value={vlsmSpec}
                onChange={(e) => setVlsmSpec(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
            {vlsmResult.error && <p className="text-xs text-rose-600">{vlsmResult.error}</p>}
            {vlsmResult.allocations.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-1 pr-2">Name</th>
                      <th className="py-1 pr-2">Need</th>
                      <th className="py-1 pr-2">CIDR</th>
                      <th className="py-1">Usable Range</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vlsmResult.allocations.map((a) => (
                      <tr key={a.allocatedCidr} className="border-b border-border/50 last:border-0">
                        <td className="py-1 pr-2 font-medium">{a.name}</td>
                        <td className="py-1 pr-2 font-mono">{a.requestedHosts}</td>
                        <td className="py-1 pr-2 font-mono text-primary">{a.allocatedCidr}</td>
                        <td className="py-1 font-mono text-[11px]">{a.firstHost}–{a.lastHost}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {activeTool === 'overlap' && (
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Subnet Overlap Checker</h3>
          <Textarea
            rows={5}
            value={overlapInput}
            onChange={(e) => setOverlapInput(e.target.value)}
            placeholder="One CIDR per line (e.g. 10.0.0.0/16)"
            className="font-mono text-xs"
          />
          {overlapResult.invalid.length > 0 && (
            <p className="text-xs text-rose-600">Invalid CIDRs: {overlapResult.invalid.join(', ')}</p>
          )}
          {overlapResult.overlaps.length === 0 ? (
            <Badge tone="ok">No subnet overlaps detected across {overlapResult.parsed.length} CIDRs.</Badge>
          ) : (
            <div className="space-y-1.5">
              {overlapResult.overlaps.map((o, idx) => (
                <div key={idx} className="rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-1.5 text-xs font-mono">
                  {o.cidrA} <strong className="text-rose-600">{o.relationship.toUpperCase()}</strong> {o.cidrB}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {activeTool === 'jwt' && (
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">JWT Decoder (Local Only — No Keys Stored)</h3>
          <Textarea
            rows={3}
            value={jwtInput}
            onChange={(e) => setJwtInput(e.target.value)}
            placeholder="Paste header.payload.signature..."
            className="font-mono text-xs"
          />
          {jwtResult && (
            jwtResult.error ? (
              <p className="text-xs text-rose-600">{jwtResult.error}</p>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2 text-xs">
                  <Badge tone="neutral">alg: {jwtResult.algorithm}</Badge>
                  <Badge tone={jwtResult.isExpired ? 'danger' : 'ok'}>
                    {jwtResult.isExpired === null ? 'No exp' : jwtResult.isExpired ? 'Expired' : 'Active'}
                  </Badge>
                  {jwtResult.expiresAtIso && <Badge tone="neutral">exp: {jwtResult.expiresAtIso}</Badge>}
                </div>
                {jwtResult.warnings.length > 0 && (
                  <ul className="list-disc pl-4 text-xs text-amber-700 dark:text-amber-400">
                    {jwtResult.warnings.map((w, idx) => <li key={idx}>{w}</li>)}
                  </ul>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <pre className="rounded bg-muted p-3 text-[11px] font-mono overflow-auto max-h-56">
                    {JSON.stringify(jwtResult.header, null, 2)}
                  </pre>
                  <pre className="rounded bg-muted p-3 text-[11px] font-mono overflow-auto max-h-56">
                    {JSON.stringify(jwtResult.payload, null, 2)}
                  </pre>
                </div>
              </div>
            )
          )}
        </Card>
      )}

      {activeTool === 'hash-encode' && (
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Hash &amp; Encoding Tools (Base64, Hex, URL, SHA-256)</h3>
          <Textarea
            rows={3}
            value={encodeInput}
            onChange={(e) => setEncodeInput(e.target.value)}
            className="font-mono text-xs"
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
            <div className="rounded-lg border border-border p-2.5 space-y-1">
              <div className="text-muted-foreground font-sans font-semibold">SHA-256 (WebCrypto)</div>
              <div className="break-all">{sha256Out}</div>
            </div>
            <div className="rounded-lg border border-border p-2.5 space-y-1">
              <div className="text-muted-foreground font-sans font-semibold">Base64 Encode / Decode</div>
              <div className="break-all">Enc: {encodeBase64(encodeInput)}</div>
              <div className="break-all text-muted-foreground">Dec: {safeDecode(decodeBase64, encodeInput)}</div>
            </div>
            <div className="rounded-lg border border-border p-2.5 space-y-1">
              <div className="text-muted-foreground font-sans font-semibold">Hex Encode / Decode</div>
              <div className="break-all">Enc: {encodeHex(encodeInput)}</div>
              <div className="break-all text-muted-foreground">Dec: {safeDecode(decodeHex, encodeInput)}</div>
            </div>
            <div className="rounded-lg border border-border p-2.5 space-y-1">
              <div className="text-muted-foreground font-sans font-semibold">URL Encode / Decode</div>
              <div className="break-all">Enc: {encodeUrl(encodeInput)}</div>
              <div className="break-all text-muted-foreground">Dec: {safeDecode(decodeUrl, encodeInput)}</div>
            </div>
          </div>
        </Card>
      )}

      {activeTool === 'pem-cert' && (
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">PEM, CSR &amp; X.509 Certificate Decoder (ASN.1 DER)</h3>
          <Textarea
            rows={6}
            value={pemInput}
            onChange={(e) => setPemInput(e.target.value)}
            placeholder="-----BEGIN CERTIFICATE-----&#10;...&#10;-----END CERTIFICATE-----"
            className="font-mono text-xs"
          />
          {pemResult && (
            pemResult.error ? (
              <p className="text-xs text-rose-600">{pemResult.error}</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                <div>Type: <strong className="font-mono">{pemResult.pemType}</strong></div>
                <div>DER Size: <strong className="font-mono">{pemResult.derSizeBytes} bytes</strong></div>
                <div className="md:col-span-2">Subject: <strong className="font-mono">{pemResult.subject || '—'}</strong></div>
                {pemResult.issuer && <div className="md:col-span-2">Issuer: <strong className="font-mono">{pemResult.issuer}</strong></div>}
                {pemResult.serialHex && <div className="md:col-span-2">Serial: <strong className="font-mono">{pemResult.serialHex}</strong></div>}
                {pemResult.notBefore && <div>Not Before: <strong className="font-mono">{pemResult.notBefore}</strong></div>}
                {pemResult.notAfter && (
                  <div>
                    Not After: <strong className="font-mono">{pemResult.notAfter}</strong>
                    {pemResult.daysRemaining !== null && ` (${pemResult.daysRemaining}d)`}
                  </div>
                )}
                <div>Public Key: <strong className="font-mono">{pemResult.publicKeyAlgorithm} {pemResult.publicKeyBits ? `(${pemResult.publicKeyBits} bits)` : ''}</strong></div>
                <div>Signature: <strong className="font-mono">{pemResult.signatureAlgorithm}</strong></div>
                {pemResult.sans.length > 0 && (
                  <div className="md:col-span-2">SANs: <strong className="font-mono">{pemResult.sans.join(', ')}</strong></div>
                )}
                <div className="md:col-span-2 break-all">
                  SHA-256 Fingerprint: <strong className="font-mono">{pemResult.sha256Fingerprint}</strong>
                </div>
              </div>
            )
          )}
        </Card>
      )}

      {activeTool === 'regex' && (
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Regex Tester</h3>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-3">
              <Label htmlFor="tb-re">Pattern</Label>
              <Input id="tb-re" value={regexPattern} onChange={(e) => setRegexPattern(e.target.value)} className="font-mono text-xs" />
            </div>
            <div>
              <Label htmlFor="tb-reflags">Flags</Label>
              <Input id="tb-reflags" value={regexFlags} onChange={(e) => setRegexFlags(e.target.value)} className="font-mono text-xs" />
            </div>
          </div>
          <Textarea rows={4} value={regexSample} onChange={(e) => setRegexSample(e.target.value)} className="font-mono text-xs" />
          {!regexResult.valid ? (
            <p className="text-xs text-rose-600">{regexResult.error}</p>
          ) : (
            <div className="space-y-1.5 text-xs">
              <Badge tone="neutral">{regexResult.matches.length} match(es)</Badge>
              <div className="flex flex-wrap gap-1.5">
                {regexResult.matches.map((m, idx) => (
                  <span key={idx} className="rounded bg-primary/10 text-primary px-2 py-0.5 font-mono">
                    @{m.index}: &quot;{m.match}&quot;
                    {m.groups.length > 0 ? ` [${m.groups.join(', ')}]` : ''}
                  </span>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      {activeTool === 'cron' && (
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Cron Expression Explainer (5-Field UTC)</h3>
          <Input value={cronInput} onChange={(e) => setCronInput(e.target.value)} className="font-mono text-xs" />
          {!cronResult.valid ? (
            <p className="text-xs text-rose-600">{cronResult.error}</p>
          ) : (
            <div className="space-y-2 text-xs">
              <p className="font-medium text-foreground">{cronResult.summary}</p>
              <div className="text-muted-foreground">Next 5 UTC Runs:</div>
              <ul className="font-mono space-y-0.5">
                {cronResult.nextRunsUtc.map((r) => <li key={r}>{r}</li>)}
              </ul>
            </div>
          )}
        </Card>
      )}

      {activeTool === 'password' && (
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Password Strength Checker (Local Memory Only)</h3>
          <Input
            type="password"
            value={passwordInput}
            onChange={(e) => setPasswordInput(e.target.value)}
            placeholder="Type a candidate password or passphrase to test locally..."
          />
          {passwordInput && (
            <div className="space-y-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={passwordResult.score >= 3 ? 'ok' : passwordResult.score === 2 ? 'warn' : 'danger'}>
                  {passwordResult.label} ({passwordResult.score}/4)
                </Badge>
                <span>Entropy: <strong className="font-mono">{passwordResult.entropyBits} bits</strong></span>
                <span>Est. Crack Time: <strong className="font-mono">{passwordResult.crackTimeEstimate}</strong></span>
              </div>
              {passwordResult.warnings.length > 0 && (
                <ul className="list-disc pl-4 text-muted-foreground space-y-0.5">
                  {passwordResult.warnings.map((w, idx) => <li key={idx}>{w}</li>)}
                </ul>
              )}
            </div>
          )}
        </Card>
      )}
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
