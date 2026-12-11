import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, Input, Label, Select, Textarea } from '../../components/ui/primitives';
import { InboxTriageModule } from '../personal/InboxTriageModule';
import { MeetingActionsModule } from '../professional/MeetingActionsModule';
import { StructuredCollectionPanel } from '../shared/StructuredRecordModule';
import { apiFetch } from '../../lib/csrf-client';
import { generateId } from '../../lib/utils';

type AiTab = 'inbox' | 'meetings' | 'summarise' | 'rewrite';

function resolveAiTab(search: string): AiTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'meetings') return 'meetings';
  if (tab === 'summarise') return 'summarise';
  if (tab === 'rewrite') return 'rewrite';
  return 'inbox';
}

const AiTransformPanel: React.FC<{ mode: 'summarise' | 'rewrite' }> = ({ mode }) => {
  const [title, setTitle] = useState('');
  const [tone, setTone] = useState(mode === 'summarise' ? 'executive_bullets' : 'crisp_professional');
  const [sourceText, setSourceText] = useState('');
  const [outputText, setOutputText] = useState('');
  const [running, setRunning] = useState(false);

  const runTransform = async () => {
    if (!sourceText.trim()) {
      toast.error('Paste source text first.');
      return;
    }
    setRunning(true);
    try {
      const prompt =
        mode === 'summarise'
          ? `Summarize the following text in ${tone} style, preserving concrete action items and numbers:\n\n${sourceText}`
          : `Rewrite the following message with tone "${tone}" while keeping facts intact:\n\n${sourceText}`;

      let result = '';
      try {
        const res = await apiFetch('/api/ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt, task: mode }),
        });
        if (res.ok) {
          const json = (await res.json()) as { text?: string; reply?: string };
          result = String(json.text ?? json.reply ?? '').trim();
        }
      } catch {
        // Fallback deterministic structured summary when external AI key is unset
      }

      if (!result) {
        const sentences = sourceText
          .split(/(?<=[.!?])\s+/)
          .map((s) => s.trim())
          .filter(Boolean);
        result =
          mode === 'summarise'
            ? sentences.slice(0, 4).map((s) => `• ${s}`).join('\n')
            : `[${tone.replace('_', ' ')}]\n${sourceText.trim()}`;
      }

      setOutputText(result);
      await apiFetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: generateId(),
          taskMode: mode,
          title: title.trim() || `${mode === 'summarise' ? 'Summary' : 'Rewrite'} (${new Date().toISOString().slice(0, 10)})`,
          sourceExcerpt: sourceText.slice(0, 1200),
          outputText: result,
          toneOrFormat: tone,
        }),
      });
      toast.success('Result saved to Postgres history');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Transform failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="p-4 space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">
            {mode === 'summarise' ? 'AI Summarise' : 'AI Rewrite'}
          </h2>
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
                  <option value="action_items">Decisions & Actions</option>
                </>
              ) : (
                <>
                  <option value="crisp_professional">Crisp & Professional</option>
                  <option value="polite_assertive">Polite & Assertive</option>
                  <option value="plain_simple">Plain & Simple</option>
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
          <Button type="button" size="sm" onClick={() => void runTransform()} disabled={running}>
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
        metrics={[
          { label: 'Saved Runs', compute: (rows) => String(rows.length) },
        ]}
      />
    </div>
  );
};

export const AiAssistantWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveAiTab(location.search);

  return (
    <ModuleShell moduleId="ai-assistant">
      <EmbeddedModuleProvider>
        {activeTab === 'inbox' && <InboxTriageModule />}
        {activeTab === 'meetings' && <MeetingActionsModule />}
        {activeTab === 'summarise' && <AiTransformPanel mode="summarise" />}
        {activeTab === 'rewrite' && <AiTransformPanel mode="rewrite" />}
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default AiAssistantWorkspace;
