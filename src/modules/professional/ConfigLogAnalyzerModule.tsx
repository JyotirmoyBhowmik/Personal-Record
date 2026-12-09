import React, { useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, Label, StatusText, Textarea } from '../../components/ui/primitives';
import { callAiEndpoint } from '../../lib/aiClient';

const SAMPLE_LOG = `Dec 09 02:14:01 core-sw-01 %BGP-3-NOTIFICATION: sent to neighbor 203.0.113.2 4/0 (hold time expired) 0 bytes
Dec 09 02:14:02 core-sw-01 %BGP-5-ADJCHANGE: neighbor 203.0.113.2 Down BGP Notification sent
Dec 09 02:14:05 core-sw-01 %LINEPROTO-5-UPDOWN: Line protocol on Interface TenGigabitEthernet1/0/1, changed state to down
Dec 09 02:14:19 core-sw-01 %OSPF-5-ADJCHG: Process 10, Nbr 10.255.0.2 on Vlan100 from FULL to DOWN, Neighbor Down: Dead timer expired
Dec 09 02:15:11 edge-fw-01 THREAT: brute-force SSH login failed from 198.51.100.77 to 10.10.2.5`;

export const ConfigLogAnalyzerModule: React.FC = () => {
  const [logs, setLogs] = useState(SAMPLE_LOG);
  const [aiAnalysis, setAiAnalysis] = useState('');
  const [loading, setLoading] = useState(false);

  const localSummary = useMemo(() => {
    const lines = logs.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let errors = 0;
    let warnings = 0;
    const ips = new Set<string>();
    const causes: string[] = [];

    for (const l of lines) {
      if (/(error|crit|emerg|fail|down|expired|denied|panic|-[0-3]-)/i.test(l)) errors++;
      else if (/(warn|flap|retry|timeout|-4-)/i.test(l)) warnings++;
      const foundIps = l.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g);
      if (foundIps) foundIps.forEach((ip) => ips.add(ip));
    }

    if (/bgp.*hold time expired/i.test(logs)) {
      causes.push('BGP Hold Timer expired — check Layer-1 fiber/transceiver health, MTU mismatch, or CoPP throttling.');
    }
    if (/lineproto.*down|changed state to down/i.test(logs)) {
      causes.push('Physical / Line protocol flap detected — run `show interfaces transceiver detail` and check error counters.');
    }
    if (/ospf.*dead timer/i.test(logs)) {
      causes.push('OSPF adjacency lost — correlate with upstream interface down event or hello/dead timer mismatch.');
    }
    if (/brute-force|failed password|authentication fail/i.test(logs)) {
      causes.push('Repeated authentication failures — verify source IP legitimacy and enforce ACL/rate-limiting on management plane.');
    }

    return { totalLines: lines.length, errors, warnings, ips: [...ips], causes };
  }, [logs]);

  const runAiDiagnosis = async () => {
    if (!logs.trim()) return;
    setLoading(true);
    const res = await callAiEndpoint('log_analyzer', logs);
    setAiAnalysis(
      res.text ||
        'Local analysis complete above. Set GEMINI_API_KEY on the server for deeper multi-vendor root cause correlation and CLI verification commands.',
    );
    setLoading(false);
  };

  return (
    <ModuleShell moduleId="config-log-analyzer" exportData={{ localSummary, aiAnalysis }}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Log Lines Parsed</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{localSummary.totalLines}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Error / Down Events</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
            {localSummary.errors}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Warnings</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {localSummary.warnings}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Unique IPs Observed</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{localSummary.ips.length}</div>
        </Card>
      </div>

      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <Label htmlFor="log-in" className="mb-0">Paste Router, Switch, Firewall, or Application Logs</Label>
          <Button size="sm" onClick={() => void runAiDiagnosis()} disabled={loading}>
            <Sparkles className="h-3.5 w-3.5" />
            {loading ? 'Diagnosing...' : 'AI Root Cause Analysis'}
          </Button>
        </div>
        <Textarea id="log-in" rows={8} className="font-mono text-xs" value={logs} onChange={(e) => setLogs(e.target.value)} />
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-semibold text-foreground">Instant Local Pattern Diagnosis</h2>
          {localSummary.causes.length === 0 ? (
            <StatusText tone="neutral">No signature patterns matched. Use AI Root Cause Analysis for unstructured logs.</StatusText>
          ) : (
            <ul className="list-disc pl-5 space-y-2 text-xs text-foreground leading-relaxed">
              {localSummary.causes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
          {localSummary.ips.length > 0 && (
            <div className="pt-2 border-t border-border text-xs">
              <span className="text-muted-foreground">Extracted IPs: </span>
              <span className="font-mono text-foreground">{localSummary.ips.join(', ')}</span>
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-semibold text-foreground">AI Root Cause &amp; Next Steps</h2>
          {aiAnalysis ? (
            <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-foreground">{aiAnalysis}</pre>
          ) : (
            <p className="text-xs text-muted-foreground">
              Click &ldquo;AI Root Cause Analysis&rdquo; above to correlate events across devices and generate verification commands.
            </p>
          )}
        </Card>
      </div>
    </ModuleShell>
  );
};
