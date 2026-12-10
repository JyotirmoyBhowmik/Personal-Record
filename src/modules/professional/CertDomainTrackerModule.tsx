import React, { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  ChevronDown,
  ChevronUp,
  Plus,
  RefreshCw,
  ShieldCheck,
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
  StatusText,
} from '../../components/ui/primitives';
import { useDbModuleCollection, type DbCollectionItem } from '../../hooks/useDbModuleCollection';
import { useApp } from '../../context/AppContext';
import { daysUntil, formatDate, generateId } from '../../lib/utils';

interface DnsSnapshot {
  a: string[];
  aaaa: string[];
  mx: string[];
  ns: string[];
  txt: string[];
  spf: string | null;
  dmarc: string[];
  caa: string[];
}

interface CertHistoryPoint {
  checkedAt: string;
  daysRemaining: number | null;
  status: string;
  dnsChanged?: boolean;
}

interface MonitoredAsset extends DbCollectionItem {
  id: string;
  hostname: string;
  port: number;
  domainExpiry: string;
  sslExpiry: string;
  issuer: string;
  subjectCn: string;
  protocol: string;
  cipher: string;
  sans: string[];
  chain: Array<{ subject: string; issuer: string; validTo: string }>;
  registrar: string;
  dnsSummary: string;
  dnsSnapshot?: DnsSnapshot;
  lastDnsDiff?: { changed: boolean; added: string[]; removed: string[] } | null;
  history: CertHistoryPoint[];
  alertThresholdDays: number;
  status: 'healthy' | 'expiring_soon' | 'expired' | 'unreachable';
  lastChecked: string;
}

function mapRowToAsset(row: Record<string, unknown>): MonitoredAsset {
  const validToRaw = row.validTo ?? row.valid_to;
  const sslExpiry =
    typeof validToRaw === 'string' && validToRaw ? validToRaw.slice(0, 10) : String(row.sslExpiry || '');
  const dnsSnapshot = (row.dnsSnapshot as DnsSnapshot | undefined) || undefined;
  const dnsParts: string[] = [];
  if (dnsSnapshot?.a?.length) dnsParts.push(`A: ${dnsSnapshot.a.slice(0, 2).join(', ')}`);
  if (dnsSnapshot?.aaaa?.length) dnsParts.push(`AAAA: ${dnsSnapshot.aaaa.length}`);
  if (dnsSnapshot?.mx?.length) dnsParts.push(`MX: ${dnsSnapshot.mx.length}`);
  if (dnsSnapshot?.spf) dnsParts.push('SPF: OK');
  if (dnsSnapshot?.dmarc?.length) dnsParts.push('DMARC: OK');

  const lastCheckedRaw = row.lastCheckedAt ?? row.last_checked_at ?? row.lastChecked;
  return {
    id: String(row.id || generateId()),
    hostname: String(row.hostname || ''),
    port: Number(row.port) || 443,
    domainExpiry: String(row.domainExpiry || ''),
    sslExpiry,
    issuer: String(row.issuer || 'Not checked yet'),
    subjectCn: String(row.subjectCn || row.subject_cn || ''),
    protocol: String(row.protocol || ''),
    cipher: String(row.cipher || ''),
    sans: Array.isArray(row.sans) ? (row.sans as string[]) : [],
    chain: Array.isArray(row.chain)
      ? (row.chain as Array<{ subject: string; issuer: string; validTo: string }>)
      : [],
    registrar: String(row.registrar || ''),
    dnsSummary: String(row.dnsSummary || dnsParts.join(' · ') || 'Click Check Live'),
    dnsSnapshot,
    lastDnsDiff: (row.lastDnsDiff as MonitoredAsset['lastDnsDiff']) || null,
    history: Array.isArray(row.history) ? (row.history as CertHistoryPoint[]) : [],
    alertThresholdDays: Number(row.alertThresholdDays ?? row.alert_threshold_days ?? 30),
    status: (String(row.status || 'healthy') as MonitoredAsset['status']),
    lastChecked: typeof lastCheckedRaw === 'string' ? lastCheckedRaw.slice(0, 10) : '',
  };
}

