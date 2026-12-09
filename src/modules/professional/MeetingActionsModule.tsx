import React, { useState } from 'react';
import { Copy, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, Input, Label, Textarea } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { callAiEndpoint } from '../../lib/aiClient';
import { generateId } from '../../lib/utils';

interface ActionItem {
  id: string;
  task: string;
  owner: string;
  due: string;
  done: boolean;
}

interface MeetingState {
  title: string;
  notes: string;
  actions: ActionItem[];
  followUpEmail: string;
}

const DEFAULT_MEETING: MeetingState = {
  title: 'Zero-Trust Hub-Spoke Architecture Review',
  notes: `- Jyotirmoy to finalize Azure Firewall Policy draft by Friday\n- Priya to share ExpressRoute circuit BGP ASN details before Monday\n- Amit to schedule DR failover window with AppOps next week`,
  actions: [
    { id: 'ma1', task: 'Finalize Azure Firewall Policy draft', owner: 'Jyotirmoy', due: 'Friday', done: false },
    { id: 'ma2', task: 'Share ExpressRoute BGP ASN details', owner: 'Priya', due: 'Monday', done: false },
  ],
  followUpEmail: '',
};

function fallbackExtract(title: string, notes: string): { actions: ActionItem[]; email: string } {
  const lines = notes.split(/\r?\n/).map((l) => l.replace(/^[-*•]\s*/, '').trim()).filter(Boolean);
  const actions: ActionItem[] = lines.map((l) => {
    const ownerMatch = l.match(/^([A-Z][a-z]+)\s+(?:to|will|shall)\s+(.+)/);
    const dueMatch = l.match(/\b(?:by|before|on)\s+([A-Za-z0-9 -]+)$/i);
    return {
      id: generateId(),
      owner: ownerMatch ? ownerMatch[1] : 'Unassigned',
      task: ownerMatch ? ownerMatch[2] : l,
      due: dueMatch ? dueMatch[1].trim() : 'TBD',
      done: false,
    };
  });
  const email = [
    `Subject: Follow-up & Action Items — ${title || 'Meeting Recap'}`,
    '',
    'Hi Team,',
    '',
    'Thank you for joining today. Here are the captured action items:',
    ...actions.map((a) => `- ${a.task} — Owner: ${a.owner} (Due: ${a.due})`),
    '',
    'Please flag any corrections.',
    '',
    'Best regards,\nJyotirmoy',
  ].join('\n');
  return { actions, email };
}

export const MeetingActionsModule: React.FC = () => {
  const { data, setData, replace } = useModuleState<MeetingState>('meeting-actions', DEFAULT_MEETING);
  const [loading, setLoading] = useState(false);

  const handleConvert = async () => {
    if (!data.notes.trim()) return;
    setLoading(true);
    const local = fallbackExtract(data.title, data.notes);
    const res = await callAiEndpoint('meeting_actions', data.notes, { title: data.title });

    if (res.provider === 'gemini' && res.text) {
      setData((prev) => ({ ...prev, actions: local.actions, followUpEmail: res.text }));
      toast.success('Converted meeting notes via Gemini.');
    } else {
      setData((prev) => ({ ...prev, actions: local.actions, followUpEmail: local.email }));
      toast.success('Extracted action items and follow-up draft locally.');
    }
    setLoading(false);
  };

  return (
    <ModuleShell
      moduleId="meeting-actions"
      exportData={data}
      onImportData={(inc) => {
        if (inc && typeof inc === 'object' && 'actions' in inc) void replace(inc as MeetingState);
      }}
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-6 p-5 space-y-4">
          <div>
            <Label htmlFor="ma-title">Meeting Title</Label>
            <Input
              id="ma-title"
              value={data.title}
              onChange={(e) => setData((p) => ({ ...p, title: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="ma-notes">Raw Meeting Notes</Label>
            <Textarea
              id="ma-notes"
              rows={9}
              value={data.notes}
              onChange={(e) => setData((p) => ({ ...p, notes: e.target.value }))}
              placeholder="Paste bullet notes, transcripts, or decisions..."
            />
          </div>
          <Button onClick={() => void handleConvert()} disabled={loading}>
            <Sparkles className="h-4 w-4" />
            {loading ? 'Extracting Actions...' : 'Extract Tasks & Draft Follow-Up'}
          </Button>
        </Card>

        <div className="lg:col-span-6 space-y-4">
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">Action Items ({data.actions.length})</h2>
            {data.actions.length === 0 ? (
              <p className="text-xs text-muted-foreground">Run conversion to extract tasks and owners.</p>
            ) : (
              <div className="divide-y divide-border">
                {data.actions.map((a) => (
                  <div key={a.id} className="py-2.5 flex items-start justify-between gap-2 text-xs">
                    <label className="flex items-start gap-2 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={a.done}
                        onChange={() =>
                          setData((p) => ({
                            ...p,
                            actions: p.actions.map((x) => (x.id === a.id ? { ...x, done: !x.done } : x)),
                          }))
                        }
                        className="mt-0.5 accent-primary"
                      />
                      <div>
                        <div className={a.done ? 'line-through text-muted-foreground' : 'font-medium text-foreground'}>
                          {a.task}
                        </div>
                        <div className="text-muted-foreground">
                          Owner: {a.owner} · Due: {a.due}
                        </div>
                      </div>
                    </label>
                    <button
                      type="button"
                      onClick={() => setData((p) => ({ ...p, actions: p.actions.filter((x) => x.id !== a.id) }))}
                      className="text-muted-foreground hover:text-foreground p-1 cursor-pointer"
                      aria-label="Remove action"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">Follow-Up Email / Recap Draft</h2>
              {data.followUpEmail && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(data.followUpEmail);
                    toast.success('Follow-up email copied.');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </Button>
              )}
            </div>
            <Textarea
              rows={8}
              value={data.followUpEmail}
              onChange={(e) => setData((p) => ({ ...p, followUpEmail: e.target.value }))}
              placeholder="Generated recap email appears here..."
            />
          </Card>
        </div>
      </div>
    </ModuleShell>
  );
};
