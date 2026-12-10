import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Calendar,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  Input,
  Label,
  SegmentedTabs,
  Select,
  Textarea,
} from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { callAiEndpoint } from '../../lib/aiClient';
import { downloadTextFile } from '../../lib/utils';
import {
  DEFAULT_INBOX_TRIAGE_STATE,
  EXAMPLE_EMAIL_THREAD,
  STARTER_WRITING_SAMPLES,
  TRIAGE_TONES,
  buildLocalTriageFallback,
  deleteTriageItemFromPostgres,
  deleteWritingSampleFromPostgres,
  exportInboxTriageCsv,
  fetchTriageItemsFromPostgres,
  fetchWritingSamplesFromPostgres,
  formatWritingSamplesForPrompt,
  parseAiTriageResponse,
  parseInboxTriageCsv,
  redactEmailThreadPii,
  syncTriageItemToPostgres,
  syncWritingSampleToPostgres,
  urgencyToPriorityScore,
  type InboxTriageModuleState,
  type SavedInboxTriageItem,
  type TriageAnalysis,
  type TriageStatus,
  type TriageUrgency,
  type WritingSample,
} from '../../lib/engines/inboxTriageEngine';

type TriageTab = 'triage' | 'saved' | 'samples';

function normalizeState(raw: unknown): InboxTriageModuleState {
  // Backwards-compatible migration from legacy array state
  if (Array.isArray(raw)) {
    return {
      ...DEFAULT_INBOX_TRIAGE_STATE,
      savedItems: raw.map((item: Record<string, unknown>) => ({
        id: String(item.id ?? Date.now()),
        sender: '',
        subject: String(item.inputSnippet ?? 'Saved Triage').slice(0, 90),
        snippet: String(item.inputSnippet ?? ''),
        tone: String(item.tone ?? 'Direct & Architectural'),
        urgency: 'medium',
        quadrant: 'schedule',
        priorityScore: 55,
        dueDate: '',
        summary: [],
        deadlines: [],
        actionItems: [],
        suggestedReply: String(item.output ?? ''),
        status: 'action_needed',
        redactionSummary: 'Legacy entry',
        provider: 'local',
        tags: [],
        createdAt: String(item.createdAt ?? new Date().toISOString()),
        updatedAt: String(item.createdAt ?? new Date().toISOString()),
      })),
    };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Partial<InboxTriageModuleState>;
    return {
      savedItems: Array.isArray(obj.savedItems) ? obj.savedItems : [],
      writingSamples: Array.isArray(obj.writingSamples) ? obj.writingSamples : [],
      autoRedactPii: obj.autoRedactPii ?? true,
      redactIndianIds: obj.redactIndianIds ?? true,
    };
  }
  return DEFAULT_INBOX_TRIAGE_STATE;
}

const URGENCY_BADGE: Record<TriageUrgency, 'danger' | 'warn' | 'neutral' | 'ok'> = {
  critical: 'danger',
  high: 'warn',
  medium: 'neutral',
  low: 'ok',
};

