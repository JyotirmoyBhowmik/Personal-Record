import React, { useMemo, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  History,
  Link2,
  MailWarning,
  Save,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import { parseCsv, toCsv } from '../../lib/csv';
import {
  analyzeEmailHeaders,
  analyzeUrlStatically,
} from '../../lib/engines/phishingEngine';
import { downloadTextFile, generateId } from '../../lib/utils';

interface UrlAnalysisResult {
  url: string;
  finalUrl: string;
  riskScore: number;
  verdict: 'Low Risk' | 'Suspicious' | 'High Risk';
  redirects: { url: string; status: number; resolvedIp?: string }[];
  dns: { a: string[]; mx: string[]; txt: string[]; dmarc?: string[]; spf?: string | null };
  rdap?: {
    domain: string;
    registeredAt: string | null;
    expiresAt: string | null;
    ageDays: number | null;
    registrar: string | null;
  };
  cert?: {
    issuer: string;
    validFrom: string;
    validTo: string;
    certAgeDays: number;
    daysRemaining: number;
    protocol: string | null;
  } | null;
  reputation?: {
    enabled: boolean;
    provider: string;
    maliciousCount?: number;
    suspiciousCount?: number;
    summary?: string;
  };
  securityHeaders: Record<string, string | null>;
  signals: string[];
  checkedAt?: string;
}

export interface PhishingInspectionRecord {
  id: string;
  kind: 'url' | 'email';
  targetUrl: string;
  hostname: string;
  verdict: 'Low Risk' | 'Suspicious' | 'High Risk';
  riskScore: number;
  spfStatus: string;
  dkimStatus: string;
  dmarcStatus: string;
  redirects: Array<{ url: string; status: number }>;
  signals: string[];
  checkedAt: string;
  domainAgeDays?: number | null;
  certAgeDays?: number | null;
  createdAt?: string;
  updatedAt?: string;
}

function toDbVerdict(v: PhishingInspectionRecord['verdict']): 'safe' | 'suspicious' | 'malicious' {
  if (v === 'High Risk') return 'malicious';
  if (v === 'Suspicious') return 'suspicious';
  return 'safe';
}

function fromDbVerdict(v: unknown): PhishingInspectionRecord['verdict'] {
  const s = String(v || '').toLowerCase();
  if (s === 'malicious' || s === 'high risk') return 'High Risk';
  if (s === 'suspicious') return 'Suspicious';
  return 'Low Risk';
}

function mapRowToInspection(row: Record<string, unknown>): PhishingInspectionRecord {
  const meta = (row.meta && typeof row.meta === 'object' ? row.meta : {}) as Record<string, unknown>;
  return {
    id: String(row.id || generateId()),
    kind: meta.kind === 'email' ? 'email' : 'url',
    targetUrl: String(row.targetUrl || row.target_url || ''),
    hostname: String(row.hostname || ''),
    verdict: fromDbVerdict(row.verdict),
    riskScore: Number(row.riskScore ?? row.risk_score ?? 0),
    spfStatus: String(row.spfStatus || row.spf_status || ''),
    dkimStatus: String(row.dkimStatus || row.dkim_status || ''),
    dmarcStatus: String(row.dmarcStatus || row.dmarc_status || ''),
    redirects: Array.isArray(row.redirectHops)
      ? (row.redirectHops as Array<{ url: string; status: number }>)
      : Array.isArray(row.redirect_hops)
        ? (row.redirect_hops as Array<{ url: string; status: number }>)
        : [],
    signals: Array.isArray(row.indicators) ? (row.indicators as string[]) : [],
    checkedAt: String(meta.checkedAt || row.createdAt || row.created_at || new Date().toISOString()),
    domainAgeDays: typeof meta.domainAgeDays === 'number' ? meta.domainAgeDays : null,
    certAgeDays: typeof meta.certAgeDays === 'number' ? meta.certAgeDays : null,
    createdAt: typeof row.createdAt === 'string' ? row.createdAt : undefined,
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : undefined,
  };
}

function mapInspectionToApi(rec: PhishingInspectionRecord): Record<string, unknown> {
  return {
    id: rec.id,
    targetUrl: rec.targetUrl,
    hostname: rec.hostname,
    verdict: toDbVerdict(rec.verdict),
    riskScore: rec.riskScore,
    spfStatus: rec.spfStatus || null,
    dkimStatus: rec.dkimStatus || null,
    dmarcStatus: rec.dmarcStatus || null,
    redirectHops: rec.redirects,
    indicators: rec.signals,
    meta: {
      kind: rec.kind,
      checkedAt: rec.checkedAt,
      domainAgeDays: rec.domainAgeDays ?? null,
      certAgeDays: rec.certAgeDays ?? null,
    },
  };
}

const SAMPLE_PHISH_HEADERS = `Return-Path: <bounce-981@alerts-secure-kyc.xyz>
Received: from dynamic-203-110-44-12.broadband.isp.net (unknown [203.110.44.12])
  by mx.personal.jyotirmoyb.com with ESMTP id x91k2; Tue, 09 Dec 2026 08:12:00 +0530
Authentication-Results: mx.personal.jyotirmoyb.com; spf=fail smtp.mailfrom=alerts-secure-kyc.xyz; dkim=fail; dmarc=fail
From: "HDFC Bank Security" <alerts@hdfcbank.com>
Reply-To: verify-kyc@hdfc-update-account.xyz
Subject: URGENT: Account suspended — complete KYC update immediately

Please verify your account within 2 hours: https://hdfcbank-kyc.alerts-secure-kyc.xyz/login`;

export const PhishingCheckerModule: React.FC = () => {
  const {
    items: history,
    createItem,
    deleteItem,
    importItems,
  } = useDbModuleCollection<PhishingInspectionRecord>({
    moduleId: 'phishing-checker',
    toApiPayload: mapInspectionToApi,
    fromApiRow: mapRowToInspection,
  });

  const [urlInput, setUrlInput] = useState('');
  const [checkReputation, setCheckReputation] = useState(false);
  const [messageInput, setMessageInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [urlResult, setUrlResult] = useState<UrlAnalysisResult | null>(null);
  const [error, setError] = useState('');
  const csvInputRef = useRef<HTMLInputElement>(null);

  const instantStaticPreview = useMemo(
    () => (urlInput.trim().length > 3 ? analyzeUrlStatically(urlInput) : null),
    [urlInput],
  );

  const emailAnalysis = useMemo(() => analyzeEmailHeaders(messageInput), [messageInput]);

  const handleInspectUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setLoading(true);
    setError('');
    setUrlResult(null);
    try {
      const target = /^https?:\/\//i.test(urlInput.trim())
        ? urlInput.trim()
        : `https://${urlInput.trim()}`;
      const res = await fetch('/api/analyze-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({ url: target, checkReputation }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'URL inspection rejected.');
      } else {
        const result = json as UrlAnalysisResult;
        setUrlResult(result);
        let host = '';
        try {
          host = new URL(result.finalUrl).hostname;
        } catch {
          host = instantStaticPreview?.hostname || '';
        }
        await createItem({
          kind: 'url',
          targetUrl: result.url,
          hostname: host,
          verdict: result.verdict,
          riskScore: result.riskScore,
          spfStatus: result.dns.spf ? 'present' : 'missing',
          dkimStatus: '',
          dmarcStatus: result.dns.dmarc?.length ? 'present' : 'missing',
          redirects: result.redirects.map((r) => ({ url: r.url, status: r.status })),
          signals: result.signals,
          checkedAt: result.checkedAt || new Date().toISOString(),
          domainAgeDays: result.rdap?.ageDays ?? null,
          certAgeDays: result.cert?.certAgeDays ?? null,
        });
        toast.success('Inspection saved to history.');
      }
    } catch {
      setError('Could not reach /api/analyze-url.');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveEmailTriage = async () => {
    if (!messageInput.trim()) return;
    const fromHost = emailAnalysis.fromAddress?.split('@')[1] || 'email-headers';
    await createItem({
      kind: 'email',
      targetUrl: emailAnalysis.fromAddress
        ? `mailto:${emailAnalysis.fromAddress}`
        : 'email-header-analysis',
      hostname: fromHost,
      verdict: emailAnalysis.verdict,
      riskScore: emailAnalysis.score,
      spfStatus: emailAnalysis.spf,
      dkimStatus: emailAnalysis.dkim,
      dmarcStatus: emailAnalysis.dmarc,
      redirects: [],
      signals: emailAnalysis.signals.map((s) => s.reason),
      checkedAt: new Date().toISOString(),
    });
    toast.success('Email header triage saved to history.');
  };

  const handleExportCsv = () => {
    const rows = history.map((h) => ({
      id: h.id,
      kind: h.kind,
      targetUrl: h.targetUrl,
      hostname: h.hostname,
      verdict: h.verdict,
      riskScore: h.riskScore,
      spfStatus: h.spfStatus,
      dkimStatus: h.dkimStatus,
      dmarcStatus: h.dmarcStatus,
      checkedAt: h.checkedAt,
      signals: h.signals.join(' | '),
    }));
    downloadTextFile('phishing-inspections.csv', toCsv(rows), 'text/csv;charset=utf-8');
    toast.success(`Exported ${rows.length} inspection(s) to CSV.`);
  };

  const handleImportCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = parseCsv(String(reader.result || ''));
        const rows: PhishingInspectionRecord[] = parsed.map((r) => ({
          id: r.id || generateId(),
          kind: r.kind === 'email' ? 'email' : 'url',
          targetUrl: r.targetUrl || 'https://example.com',
          hostname: r.hostname || '',
          verdict: fromDbVerdict(r.verdict),
          riskScore: Number(r.riskScore) || 0,
          spfStatus: r.spfStatus || '',
          dkimStatus: r.dkimStatus || '',
          dmarcStatus: r.dmarcStatus || '',
          redirects: [],
          signals: r.signals ? r.signals.split(' | ').filter(Boolean) : [],
          checkedAt: r.checkedAt || new Date().toISOString(),
        }));
        const count = await importItems(rows);
        toast.success(`Imported ${count} inspection record(s).`);
      } catch {
        toast.error('Failed to import CSV.');
      }
      if (csvInputRef.current) csvInputRef.current.value = '';
    };
    reader.readAsText(file);
  };

  const toneForVerdict = (v: PhishingInspectionRecord['verdict']) =>
    v === 'High Risk' ? 'danger' : v === 'Suspicious' ? 'warn' : 'ok';

  return (
    <ModuleShell
      moduleId="phishing-checker"
      exportData={history}
      onImportData={(inc) => {
        if (Array.isArray(inc)) {
          void importItems(inc as PhishingInspectionRecord[]).then((c) =>
            toast.success(`Imported ${c} inspection(s).`),
          );
        }
      }}
      actions={
        <>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleImportCsv}
          />
          <Button variant="outline" size="sm" onClick={() => csvInputRef.current?.click()}>
            <Upload className="h-3.5 w-3.5" />
            Import CSV
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportCsv} disabled={!history.length}>
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export CSV
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Live URL & Redirect Inspector */}
        <Card className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <Link2 className="h-4 w-4 text-primary" />
                Live URL &amp; Redirect Inspector
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Server-side HEAD-only check follows up to 5 redirects with SSRF/private-IP blocking, RDAP domain age, and TLS cert age. Never downloads attachments or remote scripts.
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleInspectUrl(e)} className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-end gap-2">
              <div className="flex-1">
                <Label htmlFor="phish-url">Target URL</Label>
                <Input
                  id="phish-url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://example.com/login"
                  required
                />
              </div>
              <Button type="submit" disabled={loading}>
                <Search className="h-4 w-4" />
                {loading ? 'Inspecting...' : 'Inspect'}
              </Button>
            </div>

            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
              <input
                type="checkbox"
                checked={checkReputation}
                onChange={(e) => setCheckReputation(e.target.checked)}
                className="accent-primary"
              />
              <span>
                Also query optional external reputation provider (only active if API key is configured in Admin)
              </span>
            </label>
          </form>

          {/* Instant client-side static pre-check */}
          {instantStaticPreview && !urlResult && (
            <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">Instant Browser Static Check</span>
                <StatusText tone={toneForVerdict(instantStaticPreview.verdict)}>
                  {instantStaticPreview.verdict} ({instantStaticPreview.score}/100)
                </StatusText>
              </div>
              {instantStaticPreview.findings.length === 0 ? (
                <p className="text-muted-foreground">
                  No static punycode, homograph, brand-lookalike, or IP-host patterns flagged. Run Inspect for live redirects &amp; RDAP age.
                </p>
              ) : (
                <ul className="list-disc pl-4 space-y-1 text-foreground">
                  {instantStaticPreview.findings.map((f) => (
                    <li key={f.code}>{f.reason}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

          {urlResult && (
            <div className="space-y-3 border-t border-border pt-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">Combined Risk Verdict</span>
                <StatusText tone={toneForVerdict(urlResult.verdict)}>
                  {urlResult.verdict} ({urlResult.riskScore}/100)
                </StatusText>
              </div>
              <div>
                <span className="text-muted-foreground">Final Destination: </span>
                <span className="font-mono break-all text-foreground">{urlResult.finalUrl}</span>
              </div>
              <div>
                <span className="text-muted-foreground">
                  Redirect Chain ({urlResult.redirects.length} hop{urlResult.redirects.length === 1 ? '' : 's'}):
                </span>
                <ul className="mt-1 space-y-1 font-mono text-[11px]">
                  {urlResult.redirects.map((r, i) => (
                    <li key={i} className="break-all">
                      [{r.status || 'ERR'}] {r.url}
                      {r.resolvedIp ? ` (${r.resolvedIp})` : ''}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <span className="text-muted-foreground">Risk Signals:</span>
                <ul className="mt-1 list-disc pl-4 space-y-1 text-foreground">
                  {urlResult.signals.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-md bg-muted/30 p-2.5 font-mono text-[11px] text-muted-foreground">
                <div>
                  Domain Age:{' '}
                  {urlResult.rdap?.ageDays !== null && urlResult.rdap?.ageDays !== undefined
                    ? `${urlResult.rdap.ageDays}d (${urlResult.rdap.registeredAt})`
                    : 'RDAP unavailable'}
                </div>
                <div>
                  TLS Cert:{' '}
                  {urlResult.cert
                    ? `${urlResult.cert.certAgeDays}d old · ${urlResult.cert.issuer}`
                    : 'No TLS / HTTP'}
                </div>
                <div>
                  HSTS: {urlResult.securityHeaders['strict-transport-security'] ? 'Present' : 'Missing'}
                </div>
                <div>
                  DMARC: {urlResult.dns.dmarc?.length ? 'Present' : 'Missing'} · SPF:{' '}
                  {urlResult.dns.spf ? 'Present' : 'Missing'}
                </div>
                {urlResult.reputation?.enabled && (
                  <div className="sm:col-span-2 text-foreground">
                    Reputation: {urlResult.reputation.summary}
                  </div>
                )}
              </div>
            </div>
          )}
        </Card>

        {/* Email Header & Message Heuristic Analyzer */}
        <Card className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <MailWarning className="h-4 w-4 text-primary" />
                Email Header &amp; Message Triage
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                100% in-browser analysis of SPF/DKIM/DMARC, From vs Reply-To/Return-Path mismatches, Received chain anomalies, and embedded links.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setMessageInput(SAMPLE_PHISH_HEADERS)}
            >
              Load Sample
            </Button>
          </div>

          <div>
            <Label htmlFor="phish-msg">Paste Raw Email Headers or Suspicious Message</Label>
            <Textarea
              id="phish-msg"
              rows={8}
              className="font-mono text-xs"
              value={messageInput}
              onChange={(e) => setMessageInput(e.target.value)}
              placeholder="Paste raw RFC 5322 headers (Authentication-Results, Received, From, Reply-To) or suspicious text..."
            />
          </div>

          {messageInput.trim() && (
            <div className="space-y-3 border-t border-border pt-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-foreground">Header Triage Verdict</span>
                <div className="flex items-center gap-2">
                  <StatusText tone={toneForVerdict(emailAnalysis.verdict)}>
                    {emailAnalysis.verdict} ({emailAnalysis.score}/100)
                  </StatusText>
                  <Button size="sm" variant="outline" onClick={() => void handleSaveEmailTriage()}>
                    <Save className="h-3.5 w-3.5" />
                    Save
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                <Badge tone={emailAnalysis.spf === 'pass' ? 'ok' : emailAnalysis.spf === 'fail' ? 'danger' : 'neutral'}>
                  SPF: {emailAnalysis.spf}
                </Badge>
                <Badge tone={emailAnalysis.dkim === 'pass' ? 'ok' : emailAnalysis.dkim === 'fail' ? 'danger' : 'neutral'}>
                  DKIM: {emailAnalysis.dkim}
                </Badge>
                <Badge tone={emailAnalysis.dmarc === 'pass' ? 'ok' : emailAnalysis.dmarc === 'fail' ? 'danger' : 'neutral'}>
                  DMARC: {emailAnalysis.dmarc}
                </Badge>
                <Badge tone="neutral">Hops: {emailAnalysis.receivedHops}</Badge>
              </div>

              {(emailAnalysis.fromAddress || emailAnalysis.replyToAddress) && (
                <div className="font-mono text-[11px] text-muted-foreground space-y-0.5">
                  {emailAnalysis.fromAddress && <div>From: {emailAnalysis.fromAddress}</div>}
                  {emailAnalysis.replyToAddress && <div>Reply-To: {emailAnalysis.replyToAddress}</div>}
                  {emailAnalysis.returnPath && <div>Return-Path: {emailAnalysis.returnPath}</div>}
                </div>
              )}

              {emailAnalysis.signals.length === 0 ? (
                <p className="text-muted-foreground">
                  No header authentication failures, domain mismatches, or urgency lures detected.
                </p>
              ) : (
                <ul className="list-disc pl-4 space-y-1 text-foreground">
                  {emailAnalysis.signals.map((s, i) => (
                    <li key={i}>
                      <span className="font-medium">[{s.severity}]</span> {s.reason}
                    </li>
                  ))}
                </ul>
              )}

              {emailAnalysis.extractedUrls.length > 0 && (
                <div className="pt-1">
                  <div className="text-muted-foreground mb-1.5">
                    Extracted Links (load into Safe URL Inspector):
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {emailAnalysis.extractedUrls.slice(0, 5).map((u, i) => (
                      <Button key={i} variant="outline" size="sm" onClick={() => setUrlInput(u)}>
                        Inspect Link {i + 1}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>
      </div>

      {/* Saved Inspection History */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <History className="h-4 w-4 text-primary" />
            Saved Inspection History ({history.length})
          </h2>
        </div>

        {history.length === 0 ? (
          <EmptyState
            title="No saved inspections yet"
            description="Inspect a suspicious URL or save an email header triage above to keep an audit trail."
          />
        ) : (
          <div className="divide-y divide-border">
            {history.map((item) => (
              <div
                key={item.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={toneForVerdict(item.verdict)}>
                      {item.verdict} ({item.riskScore}/100)
                    </Badge>
                    <Badge tone="neutral">{item.kind.toUpperCase()}</Badge>
                    <span className="font-mono text-foreground truncate">{item.targetUrl}</span>
                  </div>
                  {item.signals.length > 0 && (
                    <div className="text-muted-foreground flex items-center gap-1 truncate">
                      <ShieldAlert className="h-3 w-3 shrink-0" />
                      <span className="truncate">{item.signals[0]}</span>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {item.checkedAt.slice(0, 10)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void deleteItem(item.id);
                      toast.success('Deleted inspection record.');
                    }}
                    className="text-muted-foreground hover:text-destructive p-1 cursor-pointer"
                    aria-label="Delete inspection"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </ModuleShell>
  );
};
