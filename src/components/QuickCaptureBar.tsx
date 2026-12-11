import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Check, Sparkles, Zap } from 'lucide-react';
import { toast } from 'sonner';
import {
  QUICK_CAPTURE_TARGET_META,
  parseQuickCaptureInput,
  parseQuickCaptureWithAi,
  saveQuickCaptureItem,
  type QuickCaptureParsed,
  type QuickCaptureTarget,
} from '../lib/quick-capture';
import { Badge, Button, Card } from './ui/primitives';
import { cn } from '../lib/utils';

interface QuickCaptureBarProps {
  compact?: boolean;
  onCaptured?: (result: { target: QuickCaptureTarget; title: string; route: string }) => void;
}

export const QuickCaptureBar: React.FC<QuickCaptureBarProps> = ({
  compact = false,
  onCaptured,
}) => {
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [overrideTarget, setOverrideTarget] = useState<QuickCaptureTarget | null>(null);
  const [aiParsed, setAiParsed] = useState<QuickCaptureParsed | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  const rulePreview = useMemo(() => parseQuickCaptureInput(input), [input]);
  const effective: QuickCaptureParsed = useMemo(() => {
    const base = aiParsed && aiParsed.rawInput === input.trim() ? aiParsed : rulePreview;
    if (!overrideTarget) return base;
    return {
      ...base,
      target: overrideTarget,
      draft: overrideTarget === 'documents',
      needsReview: overrideTarget === 'documents',
    };
  }, [aiParsed, input, overrideTarget, rulePreview]);

  const targetMeta = QUICK_CAPTURE_TARGET_META[effective.target];

  const handleAiParse = async () => {
    if (!input.trim()) return;
    setAiBusy(true);
    try {
      const result = await parseQuickCaptureWithAi(input.trim());
      setAiParsed(result);
      setOverrideTarget(null);
      toast.success(
        result.confidence === 'ai'
          ? `AI parsed -> ${QUICK_CAPTURE_TARGET_META[result.target].label}`
          : 'Used deterministic rule parser (AI offline or unconfigured).',
      );
    } finally {
      setAiBusy(false);
    }
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!input.trim() || saving) return;
    setSaving(true);
    try {
      const res = await saveQuickCaptureItem(effective);
      if (!res.ok) {
        toast.error(res.error || 'Could not save quick capture item.');
        return;
      }
      const savedTitle = effective.title;
      const savedTarget = effective.target;
      setInput('');
      setOverrideTarget(null);
      setAiParsed(null);
      toast.success(`Saved to ${QUICK_CAPTURE_TARGET_META[savedTarget].label}: ${savedTitle}`, {
        action: {
          label: 'Open',
          onClick: () => navigate(res.route),
        },
      });
      onCaptured?.({ target: savedTarget, title: savedTitle, route: res.route });
    } finally {
      setSaving(false);
    }
  };

  const inner = (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-2.5">
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
        <div className="relative flex-1">
          <Zap
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-amber-500"
          />
          <input
            type="text"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              if (aiParsed && aiParsed.rawInput !== e.target.value.trim()) {
                setAiParsed(null);
              }
            }}
            placeholder='Quick capture: "buy milk", "passport expires 12 Mar 2031", "pay rent on 5th", "call Ravi tomorrow"'
            aria-label="Quick capture input"
            className={cn(
              'w-full rounded-md border border-border bg-background pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              compact ? 'h-9' : 'h-10',
            )}
          />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!input.trim() || aiBusy || saving}
            onClick={() => void handleAiParse()}
            title="Parse with AI proxy (sensitive patterns automatically redacted)"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{aiBusy ? 'Parsing...' : 'AI Parse'}</span>
          </Button>
          <Button type="submit" size="sm" disabled={!input.trim() || saving}>
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{saving ? 'Saving...' : 'Capture'}</span>
          </Button>
        </div>
      </div>

      {input.trim().length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/80 bg-muted/40 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-muted-foreground">Target:</span>
            <select
              aria-label="Quick capture target module"
              value={effective.target}
              onChange={(e) => setOverrideTarget(e.target.value as QuickCaptureTarget)}
              className="rounded border border-border bg-background px-2 py-0.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {(Object.keys(QUICK_CAPTURE_TARGET_META) as QuickCaptureTarget[]).map((k) => (
                <option key={k} value={k}>
                  {QUICK_CAPTURE_TARGET_META[k].label}
                </option>
              ))}
            </select>
            <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" aria-hidden="true" />
            <span className="font-medium text-foreground truncate max-w-[240px]">
              {effective.title || input.trim()}
            </span>
            {effective.date && (
              <Badge tone="neutral">{effective.date}</Badge>
            )}
            {typeof effective.amount === 'number' && effective.amount > 0 && (
              <Badge tone="ok">₹{effective.amount.toLocaleString('en-IN')}</Badge>
            )}
            {effective.draft && (
              <Badge tone="warn">Draft · needs review</Badge>
            )}
            {effective.confidence === 'ai' && (
              <Badge tone="ok">AI (redacted)</Badge>
            )}
          </div>
          <span className="text-[11px] text-muted-foreground">{targetMeta.description}</span>
        </div>
      )}
    </form>
  );

  if (compact) {
    return <div className="border-b border-border bg-muted/20 px-3.5 py-2.5">{inner}</div>;
  }

  return (
    <Card className="p-4 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-amber-500" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-foreground">Quick Capture</h2>
        </div>
        <span className="text-[11px] text-muted-foreground">
          Rule-based parser · optional redacted AI
        </span>
      </div>
      {inner}
    </Card>
  );
};
