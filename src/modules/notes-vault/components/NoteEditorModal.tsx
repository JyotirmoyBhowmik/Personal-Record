import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  GripVertical,
  Lock,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  LIST_TEMPLATES,
  NOTE_COLOR_META,
  NOTE_TYPE_META,
  SENTENCE_PURPOSE_LABELS,
  noteDraftSchema,
  type NoteColorLabel,
  type NoteEntry,
  type NoteEntryDraft,
  type NoteEntryType,
  type NoteListItem,
  type SentencePurpose,
} from '../types';
import { reorderListItems } from '../engine';
import { NoteTypeIcon } from './SafeMarkdown';
import { Button, Input, Label, Select, Textarea } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';

interface NoteEditorModalProps {
  open: boolean;
  editingEntry?: NoteEntry | null;
  initialDraft?: NoteEntryDraft | null;
  categories: string[];
  isVaultUnlocked: boolean;
  onAddCategory: (name: string) => Promise<void>;
  onSave: (draft: NoteEntryDraft, editingId?: string) => Promise<void>;
  onClose: () => void;
}

const ENTRY_TYPES: NoteEntryType[] = ['word', 'number', 'list', 'sentence', 'mixed'];
const COLOR_LABELS: NoteColorLabel[] = ['none', 'blue', 'emerald', 'amber', 'violet', 'rose', 'cyan'];

function makeEmptyDraft(type: NoteEntryType = 'mixed'): NoteEntryDraft {
  return {
    type,
    title: '',
    body: '',
    tags: [],
    category: 'General',
    colorLabel: 'none',
    pinned: false,
    sensitive: false,
    wordData: { term: '', meaning: '', language: '', exampleSentence: '', pronunciationNote: '', source: '' },
    numberData: { label: '', value: '', category: 'General', notes: '' },
    listData: { ordered: false, items: [{ id: `li-${Date.now()}`, text: '', checked: false, note: '' }] },
    sentenceData: { text: '', sourceOrAuthor: '', purpose: 'quote' },
  };
}

