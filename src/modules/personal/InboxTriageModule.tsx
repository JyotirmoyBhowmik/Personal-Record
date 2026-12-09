import React, { useState } from 'react';
import { Copy, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, Label, Select, Textarea } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { callAiEndpoint } from '../../lib/aiClient';

interface TriageHistoryItem {
  id: string;
  tone: string;
  createdAt: string;
  inputSnippet: string;
  output: string;
}

export const InboxTriageModule: React.FC = () => {
  const { data: history, setData, replace } = useModuleState<TriageHistoryItem[]>('inbox-triage', []);
  const [thread, setThread] = useState('');
  const [tone, setTone] = useState('Direct & Architectural');
  const [output, setOutput] = useState('');
  const [provider, setProvider] = useState('');
  const [loading, setLoading] = useState(false);

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thread.trim()) return;
    setLoading(true);
    const res = await callAiEndpoint('inbox_triage', thread, { tone });
    let finalText = res.text;
    if (!finalText) {
      const lines = thread.split('\n').map((l) => l.trim()).filter(Boolean);
      finalText = [
        '### Summary (Local Fallback)',
        `Analyzed ${lines.length} lines from the pasted email thread.`,
        '',
        '### Key Points Detected',
        ...lines.slice(0, 4).map((l) => `- ${l.slice(0, 140)}`),
        '',
        `### Suggested Reply (${tone})`,
        'Hi,',
        '',
        'Thanks for sharing the update. I have reviewed the points raised and will follow up with next steps shortly.',
        '',
        'Best regards,\nJyotirmoy',
      ].join('\n');
    }
    setOutput(finalText);
    setProvider(res.provider === 'gemini' ? 'Gemini API' : 'Offline Heuristic Fallback');
    setData((prev) => [
      {
        id: String(Date.now()),
        tone,
        createdAt: new Date().toISOString(),
        inputSnippet: thread.slice(0, 90),
        output: finalText,
      },
      ...prev.slice(0, 14),
    ]);
    setLoading(false);
  };

  return (
    <ModuleShell
      moduleId="inbox-triage"
      exportData={history}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as TriageHistoryItem[]);
      }}
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-6 p-5 space-y-4">
          <form onSubmit={(e) => void handleAnalyze(e)} className="space-y-4">
            <div>
              <Label htmlFor="triage-tone">Reply Tone</Label>
              <Select id="triage-tone" value={tone} onChange={(e) => setTone(e.target.value)}>
                <option value="Direct & Architectural">Direct &amp; Architectural</option>
                <option value="Executive Brief">Executive Brief (3 bullets max)</option>
                <option value="Warm & Diplomatic">Warm &amp; Diplomatic</option>
                <option value="Firm Boundary / Decline">Firm Boundary / Polite Decline</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="triage-thread">Paste Email Thread</Label>
              <Textarea
                id="triage-thread"
                rows={11}
                value={thread}
                onChange={(e) => setThread(e.target.value)}
                placeholder="Paste the full email thread here (sender, subject, messages)..."
                required
              />
            </div>
            <Button type="submit" disabled={loading}>
              <Sparkles className="h-4 w-4" />
              {loading ? 'Triaging Thread...' : 'Summarize & Draft Reply'}
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-6 p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-border pb-2.5">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Triage Output &amp; Draft Reply</h2>
                {provider && <div className="text-xs text-muted-foreground">{provider}</div>}
              </div>
              {output && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(output);
                    toast.success('Copied summary and draft reply.');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </Button>
              )}
            </div>
            {output ? (
              <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-foreground">
                {output}
              </pre>
            ) : (
              <p className="text-xs text-muted-foreground py-12 text-center">
                Paste an email thread on the left to extract decisions, action items, and a reply tailored to your tone.
              </p>
            )}
          </div>
        </Card>
      </div>
    </ModuleShell>
  );
};
