import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  FileText,
  History,
  ListChecks,
  Mail,
  Pencil,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/csrf-client';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  Input,
  Select,
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import { downloadTextFile } from '../../lib/utils';
import {
  buildFollowUpEmail,
  buildMeetingMinutesMarkdown,
  evaluateActionDueState,
  extractMeetingStructure,
  redactMeetingNotesForAi,
  type ActionPriority,
  type ActionStatus,
  type MeetingActionRecordModel,
  type MeetingRecordModel,
  type ParsedActionDraft,
} from '../../lib/engines/meetingActionsEngine';

type ActiveTab = 'capture' | 'actions' | 'history';

function priorityTone(p: ActionPriority): 'danger' | 'warn' | 'neutral' {
  if (p === 'critical') return 'danger';
  if (p === 'high') return 'warn';
  return 'neutral';
}

function statusTone(s: ActionStatus): 'ok' | 'warn' | 'danger' | 'neutral' {
  if (s === 'done') return 'ok';
  if (s === 'blocked') return 'danger';
  if (s === 'in_progress') return 'warn';
  return 'neutral';
}

function StatTile({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'ok' | 'warn' | 'danger' | 'neutral';
}) {
  const valClass =
    tone === 'danger'
      ? 'text-rose-600 dark:text-rose-400'
      : tone === 'warn'
        ? 'text-amber-600 dark:text-amber-400'
        : tone === 'ok'
          ? 'text-emerald-600 dark:text-emerald-400'
          : 'text-foreground';
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={`mt-1 text-2xl font-bold tracking-tight ${valClass}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
    </Card>
  );
}

export function MeetingActionsModule() {
  const {
    items: meetings,
    loaded: meetingsLoaded,
    createItem: createMeeting,
    updateItem: updateMeeting,
    deleteItem: deleteMeeting,
    importItems: importMeetings,
  } = useDbModuleCollection<MeetingRecordModel>({ moduleId: 'meeting-actions' });

  const [showArchivedActions, setShowArchivedActions] = useState(false);
  const [editingActionId, setEditingActionId] = useState<string | null>(null);
  const [editActionTitle, setEditActionTitle] = useState('');

  const {
    items: actions,
    loaded: actionsLoaded,
    createItem: createAction,
    updateItem: updateAction,
    archiveItem: archiveAction,
    deleteItem: deleteAction,
    importItems: importActions,
    reload: reloadActions,
  } = useDbModuleCollection<MeetingActionRecordModel & { archived?: boolean; archivedAt?: string | null }>({
    moduleId: 'meeting-action-items',
    apiSlug: 'meeting-action-items',
    includeArchived: showArchivedActions,
  });

  const [tab, setTab] = useState<ActiveTab>('capture');
  const [title, setTitle] = useState('');
  const [meetingDate, setMeetingDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [rawNotes, setRawNotes] = useState('');
  const [storeTranscript, setStoreTranscript] = useState(false);
  const [redactBeforeAi, setRedactBeforeAi] = useState(true);

  const [attendees, setAttendees] = useState<string[]>([]);
  const [decisions, setDecisions] = useState<string[]>([]);
  const [risks, setRisks] = useState<string[]>([]);
  const [draftActions, setDraftActions] = useState<ParsedActionDraft[]>([]);
  const [followUpEmail, setFollowUpEmail] = useState('');
  const [redactionInfo, setRedactionInfo] = useState('');

  const [aiBusy, setAiBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'danger'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | ActionStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | ActionPriority>('all');
  const [ownerSearch, setOwnerSearch] = useState('');
  const [quickTitle, setQuickTitle] = useState('');
  const [quickOwner, setQuickOwner] = useState('');
  const [quickDue, setQuickDue] = useState('');
  const [quickPriority, setQuickPriority] = useState<ActionPriority>('medium');

  const [historySearch, setHistorySearch] = useState('');
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);

  const stats = useMemo(() => {
    const active = actions.filter((a) => !a.archived && !a.archivedAt);
    const open = active.filter((a) => a.status !== 'done').length;
    const overdue = active.filter((a) => evaluateActionDueState(a.dueDate, a.status).state === 'overdue').length;
    const blocked = active.filter((a) => a.status === 'blocked').length;
    const done = active.filter((a) => a.status === 'done').length;
    return { totalMeetings: meetings.length, open, overdue, blocked, done };
  }, [meetings, actions]);

  const filteredActions = useMemo(() => {
    const q = ownerSearch.trim().toLowerCase();
    return actions
      .filter((a) => {
        const isArch = Boolean(a.archived || a.archivedAt);
        return showArchivedActions ? isArch : !isArch;
      })
      .filter((a) => (statusFilter === 'all' ? true : a.status === statusFilter))
      .filter((a) => (priorityFilter === 'all' ? true : a.priority === priorityFilter))
      .filter((a) =>
        q
          ? a.ownerName.toLowerCase().includes(q) ||
            a.title.toLowerCase().includes(q) ||
            (a.meta?.meetingTitle || '').toLowerCase().includes(q)
          : true,
      )
      .sort((a, b) => {
        if (a.status === 'done' && b.status !== 'done') return 1;
        if (a.status !== 'done' && b.status === 'done') return -1;
        return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31');
      });
  }, [actions, statusFilter, priorityFilter, ownerSearch]);

  const filteredMeetings = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return meetings
      .filter((m) =>
        q
          ? m.title.toLowerCase().includes(q) ||
            (m.attendees || []).some((a) => a.toLowerCase().includes(q)) ||
            (m.decisions || []).some((d) => String(d).toLowerCase().includes(q))
          : true,
      )
      .sort((a, b) => (b.meetingDate || '').localeCompare(a.meetingDate || ''));
  }, [meetings, historySearch]);

  const selectedMeeting = useMemo(
    () => meetings.find((m) => m.id === selectedMeetingId) || filteredMeetings[0] || null,
    [meetings, filteredMeetings, selectedMeetingId],
  );

  const selectedMeetingActions = useMemo(
    () => (selectedMeeting ? actions.filter((a) => a.meetingId === selectedMeeting.id) : []),
    [actions, selectedMeeting],
  );

  function handleParseLocal(notesOverride?: string) {
    const src = typeof notesOverride === 'string' ? notesOverride : rawNotes;
    if (!src.trim()) {
      setNotice({ tone: 'warn', text: 'Paste meeting notes before parsing.' });
      return;
    }
    const extracted = extractMeetingStructure(src, { title, meetingDate });
    setTitle(extracted.title);
    setAttendees(extracted.attendees);
    setDecisions(extracted.decisions);
    setRisks(extracted.risks);
    setDraftActions(extracted.actions);
    setFollowUpEmail(extracted.followUpEmail);
    setNotice({
      tone: 'ok',
      text: `Parsed locally: ${extracted.actions.length} action item(s), ${extracted.decisions.length} decision(s), and ${extracted.attendees.length} attendee(s).`,
    });
  }

  async function handleAiPolish() {
    if (!rawNotes.trim()) {
      setNotice({ tone: 'warn', text: 'Paste meeting notes before requesting an AI recap.' });
      return;
    }
    setAiBusy(true);
    setNotice(null);
    try {
      const payloadText = redactBeforeAi ? redactMeetingNotesForAi(rawNotes) : { redacted: rawNotes, redactions: 0 };
      if (redactBeforeAi) {
        setRedactionInfo(
          payloadText.redactions > 0
            ? `Redacted ${payloadText.redactions} sensitive token/IP/PII item(s) locally before sending to AI.`
            : 'Local privacy check passed (0 sensitive patterns detected).',
        );
      } else {
        setRedactionInfo('Redaction disabled by user for this AI request.');
      }

      const res = await apiFetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: 'meeting_actions',
          input: payloadText.redacted,
          options: { title: title || 'Architecture Sync' },
        }),
      });
      const data = (await res.json()) as { text?: string; warning?: string; error?: string };
      if (!res.ok) {
        setNotice({ tone: 'danger', text: data.error || 'AI recap failed. Local extraction remains active.' });
      } else if (data.text) {
        setFollowUpEmail(data.text);
        setNotice({ tone: 'ok', text: 'AI polished the follow-up recap email.' });
      } else {
        handleParseLocal();
        setNotice({
          tone: 'warn',
          text: data.warning || 'Gemini API key is not configured. Generated deterministic recap locally.',
        });
      }
    } catch {
      handleParseLocal();
      setNotice({ tone: 'warn', text: 'Network unavailable — generated follow-up recap locally.' });
    } finally {
      setAiBusy(false);
    }
  }

  async function handleSaveMeeting() {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setNotice({ tone: 'warn', text: 'Enter a meeting title before saving.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const emailBody =
        followUpEmail.trim() ||
        buildFollowUpEmail({
          title: cleanTitle,
          meetingDate,
          attendees,
          decisions,
          risks,
          actions: draftActions,
        });

      const summaryMd = buildMeetingMinutesMarkdown(
        { title: cleanTitle, meetingDate, attendees, decisions, meta: { risks } },
        draftActions,
      );

      const savedMeeting = await createMeeting({
        title: cleanTitle,
        meetingDate,
        attendees,
        transcriptText: storeTranscript ? rawNotes : null,
        summaryMarkdown: summaryMd,
        decisions,
        status: draftActions.some((a) => a.status !== 'done') ? 'actions_open' : 'completed',
        meta: {
          risks,
          followUpEmail: emailBody,
        },
        tags: ['meeting'],
      });

      for (const act of draftActions) {
        if (!act.title.trim()) continue;
        await createAction({
          meetingId: savedMeeting?.id ?? null,
          title: act.title.trim(),
          ownerName: act.ownerName.trim() || 'Unassigned',
          dueDate: act.dueDate || null,
          priority: act.priority,
          status: act.status,
          meta: { meetingTitle: cleanTitle },
          tags: ['meeting-action'],
        });
      }

      setNotice({
        tone: 'ok',
        text: `Saved "${cleanTitle}" and ${draftActions.length} action item(s) to Postgres.`,
      });
      if (savedMeeting?.id) {
        setSelectedMeetingId(savedMeeting.id);
      }
      setTab('actions');
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save meeting record.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickAddAction(e: React.FormEvent) {
    e.preventDefault();
    if (!quickTitle.trim()) return;
    await createAction({
      meetingId: selectedMeeting?.id ?? null,
      title: quickTitle.trim(),
      ownerName: quickOwner.trim() || 'Unassigned',
      dueDate: quickDue || null,
      priority: quickPriority,
      status: 'open',
      meta: { meetingTitle: selectedMeeting?.title || 'Ad-hoc Action' },
      tags: ['manual'],
    });
    setQuickTitle('');
    setQuickOwner('');
    setQuickDue('');
    setNotice({ tone: 'ok', text: 'Action item added to tracker.' });
  }

  async function handleToggleActionStatus(action: MeetingActionRecordModel, nextStatus: ActionStatus) {
    await updateAction(action.id, { status: nextStatus });
    if (action.meetingId) {
      const siblings = actions.filter((a) => a.meetingId === action.meetingId && a.id !== action.id);
      const allDone = nextStatus === 'done' && siblings.every((s) => s.status === 'done');
      await updateMeeting(action.meetingId, { status: allDone ? 'completed' : 'actions_open' });
    }
  }

  function copyToClipboard(key: string, text: string) {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  function handleExportMinutes(m: MeetingRecordModel, linkedActions: MeetingActionRecordModel[]) {
    const md = buildMeetingMinutesMarkdown(m, linkedActions);
    const slug = m.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'meeting';
    downloadTextFile(`minutes-${m.meetingDate}-${slug}.md`, md, 'text/markdown');
  }

  const exportPayload = useMemo(
    () => ({
      meetings,
      actions,
    }),
    [meetings, actions],
  );

  async function handleImportJson(data: unknown) {
    if (!data || typeof data !== 'object') return;
    const obj = data as { meetings?: MeetingRecordModel[]; actions?: MeetingActionRecordModel[] };
    if (Array.isArray(obj.meetings) && obj.meetings.length > 0) {
      await importMeetings(obj.meetings);
    }
    if (Array.isArray(obj.actions) && obj.actions.length > 0) {
      await importActions(obj.actions);
    }
    setNotice({ tone: 'ok', text: 'Imported meeting records and action items.' });
  }

  function getCsvRows() {
    return actions.map((a) => ({
      id: a.id,
      meetingId: a.meetingId || '',
      meetingTitle: a.meta?.meetingTitle || '',
      title: a.title,
      ownerName: a.ownerName,
      dueDate: a.dueDate || '',
      priority: a.priority,
      status: a.status,
    }));
  }

  async function handleImportCsv(rows: Array<Record<string, string>>) {
    const mapped = rows
      .filter((r) => (r.title || r.task || '').trim())
      .map((r) => ({
        title: (r.title || r.task || '').trim(),
        ownerName: (r.ownerName || r.owner || 'Unassigned').trim(),
        dueDate: (r.dueDate || r.due || '').trim() || null,
        priority: (['low', 'medium', 'high', 'critical'].includes((r.priority || '').toLowerCase())
          ? r.priority.toLowerCase()
          : 'medium') as ActionPriority,
        status: (['open', 'in_progress', 'blocked', 'done'].includes((r.status || '').toLowerCase())
          ? r.status.toLowerCase()
          : 'open') as ActionStatus,
        meta: { meetingTitle: (r.meetingTitle || 'Imported CSV').trim() },
        tags: ['csv-import'],
      }));
    if (mapped.length > 0) {
      await importActions(mapped as MeetingActionRecordModel[]);
      setNotice({ tone: 'ok', text: `Imported ${mapped.length} action item(s) from CSV.` });
    }
  }

  const loading = !meetingsLoaded || !actionsLoaded;

  return (
    <ModuleShell
      moduleId="meeting-actions"
      exportData={exportPayload}
      onImportData={handleImportJson}
      getCsvRows={getCsvRows}
      onImportCsv={handleImportCsv}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile label="Saved Meetings" value={String(stats.totalMeetings)} hint="Persisted in Postgres" />
          <StatTile label="Open Actions" value={String(stats.open)} hint={`${stats.done} completed`} />
          <StatTile
            label="Overdue Actions"
            value={String(stats.overdue)}
            tone={stats.overdue > 0 ? 'danger' : 'ok'}
            hint="Auto-flagged in daily digest"
          />
          <StatTile
            label="Blocked"
            value={String(stats.blocked)}
            tone={stats.blocked > 0 ? 'warn' : 'neutral'}
            hint="Needs escalation"
          />
        </div>

        <div className="flex flex-wrap gap-2 border-b border-border pb-2">
          <Button variant={tab === 'capture' ? 'default' : 'ghost'} size="sm" onClick={() => setTab('capture')}>
            <FileText className="mr-1.5 h-4 w-4" /> Capture &amp; Convert
          </Button>
          <Button variant={tab === 'actions' ? 'default' : 'ghost'} size="sm" onClick={() => setTab('actions')}>
            <ListChecks className="mr-1.5 h-4 w-4" /> Action Tracker ({stats.open})
          </Button>
          <Button variant={tab === 'history' ? 'default' : 'ghost'} size="sm" onClick={() => setTab('history')}>
            <History className="mr-1.5 h-4 w-4" /> Meeting History ({stats.totalMeetings})
          </Button>
        </div>

        {notice && (
          <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
            <StatusText tone={notice.tone}>{notice.text}</StatusText>
          </div>
        )}

        {tab === 'capture' && (
          <div className="grid gap-4 lg:grid-cols-12">
            <Card className="space-y-3 p-4 lg:col-span-6">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold">1. Paste Meeting Notes or Transcript</h3>
                <Badge tone="ok">100% Browser Parser</Badge>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">Meeting Title</label>
                  <Input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g., Core WAN & Azure Hub-Spoke CAB Sync"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">Date</label>
                  <Input type="date" value={meetingDate} onChange={(e) => setMeetingDate(e.target.value)} />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Raw Notes (supports Decisions:, Risks:, Attendees:, - [ ] tasks, @Owner, &quot;Name to ... by Friday&quot;)
                </label>
                <Textarea
                  rows={11}
                  value={rawNotes}
                  onChange={(e) => setRawNotes(e.target.value)}
                  placeholder="Paste architecture review, CAB, or standup notes here..."
                  className="font-mono text-xs"
                />
              </div>

              <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3 text-xs">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={redactBeforeAi}
                    onChange={(e) => setRedactBeforeAi(e.target.checked)}
                    className="rounded border-border"
                  />
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Redact IPs, emails, tokens, phone/PAN/ID patterns locally before optional AI polish</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={storeTranscript}
                    onChange={(e) => setStoreTranscript(e.target.checked)}
                    className="rounded border-border"
                  />
                  <span>Also archive raw transcript text in Postgres (off by default — saves structured minutes only)</span>
                </label>
                {redactionInfo && <p className="text-muted-foreground">{redactionInfo}</p>}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button onClick={() => handleParseLocal()}>
                  <ClipboardCheck className="mr-1.5 h-4 w-4" /> Parse Notes Locally
                </Button>
                <Button variant="secondary" onClick={handleAiPolish} disabled={aiBusy}>
                  <Sparkles className="mr-1.5 h-4 w-4" /> {aiBusy ? 'Polishing...' : 'Polish Recap with AI'}
                </Button>
                <Button variant="outline" onClick={handleSaveMeeting} disabled={saving}>
                  <CheckCircle2 className="mr-1.5 h-4 w-4" /> {saving ? 'Saving...' : 'Save Meeting & Actions'}
                </Button>
              </div>
            </Card>

            <div className="space-y-4 lg:col-span-6">
              <Card className="space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-semibold">2. Extracted Actions ({draftActions.length})</h3>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setDraftActions((prev) => [
                        ...prev,
                        {
                          id: `manual-${Date.now()}`,
                          title: '',
                          ownerName: '',
                          dueDate: meetingDate,
                          priority: 'medium',
                          status: 'open',
                        },
                      ])
                    }
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" /> Add Row
                  </Button>
                </div>

                {draftActions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Paste notes and click &quot;Parse Notes Locally&quot; or add a row above to extract owners, due dates, and priorities.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {draftActions.map((item, idx) => (
                      <div key={item.id} className="space-y-2 rounded-lg border border-border p-2.5">
                        <div className="flex items-start gap-2">
                          <Input
                            value={item.title}
                            onChange={(e) =>
                              setDraftActions((prev) =>
                                prev.map((a, i) => (i === idx ? { ...a, title: e.target.value } : a)),
                              )
                            }
                            placeholder="Action item description"
                            className="text-sm"
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDraftActions((prev) => prev.filter((_, i) => i !== idx))}
                            aria-label="Remove action"
                          >
                            <Trash2 className="h-4 w-4 text-muted-foreground" />
                          </Button>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <Input
                            value={item.ownerName}
                            onChange={(e) =>
                              setDraftActions((prev) =>
                                prev.map((a, i) => (i === idx ? { ...a, ownerName: e.target.value } : a)),
                              )
                            }
                            placeholder="Owner"
                            className="text-xs"
                          />
                          <Input
                            type="date"
                            value={item.dueDate}
                            onChange={(e) =>
                              setDraftActions((prev) =>
                                prev.map((a, i) => (i === idx ? { ...a, dueDate: e.target.value } : a)),
                              )
                            }
                            className="text-xs"
                          />
                          <Select
                            value={item.priority}
                            onChange={(e) =>
                              setDraftActions((prev) =>
                                prev.map((a, i) =>
                                  i === idx ? { ...a, priority: e.target.value as ActionPriority } : a,
                                ),
                              )
                            }
                            className="text-xs"
                          >
                            <option value="low">Low</option>
                            <option value="medium">Medium</option>
                            <option value="high">High</option>
                            <option value="critical">Critical</option>
                          </Select>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {(attendees.length > 0 || decisions.length > 0 || risks.length > 0) && (
                  <div className="space-y-2 border-t border-border pt-3 text-xs">
                    {attendees.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Users className="h-3.5 w-3.5 text-muted-foreground" />
                        <span className="font-medium text-muted-foreground">Attendees:</span>
                        {attendees.map((att) => (
                          <Badge key={att} tone="neutral">
                            {att}
                          </Badge>
                        ))}
                      </div>
                    )}
                    {decisions.length > 0 && (
                      <div>
                        <p className="font-medium text-foreground">Decisions ({decisions.length})</p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                          {decisions.map((d, i) => (
                            <li key={i}>{d}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {risks.length > 0 && (
                      <div>
                        <p className="font-medium text-amber-600 dark:text-amber-400">
                          Risks &amp; Blockers ({risks.length})
                        </p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                          {risks.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </Card>

              <Card className="space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-base font-semibold">
                    <Mail className="h-4 w-4" /> 3. Follow-Up Recap Email
                  </h3>
                  <div className="flex gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => copyToClipboard('email', followUpEmail)}
                      disabled={!followUpEmail}
                    >
                      <Copy className="mr-1 h-3.5 w-3.5" /> {copiedKey === 'email' ? 'Copied' : 'Copy'}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!title.trim()}
                      onClick={() => {
                        const md = buildMeetingMinutesMarkdown(
                          { title, meetingDate, attendees, decisions, meta: { risks } },
                          draftActions,
                        );
                        downloadTextFile(`minutes-${meetingDate}.md`, md, 'text/markdown');
                      }}
                    >
                      <Download className="mr-1 h-3.5 w-3.5" /> .md
                    </Button>
                  </div>
                </div>
                <Textarea
                  rows={8}
                  value={followUpEmail}
                  onChange={(e) => setFollowUpEmail(e.target.value)}
                  placeholder="Follow-up email draft will appear here after parsing..."
                  className="font-mono text-xs"
                />
              </Card>
            </div>
          </div>
        )}

        {tab === 'actions' && (
          <div className="space-y-4">
            <Card className="space-y-3 p-4">
              <h3 className="text-base font-semibold">Quick-Add Action Item</h3>
              <form onSubmit={handleQuickAddAction} className="grid gap-2.5 sm:grid-cols-12">
                <div className="sm:col-span-5">
                  <Input
                    value={quickTitle}
                    onChange={(e) => setQuickTitle(e.target.value)}
                    placeholder="Follow-up action description..."
                  />
                </div>
                <div className="sm:col-span-2">
                  <Input
                    value={quickOwner}
                    onChange={(e) => setQuickOwner(e.target.value)}
                    placeholder="Owner"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Input type="date" value={quickDue} onChange={(e) => setQuickDue(e.target.value)} />
                </div>
                <div className="sm:col-span-2">
                  <Select
                    value={quickPriority}
                    onChange={(e) => setQuickPriority(e.target.value as ActionPriority)}
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </Select>
                </div>
                <div className="sm:col-span-1">
                  <Button type="submit" className="w-full">
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
              </form>
            </Card>

            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={ownerSearch}
                onChange={(e) => setOwnerSearch(e.target.value)}
                placeholder="Search task, owner, or meeting..."
                className="max-w-xs"
              />
              <Select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | ActionStatus)}
                className="w-40"
              >
                <option value="all">All statuses</option>
                <option value="open">Open</option>
                <option value="in_progress">In Progress</option>
                <option value="blocked">Blocked</option>
                <option value="done">Done</option>
              </Select>
              <Select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value as 'all' | ActionPriority)}
                className="w-36"
              >
                <option value="all">All priorities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </Select>
              <Button
                type="button"
                size="sm"
                variant={showArchivedActions ? 'default' : 'outline'}
                onClick={() => {
                  const next = !showArchivedActions;
                  setShowArchivedActions(next);
                  void reloadActions({ includeArchived: next });
                }}
              >
                {showArchivedActions ? 'Viewing Archived' : 'Show Archived'}
              </Button>
            </div>

            <Card className="divide-y divide-border">
              {loading ? (
                <p className="p-4 text-sm text-muted-foreground">Loading action items...</p>
              ) : filteredActions.length === 0 ? (
                <p className="p-6 text-center text-sm text-muted-foreground">
                  {actions.length === 0
                    ? 'No data yet. Add an action item above or parse meeting notes to track follow-ups.'
                    : 'No matching action items in this filter view.'}
                </p>
              ) : (
                filteredActions.map((act) => {
                  const dueEval = evaluateActionDueState(act.dueDate, act.status);
                  const isEditing = editingActionId === act.id;
                  const isArch = Boolean(act.archived || act.archivedAt);
                  return (
                    <div
                      key={act.id}
                      className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {isEditing ? (
                            <Input
                              aria-label={`Edit action ${act.title}`}
                              value={editActionTitle}
                              onChange={(e) => setEditActionTitle(e.target.value)}
                              className="h-8 text-xs w-64"
                            />
                          ) : (
                            <span
                              className={`text-sm font-medium ${
                                act.status === 'done' ? 'text-muted-foreground line-through' : 'text-foreground'
                              }`}
                            >
                              {act.title}
                            </span>
                          )}
                          <Badge tone={priorityTone(act.priority)}>{act.priority}</Badge>
                          <Badge tone={statusTone(act.status)}>{act.status.replace('_', ' ')}</Badge>
                          {isArch && <Badge tone="neutral">Archived</Badge>}
                          {dueEval.state === 'overdue' && (
                            <Badge tone="danger">
                              <AlertTriangle className="mr-1 inline h-3 w-3" />
                              Overdue {Math.abs(dueEval.daysDelta || 0)}d
                            </Badge>
                          )}
                          {dueEval.state === 'due_soon' && (
                            <Badge tone="warn">
                              <CalendarClock className="mr-1 inline h-3 w-3" />
                              Due soon
                            </Badge>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                          <span>Owner: {act.ownerName}</span>
                          {act.dueDate && <span>Due: {act.dueDate.slice(0, 10)}</span>}
                          {act.meta?.meetingTitle && <span>Meeting: {act.meta.meetingTitle}</span>}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {isEditing ? (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={async () => {
                                if (!editActionTitle.trim()) return;
                                await updateAction(act.id, { title: editActionTitle.trim() });
                                setEditingActionId(null);
                              }}
                              aria-label={`Save action ${act.title}`}
                            >
                              <Check className="h-4 w-4 text-emerald-600" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setEditingActionId(null)}
                              aria-label="Cancel action edit"
                            >
                              <X className="h-4 w-4 text-muted-foreground" />
                            </Button>
                          </>
                        ) : (
                          <>
                            <Select
                              value={act.status}
                              onChange={(e) => handleToggleActionStatus(act, e.target.value as ActionStatus)}
                              className="h-8 w-32 text-xs"
                            >
                              <option value="open">Open</option>
                              <option value="in_progress">In Progress</option>
                              <option value="blocked">Blocked</option>
                              <option value="done">Done</option>
                            </Select>
                            <Input
                              type="date"
                              value={act.dueDate ? act.dueDate.slice(0, 10) : ''}
                              onChange={(e) => updateAction(act.id, { dueDate: e.target.value || null })}
                              className="h-8 w-36 text-xs"
                            />
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setEditingActionId(act.id);
                                setEditActionTitle(act.title);
                              }}
                              aria-label={`Edit action ${act.title}`}
                            >
                              <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => void archiveAction(act.id, !isArch)}
                              aria-label={isArch ? `Restore action ${act.title}` : `Archive action ${act.title}`}
                            >
                              {isArch ? (
                                <ArchiveRestore className="h-3.5 w-3.5 text-primary" />
                              ) : (
                                <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                              )}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => deleteAction(act.id)}
                              aria-label="Delete action item"
                            >
                              <Trash2 className="h-4 w-4 text-muted-foreground" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </Card>
          </div>
        )}

        {tab === 'history' && (
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-5">
              <Input
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search meetings, attendees, decisions..."
              />
              <div className="space-y-2">
                {filteredMeetings.length === 0 ? (
                  <Card className="p-6 text-center text-sm text-muted-foreground">
                    No saved meetings yet.
                  </Card>
                ) : (
                  filteredMeetings.map((m) => {
                    const linked = actions.filter((a) => a.meetingId === m.id);
                    const openCnt = linked.filter((a) => a.status !== 'done').length;
                    const active = selectedMeeting?.id === m.id;
                    return (
                      <Card
                        key={m.id}
                        className={`cursor-pointer p-3.5 transition-colors ${active ? 'border-primary bg-muted/30' : ''}`}
                        onClick={() => setSelectedMeetingId(m.id)}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-foreground">{m.title}</p>
                            <p className="text-xs text-muted-foreground">
                              {m.meetingDate?.slice(0, 10)} · {(m.attendees || []).length} attendee(s)
                            </p>
                          </div>
                          <Badge tone={openCnt === 0 ? 'ok' : 'warn'}>
                            {openCnt === 0 ? 'All Done' : `${openCnt} open`}
                          </Badge>
                        </div>
                      </Card>
                    );
                  })
                )}
              </div>
            </div>

            <div className="lg:col-span-7">
              {selectedMeeting ? (
                <Card className="space-y-4 p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-semibold">{selectedMeeting.title}</h3>
                    <div className="flex gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleExportMinutes(selectedMeeting, selectedMeetingActions)}
                      >
                        <Download className="mr-1 h-3.5 w-3.5" /> Minutes .md
                      </Button>
                      {selectedMeeting.meta?.followUpEmail && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            copyToClipboard('hist-email', selectedMeeting.meta?.followUpEmail || '')
                          }
                        >
                          <Copy className="mr-1 h-3.5 w-3.5" />
                          {copiedKey === 'hist-email' ? 'Copied' : 'Copy Email'}
                        </Button>
                      )}
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={async () => {
                          await deleteMeeting(selectedMeeting.id);
                          setSelectedMeetingId(null);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>Date: {selectedMeeting.meetingDate?.slice(0, 10)}</span>
                    <span>·</span>
                    <span>Attendees: {(selectedMeeting.attendees || []).join(', ') || '—'}</span>
                  </div>

                  <div>
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Decisions
                    </p>
                    {(selectedMeeting.decisions || []).length > 0 ? (
                      <ul className="list-disc space-y-1 pl-5">
                        {selectedMeeting.decisions.map((d, i) => (
                          <li key={i}>{String(d)}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted-foreground">No decisions logged.</p>
                    )}
                  </div>

                  <div>
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Linked Action Items ({selectedMeetingActions.length})
                    </p>
                    {selectedMeetingActions.length > 0 ? (
                      <div className="space-y-1.5">
                        {selectedMeetingActions.map((a) => (
                          <div
                            key={a.id}
                            className="flex items-center justify-between rounded border border-border px-2.5 py-1.5 text-xs"
                          >
                            <span>
                              <strong>{a.ownerName}:</strong> {a.title}
                            </span>
                            <Badge tone={statusTone(a.status)}>{a.status}</Badge>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">No actions linked to this meeting.</p>
                    )}
                  </div>

                  {selectedMeeting.meta?.followUpEmail && (
                    <div>
                      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Saved Follow-Up Email
                      </p>
                      <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-muted/30 p-3 font-mono text-xs">
                        {selectedMeeting.meta.followUpEmail}
                      </pre>
                    </div>
                  )}
                </Card>
              ) : (
                <Card className="p-8 text-center text-sm text-muted-foreground">
                  Select a saved meeting to inspect minutes, decisions, and action items.
                </Card>
              )}
            </div>
          </div>
        )}
      </div>
    </ModuleShell>
  );
}
