import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, Input, Label, StatusText, Textarea } from '../../components/ui/primitives';

interface UrlAnalysisResult {
  url: string;
  finalUrl: string;
  redirects: { url: string; status: number }[];
  dns: { a: string[]; mx: string[]; txt: string[]; dmarc?: string[] };
  rdap?: { domain: string; registeredAt: string | null; expiresAt: string | null; ageDays: number | null; registrar: string | null };
  securityHeaders: Record<string, string | null>;
  verdict: 'Low Risk' | 'Suspicious' | 'High Risk';
  signals: string[];
}

function analyzeMessageHeuristics(raw: string): { score: number; signals: string[]; extractedUrls: string[] } {
  const signals: string[] = [];
  let score = 0;
  const urls = raw.match(/https?:\/\/[^\s<>"']+/gi) || [];

  if (/authentication-results:.*spf=fail/i.test(raw)) {
    score += 35;
    signals.push('SPF authentication failed in email headers.');
  }
  if (/authentication-results:.*dkim=fail/i.test(raw)) {
    score += 30;
    signals.push('DKIM signature verification failed.');
  }
  if (/authentication-results:.*dmarc=fail/i.test(raw)) {
    score += 30;
    signals.push('DMARC alignment failed.');
  }
  if (/xn--/i.test(raw)) {
    score += 30;
    signals.push('Punycode (IDN homograph) domain detected.');
  }
  if (/\b(urgent|verify your account|suspended|kyc update|pan blocked|click immediately|wire transfer)\b/i.test(raw)) {
    score += 20;
    signals.push('High-urgency / credential-lure phrasing detected.');
  }
  if (/@[a-z0-9.-]+\.(xyz|top|tk|ml|click|zip)\b/i.test(raw)) {
    score += 20;
    signals.push('High-risk TLD detected in sender or embedded link.');
  }
  if (urls.some((u) => /\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(u))) {
    score += 30;
    signals.push('Raw IP address used inside URL instead of a domain name.');
  }
  if (signals.length === 0 && raw.trim()) {
    signals.push('No obvious header auth failures or urgency lures detected in pasted message.');
  }
  return { score: Math.min(100, score), signals, extractedUrls: urls };
}

export const PhishingCheckerModule: React.FC = () => {
  const [urlInput, setUrlInput] = useState('');
  const [messageInput, setMessageInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [urlResult, setUrlResult] = useState<UrlAnalysisResult | null>(null);
  const [error, setError] = useState('');

  const msgAnalysis = analyzeMessageHeuristics(messageInput);

  const handleInspectUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setLoading(true);
    setError('');
    setUrlResult(null);
    try {
      const res = await fetch('/api/analyze-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: urlInput.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'URL inspection rejected.');
      } else {
        setUrlResult(json as UrlAnalysisResult);
      }
    } catch {
      setError('Could not reach /api/analyze-url.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModuleShell moduleId="phishing-checker" exportData={{ urlResult, msgAnalysis }}>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Live URL Inspector */}
        <Card className="p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Live URL &amp; Redirect Inspector</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Server-side fetch follows redirects safely with private IP / metadata range blocking.
            </p>
          </div>
          <form onSubmit={(e) => void handleInspectUrl(e)} className="flex items-end gap-2">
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
          </form>

          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

          {urlResult && (
            <div className="space-y-3 border-t border-border pt-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">Risk Verdict</span>
                <StatusText
                  tone={
                    urlResult.verdict === 'High Risk'
                      ? 'danger'
                      : urlResult.verdict === 'Suspicious'
                        ? 'warn'
                        : 'ok'
                  }
                >
                  {urlResult.verdict}
                </StatusText>
              </div>
              <div>
                <span className="text-muted-foreground">Final Destination: </span>
                <span className="font-mono break-all text-foreground">{urlResult.finalUrl}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Redirect Chain ({urlResult.redirects.length} hops):</span>
                <ul className="mt-1 space-y-1 font-mono text-[11px]">
                  {urlResult.redirects.map((r, i) => (
                    <li key={i} className="truncate">
                      [{r.status}] {r.url}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <span className="text-muted-foreground">Signals:</span>
                <ul className="mt-1 list-disc pl-4 space-y-1 text-foreground">
                  {urlResult.signals.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
              <div className="font-mono text-[11px] text-muted-foreground space-y-0.5">
                <div>
                  Domain Age:{' '}
                  {urlResult.rdap?.ageDays !== null && urlResult.rdap?.ageDays !== undefined
                    ? `${urlResult.rdap.ageDays} days (Registered ${urlResult.rdap.registeredAt}${urlResult.rdap.registrar ? ` · ${urlResult.rdap.registrar}` : ''})`
                    : 'RDAP unavailable'}
                </div>
                <div>
                  DNS A: {urlResult.dns.a.join(', ') || 'none'} · HSTS:{' '}
                  {urlResult.securityHeaders['strict-transport-security'] ? 'Present' : 'Missing'} · DMARC:{' '}
                  {urlResult.dns.dmarc?.length ? 'Present' : 'Missing'}
                </div>
              </div>
            </div>
          )}
        </Card>

        {/* Email Header & Message Heuristic Analyzer */}
        <Card className="p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Email Headers &amp; Message Triage</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Analyzes SPF/DKIM/DMARC headers, punycode domains, IP links, and urgency lures locally.
            </p>
          </div>
          <div>
            <Label htmlFor="phish-msg">Paste Raw Email Headers or Suspicious SMS/Email</Label>
            <Textarea
              id="phish-msg"
              rows={7}
              className="font-mono text-xs"
              value={messageInput}
              onChange={(e) => setMessageInput(e.target.value)}
              placeholder="Authentication-Results: mx.google.com; spf=fail ... Urgent: verify your KYC at http://..."
            />
          </div>

          {messageInput.trim() && (
            <div className="space-y-2 border-t border-border pt-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">Heuristic Risk Assessment</span>
                <StatusText tone={msgAnalysis.score >= 50 ? 'danger' : msgAnalysis.score >= 20 ? 'warn' : 'ok'}>
                  {msgAnalysis.score >= 50 ? 'High Risk' : msgAnalysis.score >= 20 ? 'Suspicious' : 'Low Risk'} (
                  {msgAnalysis.score}/100)
                </StatusText>
              </div>
              <ul className="list-disc pl-4 space-y-1 text-foreground">
                {msgAnalysis.signals.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
              {msgAnalysis.extractedUrls.length > 0 && (
                <div className="pt-1">
                  <div className="text-muted-foreground mb-1">Extracted Links (click to inspect safely):</div>
                  <div className="flex flex-wrap gap-2">
                    {msgAnalysis.extractedUrls.slice(0, 4).map((u, i) => (
                      <Button key={i} variant="outline" size="sm" onClick={() => setUrlInput(u)}>
                        Load URL {i + 1}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>
      </div>
    </ModuleShell>
  );
};
