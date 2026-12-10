import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Edit3,
  History,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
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
  Select,
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import { callAiEndpoint } from '../../lib/aiClient';
import {
  appendRunbookVersion,
  buildLocalRunbookTemplate,
  computeLineDiff,
  getRunbookReviewStatus,
  redactForRunbookAi,
  searchRunbooksBySymptom,
  slugifyRunbookTitle,
  type RunbookRecord,
  type RunbookVersion,
} from '../../lib/engines/runbookEngine';
import { downloadTextFile, formatDate, generateId } from '../../lib/utils';

function mapRawToRunbook(raw: Record<string, unknown>): RunbookRecord {
  const meta = (raw.meta && typeof raw.meta === 'object' ? raw.meta : {}) as Record<string, unknown>;
  const versions = Array.isArray(raw.versions)
    ? (raw.versions as RunbookVersion[])
    : Array.isArray(meta.versions)
      ? (meta.versions as RunbookVersion[])
      : [];
  return {
    id: String(raw.id || generateId()),
    slug: String(raw.slug || slugifyRunbookTitle(String(raw.title || 'runbook'))),
    title: String(raw.title || 'Untitled Runbook'),
    serviceName: String(raw.serviceName || raw.service_name || 'Core Platform'),
    severityTier: (String(raw.severityTier || raw.severity_tier || 'sev2') as RunbookRecord['severityTier']),
    kind: (String(meta.kind || raw.kind || 'Runbook') as RunbookRecord['kind']),
    summary: String(raw.summary || ''),
    symptoms: String(meta.symptoms || raw.symptoms || raw.summary || ''),
    bodyMarkdown: String(raw.bodyMarkdown || raw.body_markdown || raw.body || ''),
    status: (String(raw.status || 'active') as RunbookRecord['status']),
    lastReviewedAt: String(
      raw.lastReviewedAt ||
        raw.last_reviewed_at ||
        raw.updatedAt ||
        raw.updated_at ||
        raw.createdAt ||
        new Date().toISOString(),
    ),
    versions,
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : typeof raw.created_at === 'string' ? raw.created_at : undefined,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : typeof raw.updated_at === 'string' ? raw.updated_at : undefined,
  };
}

