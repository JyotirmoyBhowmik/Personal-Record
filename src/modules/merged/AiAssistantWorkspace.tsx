import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { CalendarCheck2, Gauge, ShieldCheck, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, Input, Label, Select, Textarea } from '../../components/ui/primitives';
import { InboxTriageModule } from '../personal/InboxTriageModule';
import { MeetingActionsModule } from '../professional/MeetingActionsModule';
import { StructuredCollectionPanel } from '../shared/StructuredRecordModule';
import { apiFetch } from '../../lib/csrf-client';
import { generateId } from '../../lib/utils';
import { redactAiInput } from '../../lib/ai-redaction';

type AiTab = 'inbox' | 'meetings' | 'summarise' | 'rewrite';

interface AiUsageLogRow {
  id: string;
  moduleId: string;
  taskMode: string;
  model: string;
  totalTokens: number;
  redacted: boolean;
  usageDate: string;
}

interface AiBudgetSummary {
  dailyTokenBudget: number;
  usedTokensToday: number;
  remainingTokens: number;
  maxRequestChars: number;
  logs: AiUsageLogRow[];
}

interface MeetingActionRow {
  id: string;
  title: string;
  ownerName?: string;
  dueDate?: string | null;
  priority?: string;
  status?: string;
  calendarEventId?: string | null;
}

function resolveAiTab(search: string): AiTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'meetings') return 'meetings';
  if (tab === 'summarise') return 'summarise';
  if (tab === 'rewrite') return 'rewrite';
  return 'inbox';
}

