import React, { useMemo, useState } from 'react';
import { Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, Select, Textarea } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { callAiEndpoint } from '../../lib/aiClient';
import { formatDate, generateId } from '../../lib/utils';

interface RunbookEntry {
  id: string;
  title: string;
  kind: 'Runbook' | 'Post-Incident Report';
  symptoms: string;
  body: string;
  createdAt: string;
}

const DEFAULT_RUNBOOKS: RunbookEntry[] = [
  {
    id: 'rb1',
    title: 'BGP Neighbor Flapping on ISP Primary Link',
    kind: 'Runbook',
    symptoms: 'bgp flap, hold timer expired, packet loss, isp1 down, route withdrawal',
    body: `## Detection\nVerify peer state via \`show bgp ipv4 unicast summary\` and interface CRC errors.\n\n## Mitigation\n1. Check optical Rx/Tx power on SFP transceiver.\n2. Shift outbound local-preference to Secondary ISP.\n3. Open carrier ticket with circuit ID and packet capture timestamps.`,
    createdAt: '2026-11-28',
  },
];

export const RunbookAssistantModule: React.FC = () => {
  const { data: entries, setData, replace } = useModuleState<RunbookEntry[]>('runbook-assistant', DEFAULT_RUNBOOKS);
  const [search, setSearch] = useState('');
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<RunbookEntry['kind']>('Runbook');
  const [symptoms, setSymptoms] = useState('');
  const [rawNotes, setRawNotes] = useState('');
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.symptoms.toLowerCase().includes(q) ||
        e.body.toLowerCase().includes(q),
    );
  }, [entries, search]);

  const handleGenerate = async () => {
    if (!rawNotes.trim()) return;
    setLoading(true);
    const res = await callAiEndpoint('runbook', rawNotes, { kind, title: title || 'Incident' });
    const text =
      res.text ||
      `## ${kind}: ${title || 'Untitled Incident'}\n\n### Symptoms & Detection\n${symptoms || 'See incident logs'}\n\n### Timeline & Observations\n${rawNotes
        .split('\n')
        .filter(Boolean)
        .map((l) => `- ${l}`)
        .join('\n')}\n\n### Mitigation & Follow-Up Actions\n- Verify service health and monitoring alerts\n- Document preventive guardrail in change backlog`;
    setDraft(text);
    setLoading(false);
    toast.success(res.provider === 'gemini' ? 'Structured via Gemini API.' : 'Structured using local template.');
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !(draft.trim() || rawNotes.trim())) return;
    setData((prev) => [
      {
        id: generateId(),
        title: title.trim(),
        kind,
        symptoms: symptoms.trim(),
        body: draft.trim() || rawNotes.trim(),
        createdAt: new Date().toISOString().slice(0, 10),
      },
      ...prev,
    ]);
    setTitle('');
    setSymptoms('');
    setRawNotes('');
    setDraft('');
    toast.success('Saved to searchable runbook library.');
  };

  return (
    <ModuleShell
      moduleId="runbook-assistant"
      exportData={entries}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as RunbookEntry[]);
      }}
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-6 p-5 space-y-4">
          <h2 className="text-sm font-semibold text-foreground">Turn Incident Notes Into Runbook / PIR</h2>
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <Label htmlFor="rb-title">Title</Label>
                <Input id="rb-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Core DNS Resolver Latency Spike" required />
              </div>
              <div>
                <Label htmlFor="rb-kind">Document Type</Label>
                <Select id="rb-kind" value={kind} onChange={(e) => setKind(e.target.value as RunbookEntry['kind'])}>
                  <option value="Runbook">Runbook</option>
                  <option value="Post-Incident Report">Post-Incident Report</option>
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor="rb-sym">Symptom Keywords (for on-call search)</Label>
              <Input id="rb-sym" value={symptoms} onChange={(e) => setSymptoms(e.target.value)} placeholder="SERVFAIL, high CPU, timeout, 502 Bad Gateway" />
            </div>
            <div>
              <Label htmlFor="rb-raw">Raw Incident Notes / Bridge Transcript</Label>
              <Textarea id="rb-raw" rows={5} value={rawNotes} onChange={(e) => setRawNotes(e.target.value)} placeholder="Paste rough commands, Slack bridge notes, or timeline events..." />
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => void handleGenerate()} disabled={loading}>
                <Sparkles className="h-3.5 w-3.5" />
                {loading ? 'Structuring...' : 'Structure with AI'}
              </Button>
              <Button type="submit" size="sm">
                <Plus className="h-3.5 w-3.5" />
                Save to Library
              </Button>
            </div>
            {draft && (
              <div>
                <Label htmlFor="rb-draft">Generated Document (Editable)</Label>
                <Textarea id="rb-draft" rows={7} className="font-mono text-xs" value={draft} onChange={(e) => setDraft(e.target.value)} />
              </div>
            )}
          </form>
        </Card>

        <div className="lg:col-span-6 space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search saved runbooks by symptom, error code, or service..."
              className="pl-9"
            />
          </div>

          {filtered.length === 0 ? (
            <EmptyState title="No matching runbooks" description="Save your first incident runbook or broaden your symptom search." />
          ) : (
            <div className="space-y-3">
              {filtered.map((item) => (
                <Card key={item.id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs text-muted-foreground">
                        {item.kind} · {formatDate(item.createdAt)}
                      </div>
                      <h3 className="text-sm font-semibold text-foreground mt-0.5">{item.title}</h3>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setData((p) => p.filter((x) => x.id !== item.id))}
                      aria-label={`Delete ${item.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                  {item.symptoms && (
                    <div className="text-xs text-primary font-mono">Symptoms: {item.symptoms}</div>
                  )}
                  <pre className="whitespace-pre-wrap font-sans text-xs text-muted-foreground leading-relaxed border-t border-border pt-2">
                    {item.body}
                  </pre>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>
    </ModuleShell>
  );
};
