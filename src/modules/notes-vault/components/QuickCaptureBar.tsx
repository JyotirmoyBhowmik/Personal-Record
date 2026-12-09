import React, { useMemo, useState } from 'react';
import { Lock, Plus, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { detectQuickCapture } from '../engine';
import { NOTE_TYPE_META, type NoteEntryDraft, type NoteEntryType } from '../types';
import { NoteTypeIcon } from './SafeMarkdown';
import { Button, Card } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';

interface QuickCaptureBarProps {
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  isVaultUnlocked: boolean;
  onQuickSave: (draft: NoteEntryDraft) => Promise<void>;
  onExpandEditor: (draft: NoteEntryDraft) => void;
}

const ENTRY_TYPES: NoteEntryType[] = ['word', 'number', 'list', 'sentence', 'mixed'];

export const QuickCaptureBar: React.FC<QuickCaptureBarProps> = ({
  inputRef,
  isVaultUnlocked,
  onQuickSave,
  onExpandEditor,
}) => {
  const [text, setText] = useState('');
  const [overrideType, setOverrideType] = useState<NoteEntryType | undefined>(undefined);
  const [sensitive, setSensitive] = useState(false);
  const [saving, setSaving] = useState(false);

  const detection = useMemo(() => {
    if (!text.trim()) return null;
    return detectQuickCapture(text, overrideType);
  }, [text, overrideType]);

  const activeType = overrideType ?? detection?.detectedType ?? 'mixed';

  const handleSave = async () => {
    if (!detection) return;
    if (sensitive && !isVaultUnlocked) {
      toast.error('Unlock the Sensitive Vault above before saving an encrypted note.');
      return;
    }

    // Ensure word meaning isn't empty on single-word quick save by prompting full editor
    if (detection.draft.type === 'word' && !detection.draft.wordData?.meaning?.trim()) {
      onExpandEditor({ ...detection.draft, sensitive });
      return;
    }

    setSaving(true);
    try {
      await onQuickSave({ ...detection.draft, sensitive });
      setText('');
      setOverrideType(undefined);
      setSensitive(false);
      toast.success(`Saved ${NOTE_TYPE_META[detection.draft.type].label}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save entry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="quick-capture-input" className="text-xs font-semibold text-foreground">
          Quick Capture
        </label>
        <span className="text-xs text-muted-foreground">
          {detection ? `Detected: ${NOTE_TYPE_META[detection.detectedType].label} (${detection.reason})` : 'Type a word, "Passport: Z123456", "- item", or quote'}
        </span>
      </div>

      <textarea
        ref={inputRef}
        id="quick-capture-input"
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            void handleSave();
          }
        }}
        placeholder='Try "Policy No: LIC-882910", "- Passport\n- Charger", "Ubiquitous: found everywhere", or any note...'
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring resize-y"
      />

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        {/* Type switcher before saving */}
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Entry type">
          {ENTRY_TYPES.map((t) => {
            const selected = activeType === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setOverrideType(t)}
                aria-pressed={selected}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  selected
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:text-foreground',
                )}
              >
                <NoteTypeIcon type={t} className="h-3.5 w-3.5" />
                <span>{NOTE_TYPE_META[t].label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={sensitive}
              onChange={(e) => setSensitive(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-input accent-primary cursor-pointer"
            />
            <Lock className="h-3 w-3" aria-hidden="true" />
            <span>Encrypt</span>
          </label>

          {detection && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onExpandEditor({ ...detection.draft, sensitive });
                setText('');
                setOverrideType(undefined);
              }}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              More fields
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            disabled={!text.trim() || saving}
            onClick={() => void handleSave()}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {saving ? 'Saving...' : `Save ${NOTE_TYPE_META[activeType].label}`}
          </Button>
        </div>
      </div>
    </Card>
  );
};