export const RunbookAssistantModule: React.FC = () => {
  const {
    items: rawItems,
    createItem,
    updateItem,
    deleteItem,
    importItems,
  } = useDbModuleCollection<{ id: string } & Record<string, unknown>>({
    moduleId: 'runbook-assistant',
  });
  const runbooks = useMemo(() => rawItems.map(mapRawToRunbook), [rawItems]);

  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [serviceName, setServiceName] = useState('Core Network');
  const [severityTier, setSeverityTier] = useState<RunbookRecord['severityTier']>('sev2');
  const [kind, setKind] = useState<RunbookRecord['kind']>('Runbook');
  const [symptoms, setSymptoms] = useState('');
  const [rawNotes, setRawNotes] = useState('');
  const [bodyMarkdown, setBodyMarkdown] = useState('');
  const [editNote, setEditNote] = useState('');
  const [redactBeforeAi, setRedactBeforeAi] = useState(true);
  const [loadingAi, setLoadingAi] = useState(false);
  const [historyTargetId, setHistoryTargetId] = useState<string | null>(null);

  const searchResults = useMemo(() => {
    const filteredBySev =
      severityFilter === 'all'
        ? runbooks
        : runbooks.filter((r) => r.severityTier === severityFilter);
    return searchRunbooksBySymptom(filteredBySev, search);
  }, [runbooks, search, severityFilter]);

  const staleCount = useMemo(
    () => runbooks.filter((r) => r.status === 'active' && getRunbookReviewStatus(r.lastReviewedAt).isStale).length,
    [runbooks],
  );

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setServiceName('Core Network');
    setSeverityTier('sev2');
    setKind('Runbook');
    setSymptoms('');
    setRawNotes('');
    setBodyMarkdown('');
    setEditNote('');
  };

  const handleLoadForEdit = (rb: RunbookRecord) => {
    setEditingId(rb.id);
    setTitle(rb.title);
    setServiceName(rb.serviceName);
    setSeverityTier(rb.severityTier);
    setKind(rb.kind);
    setSymptoms(rb.symptoms);
    setBodyMarkdown(rb.bodyMarkdown);
    setRawNotes('');
    setEditNote('');
  };

  const handleGenerateAi = async () => {
    const sourceText = rawNotes.trim() || bodyMarkdown.trim();
    if (!sourceText) {
      toast.error('Enter raw incident notes first.');
      return;
    }
    setLoadingAi(true);
    try {
      const prepared = redactBeforeAi
        ? redactForRunbookAi(sourceText)
        : { redacted: sourceText, redactions: 0 };

      const res = await callAiEndpoint('runbook', prepared.redacted, {
        kind,
        title: title || 'Incident',
        service: serviceName,
      });

      const generated =
        res.text ||
        buildLocalRunbookTemplate({
          title: title || 'Untitled Incident',
          kind,
          serviceName,
          symptoms,
          rawNotes: prepared.redacted,
        });
      setBodyMarkdown(generated);
      toast.success(
        res.provider === 'gemini'
          ? `Structured with Gemini${prepared.redactions > 0 ? ` (${prepared.redactions} sensitive token(s) redacted)` : ''}.`
          : 'Structured locally using SRE template.',
      );
    } finally {
      setLoadingAi(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalBody = bodyMarkdown.trim() || rawNotes.trim();
    if (!title.trim() || !finalBody) return;

    const nowIso = new Date().toISOString();
    if (editingId) {
      const existing = runbooks.find((r) => r.id === editingId);
      const nextVersions = existing
        ? appendRunbookVersion(
            existing.versions,
            {
              title: existing.title,
              symptoms: existing.symptoms,
              bodyMarkdown: existing.bodyMarkdown,
            },
            editNote.trim() || 'Updated runbook',
          )
        : [];
      await updateItem(editingId, {
        title: title.trim(),
        slug: slugifyRunbookTitle(title.trim()),
        serviceName: serviceName.trim() || 'Core Platform',
        severityTier,
        summary: symptoms.trim() || title.trim(),
        bodyMarkdown: finalBody,
        lastReviewedAt: nowIso,
        versions: nextVersions,
        meta: { kind, symptoms: symptoms.trim() },
      });
      toast.success('Runbook updated (previous version archived).');
    } else {
      await createItem({
        id: generateId(),
        slug: slugifyRunbookTitle(title.trim()),
        title: title.trim(),
        serviceName: serviceName.trim() || 'Core Platform',
        severityTier,
        summary: symptoms.trim() || title.trim(),
        bodyMarkdown: finalBody,
        status: 'active',
        lastReviewedAt: nowIso,
        versions: [],
        meta: { kind, symptoms: symptoms.trim() },
        tags: [severityTier, kind === 'Post-Incident Report' ? 'pir' : 'runbook'],
      });
      toast.success('Saved runbook to Postgres.');
    }
    resetForm();
  };

  const handleMarkReviewed = async (rb: RunbookRecord) => {
    await updateItem(rb.id, { lastReviewedAt: new Date().toISOString() });
    toast.success(`Marked "${rb.title}" reviewed today.`);
  };

  const handleRestoreVersion = async (rb: RunbookRecord, ver: RunbookVersion) => {
    const nextVersions = appendRunbookVersion(
      rb.versions,
      { title: rb.title, symptoms: rb.symptoms, bodyMarkdown: rb.bodyMarkdown },
      `Snapshot before restoring v${ver.version}`,
    );
    await updateItem(rb.id, {
      title: ver.title,
      summary: ver.symptoms,
      bodyMarkdown: ver.bodyMarkdown,
      versions: nextVersions,
      meta: { kind: rb.kind, symptoms: ver.symptoms },
    });
    toast.success(`Restored version v${ver.version}.`);
  };

  const historyTarget = useMemo(
    () => runbooks.find((r) => r.id === historyTargetId) || null,
    [runbooks, historyTargetId],
  );

  const csvRows = useMemo(
    () =>
      runbooks.map((r) => ({
        id: r.id,
        title: r.title,
        serviceName: r.serviceName,
        severityTier: r.severityTier,
        kind: r.kind,
        status: r.status,
        symptoms: r.symptoms,
        lastReviewedAt: r.lastReviewedAt.slice(0, 10),
        versionCount: r.versions.length,
        bodyMarkdown: r.bodyMarkdown,
      })),
    [runbooks],
  );

  const handleImportArray = (inc: unknown[]) => {
    const normalized = inc.map((row) => {
      const r = row as Record<string, unknown>;
      const t = String(r.title || 'Imported Runbook');
      const sym = String(r.symptoms || r.summary || '');
      return {
        id: String(r.id || generateId()),
        slug: String(r.slug || slugifyRunbookTitle(t)),
        title: t,
        serviceName: String(r.serviceName || r.service_name || 'Core Platform'),
        severityTier: String(r.severityTier || r.severity_tier || 'sev2'),
        summary: sym || t,
        bodyMarkdown: String(r.bodyMarkdown || r.body_markdown || r.body || ''),
        status: String(r.status || 'active'),
        lastReviewedAt: String(r.lastReviewedAt || r.last_reviewed_at || new Date().toISOString()),
        versions: Array.isArray(r.versions) ? r.versions : [],
        meta: { kind: String(r.kind || 'Runbook'), symptoms: sym },
      };
    });
    void importItems(normalized);
    toast.success(`Imported ${normalized.length} runbook(s).`);
  };

  return (
    <ModuleShell
      moduleId="runbook-assistant"
      exportData={runbooks}
      getCsvRows={() => csvRows}
      onImportCsv={(rows) => handleImportArray(rows)}
      onImportData={(inc) => {
        if (Array.isArray(inc)) handleImportArray(inc);
      }}
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Total Runbooks &amp; PIRs</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{runbooks.length}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">SEV-1 / SEV-2 Critical</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {runbooks.filter((r) => r.severityTier === 'sev1' || r.severityTier === 'sev2').length}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Stale Reviews (&gt;180d)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {staleCount}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Post-Incident Reports</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {runbooks.filter((r) => r.kind === 'Post-Incident Report').length}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-5 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">
              {editingId ? 'Edit Runbook (Creates New Revision)' : 'New Runbook / Post-Incident Report'}
            </h2>
            {editingId && (
              <Button variant="ghost" size="sm" onClick={resetForm}>
                Cancel Edit
              </Button>
            )}
          </div>

          <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
            <div>
              <Label htmlFor="rb-title">Title</Label>
              <Input
                id="rb-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. BGP Neighbor Flapping on ISP Primary"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label htmlFor="rb-service">Service / System</Label>
                <Input
                  id="rb-service"
                  value={serviceName}
                  onChange={(e) => setServiceName(e.target.value)}
                  placeholder="Edge Router"
                />
              </div>
              <div>
                <Label htmlFor="rb-sev">Severity</Label>
                <Select
                  id="rb-sev"
                  value={severityTier}
                  onChange={(e) => setSeverityTier(e.target.value as RunbookRecord['severityTier'])}
                >
                  <option value="sev1">SEV-1</option>
                  <option value="sev2">SEV-2</option>
                  <option value="sev3">SEV-3</option>
                  <option value="sev4">SEV-4</option>
                  <option value="maintenance">Maintenance</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="rb-kind">Type</Label>
                <Select
                  id="rb-kind"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as RunbookRecord['kind'])}
                >
                  <option value="Runbook">Runbook</option>
                  <option value="Post-Incident Report">Post-Incident Report</option>
                </Select>
              </div>
            </div>

            <div>
              <Label htmlFor="rb-sym">Symptom Keywords (typo-tolerant trigram search)</Label>
              <Input
                id="rb-sym"
                value={symptoms}
                onChange={(e) => setSymptoms(e.target.value)}
                placeholder="bgp flap, hold timer expired, SERVFAIL, 502 Bad Gateway"
              />
            </div>

            <div>
              <Label htmlFor="rb-raw">Raw Incident Notes / Bridge Transcript (Optional for AI)</Label>
              <Textarea
                id="rb-raw"
                rows={4}
                value={rawNotes}
                onChange={(e) => setRawNotes(e.target.value)}
                placeholder="Paste raw CLI outputs, alert payloads, or timeline events..."
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
              <input
                type="checkbox"
                checked={redactBeforeAi}
                onChange={(e) => setRedactBeforeAi(e.target.checked)}
                className="rounded border-border"
              />
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Redact IPs, emails, tokens &amp; keys locally before optional AI structuring
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleGenerateAi()}
                disabled={loadingAi}
              >
                <Sparkles className="h-3.5 w-3.5" />
                {loadingAi ? 'Structuring...' : 'Structure with AI / Template'}
              </Button>
              <Button type="submit" size="sm">
                <Plus className="h-3.5 w-3.5" />
                {editingId ? 'Save Revision' : 'Save to Library'}
              </Button>
            </div>

            {editingId && (
              <div>
                <Label htmlFor="rb-note">Revision Change Note</Label>
                <Input
                  id="rb-note"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="e.g. Updated rollback step for firmware v7.4"
                />
              </div>
            )}

            <div>
              <Label htmlFor="rb-body">Runbook / PIR Markdown Body</Label>
              <Textarea
                id="rb-body"
                rows={8}
                className="font-mono text-xs"
                value={bodyMarkdown}
                onChange={(e) => setBodyMarkdown(e.target.value)}
                placeholder="## Detection&#10;1. Run verification command..."
              />
            </div>
          </form>
        </Card>

        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Instant symptom search (tolerates typos, e.g. 'bpg flap' or 'servfal')..."
                className="pl-9"
              />
            </div>
            <Select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="sm:w-36"
            >
              <option value="all">All Severities</option>
              <option value="sev1">SEV-1</option>
              <option value="sev2">SEV-2</option>
              <option value="sev3">SEV-3</option>
              <option value="sev4">SEV-4</option>
              <option value="maintenance">Maintenance</option>
            </Select>
          </div>

          {historyTarget && (
            <Card className="p-4 space-y-3 border-primary/40">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Version History — {historyTarget.title}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {historyTarget.versions.length} archived revision(s)
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setHistoryTargetId(null)}>
                  Close
                </Button>
              </div>
              {historyTarget.versions.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No older revisions yet. Editing this runbook automatically creates snapshots here.
                </p>
              ) : (
                <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                  {historyTarget.versions.map((ver) => {
                    const diff = computeLineDiff(ver.bodyMarkdown, historyTarget.bodyMarkdown);
                    return (
                      <div key={ver.version} className="rounded-md border border-border p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div>
                            <span className="font-mono font-semibold">v{ver.version}</span> ·{' '}
                            <span>{ver.note}</span> ·{' '}
                            <span className="text-muted-foreground">{formatDate(ver.savedAt)}</span>
                          </div>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleRestoreVersion(historyTarget, ver)}
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore
                          </Button>
                        </div>
                        <div className="rounded bg-muted/40 p-2 font-mono text-[11px] max-h-32 overflow-y-auto space-y-0.5">
                          {diff.slice(0, 20).map((d, idx) => (
                            <div
                              key={idx}
                              className={
                                d.kind === 'added'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : d.kind === 'removed'
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-muted-foreground'
                              }
                            >
                              {d.kind === 'added' ? '+ ' : d.kind === 'removed' ? '- ' : '  '}
                              {d.text}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          )}

          {searchResults.length === 0 ? (
            <EmptyState
              title="No matching runbooks"
              description="Save your first incident runbook or broaden your symptom query."
            />
          ) : (
            <div className="space-y-3">
              {searchResults.map(({ runbook: item, matchedTerms }) => {
                const review = getRunbookReviewStatus(item.lastReviewedAt);
                return (
                  <Card key={item.id} className="p-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <Badge tone={item.severityTier === 'sev1' ? 'danger' : item.severityTier === 'sev2' ? 'warn' : 'neutral'}>
                            {item.severityTier.toUpperCase()}
                          </Badge>
                          <span className="font-medium text-foreground">{item.serviceName}</span>
                          <span className="text-muted-foreground">· {item.kind}</span>
                          <span className="text-muted-foreground">·</span>
                          <StatusText tone={review.tone}>{review.label}</StatusText>
                        </div>
                        <h3 className="text-sm font-semibold text-foreground">{item.title}</h3>
                      </div>

                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Mark reviewed today"
                          onClick={() => void handleMarkReviewed(item)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Edit runbook"
                          onClick={() => handleLoadForEdit(item)}
                        >
                          <Edit3 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          title={`Version history (${item.versions.length})`}
                          onClick={() =>
                            setHistoryTargetId((cur) => (cur === item.id ? null : item.id))
                          }
                        >
                          <History className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Export Markdown"
                          onClick={() =>
                            downloadTextFile(
                              `${item.slug}.md`,
                              `# ${item.title}\n\n**Service:** ${item.serviceName} | **Severity:** ${item.severityTier.toUpperCase()}\n\n**Symptoms:** ${item.symptoms}\n\n${item.bodyMarkdown}`,
                              'text/markdown',
                            )
                          }
                        >
                          <Download className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Print / Save PDF"
                          onClick={() => window.print()}
                        >
                          <Printer className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Delete ${item.title}`}
                          onClick={() => void deleteItem(item.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    </div>

                    {item.symptoms && (
                      <div className="text-xs font-mono text-primary">Symptoms: {item.symptoms}</div>
                    )}
                    {matchedTerms.length > 0 && (
                      <div className="text-[11px] text-muted-foreground">
                        Matched: {matchedTerms.join(', ')}
                      </div>
                    )}
                    <pre className="whitespace-pre-wrap font-sans text-xs text-muted-foreground leading-relaxed border-t border-border pt-2.5">
                      {item.bodyMarkdown}
                    </pre>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </ModuleShell>
  );
};