function mapAssetToPayload(item: MonitoredAsset): Record<string, unknown> {
  const daysRem = item.sslExpiry ? daysUntil(item.sslExpiry) : null;
  const status: MonitoredAsset['status'] =
    daysRem === null
      ? item.status || 'healthy'
      : daysRem <= 0
        ? 'expired'
        : daysRem <= (item.alertThresholdDays || 30)
          ? 'expiring_soon'
          : 'healthy';

  return {
    id: item.id,
    hostname: item.hostname,
    port: item.port || 443,
    issuer: item.issuer || null,
    subjectCn: item.subjectCn || null,
    validTo: item.sslExpiry ? new Date(`${item.sslExpiry}T00:00:00Z`).toISOString() : null,
    daysRemaining: daysRem,
    protocol: item.protocol || null,
    cipher: item.cipher || null,
    caaPresent: Boolean(item.dnsSnapshot?.caa?.length),
    alertThresholdDays: item.alertThresholdDays || 30,
    lastCheckedAt: item.lastChecked ? new Date().toISOString() : null,
    status,
    meta: {
      domainExpiry: item.domainExpiry || null,
      registrar: item.registrar || null,
      sans: item.sans,
      chain: item.chain,
      dnsSummary: item.dnsSummary,
      dnsSnapshot: item.dnsSnapshot ?? null,
      lastDnsDiff: item.lastDnsDiff ?? null,
      history: item.history,
    },
  };
}