export const NoteEditorModal: React.FC<NoteEditorModalProps> = ({
  open,
  editingEntry,
  initialDraft,
  categories,
  isVaultUnlocked,
  onAddCategory,
  onSave,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<NoteEntryDraft>(() => makeEmptyDraft());
  const [tagsText, setTagsText] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingEntry) {
      const base = makeEmptyDraft(editingEntry.type);
      setDraft({
        ...base,
        type: editingEntry.type,
        title: editingEntry.title,
        body: editingEntry.body,
        tags: editingEntry.tags,
        category: editingEntry.category,
        colorLabel: editingEntry.colorLabel,
        pinned: editingEntry.pinned,
        sensitive: editingEntry.sensitive,
        sortOrder: editingEntry.sortOrder,
        wordData: editingEntry.wordData ?? base.wordData,
        numberData: editingEntry.numberData ?? base.numberData,
        listData: editingEntry.listData ?? base.listData,
        sentenceData: editingEntry.sentenceData ?? base.sentenceData,
      });
      setTagsText(editingEntry.tags.join(', '));
    } else if (initialDraft) {
      const base = makeEmptyDraft(initialDraft.type);
      setDraft({
        ...base,
        ...initialDraft,
        wordData: initialDraft.wordData ?? base.wordData,
        numberData: initialDraft.numberData ?? base.numberData,
        listData: initialDraft.listData ?? base.listData,
        sentenceData: initialDraft.sentenceData ?? base.sentenceData,
      });
      setTagsText(initialDraft.tags.join(', '));
    } else {
      setDraft(makeEmptyDraft('mixed'));
      setTagsText('');
    }
    setErrors({});
    setNewCategory('');
  }, [open, editingEntry, initialDraft]);

  if (!open) return null;

  const listItems = draft.listData?.items ?? [];

  const updateListItems = (items: NoteListItem[]) => {
    setDraft((prev) => ({
      ...prev,
      listData: { ordered: prev.listData?.ordered ?? false, items },
    }));
  };

  const applyTemplate = (templateId: string) => {
    const tpl = LIST_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    setDraft((prev) => ({
      ...prev,
      title: prev.title || tpl.name,
      listData: {
        ordered: tpl.ordered,
        items: tpl.items.map((text, idx) => ({
          id: `tpl-${idx}-${Date.now()}`,
          text,
          checked: false,
          note: '',
        })),
      },
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    if (draft.sensitive && !isVaultUnlocked) {
      setErrors({ sensitive: 'Unlock or configure the Sensitive Vault passphrase before saving an encrypted note.' });
      return;
    }

    const parsedTags = tagsText
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);

    // Sync title fallbacks cleanly for Word & Number
    const computedTitle =
      draft.title.trim() ||
      (draft.type === 'word' ? draft.wordData?.term?.trim() ?? '' : '') ||
      (draft.type === 'number' ? draft.numberData?.label?.trim() ?? '' : '');

    const cleanDraft: NoteEntryDraft = {
      ...draft,
      title: computedTitle,
      tags: parsedTags,
      wordData:
        draft.type === 'word'
          ? {
              term: draft.wordData?.term?.trim() || computedTitle,
              meaning: draft.wordData?.meaning?.trim() ?? '',
              language: draft.wordData?.language?.trim() ?? '',
              exampleSentence: draft.wordData?.exampleSentence?.trim() ?? '',
              pronunciationNote: draft.wordData?.pronunciationNote?.trim() ?? '',
              source: draft.wordData?.source?.trim() ?? '',
              practice: draft.wordData?.practice,
            }
          : undefined,
      numberData:
        draft.type === 'number'
          ? {
              label: draft.numberData?.label?.trim() || computedTitle,
              value: draft.numberData?.value?.trim() ?? '',
              category: draft.numberData?.category?.trim() || draft.category || 'General',
              notes: draft.numberData?.notes?.trim() ?? '',
            }
          : undefined,
      listData:
        draft.type === 'list'
          ? {
              ordered: Boolean(draft.listData?.ordered),
              items: (draft.listData?.items ?? []).filter((i) => i.text.trim().length > 0),
            }
          : undefined,
      sentenceData:
        draft.type === 'sentence'
          ? {
              text: draft.sentenceData?.text?.trim() ?? '',
              sourceOrAuthor: draft.sentenceData?.sourceOrAuthor?.trim() ?? '',
              purpose: draft.sentenceData?.purpose ?? 'quote',
            }
          : undefined,
    };

    const validated = noteDraftSchema.safeParse(cleanDraft);
    if (!validated.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of validated.error.issues) {
        const key = issue.path.join('.') || 'form';
        if (!nextErrors[key]) nextErrors[key] = issue.message;
      }
      setErrors(nextErrors);
      return;
    }

    setSaving(true);
    try {
      await onSave(validated.data as NoteEntryDraft, editingEntry?.id);
      onClose();
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : 'Failed to save note.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={editingEntry ? `Edit ${editingEntry.title}` : 'New Note Entry'}
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-border bg-card shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4 shrink-0">
          <h2 className="text-base font-semibold text-foreground">
            {editingEntry ? 'Edit Note' : 'New Note Entry'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Close editor"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Entry Type Picker */}
          <div className="space-y-1.5">
            <Label>Entry Type</Label>
            <div className="flex flex-wrap gap-1.5">
              {ENTRY_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, type: t }))}
                  aria-pressed={draft.type === t}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                    draft.type === t
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:text-foreground',
                  )}
                >
                  <NoteTypeIcon type={t} className="h-3.5 w-3.5" />
                  <span>{NOTE_TYPE_META[t].label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Title */}
          <div>
            <Label htmlFor="ne-title">Title</Label>
            <Input
              id="ne-title"
              autoFocus
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              placeholder={
                draft.type === 'word'
                  ? 'e.g. Abhiman'
                  : draft.type === 'number'
                    ? 'e.g. Passport Number'
                    : draft.type === 'list'
                      ? 'e.g. Travel Packing List'
                      : 'Short descriptive title'
              }
              aria-invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? 'ne-title-err' : undefined}
            />
            {errors.title && (
              <p id="ne-title-err" className="mt-1 text-xs text-red-600 dark:text-red-400">
                {errors.title}
              </p>
            )}
          </div>

          {/* Type-specific Fields */}
          {draft.type === 'word' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-border bg-muted/25 p-3.5">
              <div>
                <Label htmlFor="ne-word-term">Word / Term</Label>
                <Input
                  id="ne-word-term"
                  value={draft.wordData?.term ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      title: draft.title || e.target.value,
                      wordData: { ...draft.wordData!, term: e.target.value },
                    })
                  }
                  placeholder="Word or phrase"
                  aria-invalid={Boolean(errors['wordData.term'])}
                />
                {errors['wordData.term'] && (
                  <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors['wordData.term']}</p>
                )}
              </div>
              <div>
                <Label htmlFor="ne-word-lang">Language (free text)</Label>
                <Input
                  id="ne-word-lang"
                  value={draft.wordData?.language ?? ''}
                  onChange={(e) => setDraft({ ...draft, wordData: { ...draft.wordData!, language: e.target.value } })}
                  placeholder="e.g. Bengali, Hindi, English"
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="ne-word-meaning">Meaning or Note</Label>
                <Textarea
                  id="ne-word-meaning"
                  rows={2}
                  value={draft.wordData?.meaning ?? ''}
                  onChange={(e) => setDraft({ ...draft, wordData: { ...draft.wordData!, meaning: e.target.value } })}
                  placeholder="Clear definition or personal nuance"
                  aria-invalid={Boolean(errors['wordData.meaning'])}
                />
                {errors['wordData.meaning'] && (
                  <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors['wordData.meaning']}</p>
                )}
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="ne-word-example">Example Sentence</Label>
                <Input
                  id="ne-word-example"
                  value={draft.wordData?.exampleSentence ?? ''}
                  onChange={(e) =>
                    setDraft({ ...draft, wordData: { ...draft.wordData!, exampleSentence: e.target.value } })
                  }
                  placeholder="Use the word in a sentence"
                />
              </div>
              <div>
                <Label htmlFor="ne-word-pron">Pronunciation Note</Label>
                <Input
                  id="ne-word-pron"
                  value={draft.wordData?.pronunciationNote ?? ''}
                  onChange={(e) =>
                    setDraft({ ...draft, wordData: { ...draft.wordData!, pronunciationNote: e.target.value } })
                  }
                  placeholder="e.g. oh-bhee-mahn"
                />
              </div>
              <div>
                <Label htmlFor="ne-word-src">Source</Label>
                <Input
                  id="ne-word-src"
                  value={draft.wordData?.source ?? ''}
                  onChange={(e) => setDraft({ ...draft, wordData: { ...draft.wordData!, source: e.target.value } })}
                  placeholder="Book, conversation, podcast..."
                />
              </div>
            </div>
          )}

          {draft.type === 'number' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-border bg-muted/25 p-3.5">
              <div>
                <Label htmlFor="ne-num-label">Label</Label>
                <Input
                  id="ne-num-label"
                  value={draft.numberData?.label ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      title: draft.title || e.target.value,
                      numberData: { ...draft.numberData!, label: e.target.value },
                    })
                  }
                  placeholder="e.g. Passport number, Policy no, Locker code"
                />
              </div>
              <div>
                <Label htmlFor="ne-num-val">Value (masked by default)</Label>
                <Input
                  id="ne-num-val"
                  className="font-mono"
                  value={draft.numberData?.value ?? ''}
                  onChange={(e) =>
                    setDraft({ ...draft, numberData: { ...draft.numberData!, value: e.target.value } })
                  }
                  placeholder="e.g. Z8421094"
                  aria-invalid={Boolean(errors['numberData.value'])}
                />
                {errors['numberData.value'] && (
                  <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors['numberData.value']}</p>
                )}
              </div>
              <div>
                <Label htmlFor="ne-num-cat">Number Category</Label>
                <Input
                  id="ne-num-cat"
                  value={draft.numberData?.category ?? ''}
                  onChange={(e) =>
                    setDraft({ ...draft, numberData: { ...draft.numberData!, category: e.target.value } })
                  }
                  placeholder="Identity, Banking, Insurance, Home"
                />
              </div>
              <div>
                <Label htmlFor="ne-num-notes">Notes</Label>
                <Input
                  id="ne-num-notes"
                  value={draft.numberData?.notes ?? ''}
                  onChange={(e) =>
                    setDraft({ ...draft, numberData: { ...draft.numberData!, notes: e.target.value } })
                  }
                  placeholder="Issue branch, expiry, or hint"
                />
              </div>
            </div>
          )}

          {draft.type === 'list' && (
            <div className="space-y-3 rounded-lg border border-border bg-muted/25 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 text-xs text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.listData?.ordered)}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          listData: { ordered: e.target.checked, items: listItems },
                        })
                      }
                      className="h-3.5 w-3.5 accent-primary"
                    />
                    Ordered (numbered) list
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground">Templates:</span>
                  {LIST_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => applyTemplate(tpl.id)}
                      className="rounded border border-border bg-card px-2 py-1 text-xs text-foreground hover:bg-muted cursor-pointer"
                    >
                      {tpl.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                {listItems.map((item, idx) => (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={() => setDragIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragIdx !== null && dragIdx !== idx) {
                        updateListItems(reorderListItems(listItems, dragIdx, idx));
                      }
                      setDragIdx(null);
                    }}
                    className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 rounded-md border border-border bg-card p-2"
                  >
                    <div className="flex items-center gap-1.5 flex-1">
                      <GripVertical className="h-4 w-4 text-muted-foreground shrink-0 cursor-grab" aria-hidden="true" />
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={(e) => {
                          const next = [...listItems];
                          next[idx] = { ...item, checked: e.target.checked };
                          updateListItems(next);
                        }}
                        aria-label={`Mark item ${idx + 1} done`}
                        className="h-4 w-4 accent-primary shrink-0"
                      />
                      <Input
                        value={item.text}
                        onChange={(e) => {
                          const next = [...listItems];
                          next[idx] = { ...item, text: e.target.value };
                          updateListItems(next);
                        }}
                        placeholder={`Item ${idx + 1}`}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <Input
                        value={item.note ?? ''}
                        onChange={(e) => {
                          const next = [...listItems];
                          next[idx] = { ...item, note: e.target.value };
                          updateListItems(next);
                        }}
                        placeholder="Optional note"
                        className="h-8 text-xs sm:w-36"
                      />
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => updateListItems(reorderListItems(listItems, idx, idx - 1))}
                        aria-label="Move item up"
                        className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30 cursor-pointer"
                      >
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === listItems.length - 1}
                        onClick={() => updateListItems(reorderListItems(listItems, idx, idx + 1))}
                        aria-label="Move item down"
                        className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30 cursor-pointer"
                      >
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => updateListItems(listItems.filter((_, i) => i !== idx))}
                        aria-label="Remove item"
                        className="rounded p-1 text-muted-foreground hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {errors['listData.items'] && (
                <p className="text-xs text-red-600 dark:text-red-400">{errors['listData.items']}</p>
              )}

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  updateListItems([
                    ...listItems,
                    { id: `li-${Date.now()}-${listItems.length}`, text: '', checked: false, note: '' },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add List Item
              </Button>
            </div>
          )}

          {draft.type === 'sentence' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-border bg-muted/25 p-3.5">
              <div className="sm:col-span-2">
                <Label htmlFor="ne-sent-text">Sentence / Snippet (Markdown allowed)</Label>
                <Textarea
                  id="ne-sent-text"
                  rows={3}
                  value={draft.sentenceData?.text ?? ''}
                  onChange={(e) =>
                    setDraft({ ...draft, sentenceData: { ...draft.sentenceData!, text: e.target.value } })
                  }
                  placeholder="Quote, delivery address, message template, or mantra..."
                  aria-invalid={Boolean(errors['sentenceData.text'])}
                />
                {errors['sentenceData.text'] && (
                  <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors['sentenceData.text']}</p>
                )}
              </div>
              <div>
                <Label htmlFor="ne-sent-purpose">Purpose</Label>
                <Select
                  id="ne-sent-purpose"
                  value={draft.sentenceData?.purpose ?? 'quote'}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      sentenceData: { ...draft.sentenceData!, purpose: e.target.value as SentencePurpose },
                    })
                  }
                >
                  {(Object.keys(SENTENCE_PURPOSE_LABELS) as SentencePurpose[]).map((p) => (
                    <option key={p} value={p}>
                      {SENTENCE_PURPOSE_LABELS[p]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="ne-sent-author">Source or Author (optional)</Label>
                <Input
                  id="ne-sent-author"
                  value={draft.sentenceData?.sourceOrAuthor ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      sentenceData: { ...draft.sentenceData!, sourceOrAuthor: e.target.value },
                    })
                  }
                  placeholder="e.g. Marcus Aurelius, Office"
                />
              </div>
            </div>
          )}

          {draft.type === 'mixed' && (
            <div>
              <Label htmlFor="ne-body">Body (Markdown supported)</Label>
              <Textarea
                id="ne-body"
                rows={5}
                value={draft.body}
                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                placeholder="Write free-form markdown (**bold**, *italic*, `code`, - lists, > quotes)..."
              />
            </div>
          )}

          {/* Common Metadata: Category, Tags, Colour, Pin, Sensitive */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border">
            <div>
              <Label htmlFor="ne-category">Category</Label>
              <div className="flex gap-2">
                <Select
                  id="ne-category"
                  value={draft.category}
                  onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                >
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="mt-2 flex gap-1.5">
                <Input
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  placeholder="Add new category..."
                  className="h-8 text-xs"
                  aria-label="New category name"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (!newCategory.trim()) return;
                    void onAddCategory(newCategory.trim()).then(() => {
                      setDraft((prev) => ({ ...prev, category: newCategory.trim() }));
                      setNewCategory('');
                    });
                  }}
                >
                  Add
                </Button>
              </div>
            </div>

            <div>
              <Label htmlFor="ne-tags">Tags (comma-separated)</Label>
              <Input
                id="ne-tags"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="e.g. passport, urgent, travel"
              />
              <div className="mt-2">
                <span className="block text-xs text-muted-foreground mb-1">Colour label</span>
                <div className="flex items-center gap-2">
                  {COLOR_LABELS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setDraft({ ...draft, colorLabel: c })}
                      aria-label={`Color label ${NOTE_COLOR_META[c].label}`}
                      aria-pressed={draft.colorLabel === c}
                      className={cn(
                        'h-6 w-6 rounded-full flex items-center justify-center border transition-transform cursor-pointer',
                        draft.colorLabel === c
                          ? 'border-foreground scale-110 ring-2 ring-ring'
                          : 'border-border',
                      )}
                    >
                      <span className={cn('h-3.5 w-3.5 rounded-full', NOTE_COLOR_META[c].dotClass)} />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1">
            <label className="inline-flex items-center gap-2 text-sm text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={draft.pinned}
                onChange={(e) => setDraft({ ...draft, pinned: e.target.checked })}
                className="h-4 w-4 accent-primary"
              />
              Pin to top
            </label>

            <label className="inline-flex items-center gap-2 text-sm text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={draft.sensitive}
                onChange={(e) => setDraft({ ...draft, sensitive: e.target.checked })}
                className="h-4 w-4 accent-primary"
              />
              <Lock className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              Encrypt as sensitive (AES-256-GCM)
            </label>
          </div>

          {(errors.sensitive || errors.form) && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {errors.sensitive || errors.form}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? 'Saving...' : editingEntry ? 'Save Changes' : 'Create Entry'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
