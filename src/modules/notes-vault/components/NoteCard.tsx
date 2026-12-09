import React, { useEffect, useState } from 'react';
import {
  Archive,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Lock,
  Pin,
  RotateCcw,
  Share2,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  NOTE_COLOR_META,
  NOTE_TYPE_META,
  SENTENCE_PURPOSE_LABELS,
  type NoteEntry,
} from '../types';
import {
  formatEntryAsPlainText,
  formatListAsPlainText,
  maskSecretValue,
} from '../engine';
import { NoteTypeIcon, SafeMarkdown } from './SafeMarkdown';
import { cn } from '../../../lib/utils';

interface NoteCardProps {
  entry: NoteEntry;
  compact?: boolean;
  isLocked: boolean;
  isTrash?: boolean;
  isArchived?: boolean;
  onEdit: (entry: NoteEntry) => void;
  onTogglePin: (entry: NoteEntry) => void;
  onToggleListItem: (entry: NoteEntry, itemId: string) => void;
  onArchive: (entry: NoteEntry) => void;
  onDelete: (entry: NoteEntry) => void;
  onRestore: (entry: NoteEntry) => void;
  onPurge: (entry: NoteEntry) => void;
  onCopy: (text: string, opts?: { sensitive?: boolean; label?: string }) => Promise<void>;
}