const AiBudgetAndUsageBar: React.FC<{
  budget: AiBudgetSummary | null;
  redactEnabled: boolean;
  onToggleRedact: (next: boolean) => void;
}> = ({ budget, redactEnabled, onToggleRedact }) => {
  const [showLogs, setShowLogs] = useState(false);
  const usedPct = budget && budget.dailyTokenBudget > 0
    ? Math.min(100, Math.round((budget.usedTokensToday / budget.dailyTokenBudget) * 100))
    : 0;

  return (
    <Card className="p-4 space-y-3 border-primary/20 bg-primary/[0.02]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={redactEnabled}
              onChange={(e) => onToggleRedact(e.target.checked)}
              className="rounded border-border"
            />
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span>Redact emails, phones, IPs &amp; hostnames before AI call</span>
          </label>
          <Badge tone={redactEnabled ? 'ok' : 'warn'}>
            {redactEnabled ? 'Redaction ON' : 'Redaction OFF'}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Gauge className="h-4 w-4 text-primary" />
          <span className="text-muted-foreground">
            Daily Budget:{' '}
            <strong className="text-foreground">
              {(budget?.usedTokensToday ?? 0).toLocaleString()} / {(budget?.dailyTokenBudget ?? 100000).toLocaleString()} tokens
            </strong>{' '}
            ({usedPct}%) · Max {(budget?.maxRequestChars ?? 16000).toLocaleString()} chars/req
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setShowLogs((prev) => !prev)}
          >
            {showLogs ? 'Hide Usage Log' : `Usage Log (${budget?.logs.length ?? 0})`}
          </Button>
        </div>
      </div>

      {showLogs && (
        <div className="rounded-lg border border-border/60 bg-background p-3 space-y-2">
          <div className="text-xs font-semibold text-foreground">
            Recent AI Proxy Usage (Metadata Only — Prompt &amp; Response Text Never Logged)
          </div>
          {!budget || budget.logs.length === 0 ? (
            <p className="text-xs text-muted-foreground">No AI proxy calls logged yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-border/60 text-muted-foreground">
                    <th className="py-1 pr-3">Date</th>
                    <th className="py-1 pr-3">Module</th>
                    <th className="py-1 pr-3">Mode</th>
                    <th className="py-1 pr-3">Tokens</th>
                    <th className="py-1">Redacted</th>
                  </tr>
                </thead>
                <tbody>
                  {budget.logs.slice(0, 15).map((log) => (
                    <tr key={log.id} className="border-b border-border/40 last:border-0">
                      <td className="py-1 pr-3 font-mono">{log.usageDate}</td>
                      <td className="py-1 pr-3">{log.moduleId}</td>
                      <td className="py-1 pr-3">{log.taskMode}</td>
                      <td className="py-1 pr-3 font-mono">{log.totalTokens.toLocaleString()}</td>
                      <td className="py-1">{log.redacted ? 'Yes' : 'No'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Card>
  );
};

const MeetingCalendarSyncBar: React.FC = () => {
  const [unsynced, setUnsynced] = useState<MeetingActionRow[]>([]);
  const [syncing, setSyncing] = useState(false);

  const loadTasks = useCallback(async () => {
    try {
      const res = await apiFetch('/api/meeting-action-items?pageSize=100');
      if (!res.ok) return;
      const j = await res.json();
      const rows: MeetingActionRow[] = Array.isArray(j.items) ? j.items : Array.isArray(j.data) ? j.data : [];
      setUnsynced(rows.filter((r) => r.status !== 'done' && Boolean(r.dueDate) && !r.calendarEventId));
    } catch {
      // Ignore load error
    }
  }, []);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const syncToCalendarHub = async () => {
    if (unsynced.length === 0) return;
    setSyncing(true);
    let created = 0;
    try {
      for (const task of unsynced) {
        const calId = generateId();
        const dueIso = `${String(task.dueDate).slice(0, 10)}T09:00:00.000Z`;
        const calRes = await apiFetch('/api/calendar-reminders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: calId,
            title: `[Action] ${task.title}`,
            category: 'work',
            startsAt: dueIso,
            allDay: true,
            status: 'scheduled',
            notes: `Owner: ${task.ownerName || 'Unassigned'} · Priority: ${task.priority || 'medium'} (synced from Meeting Actions)`,
            tags: ['meeting-action', 'ai-assistant'],
          }),
        });
        if (calRes.ok) {
          await apiFetch(`/api/meeting-action-items/${task.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ calendarEventId: calId }),
          });
          created += 1;
        }
      }
      toast.success(`Synced ${created} dated meeting action item(s) to the Calendar hub.`);
      await loadTasks();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Calendar sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <Card className="p-3.5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-xs">
        <CalendarCheck2 className="h-4 w-4 text-primary" />
        <span className="text-foreground font-medium">
          Shared Task List &amp; Calendar Hub Sync
        </span>
        <span className="text-muted-foreground">
          {unsynced.length === 0
            ? 'All dated Meeting Actions are synced to Calendar & Reminders.'
            : `${unsynced.length} dated action item(s) ready to add to Calendar & Reminders.`}
        </span>
      </div>
      {unsynced.length > 0 && (
        <Button type="button" size="sm" onClick={() => void syncToCalendarHub()} disabled={syncing}>
          <CalendarCheck2 className="h-3.5 w-3.5" />
          <span>{syncing ? 'Syncing...' : `Sync ${unsynced.length} to Calendar Hub`}</span>
        </Button>
      )}
    </Card>
  );
};

const AiTransformPanel: React.FC<{
  mode: 'summarise' | 'rewrite';
  redactEnabled: boolean;
  maxRequestChars: number;
  onUsageUpdated: () => void;
}> = ({ mode, redactEnabled, maxRequestChars, onUsageUpdated }) => {
  const [title, setTitle] = useState('');
  const [tone, setTone] = useState(mode === 'summarise' ? 'executive_bullets' : 'crisp_professional');
  const [sourceText, setSourceText] = useState('');
  const [outputText, setOutputText] = useState('');
  const [running, setRunning] = useState(false);

  const previewRedaction = useMemo(
    () => (redactEnabled ? redactAiInput(sourceText) : null),
    [redactEnabled, sourceText],
  );
  const exceedsLimit = sourceText.length > maxRequestChars;

  const runTransform = async () => {
    if (!sourceText.trim()) {
      toast.error('Paste source text first.');
      return;
    }
    if (exceedsLimit) {
      toast.error(`Input exceeds the ${maxRequestChars.toLocaleString()}-character per-request limit.`);
      return;
    }
    setRunning(true);
    try {
      const payloadInput = redactEnabled && previewRedaction ? previewRedaction.redactedText : sourceText;
      const res = await apiFetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: mode,
          input: payloadInput,
          redact: redactEnabled,
          moduleId: 'ai-assistant',
          options: { tone },
        }),
      });
      const json = (await res.json()) as {
        text?: string;
        warning?: string;
        error?: string;
        provider?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || `AI proxy returned HTTP ${res.status}`);
      }
      if (!json.text?.trim()) {
        toast.warning(json.warning || 'Server AI provider is not configured.');
        return;
      }

      const result = json.text.trim();
      setOutputText(result);
      onUsageUpdated();

      await apiFetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: generateId(),
          taskMode: mode,
          title:
            title.trim() ||
            `${mode === 'summarise' ? 'Summary' : 'Rewrite'} (${new Date().toISOString().slice(0, 10)})`,
          sourceExcerpt: payloadInput.slice(0, 1200),
          outputText: result,
          toneOrFormat: tone,
          providerModel: 'gemini-4-hydrogen',
        }),
      });
      toast.success('AI response generated and saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Transform failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">
              {mode === 'summarise' ? 'AI Summarise' : 'AI Rewrite'}
            </h2>
          </div>
          <span className={`text-xs ${exceedsLimit ? 'text-rose-600 font-semibold' : 'text-muted-foreground'}`}>
            {sourceText.length.toLocaleString()} / {maxRequestChars.toLocaleString()} chars
            {previewRedaction && previewRedaction.counts.total > 0
              ? ` · Will redact ${previewRedaction.counts.total} identifier(s)`
              : ''}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label htmlFor="ai-title">Title / Context</Label>
            <Input
              id="ai-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={mode === 'summarise' ? 'Architecture RFC Summary' : 'Client Status Update'}
            />
          </div>
          <div>
            <Label htmlFor="ai-tone">{mode === 'summarise' ? 'Summary Style' : 'Target Tone'}</Label>
            <Select id="ai-tone" value={tone} onChange={(e) => setTone(e.target.value)}>
              {mode === 'summarise' ? (
                <>
                  <option value="executive_bullets">Executive Bullets</option>
                  <option value="tldr_paragraph">TL;DR Paragraph</option>
                  <option value="action_items">Decisions &amp; Actions</option>
                </>
              ) : (
                <>
                  <option value="crisp_professional">Crisp &amp; Professional</option>
                  <option value="polite_assertive">Polite &amp; Assertive</option>
                  <option value="plain_simple">Plain &amp; Simple</option>
                </>
              )}
            </Select>
          </div>
        </div>
        <div>
          <Label htmlFor="ai-src">Source Text</Label>
          <Textarea
            id="ai-src"
            rows={6}
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            placeholder="Paste notes, thread, or draft text..."
          />
        </div>
        <div className="flex justify-end">
          <Button
            type="button"
            size="sm"
            onClick={() => void runTransform()}
            disabled={running || exceedsLimit}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{running ? 'Processing...' : mode === 'summarise' ? 'Summarise & Save' : 'Rewrite & Save'}</span>
          </Button>
        </div>
        {outputText && (
          <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs whitespace-pre-wrap">
            {outputText}
          </div>
        )}
      </Card>

      <StructuredCollectionPanel
        apiSlug="ai-assistant"
        itemLabel="AI Run"
        primaryField="title"
        subtitleField="taskMode"
        extraPayload={{ taskMode: mode }}
        fields={[
          { key: 'title', label: 'Title', kind: 'text', required: true },
          { key: 'toneOrFormat', label: 'Style / Tone', kind: 'text', defaultValue: tone },
          { key: 'sourceExcerpt', label: 'Source', kind: 'textarea', required: true },
          { key: 'outputText', label: 'Output', kind: 'textarea', required: true },
        ]}
        metrics={[{ label: 'Saved Runs', compute: (rows) => String(rows.length) }]}
      />
    </div>
  );
};

export const AiAssistantWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveAiTab(location.search);
  const [redactEnabled, setRedactEnabled] = useState(true);
  const [budget, setBudget] = useState<AiBudgetSummary | null>(null);

  const loadBudget = useCallback(async () => {
    try {
      const res = await apiFetch('/api/ai');
      if (!res.ok) return;
      const json = (await res.json()) as AiBudgetSummary;
      setBudget(json);
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    void loadBudget();
  }, [loadBudget]);

  return (
    <ModuleShell moduleId="ai-assistant">
      <EmbeddedModuleProvider>
        <div className="space-y-6">
          <AiBudgetAndUsageBar
            budget={budget}
            redactEnabled={redactEnabled}
            onToggleRedact={setRedactEnabled}
          />
          {activeTab === 'inbox' && <InboxTriageModule />}
          {activeTab === 'meetings' && (
            <div className="space-y-4">
              <MeetingCalendarSyncBar />
              <MeetingActionsModule />
            </div>
          )}
          {activeTab === 'summarise' && (
            <AiTransformPanel
              mode="summarise"
              redactEnabled={redactEnabled}
              maxRequestChars={budget?.maxRequestChars ?? 16000}
              onUsageUpdated={() => void loadBudget()}
            />
          )}
          {activeTab === 'rewrite' && (
            <AiTransformPanel
              mode="rewrite"
              redactEnabled={redactEnabled}
              maxRequestChars={budget?.maxRequestChars ?? 16000}
              onUsageUpdated={() => void loadBudget()}
            />
          )}
        </div>
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default AiAssistantWorkspace;
