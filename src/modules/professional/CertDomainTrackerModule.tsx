import React, { useState } from 'react';
import { Bell, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, StatusText } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { useApp } from '../../context/AppContext';
import { daysUntil, formatDate, generateId } from '../../lib/utils';

interface MonitoredDomain {
  id: string;
  hostname: string;
  domainExpiry: string;
  sslExpiry: string;
  issuer: string;
  dnsSummary: string;
  lastChecked: string;
}

const DEFAULT_DOMAINS: MonitoredDomain[] = [
  {
    id: 'd1',
    hostname: 'personal.jyotirmoyb.com',
    domainExpiry: '2027-08-15',
    sslExpiry: '',
    issuer: 'Pending live check',
    dnsSummary: 'Click Check Live',
    lastChecked: '',
  },
];

export const CertDomainTrackerModule: React.FC = () => {
  const { data: domains, setData, replace } = useModuleState<MonitoredDomain[]>('cert-domain-tracker', DEFAULT_DOMAINS);
  const { notificationPrefs } = useApp();
  const [hostname, setHostname] = useState('');
  const [domainExpiry, setDomainExpiry] = useState('2027-12-31');
  const [checkingId, setCheckingId] = useState<string | null>(null);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = hostname.trim().replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
    if (!cleaned) return;
    setData((prev) => [
      ...prev,
      {
        id: generateId(),
        hostname: cleaned,
        domainExpiry,
        sslExpiry: '',
        issuer: 'Not checked yet',
        dnsSummary: '—',
        lastChecked: '',
      },
    ]);
    setHostname('');
  };

  const checkLive = async (item: MonitoredDomain) => {
    setCheckingId(item.id);
    try {
      const res = await fetch('/api/check-cert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostname: item.hostname }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || 'Certificate check failed.');
        return;
      }
      const dnsParts: string[] = [];
      if (json.dns?.a?.length) dnsParts.push(`A: ${json.dns.a.slice(0, 2).join(', ')}`);
      if (json.dns?.mx?.length) dnsParts.push(`MX: ${json.dns.mx.length}`);
      if (json.dns?.dmarc?.length) dnsParts.push('DMARC: OK');
      if (json.rdap?.registrar) dnsParts.push(json.rdap.registrar);

      setData((prev) =>
        prev.map((d) =>
          d.id === item.id
            ? {
                ...d,
                domainExpiry: json.rdap?.expiresAt || d.domainExpiry,
                sslExpiry: json.cert?.validTo ? new Date(json.cert.validTo).toISOString().slice(0, 10) : d.sslExpiry,
                issuer: json.cert?.issuer || 'TLS Handshake Unavailable',
                dnsSummary: dnsParts.join(' · ') || 'No A/MX/TXT found',
                lastChecked: new Date().toISOString().slice(0, 10),
              }
            : d,
        ),
      );
      toast.success(`Live TLS & DNS check complete for ${item.hostname}`);
    } catch {
      toast.error('Could not reach /api/check-cert.');
    } finally {
      setCheckingId(null);
    }
  };

  const triggerAlert = async (item: MonitoredDomain, channel: 'telegram' | 'whatsapp' | 'email') => {
    const msg = `Expiry Alert for ${item.hostname}: SSL expires ${item.sslExpiry || 'unknown'}, Domain renewal ${item.domainExpiry}.`;
    if (channel === 'whatsapp') {
      const phone = (notificationPrefs.whatsappNumber || '').replace(/[^0-9]/g, '');
      const url = `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
      return;
    }
    if (channel === 'email') {
      const to = notificationPrefs.email || '';
      const a = document.createElement('a');
      a.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(`SSL/Domain Alert: ${item.hostname}`)}&body=${encodeURIComponent(msg)}`;
      a.click();
      return;
    }
    try {
      const res = await fetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'telegram',
          chatId: notificationPrefs.telegramChatId,
          message: msg,
        }),
      });
      const json = await res.json();
      if (!res.ok) toast.error(json.error || 'Telegram notification not configured on server.');
      else toast.success('Telegram alert sent.');
    } catch {
      toast.error('Failed to call /api/notify.');
    }
  };

  return (
    <ModuleShell
      moduleId="cert-domain-tracker"
      exportData={domains}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as MonitoredDomain[]);
      }}
    >
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Monitor Domain &amp; TLS Certificate</h2>
        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div className="sm:col-span-2">
            <Label htmlFor="cd-host">Hostname (Public FQDN)</Label>
            <Input
              id="cd-host"
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
              placeholder="e.g. jyotirmoyb.com or api.example.com"
              required
            />
          </div>
          <div>
            <Label htmlFor="cd-exp">Domain Renewal Date</Label>
            <Input id="cd-exp" type="date" value={domainExpiry} onChange={(e) => setDomainExpiry(e.target.value)} required />
          </div>
          <Button type="submit" className="w-full">
            <Plus className="h-4 w-4" />
            Add Target
          </Button>
        </form>
      </Card>

      {domains.length === 0 ? (
        <EmptyState title="No domains tracked" description="Add public hostnames above to run live SSL/TLS handshake and DNS record checks." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Hostname &amp; DNS</th>
                  <th className="px-4 py-2.5 text-left font-medium">SSL Certificate</th>
                  <th className="px-4 py-2.5 text-left font-medium">Domain Renewal</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions &amp; Alerts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {domains.map((d) => {
                  const sslDays = d.sslExpiry ? daysUntil(d.sslExpiry) : null;
                  const domDays = daysUntil(d.domainExpiry);
                  return (
                    <tr key={d.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="font-mono text-xs font-semibold text-foreground">{d.hostname}</div>
                        <div className="text-xs text-muted-foreground mt-0.5">{d.dnsSummary}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="text-foreground">{d.issuer}</div>
                        {sslDays !== null ? (
                          <StatusText tone={sslDays <= 14 ? 'danger' : sslDays <= 30 ? 'warn' : 'ok'}>
                            {formatDate(d.sslExpiry)} ({sslDays}d left)
                          </StatusText>
                        ) : (
                          <span className="text-muted-foreground">Not inspected</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono tabular-nums">
                        <div>{formatDate(d.domainExpiry)}</div>
                        <StatusText tone={domDays <= 30 ? 'warn' : 'ok'}>{domDays}d left</StatusText>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={checkingId === d.id}
                          onClick={() => void checkLive(d)}
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${checkingId === d.id ? 'animate-spin' : ''}`} />
                          Check Live
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => void triggerAlert(d, 'email')} title="Email alert">
                          <Bell className="h-3.5 w-3.5" />
                          Email
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => void triggerAlert(d, 'whatsapp')} title="WhatsApp alert">
                          WA
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => void triggerAlert(d, 'telegram')} title="Telegram alert">
                          TG
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setData((p) => p.filter((x) => x.id !== d.id))}
                          aria-label={`Remove ${d.hostname}`}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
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