export const NoteCard: React.FC<NoteCardProps> = ({
  entry,
  compact = false,
  isLocked,
  isTrash = false,
  isArchived = false,
  onEdit,
  onTogglePin,
  onToggleListItem,
  onArchive,
  onDelete,
  onRestore,
  onPurge,
  onCopy,
}) => {
  const [revealedSec, setRevealedSec] = useState(0);

  // Auto re-hide number values after 10 seconds
  useEffect(() => {
    if (revealedSec <= 0) return;
    const id = window.setInterval(() => {
      setRevealedSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [revealedSec]);

  const canWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const colorMeta = NOTE_COLOR_META[entry.colorLabel] ?? NOTE_COLOR_META.none;

  const handleShare = async () => {
    if (!canWebShare || isLocked) return;
    try {
      await navigator.share({
        title: entry.title,
        text: formatEntryAsPlainText(entry),
      });
    } catch {
      // User dismissed native share sheet
    }
  };

  const numberValue = entry.numberData?.value ?? '';

  if (compact) {
    return (
      <div
        className={cn(
          'flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 transition-colors hover:border-primary/40',
          colorMeta.surfaceTint,
        )}
      >
        <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
          <div className="flex items-center gap-2 shrink-0 mt-0.5 sm:mt-0">
            {entry.colorLabel !== 'none' && (
              <span className={cn('h-2 w-2 rounded-full', colorMeta.dotClass)} aria-hidden="true" />
            )}
            <NoteTypeIcon type={entry.type} className="h-4 w-4 text-primary" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-foreground truncate">{entry.title}</span>
              {entry.pinned && <Pin className="h-3 w-3 text-amber-500 shrink-0" aria-label="Pinned" />}
              {entry.sensitive && <Lock className="h-3 w-3 text-muted-foreground shrink-0" aria-label="Encrypted" />}
            </div>
            <div className="text-xs text-muted-foreground truncate">
              <span>{NOTE_TYPE_META[entry.type].label}</span>
              <span aria-hidden="true"> · </span>
              <span>{entry.category}</span>
              {entry.tags.length > 0 && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>{entry.tags.join(', ')}</span>
                </>
              )}
              {!isLocked && entry.type === 'number' && numberValue && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono text-foreground">
                    {revealedSec > 0 ? numberValue : maskSecretValue(numberValue)}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!isLocked && entry.type === 'number' && numberValue && (
            <>
              <button
                type="button"
                onClick={() => setRevealedSec((s) => (s > 0 ? 0 : 10))}
                aria-label={revealedSec > 0 ? 'Hide number' : 'Reveal number for 10 seconds'}
                className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                {revealedSec > 0 ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {revealedSec > 0 && <span className="font-mono tabular-nums">{revealedSec}s</span>}
              </button>
              <button
                type="button"
                onClick={() => void onCopy(numberValue, { sensitive: true, label: entry.title })}
                aria-label={`Copy ${entry.title} value`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          )}
          {!isTrash && !isArchived && (
            <>
              <button
                type="button"
                onClick={() => onEdit(entry)}
                disabled={isLocked}
                aria-label={`Edit ${entry.title}`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onDelete(entry)}
                aria-label={`Move ${entry.title} to trash`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-red-600 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          )}
          {(isTrash || isArchived) && (
            <button
              type="button"
              onClick={() => onRestore(entry)}
              aria-label={`Restore ${entry.title}`}
              className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-primary hover:bg-muted cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Restore
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <article
      className={cn(
        'flex flex-col justify-between rounded-lg border border-border bg-card p-4 transition-colors hover:border-primary/40',
        colorMeta.surfaceTint,
      )}
    >
      <div className="space-y-3">
        {/* Card header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {entry.colorLabel !== 'none' && (
                <span className={cn('h-2 w-2 rounded-full shrink-0', colorMeta.dotClass)} aria-hidden="true" />
              )}
              <NoteTypeIcon type={entry.type} className="h-3.5 w-3.5 text-primary shrink-0" />
              <span>{NOTE_TYPE_META[entry.type].label}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{entry.category}</span>
              {entry.sensitive && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-0.5 text-foreground">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    Encrypted
                  </span>
                </>
              )}
            </div>
            <h3 className="mt-1 text-base font-semibold text-foreground leading-snug break-words">
              {entry.title}
            </h3>
          </div>

          <button
            type="button"
            onClick={() => onTogglePin(entry)}
            aria-label={entry.pinned ? `Unpin ${entry.title}` : `Pin ${entry.title}`}
            aria-pressed={entry.pinned}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-amber-500 shrink-0 cursor-pointer"
          >
            <Pin
              aria-hidden="true"
              className={entry.pinned ? 'h-3.5 w-3.5 fill-amber-500 text-amber-500' : 'h-3.5 w-3.5'}
            />
          </button>
        </div>

        {/* Body by type */}
        {isLocked ? (
          <div className="rounded-md border border-dashed border-border bg-muted/40 p-3 text-xs text-muted-foreground flex items-center gap-2">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Encrypted entry — unlock the Notes Vault above to view or copy.</span>
          </div>
        ) : (
          <div className="space-y-2">
            {entry.type === 'word' && entry.wordData && (
              <div className="space-y-1.5 text-sm">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {entry.wordData.language && <span>{entry.wordData.language}</span>}
                  {entry.wordData.pronunciationNote && (
                    <>
                      {entry.wordData.language && <span aria-hidden="true">·</span>}
                      <span className="font-mono">/{entry.wordData.pronunciationNote}/</span>
                    </>
                  )}
                  {entry.wordData.practice && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">Box {entry.wordData.practice.box}/5</span>
                    </>
                  )}
                </div>
                <p className="text-sm text-foreground leading-relaxed">{entry.wordData.meaning}</p>
                {entry.wordData.exampleSentence && (
                  <p className="text-xs italic text-muted-foreground">
                    &ldquo;{entry.wordData.exampleSentence}&rdquo;
                  </p>
                )}
                {entry.wordData.source && (
                  <p className="text-xs text-muted-foreground">Source: {entry.wordData.source}</p>
                )}
              </div>
            )}

            {entry.type === 'number' && entry.numberData && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
                  <span className="font-mono text-sm font-medium text-foreground tabular-nums break-all">
                    {revealedSec > 0 ? numberValue : maskSecretValue(numberValue)}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setRevealedSec((s) => (s > 0 ? 0 : 10))}
                      aria-label={revealedSec > 0 ? 'Hide number' : 'Reveal number for 10 seconds'}
                      className="inline-flex h-8 items-center gap-1 rounded px-2 text-xs font-medium text-muted-foreground hover:bg-card hover:text-foreground cursor-pointer"
                    >
                      {revealedSec > 0 ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="font-mono tabular-nums">{revealedSec}s</span>
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Reveal</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void onCopy(numberValue, { sensitive: true, label: entry.numberData?.label || entry.title })
                      }
                      aria-label={`Copy ${entry.title} number`}
                      className="inline-flex h-8 items-center gap-1 rounded px-2 text-xs font-medium text-primary hover:bg-card cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy</span>
                    </button>
                  </div>
                </div>
                {entry.numberData.notes && (
                  <p className="text-xs text-muted-foreground">{entry.numberData.notes}</p>
                )}
              </div>
            )}

            {entry.type === 'list' && entry.listData && (
              <ul className="space-y-1.5">
                {entry.listData.items.slice(0, 6).map((item, idx) => (
                  <li key={item.id} className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={item.checked}
                      disabled={isTrash || isArchived}
                      onChange={() => onToggleListItem(entry, item.id)}
                      aria-label={item.text}
                      className="mt-1 h-4 w-4 accent-primary shrink-0 cursor-pointer"
                    />
                    <div className="min-w-0 flex-1">
                      <span
                        className={cn(
                          'text-sm',
                          item.checked ? 'line-through text-muted-foreground' : 'text-foreground',
                        )}
                      >
                        {entry.listData?.ordered ? `${idx + 1}. ` : ''}
                        {item.text}
                      </span>
                      {item.note && (
                        <span className="block text-xs text-muted-foreground">{item.note}</span>
                      )}
                    </div>
                  </li>
                ))}
                {entry.listData.items.length > 6 && (
                  <li className="text-xs text-muted-foreground">
                    +{entry.listData.items.length - 6} more items
                  </li>
                )}
              </ul>
            )}

            {entry.type === 'sentence' && entry.sentenceData && (
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">
                  {SENTENCE_PURPOSE_LABELS[entry.sentenceData.purpose]}
                  {entry.sentenceData.sourceOrAuthor ? ` · ${entry.sentenceData.sourceOrAuthor}` : ''}
                </p>
                <SafeMarkdown content={entry.sentenceData.text} className="text-foreground" />
              </div>
            )}

            {entry.type === 'mixed' && <SafeMarkdown content={entry.body} />}
          </div>
        )}

        {/* Tags as clean unboxed text metadata */}
        {entry.tags.length > 0 && (
          <div className="text-xs text-muted-foreground">
            {entry.tags.map((t, i) => (
              <React.Fragment key={t}>
                {i > 0 && <span aria-hidden="true"> · </span>}
                <span>#{t}</span>
              </React.Fragment>
            ))}
          </div>
        )}
      </div>

      {/* Card footer actions */}
      <div className="mt-4 pt-2.5 border-t border-border/70 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1">
          {!isLocked && (
            <>
              <button
                type="button"
                onClick={() =>
                  void onCopy(
                    entry.type === 'list' ? formatListAsPlainText(entry) : formatEntryAsPlainText(entry),
                    {
                      sensitive: entry.sensitive || entry.type === 'number',
                      label: entry.type === 'list' ? 'List' : 'Entry',
                    },
                  )
                }
                aria-label={entry.type === 'list' ? `Copy ${entry.title} list as plain text` : `Copy ${entry.title}`}
                className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{entry.type === 'list' ? 'Copy list' : 'Copy'}</span>
              </button>
              {canWebShare && (
                <button
                  type="button"
                  onClick={() => void handleShare()}
                  aria-label={`Share ${entry.title}`}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-1">
          {!isTrash && !isArchived ? (
            <>
              <button
                type="button"
                onClick={() => {
                  if (isLocked) {
                    toast.error('Unlock the Notes Vault first to edit an encrypted entry.');
                    return;
                  }
                  onEdit(entry);
                }}
                aria-label={`Edit ${entry.title}`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onArchive(entry)}
                aria-label={`Archive ${entry.title}`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onDelete(entry)}
                aria-label={`Delete ${entry.title}`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-red-600 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onRestore(entry)}
                className="inline-flex h-8 items-center gap-1 rounded-md px-2 font-medium text-primary hover:bg-muted cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Restore
              </button>
              {isTrash && (
                <button
                  type="button"
                  onClick={() => onPurge(entry)}
                  aria-label={`Permanently delete ${entry.title}`}
                  className="inline-flex h-8 items-center gap-1 rounded-md px-2 font-medium text-red-600 dark:text-red-400 hover:bg-muted cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Purge
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </article>
  );
};