export const InboxTriageModule: React.FC = () => {
  const { data: rawState, setData, replace } = useModuleState<InboxTriageModuleState>(
    'inbox-triage',
    DEFAULT_INBOX_TRIAGE_STATE,
  );
  const state = useMemo(() => normalizeState(rawState), [rawState]);

  const [tab, setTab] = useState<TriageTab>('triage');
  const [thread, setThread] = useState('');
  const [tone, setTone] = useState<string>(TRIAGE_TONES[0]);
  const [showRedactedPreview, setShowRedactedPreview] = useState(false);
  const [loading, setLoading] = useState(false);
  const [analysis, setAnalysis] = useState<TriageAnalysis | null>(null);
  const [editedSubject, setEditedSubject] = useState('');
  const [editedDueDate, setEditedDueDate] = useState('');
  const [editedReply, setEditedReply] = useState('');
  const [savedNoticeId, setSavedNoticeId] = useState<string | null>(null);

  // Saved history filter
  const [statusFilter, setStatusFilter] = useState<TriageStatus | 'all'>('all');
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  // New writing sample form
  const [sampleTitle, setSampleTitle] = useState('');
  const [sampleTone, setSampleTone] = useState<string>(TRIAGE_TONES[0]);
  const [sampleText, setSampleText] = useState('');

  // Hydrate opt-in saved triages & writing samples from Postgres on mount
  useEffect(() => {
    let active = true;
    void Promise.all([fetchTriageItemsFromPostgres(), fetchWritingSamplesFromPostgres()]).then(
      ([pgItems, pgSamples]) => {
        if (!active) return;
        if ((!pgItems || pgItems.length === 0) && (!pgSamples || pgSamples.length === 0)) return;
        setData((prevRaw) => {
          const prev = normalizeState(prevRaw);
          const itemMap = new Map(prev.savedItems.map((i) => [i.id, i]));
          for (const item of pgItems ?? []) {
            const existing = itemMap.get(item.id);
            if (!existing || item.updatedAt >= existing.updatedAt) itemMap.set(item.id, item);
          }
          const sampleMap = new Map(prev.writingSamples.map((s) => [s.id, s]));
          for (const s of pgSamples ?? []) {
            const existing = sampleMap.get(s.id);
            if (!existing || s.updatedAt >= existing.updatedAt) sampleMap.set(s.id, s);
          }
          return {
            ...prev,
            savedItems: Array.from(itemMap.values()).sort((a, b) =>
              b.updatedAt.localeCompare(a.updatedAt),
            ),
            writingSamples: Array.from(sampleMap.values()).slice(0, 5),
          };
        });
      },
    );
    return () => {
      active = false;
    };
  }, [setData]);

  // Real-time client-side PII redaction preview
  const redaction = useMemo(
    () =>
      redactEmailThreadPii(thread, {
        redactEmailsAndPhones: state.autoRedactPii,
        redactIndianIds: state.redactIndianIds,
      }),
    [thread, state.autoRedactPii, state.redactIndianIds],
  );

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thread.trim() || loading) return;
    setLoading(true);
    setSavedNoticeId(null);

    const payloadText = redaction.redactedText;
    const writingSamplesText = formatWritingSamplesForPrompt(state.writingSamples);

    const res = await callAiEndpoint('inbox_triage', payloadText, {
      tone,
      format: 'json',
      ...(writingSamplesText ? { writingSamples: writingSamplesText } : {}),
    });

    let result: TriageAnalysis | null = null;
    if (res.provider === 'gemini' && res.text) {
      result = parseAiTriageResponse(res.text, payloadText);
    }
    if (!result) {
      result = buildLocalTriageFallback(
        payloadText,
        tone,
        state.writingSamples,
        res.warning ||
          (res.provider === 'gemini'
            ? 'AI returned non-JSON output — structured local extraction was used.'
            : 'AI key is not configured on the server. Showing transparent local offline triage.'),
      );
    }

    setAnalysis(result);
    setEditedSubject(result.subject);
    setEditedDueDate(result.dueDate);
    setEditedReply(result.draftReply);
    setLoading(false);
  };

  // Explicit opt-in save to Postgres (never saves pasted threads automatically)
  const handleSaveTriage = () => {
    if (!analysis) return;
    const now = new Date().toISOString();
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `triage-${Date.now()}`;

    const redactionSummary =
      redaction.totalRedactions > 0
        ? `Redacted ${redaction.emailCount} email(s), ${redaction.phoneCount} phone(s)${
            redaction.idCount > 0 ? `, ${redaction.idCount} ID(s)` : ''
          }`
        : state.autoRedactPii
          ? 'No PII detected'
          : 'Redaction disabled';

    const record: SavedInboxTriageItem = {
      id,
      sender: analysis.sender,
      subject: editedSubject.trim() || analysis.subject,
      snippet: redaction.redactedText.slice(0, 220),
      tone,
      urgency: analysis.urgency,
      quadrant: analysis.quadrant,
      priorityScore: urgencyToPriorityScore(analysis.urgency),
      dueDate: editedDueDate,
      summary: analysis.summary,
      deadlines: analysis.deadlines,
      actionItems: analysis.actionItems,
      suggestedReply: editedReply,
      status: analysis.actionItems.length > 0 ? 'action_needed' : 'untriaged',
      redactionSummary,
      provider: analysis.provider,
      tags: [analysis.urgency, analysis.quadrant],
      createdAt: now,
      updatedAt: now,
    };

    setData((prevRaw) => {
      const prev = normalizeState(prevRaw);
      return {
        ...prev,
        savedItems: [record, ...prev.savedItems],
      };
    });
    void syncTriageItemToPostgres(record);
    setSavedNoticeId(id);
    toast.success('Saved redacted triage to Postgres history.');
  };

  const handleToggleAnalysisAction = (actionId: string) => {
    setAnalysis((prev) =>
      prev
        ? {
            ...prev,
            actionItems: prev.actionItems.map((a) =>
              a.id === actionId ? { ...a, done: !a.done } : a,
            ),
          }
        : null,
    );
  };

  const handleUpdateSavedStatus = (id: string, status: TriageStatus) => {
    const now = new Date().toISOString();
    let updatedItem: SavedInboxTriageItem | null = null;
    setData((prevRaw) => {
      const prev = normalizeState(prevRaw);
      return {
        ...prev,
        savedItems: prev.savedItems.map((item) => {
          if (item.id !== id) return item;
          updatedItem = { ...item, status, updatedAt: now };
          return updatedItem;
        }),
      };
    });
    if (updatedItem) void syncTriageItemToPostgres(updatedItem);
  };

  const handleDeleteSaved = (id: string) => {
    setData((prevRaw) => {
      const prev = normalizeState(prevRaw);
      return {
        ...prev,
        savedItems: prev.savedItems.filter((i) => i.id !== id),
      };
    });
    void deleteTriageItemFromPostgres(id);
    toast.success('Removed triage record.');
  };

  const handleAddSample = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sampleTitle.trim() || !sampleText.trim()) return;
    if (state.writingSamples.length >= 5) {
      toast.error('You can save up to 5 writing samples. Delete one to add another.');
      return;
    }
    const now = new Date().toISOString();
    const sample: WritingSample = {
      id:
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `ws-${Date.now()}`,
      title: sampleTitle.trim(),
      tone: sampleTone,
      sampleText: sampleText.trim(),
      createdAt: now,
      updatedAt: now,
    };
    setData((prevRaw) => {
      const prev = normalizeState(prevRaw);
      return {
        ...prev,
        writingSamples: [...prev.writingSamples, sample].slice(0, 5),
      };
    });
    void syncWritingSampleToPostgres(sample);
    setSampleTitle('');
    setSampleText('');
    toast.success('Writing sample saved to Postgres.');
  };

  const handleLoadStarterSamples = () => {
    const now = new Date().toISOString();
    const existingTitles = new Set(state.writingSamples.map((s) => s.title.toLowerCase()));
    const availableSlots = Math.max(0, 5 - state.writingSamples.length);
    if (availableSlots === 0) {
      toast.info('You already have 5 writing samples saved.');
      return;
    }
    const additions: WritingSample[] = STARTER_WRITING_SAMPLES.filter(
      (s) => !existingTitles.has(s.title.toLowerCase()),
    )
      .slice(0, availableSlots)
      .map((s) => ({
        id:
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `ws-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: s.title,
        tone: s.tone,
        sampleText: s.sampleText,
        createdAt: now,
        updatedAt: now,
      }));

    if (additions.length === 0) {
      toast.info('Starter samples are already loaded.');
      return;
    }
    setData((prevRaw) => {
      const prev = normalizeState(prevRaw);
      return {
        ...prev,
        writingSamples: [...prev.writingSamples, ...additions].slice(0, 5),
      };
    });
    for (const s of additions) void syncWritingSampleToPostgres(s);
    toast.success(`Added ${additions.length} starter writing sample(s).`);
  };

  const handleDeleteSample = (id: string) => {
    setData((prevRaw) => {
      const prev = normalizeState(prevRaw);
      return {
        ...prev,
        writingSamples: prev.writingSamples.filter((s) => s.id !== id),
      };
    });
    void deleteWritingSampleFromPostgres(id);
    toast.success('Writing sample deleted.');
  };

  const handleCsvExport = () => {
    const csv = exportInboxTriageCsv(state.savedItems);
    downloadTextFile(`inbox-triage-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    toast.success(`Exported ${state.savedItems.length} saved triage(s) to CSV.`);
  };

  const handleCsvImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseInboxTriageCsv(text);
      if (imported.length === 0) {
        toast.error('No valid triage rows found in CSV.');
        return;
      }
      setData((prevRaw) => {
        const prev = normalizeState(prevRaw);
        const map = new Map(prev.savedItems.map((i) => [i.id, i]));
        for (const i of imported) map.set(i.id, i);
        return { ...prev, savedItems: Array.from(map.values()) };
      });
      for (const i of imported) void syncTriageItemToPostgres(i);
      toast.success(`Imported ${imported.length} triage item(s).`);
    } catch {
      toast.error('Failed to parse CSV file.');
    } finally {
      e.target.value = '';
    }
  };

  const filteredSaved = useMemo(
    () =>
      statusFilter === 'all'
        ? state.savedItems
        : state.savedItems.filter((i) => i.status === statusFilter),
    [state.savedItems, statusFilter],
  );

  return (
    <ModuleShell
      moduleId="inbox-triage"
      exportData={state}
      onImportData={(inc) => {
        const next = normalizeState(inc);
        void replace(next);
        for (const item of next.savedItems) void syncTriageItemToPostgres(item);
        for (const s of next.writingSamples) void syncWritingSampleToPostgres(s);
      }}
      actions={
        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'triage', label: 'Triage Thread' },
            { value: 'saved', label: `Saved (${state.savedItems.length})` },
            { value: 'samples', label: `Writing Samples (${state.writingSamples.length}/5)` },
          ]}
        />
      }
    >
      {/* TAB 1: TRIAGE THREAD */}
      {tab === 'triage' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-6 p-5 space-y-4">
            <form onSubmit={(e) => void handleAnalyze(e)} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  <ShieldCheck className="h-4 w-4" />
                  <span>
                    {state.autoRedactPii
                      ? 'Auto-redacting emails & phone numbers before AI'
                      : 'PII auto-redaction paused'}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setThread(EXAMPLE_EMAIL_THREAD)}
                >
                  Load Example Thread
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="triage-tone">Reply Tone</Label>
                  <Select id="triage-tone" value={tone} onChange={(e) => setTone(e.target.value)}>
                    {TRIAGE_TONES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex flex-col justify-end space-y-1.5 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-foreground">
                    <input
                      type="checkbox"
                      checked={state.autoRedactPii}
                      onChange={(e) =>
                        setData((prevRaw) => ({
                          ...normalizeState(prevRaw),
                          autoRedactPii: e.target.checked,
                        }))
                      }
                      className="rounded border-border"
                    />
                    Redact emails &amp; phone numbers
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={state.redactIndianIds}
                      onChange={(e) =>
                        setData((prevRaw) => ({
                          ...normalizeState(prevRaw),
                          redactIndianIds: e.target.checked,
                        }))
                      }
                      className="rounded border-border"
                    />
                    Also mask PAN / 12-digit IDs
                  </label>
                </div>
              </div>

              <div>
                <Label htmlFor="triage-thread">Paste Email Thread</Label>
                <Textarea
                  id="triage-thread"
                  rows={10}
                  value={thread}
                  onChange={(e) => setThread(e.target.value)}
                  placeholder="Paste the email chain here. Emails and phone numbers are scrubbed in your browser before any AI request."
                  required
                />
              </div>

              {/* Live Redaction Counter & Preview Toggle */}
              {thread.trim() && (
                <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      Scrubbed before AI:{' '}
                      <strong className="text-foreground">
                        {redaction.emailCount} email(s), {redaction.phoneCount} phone(s)
                        {redaction.idCount > 0 ? `, ${redaction.idCount} ID(s)` : ''}
                      </strong>{' '}
                      · Voice samples: <strong>{state.writingSamples.length}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowRedactedPreview((v) => !v)}
                      className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
                    >
                      {showRedactedPreview ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" />
                          Hide Preview
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" />
                          Inspect Sent Text
                        </>
                      )}
                    </button>
                  </div>
                  {showRedactedPreview && (
                    <pre className="whitespace-pre-wrap rounded border border-border bg-background p-2.5 text-[11px] font-mono text-muted-foreground max-h-40 overflow-y-auto">
                      {redaction.redactedText}
                    </pre>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  Privacy-first: threads are not saved unless you click Save.
                </span>
                <Button type="submit" disabled={loading || !thread.trim()}>
                  <Sparkles className="h-4 w-4" />
                  {loading ? 'Triaging...' : 'Summarize & Draft Reply'}
                </Button>
              </div>
            </form>
          </Card>

          {/* Right Pane: Structured Triage Result */}
          <Card className="lg:col-span-6 p-5 flex flex-col justify-between space-y-4">
            {!analysis ? (
              <div className="py-14 text-center space-y-2">
                <FileText className="h-8 w-8 text-muted-foreground mx-auto" />
                <p className="text-sm font-medium text-foreground">Ready to triage your thread</p>
                <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                  Paste an email thread on the left to extract summary bullets, urgency, deadlines, action items, and a draft reply matched to your saved writing samples.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                  <div className="flex items-center gap-2">
                    <Badge tone={URGENCY_BADGE[analysis.urgency]}>
                      Urgency: {analysis.urgency.toUpperCase()}
                    </Badge>
                    <Badge tone="neutral">{analysis.quadrant.replace('_', ' ')}</Badge>
                    <span className="text-[11px] text-muted-foreground">
                      {analysis.provider === 'gemini' ? 'Gemini AI' : 'Offline Local Triage'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleSaveTriage}
                      disabled={Boolean(savedNoticeId)}
                    >
                      {savedNoticeId ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Saved
                        </>
                      ) : (
                        <>
                          <BookmarkPlus className="h-3.5 w-3.5" />
                          Save to History
                        </>
                      )}
                    </Button>
                  </div>
                </div>

                {analysis.warning && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-foreground">
                    <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>{analysis.warning}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <Label htmlFor="triage-subj">Subject</Label>
                    <Input
                      id="triage-subj"
                      value={editedSubject}
                      onChange={(e) => setEditedSubject(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="triage-due">Follow-up Due Date</Label>
                    <Input
                      id="triage-due"
                      type="date"
                      value={editedDueDate}
                      onChange={(e) => setEditedDueDate(e.target.value)}
                    />
                  </div>
                </div>

                {/* Summary */}
                <div className="space-y-1.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Summary
                  </h3>
                  <ul className="list-disc pl-5 space-y-1 text-sm text-foreground">
                    {analysis.summary.map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ul>
                </div>

                {/* Deadlines */}
                {analysis.deadlines.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Detected Deadlines
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {analysis.deadlines.map((d, idx) => (
                        <Badge key={idx} tone="warn">
                          <Calendar className="h-3 w-3 mr-1 inline" />
                          {d.date ? `${d.date} · ` : ''}
                          {d.label.slice(0, 50)}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {/* Action Items */}
                {analysis.actionItems.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Action Items
                    </h3>
                    <div className="space-y-1.5">
                      {analysis.actionItems.map((a) => (
                        <label
                          key={a.id}
                          className="flex items-start gap-2 rounded-md border border-border/70 bg-muted/20 px-2.5 py-2 text-sm cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={a.done}
                            onChange={() => handleToggleAnalysisAction(a.id)}
                            className="mt-1 rounded border-border"
                          />
                          <span className={a.done ? 'line-through text-muted-foreground' : 'text-foreground'}>
                            {a.task}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {/* Draft Reply */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="triage-draft" className="mb-0">
                      Draft Reply ({tone})
                    </Label>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        void navigator.clipboard.writeText(editedReply);
                        toast.success('Copied draft reply.');
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy Reply
                    </Button>
                  </div>
                  <Textarea
                    id="triage-draft"
                    rows={7}
                    value={editedReply}
                    onChange={(e) => setEditedReply(e.target.value)}
                  />
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: OPT-IN SAVED TRIAGES */}
      {tab === 'saved' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'action_needed', 'waiting', 'replied', 'done'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                    statusFilter === st
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {st === 'all' ? 'All' : st.replace('_', ' ')}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleCsvExport}>
                <Download className="h-3.5 w-3.5" />
                CSV Export
              </Button>
              <Button variant="outline" size="sm" onClick={() => csvInputRef.current?.click()}>
                <Upload className="h-3.5 w-3.5" />
                CSV Import
              </Button>
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => void handleCsvImport(e)}
              />
            </div>
          </div>

          {filteredSaved.length === 0 ? (
            <Card className="p-8 text-center space-y-2">
              <p className="text-sm font-medium text-foreground">No saved triage records yet</p>
              <p className="text-xs text-muted-foreground">
                Threads are private by default. Click &ldquo;Save to History&rdquo; after triaging a thread to track deadlines and replies in Postgres.
              </p>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredSaved.map((item) => (
                <Card key={item.id} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-foreground">{item.subject}</h3>
                        <Badge tone={URGENCY_BADGE[item.urgency]}>
                          {item.urgency.toUpperCase()}
                        </Badge>
                        {item.dueDate && (
                          <Badge tone="neutral">
                            <Calendar className="h-3 w-3 mr-1 inline" />
                            Due {item.dueDate}
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {item.tone} · {item.redactionSummary || 'Redacted'} · Saved{' '}
                        {item.createdAt.slice(0, 10)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Select
                        aria-label="Triage status"
                        value={item.status}
                        onChange={(e) =>
                          handleUpdateSavedStatus(item.id, e.target.value as TriageStatus)
                        }
                        className="h-8 text-xs w-36"
                      >
                        <option value="untriaged">Untriaged</option>
                        <option value="action_needed">Action Needed</option>
                        <option value="waiting">Waiting</option>
                        <option value="replied">Replied</option>
                        <option value="done">Done</option>
                      </Select>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          void navigator.clipboard.writeText(item.suggestedReply);
                          toast.success('Copied saved draft reply.');
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDeleteSaved(item.id)}
                        aria-label="Delete saved triage"
                      >
                        <Trash2 className="h-3.5 w-3.5 text-destructive" />
                      </Button>
                    </div>
                  </div>

                  {item.summary.length > 0 && (
                    <ul className="list-disc pl-5 text-xs text-foreground/90 space-y-0.5">
                      {item.summary.map((s, idx) => (
                        <li key={idx}>{s}</li>
                      ))}
                    </ul>
                  )}

                  {item.suggestedReply && (
                    <pre className="whitespace-pre-wrap rounded-md border border-border bg-muted/30 p-3 font-sans text-xs text-foreground">
                      {item.suggestedReply}
                    </pre>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: WRITING SAMPLES (3-5 VOICE EXAMPLES) */}
      {tab === 'samples' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-5 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                Add Writing Sample ({state.writingSamples.length}/5)
              </h2>
              <Button variant="outline" size="sm" onClick={handleLoadStarterSamples}>
                Load 3 Starters
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Save 3–5 short emails you&apos;ve written (without private PII) so AI replies match your natural greeting, brevity, and sign-off.
            </p>
            <form onSubmit={handleAddSample} className="space-y-3">
              <div>
                <Label htmlFor="ws-title">Sample Label</Label>
                <Input
                  id="ws-title"
                  value={sampleTitle}
                  onChange={(e) => setSampleTitle(e.target.value)}
                  placeholder="e.g., Concise Status Update"
                  required
                />
              </div>
              <div>
                <Label htmlFor="ws-tone">Primary Tone</Label>
                <Select
                  id="ws-tone"
                  value={sampleTone}
                  onChange={(e) => setSampleTone(e.target.value)}
                >
                  {TRIAGE_TONES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="ws-body">Example Email Text</Label>
                <Textarea
                  id="ws-body"
                  rows={6}
                  value={sampleText}
                  onChange={(e) => setSampleText(e.target.value)}
                  placeholder="Hi team,\n\nSharing the quick update...\n\nRegards,"
                  required
                />
              </div>
              <Button type="submit" disabled={state.writingSamples.length >= 5}>
                <Plus className="h-4 w-4" />
                Save Writing Sample
              </Button>
            </form>
          </Card>

          <div className="lg:col-span-7 space-y-3">
            {state.writingSamples.length === 0 ? (
              <Card className="p-8 text-center space-y-2">
                <p className="text-sm font-medium text-foreground">No writing samples saved yet</p>
                <p className="text-xs text-muted-foreground">
                  Add 3–5 examples of your real reply style or load the starter set on the left.
                </p>
              </Card>
            ) : (
              state.writingSamples.map((s) => (
                <Card key={s.id} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{s.title}</span>
                      <Badge tone="neutral">{s.tone}</Badge>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleDeleteSample(s.id)}
                      aria-label={`Delete ${s.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  </div>
                  <pre className="whitespace-pre-wrap rounded-md border border-border bg-muted/30 p-3 font-sans text-xs text-foreground">
                    {s.sampleText}
                  </pre>
                </Card>
              ))
            )}
          </div>
        </div>
      )}
    </ModuleShell>
  );
};
