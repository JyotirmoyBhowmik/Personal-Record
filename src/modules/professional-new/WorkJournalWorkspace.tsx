import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Copy,
  Download,
  FileSpreadsheet,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, Input, Label, Select, Textarea } from '../../components/ui/primitives';
import { usePostgresCollection } from '../../hooks/usePostgresCollection';
import { apiFetch } from '../../lib/csrf-client';
import {
  compileWorkJournalReviewPack,
  redactSensitiveTextForAi,
  type WorkJournalRecord,
} from '../../lib/engines/professionalModulesEngine';

const KIND_LABELS: Record<string, string> = {
  daily: 'Daily Log',
  weekly: 'Weekly Rollup',
  win: 'Win / Impact',
  adr: 'Decision (ADR)',
  incident_note: 'Incident Note',
  one_on_one: '1:1 Notes',
};

export const WorkJournalWorkspace: React.FC = () => {
  const [tab, setTab] = useState<'log' | 'review-pack'>('log');
  const col = usePostgresCollection<WorkJournalRecord>('work-journal', { pageSize: 200 });

  // Quick capture & full entry form
  const [entryDate, setEntryDate] = useState(new Date().toISOString().slice(0, 10));
  const [entryKind, setEntryKind] = useState('daily');
  const [title, setTitle] = useState('');
  const [projectName, setProjectName] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [body, setBody] = useState('');
  const [outcomes, setOutcomes] = useState('');
  const [metrics, setMetrics] = useState('');
  const [incidents, setIncidents] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Filter
  const [kindFilter, setKindFilter] = useState('all');
  const [searchText, setSearchText] = useState('');

  // Review Pack state
  const defaultFrom = useMemo(() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 90);
    return d.toISOString().slice(0, 10);
  }, []);
  const [fromDate, setFromDate] = useState(defaultFrom);
  const [toDate, setToDate] = useState(new Date().toISOString().slice(0, 10));
  const [aiSummary, setAiSummary] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [lastRedactionCount, setLastRedactionCount] = useState<number | null>(null);

  const reviewPack = useMemo(
    () => compileWorkJournalReviewPack(col.items, fromDate, toDate),
    [col.items, fromDate, toDate],
  );

  const visibleEntries = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return col.items.filter((e) => {
      if (kindFilter !== 'all' && e.entryKind !== kindFilter) return false;
      if (q) {
        const hay = `${e.title} ${e.body} ${e.outcomes || ''} ${e.metrics || ''} ${e.incidents || ''} ${e.projectName || ''} ${(e.tags || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [col.items, kindFilter, searchText]);

  const handleQuickCapture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return toast.error('Headline is required.');
    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    await col.createItem({
      entryDate,
      entryKind,
      title: title.trim(),
      projectName: projectName.trim() || null,
      body: body.trim() || title.trim(),
      outcomes: outcomes.trim() || null,
      metrics: metrics.trim() || null,
      incidents: incidents.trim() || null,
      tags,
    });
    setTitle('');
    setBody('');
    setOutcomes('');
    setMetrics('');
    setIncidents('');
    toast.success('Journal entry captured.');
  };

  const handleAiPolish = async () => {
    if (reviewPack.entryCount === 0) {
      return toast.error('No journal entries in the selected date range.');
    }
    setAiBusy(true);
    try {
      const { redacted, redactionCount } = redactSensitiveTextForAi(reviewPack.markdown);
      setLastRedactionCount(redactionCount);
      const res = await apiFetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: 'generic',
          prompt: `Synthesize the following redacted engineering work journal review pack into a concise, executive-ready performance appraisal summary with sections: Key Impact, Quantified Outcomes, Reliability & Incident Leadership, and Growth Themes. Do not invent facts.\n\n${redacted}`,
        }),
      });
      const json = (await res.json()) as { text?: string; output?: string; error?: string };
      if (!res.ok) {
        throw new Error(json.error || `AI service returned HTTP ${res.status}`);
      }
      setAiSummary(json.text || json.output || 'AI returned an empty summary.');
      toast.success(`AI summary generated (${redactionCount} sensitive token(s) redacted client-side).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Optional AI summary unavailable right now.');
    } finally {
      setAiBusy(false);
    }
  };

  const downloadMarkdown = (content: string, name: string) => {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <ModuleShell moduleId="work-journal">
      <div className="space-y-5">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Card className="p-3">
            <div className="text-[11px] text-muted-foreground">Total Entries</div>
            <div className="text-lg font-semibold tabular-nums">{col.items.length}</div>
          </Card>
          <Card className="p-3">
            <div className="text-[11px] text-muted-foreground">Wins &amp; Outcomes</div>
            <div className="text-lg font-semibold tabular-nums text-emerald-600">
              {col.items.filter((e) => e.entryKind === 'win' || Boolean(e.outcomes)).length}
            </div>
          </Card>
          <Card className="p-3">
            <div className="text-[11px] text-muted-foreground">Metrics Logged</div>
            <div className="text-lg font-semibold tabular-nums">
              {col.items.filter((e) => Boolean(e.metrics)).length}
            </div>
          </Card>
          <Card className="p-3">
            <div className="text-[11px] text-muted-foreground">Incident Notes</div>
            <div className="text-lg font-semibold tabular-nums">
              {col.items.filter((e) => e.entryKind === 'incident_note' || Boolean(e.incidents)).length}
            </div>
          </Card>
        </div>

        <div className="flex gap-2 border-b border-border pb-2">
          <Button type="button" size="sm" variant={tab === 'log' ? 'default' : 'outline'} onClick={() => setTab('log')}>
            <BookOpen className="h-3.5 w-3.5" />
            <span>Journal &amp; Quick Capture</span>
          </Button>
          <Button type="button" size="sm" variant={tab === 'review-pack' ? 'default' : 'outline'} onClick={() => setTab('review-pack')}>
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Appraisal Review Pack</span>
          </Button>
        </div>

        {tab === 'log' && (
          <div className="space-y-4">
            {/* Quick Capture */}
            <Card className="p-4 space-y-3 border-primary/20 bg-primary/[0.02]">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-foreground">Quick Capture</h3>
                <Button type="button" size="sm" variant="ghost" onClick={() => setShowAdvanced(!showAdvanced)}>
                  {showAdvanced ? 'Hide Outcomes / Metrics / Incidents' : '+ Outcomes / Metrics / Incidents'}
                </Button>
              </div>
              <form onSubmit={(e) => void handleQuickCapture(e)} className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  <Input type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} required />
                  <Select value={entryKind} onChange={(e) => setEntryKind(e.target.value)}>
                    {Object.entries(KIND_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                  <Input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="What I did / headline..."
                    className="lg:col-span-2"
                    required
                  />
                  <Button type="submit" size="sm">
                    <Plus className="h-3.5 w-3.5" />
                    <span>Capture</span>
                  </Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <Input
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="Project / System (optional)"
                  />
                  <Input
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                    placeholder="Tags (comma separated, e.g. reliability, migration, cost)"
                  />
                </div>
                <Textarea
                  rows={2}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Details: what I shipped, unblocked, or decided..."
                />
                {showAdvanced && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    <div>
                      <Label>Outcomes</Label>
                      <Textarea
                        rows={2}
                        value={outcomes}
                        onChange={(e) => setOutcomes(e.target.value)}
                        placeholder="Concrete business or team outcome..."
                      />
                    </div>
                    <div>
                      <Label>Metrics</Label>
                      <Textarea
                        rows={2}
                        value={metrics}
                        onChange={(e) => setMetrics(e.target.value)}
                        placeholder="e.g. P95 latency -42%, saved $650/mo..."
                      />
                    </div>
                    <div>
                      <Label>Incidents</Label>
                      <Textarea
                        rows={2}
                        value={incidents}
                        onChange={(e) => setIncidents(e.target.value)}
                        placeholder="SEV tickets, mitigations, follow-ups..."
                      />
                    </div>
                  </div>
                )}
              </form>
            </Card>

            {/* Filter Strip */}
            <div className="flex flex-wrap gap-2">
              <Input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Filter entries by title, metric, tag, or project..."
                className="flex-1 min-w-[220px]"
              />
              <Select value={kindFilter} onChange={(e) => setKindFilter(e.target.value)} className="w-44">
                <option value="all">All Entry Types</option>
                {Object.entries(KIND_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </div>

            {/* Entries Feed */}
            <Card className="divide-y divide-border">
              {visibleEntries.map((entry) => (
                <div key={entry.id} className="p-3.5 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-muted-foreground">{String(entry.entryDate).slice(0, 10)}</span>
                      <Badge tone={entry.entryKind === 'win' ? 'ok' : entry.entryKind === 'incident_note' ? 'warn' : 'neutral'}>
                        {KIND_LABELS[entry.entryKind] ?? entry.entryKind}
                      </Badge>
                      <span className="text-sm font-semibold text-foreground">{entry.title}</span>
                      {entry.projectName && <span className="text-muted-foreground">· {entry.projectName}</span>}
                    </div>
                    <Button type="button" size="sm" variant="ghost" onClick={() => void col.deleteItem(entry.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                  <p className="text-muted-foreground whitespace-pre-wrap">{entry.body}</p>
                  {entry.outcomes && (
                    <div className="text-emerald-700 dark:text-emerald-400">
                      <span className="font-semibold">Outcome:</span> {entry.outcomes}
                    </div>
                  )}
                  {entry.metrics && (
                    <div className="text-primary">
                      <span className="font-semibold">Metrics:</span> {entry.metrics}
                    </div>
                  )}
                  {entry.incidents && (
                    <div className="text-amber-700 dark:text-amber-400">
                      <span className="font-semibold">Incidents:</span> {entry.incidents}
                    </div>
                  )}
                  {(entry.tags ?? []).length > 0 && (
                    <div className="text-[11px] font-mono text-muted-foreground">
                      {(entry.tags ?? []).map((t) => `#${t}`).join('  ')}
                    </div>
                  )}
                </div>
              ))}
              {visibleEntries.length === 0 && (
                <div className="p-6 text-center text-xs text-muted-foreground">No journal entries yet.</div>
              )}
            </Card>
          </div>
        )}

        {tab === 'review-pack' && (
          <div className="space-y-4">
            <Card className="p-4 space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <Label>From Date</Label>
                    <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>To Date</Label>
                    <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void navigator.clipboard.writeText(reviewPack.markdown);
                      toast.success('Review Pack Markdown copied.');
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy Markdown</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => downloadMarkdown(reviewPack.markdown, `review-pack-${fromDate}-to-${toDate}.md`)}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download .md</span>
                  </Button>
                  <Button type="button" size="sm" onClick={() => void handleAiPolish()} disabled={aiBusy}>
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{aiBusy ? 'Redacting & Summarizing...' : 'Optional AI Summary (Redacted)'}</span>
                  </Button>
                </div>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span>
                  Deterministic Review Pack compiles 100% locally in your browser. Optional AI summary automatically
                  redacts emails, IPs, phones, PAN/IDs, JWTs, and secrets before calling /api/ai.
                  {lastRedactionCount !== null ? ` Last run redacted ${lastRedactionCount} item(s).` : ''}
                </span>
              </div>
            </Card>

            {aiSummary && (
              <Card className="p-4 space-y-2 border-primary/30 bg-primary/5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-foreground">AI Executive Appraisal Summary (from Redacted Pack)</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      void navigator.clipboard.writeText(aiSummary);
                      toast.success('AI summary copied.');
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <pre className="whitespace-pre-wrap text-xs text-foreground font-sans leading-relaxed">{aiSummary}</pre>
              </Card>
            )}

            <Card className="p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  Compiled {reviewPack.entryCount} entries · {reviewPack.winsCount} outcomes/wins ·{' '}
                  {reviewPack.incidentsCount} incidents
                </span>
              </div>
              <pre className="whitespace-pre-wrap text-xs font-mono bg-muted/30 rounded-md border border-border p-3.5 max-h-[480px] overflow-y-auto">
                {reviewPack.markdown}
              </pre>
            </Card>
          </div>
        )}
      </div>
    </ModuleShell>
  );
};

export default WorkJournalWorkspace;
