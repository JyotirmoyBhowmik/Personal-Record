import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { detectQuickCapture } from '../engine';
import { createNoteEntry } from '../storage';
import { NOTE_TYPE_META, type NoteEntryType } from '../types';
import { NoteTypeIcon } from './SafeMarkdown';
import { Button, Input, Label, Textarea } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';

const ENTRY_TYPES: NoteEntryType[] = ['word', 'number', 'list', 'sentence', 'mixed'];

/**
 * Reusable Quick-Add sheet launched from the Home screen ("Add Note")
 * so users can capture any word, number, list, snippet, or note immediately.
 */
export const QuickAddNoteSheet: React.FC<{
  open: boolean;
  onClose: () => void;
}> = ({ open, onClose }) => {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [overrideType, setOverrideType] = useState<NoteEntryType | undefined>(undefined);
  const [tagsText, setTagsText] = useState('');
  const [saving, setSaving] = useState(false);

  const detected = useMemo(() => {
    if (!text.trim()) return null;
    return detectQuickCapture(text, overrideType);
  }, [text, overrideType]);

  if (!open) return null;

  const activeType = overrideType ?? detected?.detectedType ?? 'mixed';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detected) return;

    const draft = { ...detected.draft };
    draft.tags = tagsText
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);

    // If user typed a single word without meaning, store a helpful placeholder or open full editor
    if (draft.type === 'word' && draft.wordData && !draft.wordData.meaning.trim()) {
      draft.wordData = { ...draft.wordData, meaning: draft.wordData.term };
    }

    setSaving(true);
    try {
      await createNoteEntry(draft);
      toast.success(`Saved ${NOTE_TYPE_META[draft.type].label} to Notes Vault`);
      setText('');
      setOverrideType(undefined);
      setTagsText('');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save note.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Quick add note to Notes Vault"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-foreground">Quick Add Note</h2>
            <p className="text-xs text-muted-foreground">
              {detected
                ? `Detected as ${NOTE_TYPE_META[detected.detectedType].label} (${detected.reason})`
                : 'Auto-detects words, numbers, lists, quotes, or free-form notes'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
            aria-label="Close quick add note"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          <div>
            <Label htmlFor="home-quick-note-text">Note Content</Label>
            <Textarea
              id="home-quick-note-text"
              autoFocus
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder='Examples: "Locker: 4821", "- Milk\n- Coffee", "Saudade: bittersweet longing", or any snippet'
            />
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Change note type">
            {ENTRY_TYPES.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setOverrideType(t)}
                aria-pressed={activeType === t}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                  activeType === t
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:text-foreground',
                )}
              >
                <NoteTypeIcon type={t} className="h-3.5 w-3.5" />
                <span>{NOTE_TYPE_META[t].label}</span>
              </button>
            ))}
          </div>

          <div>
            <Label htmlFor="home-quick-note-tags">Tags (optional, comma-separated)</Label>
            <Input
              id="home-quick-note-tags"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="e.g. home, travel, reminder"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate('/personal/notes-vault?action=add');
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline cursor-pointer"
            >
              <span>Open full Notes Vault</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={!text.trim() || saving}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {saving ? 'Saving...' : 'Save Note'}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