export const CertDomainTrackerModule: React.FC = () => {
  const { items: assets, createItem, updateItem, deleteItem, importItems } =
    useDbModuleCollection<MonitoredAsset>({
      moduleId: 'cert-domain-tracker',
      apiSlug: 'cert-domain-tracker',
      fromApiRow: mapRowToAsset,
      toApiPayload: mapAssetToPayload,
    });
  const { notificationPrefs } = useApp();

  const [hostInput, setHostInput] = useState('');
  const [domainExpiry, setDomainExpiry] = useState('2027-12-31');
  const [thresholdDays, setThresholdDays] = useState('30');
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = hostInput.trim().replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
    if (!cleaned) return;
    const [host, portStr] = cleaned.split(':');
    const port = portStr ? Math.max(1, Math.min(65535, Number(portStr) || 443)) : 443;

    await createItem({
      hostname: host,
      port,
      domainExpiry,
      sslExpiry: '',
      issuer: 'Pending live check',
      subjectCn: '',
      protocol: '',
      cipher: '',
      sans: [],
      chain: [],
      registrar: '',
      dnsSummary: 'Click Check Live',
      history: [],
      alertThresholdDays: Math.max(1, Number(thresholdDays) || 30),
      status: 'healthy',
      lastChecked: '',
    });
    setHostInput('');
    toast.success(`Added ${host}:${port} to tracker.`);
  };

  const checkLive = async (item: MonitoredAsset) => {
    setCheckingId(item.id);
    try {
      const res = await fetch('/api/check-cert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({
          hostname: item.hostname,
          port: item.port || 443,
          previousDns: item.dnsSnapshot,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || 'Certificate check rejected.');
        return;
      }

      const dns = json.dns as DnsSnapshot | undefined;
      const dnsParts: string[] = [];
      if (dns?.a?.length) dnsParts.push(`A: ${dns.a.slice(0, 2).join(', ')}`);
      if (dns?.aaaa?.length) dnsParts.push(`AAAA: ${dns.aaaa.length}`);
      if (dns?.mx?.length) dnsParts.push(`MX: ${dns.mx.length}`);
      if (dns?.spf) dnsParts.push('SPF: OK');
      if (dns?.dmarc?.length) dnsParts.push('DMARC: OK');
      if (json.rdap?.registrar) dnsParts.push(json.rdap.registrar);

      const sslExpiry = json.cert?.validTo
        ? new Date(json.cert.validTo).toISOString().slice(0, 10)
        : item.sslExpiry;
      const daysRem = json.cert?.daysRemaining ?? (sslExpiry ? daysUntil(sslExpiry) : null);
      const nextStatus: MonitoredAsset['status'] =
        daysRem === null
          ? 'unreachable'
          : daysRem <= 0
            ? 'expired'
            : daysRem <= (item.alertThresholdDays || 30)
              ? 'expiring_soon'
              : 'healthy';

      const nextHistory: CertHistoryPoint[] = [
        ...(item.history || []).slice(-19),
        {
          checkedAt: json.checkedAt || new Date().toISOString(),
          daysRemaining: daysRem,
          status: nextStatus,
          dnsChanged: Boolean(json.dnsChanges?.changed),
        },
      ];

      await updateItem(item.id, {
        domainExpiry: json.rdap?.expiresAt || item.domainExpiry,
        registrar: json.rdap?.registrar || item.registrar,
        sslExpiry,
        issuer: json.cert?.issuer || 'TLS Handshake Unavailable',
        subjectCn: json.cert?.subject || item.hostname,
        protocol: json.cert?.protocol || '',
        cipher: json.cert?.cipher || '',
        sans: Array.isArray(json.cert?.sans) ? json.cert.sans : [],
        chain: Array.isArray(json.cert?.chain) ? json.cert.chain : [],
        dnsSummary: dnsParts.join(' · ') || 'No DNS records returned',
        dnsSnapshot: dns,
        lastDnsDiff: json.dnsChanges || null,
        history: nextHistory,
        status: nextStatus,
        lastChecked: new Date().toISOString().slice(0, 10),
      });

      if (json.dnsChanges?.changed) {
        toast.warning(`DNS records changed for ${item.hostname}! Expand details to inspect diff.`);
      } else {
        toast.success(`Live TLS (${json.cert?.protocol || 'N/A'}), RDAP & DNS check complete for ${item.hostname}`);
      }
    } catch {
      toast.error('Could not reach /api/check-cert.');
    } finally {
      setCheckingId(null);
    }
  };

  const triggerAlert = async (item: MonitoredAsset, channel: 'telegram' | 'whatsapp' | 'email') => {
    const label = item.port && item.port !== 443 ? `${item.hostname}:${item.port}` : item.hostname;
    const msg = `Expiry Alert for ${label}: SSL expires ${item.sslExpiry || 'unknown'}, Domain renewal ${item.domainExpiry || 'unknown'}.`;
    if (channel === 'whatsapp') {
      const phone = (notificationPrefs.whatsappNumber || '').replace(/[^0-9]/g, '');
      const a = document.createElement('a');
      a.href = `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
      return;
    }
    if (channel === 'email') {
      const a = document.createElement('a');
      a.href = `mailto:${encodeURIComponent(notificationPrefs.email || '')}?subject=${encodeURIComponent(`TLS/Domain Alert: ${label}`)}&body=${encodeURIComponent(msg)}`;
      a.click();
      return;
    }
    try {
      const res = await fetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({
          channel: 'telegram',
          chatId: notificationPrefs.telegramChatId,
          message: msg,
        }),
      });
      const json = await res.json();
      if (!res.ok) toast.error(json.error || 'Telegram notification not configured.');
      else toast.success('Telegram alert sent.');
    } catch {
      toast.error('Failed to call /api/notify.');
    }
  };

  const seedExample = async () => {
    await createItem({
      hostname: 'personal.jyotirmoyb.com',
      port: 443,
      domainExpiry: '2027-08-15',
      sslExpiry: '',
      issuer: 'Pending live check',
      subjectCn: '',
      protocol: '',
      cipher: '',
      sans: [],
      chain: [],
      registrar: '',
      dnsSummary: 'Click Check Live',
      history: [],
      alertThresholdDays: 30,
      status: 'healthy',
      lastChecked: '',
    });
    toast.success('Added personal.jyotirmoyb.com — click Check Live to inspect.');
  };

  const expiringCount = assets.filter((a) => {
    const d = a.sslExpiry ? daysUntil(a.sslExpiry) : null;
    return d !== null && d <= (a.alertThresholdDays || 30);
  }).length;
  const dnsChangedCount = assets.filter((a) => a.lastDnsDiff?.changed).length;

  return (
    <ModuleShell
      moduleId="cert-domain-tracker"
      exportData={assets}
      onImportData={(inc) => {
        if (Array.isArray(inc)) {
          const mapped = (inc as Record<string, unknown>[]).map(mapRowToAsset);
          void importItems(mapped).then((n) => toast.success(`Imported ${n} monitored asset(s).`));
        }
      }}
      getCsvRows={() =>
        assets.map((a) => ({
          hostname: a.hostname,
          port: a.port,
          domainExpiry: a.domainExpiry,
          sslExpiry: a.sslExpiry,
          issuer: a.issuer,
          protocol: a.protocol,
          alertThresholdDays: a.alertThresholdDays,
          status: a.status,
          lastChecked: a.lastChecked,
        }))
      }
      onImportCsv={(rows) => {
        const mapped = rows
          .filter((r) => (r.hostname || r.host || r.domain || '').trim())
          .map((r) => {
            const rawHost = (r.hostname || r.host || r.domain || '').trim();
            const [h, p] = rawHost.split(':');
            return mapRowToAsset({
              id: generateId(),
              hostname: h.toLowerCase(),
              port: Number(r.port || p) || 443,
              domainExpiry: r.domainExpiry || r.domain_expiry || '2027-12-31',
              sslExpiry: r.sslExpiry || r.ssl_expiry || '',
              alertThresholdDays: Number(r.alertThresholdDays || r.threshold) || 30,
            });
          });
        if (mapped.length === 0) {
          toast.error('CSV must include a "hostname" (or "host"/"domain") column.');
          return;
        }
        void importItems(mapped).then((n) => toast.success(`Imported ${n} assets from CSV.`));
      }}
    >
      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Tracked Assets</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{assets.length}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Expiring Within Threshold</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {expiringCount}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">DNS Changes Flagged</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
            {dnsChangedCount}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Daily Outbox Cron</div>
          <div className="mt-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
            <ShieldCheck className="h-3.5 w-3.5" />
            /api/cron/cert-check + Admin rules
          </div>
        </Card>
      </div>

      {/* Add Asset Form */}
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">
          Track Public TLS Endpoint, Domain &amp; DNS Snapshot
        </h2>
        <form onSubmit={(e) => void handleAdd(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-5">
            <Label htmlFor="cd-host">Asset (host or host:port)</Label>
            <Input
              id="cd-host"
              value={hostInput}
              onChange={(e) => setHostInput(e.target.value)}
              placeholder="e.g. personal.jyotirmoyb.com or api.example.com:8443"
              required
            />
          </div>
          <div className="sm:col-span-3">
            <Label htmlFor="cd-exp">Domain Renewal Date</Label>
            <Input
              id="cd-exp"
              type="date"
              value={domainExpiry}
              onChange={(e) => setDomainExpiry(e.target.value)}
            />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="cd-thresh">Alert Lead (days)</Label>
            <Input
              id="cd-thresh"
              type="number"
              min={1}
              max={180}
              value={thresholdDays}
              onChange={(e) => setThresholdDays(e.target.value)}
            />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" className="w-full">
              <Plus className="h-4 w-4" />
              Add Asset
            </Button>
          </div>
        </form>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Live checks resolve DNS first, block private/loopback/metadata IP ranges, connect directly to the verified IP, and enforce per-asset rate limits.
        </p>
      </Card>

      {assets.length === 0 ? (
        <EmptyState
          title="No domains or TLS endpoints tracked"
          description="Add a public host:port above or import a CSV list to inspect TLS chains, RDAP expiry, and DNS snapshots."
          action={
            <Button size="sm" onClick={() => void seedExample()}>
              Add Sample (personal.jyotirmoyb.com)
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {assets.map((d) => {
            const sslDays = d.sslExpiry ? daysUntil(d.sslExpiry) : null;
            const domDays = d.domainExpiry ? daysUntil(d.domainExpiry) : null;
            const expanded = expandedId === d.id;
            const label = d.port && d.port !== 443 ? `${d.hostname}:${d.port}` : d.hostname;
            const maxHistDays = Math.max(
              90,
              ...d.history.map((h) => Math.max(0, h.daysRemaining ?? 0)),
            );

            return (
              <Card key={d.id} className="overflow-hidden">
                <div className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-foreground break-all">
                        {label}
                      </span>
                      {d.protocol && (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {d.protocol}
                        </span>
                      )}
                      {d.lastDnsDiff?.changed && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          DNS Changed
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">{d.dnsSummary}</div>
                    <div className="flex flex-wrap items-center gap-4 text-xs pt-0.5">
                      <div>
                        <span className="text-muted-foreground">TLS: </span>
                        <span className="text-foreground">{d.issuer}</span>{' '}
                        {sslDays !== null ? (
                          <StatusText
                            tone={
                              sslDays <= 14
                                ? 'danger'
                                : sslDays <= (d.alertThresholdDays || 30)
                                  ? 'warn'
                                  : 'ok'
                            }
                          >
                            ({formatDate(d.sslExpiry)} · {sslDays}d)
                          </StatusText>
                        ) : (
                          <span className="text-muted-foreground">(uninspected)</span>
                        )}
                      </div>
                      {domDays !== null && (
                        <div>
                          <span className="text-muted-foreground">Domain: </span>
                          <StatusText tone={domDays <= 30 ? 'warn' : 'ok'}>
                            {formatDate(d.domainExpiry)} ({domDays}d)
                          </StatusText>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={checkingId === d.id}
                      onClick={() => void checkLive(d)}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${checkingId === d.id ? 'animate-spin' : ''}`} />
                      Check Live
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setExpandedId(expanded ? null : d.id)}
                    >
                      {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      Details
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void triggerAlert(d, 'email')} title="Email alert">
                      <Bell className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void triggerAlert(d, 'telegram')} title="Telegram alert">
                      TG
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void deleteItem(d.id)}
                      aria-label={`Remove ${label}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                </div>

                {expanded && (
                  <div className="border-t border-border bg-muted/20 p-4 space-y-4 text-xs">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* TLS Chain & SANs */}
                      <div className="space-y-2">
                        <div className="font-semibold text-foreground">TLS Certificate &amp; Chain</div>
                        <div className="text-muted-foreground">
                          Subject CN: <span className="font-mono text-foreground">{d.subjectCn || '—'}</span> · Cipher:{' '}
                          <span className="font-mono text-foreground">{d.cipher || '—'}</span>
                        </div>
                        {d.sans.length > 0 && (
                          <div>
                            <div className="text-muted-foreground mb-1">SANs ({d.sans.length}):</div>
                            <div className="font-mono text-[11px] text-foreground break-all">
                              {d.sans.slice(0, 12).join(', ')}
                              {d.sans.length > 12 ? ` (+${d.sans.length - 12} more)` : ''}
                            </div>
                          </div>
                        )}
                        {d.chain.length > 0 && (
                          <div>
                            <div className="text-muted-foreground mb-1">Certificate Chain:</div>
                            <ol className="list-decimal pl-4 space-y-0.5 font-mono text-[11px]">
                              {d.chain.map((c, i) => (
                                <li key={i}>
                                  {c.subject} &rarr; {c.issuer}
                                </li>
                              ))}
                            </ol>
                          </div>
                        )}
                      </div>

                      {/* DNS Snapshot & Change Diff */}
                      <div className="space-y-2">
                        <div className="font-semibold text-foreground">DNS Snapshot &amp; Change Detection</div>
                        {d.dnsSnapshot ? (
                          <div className="font-mono text-[11px] space-y-1">
                            <div>A: {d.dnsSnapshot.a.join(', ') || 'none'}</div>
                            <div>AAAA: {d.dnsSnapshot.aaaa.join(', ') || 'none'}</div>
                            <div>MX: {d.dnsSnapshot.mx.join(', ') || 'none'}</div>
                            <div>NS: {d.dnsSnapshot.ns.join(', ') || 'none'}</div>
                            <div>SPF: {d.dnsSnapshot.spf || 'missing'}</div>
                            <div>DMARC: {d.dnsSnapshot.dmarc.join(' | ') || 'missing'}</div>
                          </div>
                        ) : (
                          <p className="text-muted-foreground">Run Check Live to capture initial DNS snapshot.</p>
                        )}
                        {d.lastDnsDiff?.changed && (
                          <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2 font-mono text-[11px] space-y-0.5">
                            <div className="font-sans font-semibold text-amber-800 dark:text-amber-300">
                              Latest DNS Changes Detected:
                            </div>
                            {d.lastDnsDiff.added.map((line, i) => (
                              <div key={`a-${i}`} className="text-emerald-700 dark:text-emerald-400">
                                {line}
                              </div>
                            ))}
                            {d.lastDnsDiff.removed.map((line, i) => (
                              <div key={`r-${i}`} className="text-red-700 dark:text-red-400">
                                {line}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* History Chart */}
                    {d.history.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-border">
                        <div className="font-semibold text-foreground">
                          Check History ({d.history.length} snapshots · Days Remaining)
                        </div>
                        <div className="flex items-end gap-1.5 h-20 pt-2">
                          {d.history.map((pt, idx) => {
                            const val = Math.max(0, pt.daysRemaining ?? 0);
                            const pct = Math.max(8, Math.min(100, Math.round((val / maxHistDays) * 100)));
                            const color =
                              pt.status === 'expired' || pt.status === 'unreachable'
                                ? 'bg-red-500'
                                : pt.status === 'expiring_soon'
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-600';
                            return (
                              <div key={idx} className="flex-1 flex flex-col items-center gap-1 min-w-[14px]">
                                <div
                                  className={`w-full rounded-t ${color}`}
                                  style={{ height: `${pct}%` }}
                                  title={`${pt.checkedAt.slice(0, 10)}: ${pt.daysRemaining ?? 'N/A'}d remaining (${pt.status})`}
                                />
                                <span className="font-mono text-[9px] text-muted-foreground tabular-nums">
                                  {pt.daysRemaining ?? '—'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </ModuleShell>
  );
};
