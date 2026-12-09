import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BookA,
  FileUp,
  Lock,
  Pin,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, SegmentedTabs, Select } from '../../components/ui/primitives';
import { useNotesVault } from './hooks/useNotesVault';
import {
  NOTE_TYPE_META,
  type NoteEntry,
  type NoteEntryDraft,
  type NoteEntryType,
} from './types';
import { isWordDueForReview, scheduleLeitnerReview } from './engine';
import { importRawJsonEntries } from './storage';
import { VaultLockBar } from './components/VaultLockBar';
import { QuickCaptureBar } from './components/QuickCaptureBar';
import { NoteCard } from './components/NoteCard';
import { NumbersTableView } from './components/NumbersTableView';
import { NoteEditorModal } from './components/NoteEditorModal';
import { WordPracticeModal } from './components/WordPracticeModal';
import { ImportExportDialog } from './components/ImportExportDialog';
import { NoteTypeIcon } from './components/SafeMarkdown';
import { cn } from '../../lib/utils';

type ViewMode = 'grid' | 'compact' | 'numbers';
type ScopeMode = 'active' | 'archived' | 'trash';
type SortMode = 'recent' | 'alphabetical' | 'custom';

function matchesEntrySearch(entry: NoteEntry, q: string): boolean {
  if (!q) return true;
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  const parts: string[] = [entry.title, entry.category, ...entry.tags];
  if (!entry.sensitive || !entry.encryptedPayload || entry.body || entry.wordData || entry.numberData?.value || entry.listData || entry.sentenceData) {
    parts.push(entry.body);
    if (entry.wordData) {
      parts.push(
        entry.wordData.term,
        entry.wordData.meaning,
        entry.wordData.language,
        entry.wordData.exampleSentence,
        entry.wordData.pronunciationNote,
        entry.wordData.source,
      );
    }
    if (entry.numberData) {
      parts.push(entry.numberData.label, entry.numberData.value, entry.numberData.category, entry.numberData.notes);
    }
    if (entry.listData) {
      for (const item of entry.listData.items) {
        parts.push(item.text, item.note ?? '');
      }
    }
    if (entry.sentenceData) {
      parts.push(entry.sentenceData.text, entry.sentenceData.sourceOrAuthor);
    }
  }
  const haystack = parts.join(' ').toLowerCase();
  return tokens.every((tok) => haystack.includes(tok));
}

export const NotesVaultModule: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    rawEntries,
    entries,
    isUnlocked,
    hasPassphrase,
    idleRemainingSec,
    categories,
    allTags,
    setupPassphrase,
    unlockVault,
    lockVault,
    createEntry,
    updateEntry,
    archiveWithUndo,
    deleteWithUndo,
    restoreEntry,
    purgeEntry,
    addCategory,
    loadSampleEntries,
    copyToClipboard,
  } = useNotesVault();

  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [scope, setScope] = useState<ScopeMode>('active');
  const [typeFilter, setTypeFilter] = useState<NoteEntryType | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [sensitiveOnly, setSensitiveOnly] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeAheadOpen, setTypeAheadOpen] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<NoteEntry | null>(null);
  const [initialDraft, setInitialDraft] = useState<NoteEntryDraft | null>(null);
  const [practiceOpen, setPracticeOpen] = useState(false);
  const [importExportOpen, setImportExportOpen] = useState(false);

  const [dragEntryId, setDragEntryId] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const quickCaptureRef = useRef<HTMLTextAreaElement>(null);

  // Handle `?action=add` and `?record=<id>` deep links
  useEffect(() => {
    const action = searchParams.get('action');
    const recordId = searchParams.get('record');
    if (action === 'add') {
      setEditingEntry(null);
      setInitialDraft(null);
      setEditorOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    } else if (recordId && entries.length > 0) {
      const found = entries.find((e) => e.id === recordId);
      if (found) {
        setSearchQuery(found.title);
      }
    }
  }, [searchParams, setSearchParams, entries]);

  // Module keyboard shortcuts: `n` new note, `/` focuses module search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (inInput || editorOpen || practiceOpen || importExportOpen) return;

      if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setEditingEntry(null);
        setInitialDraft(null);
        setEditorOpen(true);
      } else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [editorOpen, practiceOpen, importExportOpen]);

  const counts = useMemo(() => {
    let active = 0;
    let archived = 0;
    let trash = 0;
    let sensitive = 0;
    let dueWords = 0;
    for (const e of entries) {
      if (e.deletedAt) trash += 1;
      else if (e.archived) archived += 1;
      else {
        active += 1;
        if (e.sensitive) sensitive += 1;
        if (isWordDueForReview(e)) dueWords += 1;
      }
    }
    return { active, archived, trash, sensitive, dueWords };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const list = entries.filter((e) => {
      if (scope === 'active' && (e.archived || e.deletedAt)) return false;
      if (scope === 'archived' && (!e.archived || e.deletedAt)) return false;
      if (scope === 'trash' && !e.deletedAt) return false;

      if (typeFilter !== 'all' && e.type !== typeFilter) return false;
      if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
      if (tagFilter !== 'all' && !e.tags.includes(tagFilter)) return false;
      if (pinnedOnly && !e.pinned) return false;
      if (sensitiveOnly && !e.sensitive) return false;

      return matchesEntrySearch(e, searchQuery);
    });

    return list.sort((a, b) => {
      if (sortMode === 'recent' && a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (sortMode === 'alphabetical') return a.title.localeCompare(b.title);
      if (sortMode === 'custom') return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [entries, scope, typeFilter, categoryFilter, tagFilter, pinnedOnly, sensitiveOnly, searchQuery, sortMode]);

  const typeAheadSuggestions = useMemo(() => {
    if (!searchQuery.trim()) return [];
    return filteredEntries.slice(0, 6);
  }, [filteredEntries, searchQuery]);

  const wordEntries = useMemo(
    () => entries.filter((e) => e.type === 'word' && !e.archived && !e.deletedAt),
    [entries],
  );

  const handleSaveEditor = async (draft: NoteEntryDraft, editingId?: string) => {
    if (editingId) {
      await updateEntry(editingId, draft);
      toast.success('Note updated');
    } else {
      await createEntry(draft);
      toast.success('Note created');
    }
  };

  const handleTogglePin = (entry: NoteEntry) => {
    void updateEntry(entry.id, { pinned: !entry.pinned });
  };

  const handleToggleListItem = (entry: NoteEntry, itemId: string) => {
    if (!entry.listData) return;
    const nextItems = entry.listData.items.map((item) =>
      item.id === itemId ? { ...item, checked: !item.checked } : item,
    );
    void updateEntry(entry.id, {
      listData: { ...entry.listData, items: nextItems },
    });
  };

  const handleRecordPractice = async (entry: NoteEntry, knewIt: boolean) => {
    if (!entry.wordData) return;
    const nextPractice = scheduleLeitnerReview(entry.wordData.practice, knewIt);
    await updateEntry(entry.id, {
      wordData: { ...entry.wordData, practice: nextPractice },
    });
  };

  const handleCustomDrop = async (targetId: string) => {
    if (!dragEntryId || dragEntryId === targetId) return;
    const ordered = [...filteredEntries];
    const fromIdx = ordered.findIndex((e) => e.id === dragEntryId);
    const toIdx = ordered.findIndex((e) => e.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = ordered.splice(fromIdx, 1);
    ordered.splice(toIdx, 0, moved);
    for (let i = 0; i < ordered.length; i += 1) {
      await updateEntry(ordered[i].id, { sortOrder: i + 1 });
    }
    setDragEntryId(null);
  };

  return (
    <ModuleShell
      moduleId="notes-vault"
      exportData={rawEntries}
      onImportData={async (parsed) => {
        const count = await importRawJsonEntries(JSON.stringify(parsed));
        toast.success(`Imported ${count} entries.`);
      }}
      actions={
        <>
          <Button variant="outline" size="sm" onClick={() => setPracticeOpen(true)}>
            <BookA className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Practice Words{counts.dueWords > 0 ? ` (${counts.dueWords})` : ''}</span>
          </Button>
          <Button variant="outline" size="sm" onClick={() => setImportExportOpen(true)}>
            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import / Export</span>
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setEditingEntry(null);
              setInitialDraft(null);
              setEditorOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Entry</span>
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Vault Encryption Lock / Unlock Bar */}
        <VaultLockBar
          hasPassphrase={hasPassphrase}
          isUnlocked={isUnlocked}
          sensitiveCount={counts.sensitive}
          idleRemainingSec={idleRemainingSec}
          onSetupPassphrase={setupPassphrase}
          onUnlock={unlockVault}
          onLock={() => lockVault('Sensitive entries locked.')}
        />

        {/* Quick Capture Smart Input */}
        <QuickCaptureBar
          inputRef={quickCaptureRef}
          isVaultUnlocked={isUnlocked}
          onQuickSave={async (draft) => {
            await createEntry(draft);
          }}
          onExpandEditor={(draft) => {
            setEditingEntry(null);
            setInitialDraft(draft);
            setEditorOpen(true);
          }}
        />

        {/* Search (with Type-Ahead), View Modes, Scope & Filters */}
        <Card className="p-4 space-y-3">
          <div className="flex flex-col lg:flex-row gap-3 lg:items-center lg:justify-between">
            {/* Search with Type-ahead */}
            <div className="relative flex-1 max-w-md">
              <label htmlFor="notes-search-input" className="sr-only">
                Search notes, words, numbers, tags, and list items
              </label>
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                ref={searchRef}
                id="notes-search-input"
                type="search"
                value={searchQuery}
                onFocus={() => setTypeAheadOpen(true)}
                onBlur={() => window.setTimeout(() => setTypeAheadOpen(false), 160)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setTypeAheadOpen(true);
                }}
                placeholder="Search title, body, tags, or list items (press /)..."
                className="pl-9 pr-8"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear filter search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}

              {typeAheadOpen && searchQuery.trim().length > 0 && typeAheadSuggestions.length > 0 && (
                <div
                  role="listbox"
                  aria-label="Matching note suggestions"
                  className="absolute left-0 right-0 top-full mt-1 z-30 rounded-lg border border-border bg-card shadow-lg divide-y divide-border/70 overflow-hidden"
                >
                  {typeAheadSuggestions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setSearchQuery(item.title);
                        setTypeAheadOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-muted cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <NoteTypeIcon type={item.type} className="h-3.5 w-3.5 text-primary shrink-0" />
                        <span className="font-medium text-foreground truncate">{item.title}</span>
                      </span>
                      <span className="text-muted-foreground shrink-0">{NOTE_TYPE_META[item.type].label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* View mode & Scope */}
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedTabs
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { value: 'grid', label: 'Cards' },
                  { value: 'compact', label: 'List' },
                  { value: 'numbers', label: 'Numbers' },
                ]}
              />
              <SegmentedTabs
                value={scope}
                onChange={setScope}
                options={[
                  { value: 'active', label: `Active (${counts.active})` },
                  { value: 'archived', label: `Archived (${counts.archived})` },
                  { value: 'trash', label: `Trash (${counts.trash})` },
                ]}
              />
            </div>
          </div>

          {/* Filter & Sort bar */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/70">
            <Select
              aria-label="Filter by entry type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as NoteEntryType | 'all')}
              className="h-8 w-auto min-w-[120px] text-xs"
            >
              <option value="all">All types</option>
              {(Object.keys(NOTE_TYPE_META) as NoteEntryType[]).map((t) => (
                <option key={t} value={t}>
                  {NOTE_TYPE_META[t].plural}
                </option>
              ))}
            </Select>

            <Select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-8 w-auto min-w-[130px] text-xs"
            >
              <option value="all">All categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </Select>

            {allTags.length > 0 && (
              <Select
                aria-label="Filter by tag"
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                className="h-8 w-auto min-w-[120px] text-xs"
              >
                <option value="all">All tags</option>
                {allTags.map((t) => (
                  <option key={t} value={t}>
                    #{t}
                  </option>
                ))}
              </Select>
            )}

            <Select
              aria-label="Sort notes"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="h-8 w-auto min-w-[130px] text-xs"
            >
              <option value="recent">Sort: Recent</option>
              <option value="alphabetical">Sort: A → Z</option>
              <option value="custom">Sort: Custom (drag)</option>
            </Select>

            <button
              type="button"
              onClick={() => setPinnedOnly((v) => !v)}
              aria-pressed={pinnedOnly}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors cursor-pointer',
                pinnedOnly
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              <Pin className="h-3.5 w-3.5" aria-hidden="true" />
              Pinned
            </button>

            <button
              type="button"
              onClick={() => setSensitiveOnly((v) => !v)}
              aria-pressed={sensitiveOnly}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors cursor-pointer',
                sensitiveOnly
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Sensitive
            </button>

            <span className="ml-auto hidden md:inline text-[11px] text-muted-foreground">
              Shortcuts: <kbd className="font-mono text-foreground">n</kbd> new ·{' '}
              <kbd className="font-mono text-foreground">/</kbd> search
            </span>
          </div>
        </Card>

        {/* Main Content View */}
        {viewMode === 'numbers' ? (
          <NumbersTableView
            entries={filteredEntries}
            isVaultUnlocked={isUnlocked}
            onEdit={(entry) => {
              setEditingEntry(entry);
              setInitialDraft(null);
              setEditorOpen(true);
            }}
            onCopy={copyToClipboard}
            onAddNumber={() => {
              setEditingEntry(null);
              setInitialDraft({
                type: 'number',
                title: '',
                body: '',
                tags: [],
                category: 'Identity & Docs',
                colorLabel: 'blue',
                pinned: false,
                sensitive: isUnlocked,
                numberData: { label: '', value: '', category: 'Identity', notes: '' },
              });
              setEditorOpen(true);
            }}
          />
        ) : filteredEntries.length === 0 ? (
          scope === 'active' && entries.filter((e) => !e.deletedAt && !e.archived).length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-card/50 px-6 py-12 text-center space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">Your Notes Vault is empty</h2>
                <p className="text-sm text-muted-foreground max-w-md mx-auto">
                  Keep important words, masked passport/policy numbers, checkable packing lists, and reusable addresses in one searchable vault.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingEntry(null);
                    setInitialDraft(null);
                    setEditorOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Create First Entry
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void loadSampleEntries()}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Add 4 Example Entries
                </Button>
              </div>
            </div>
          ) : (
            <EmptyState
              title={
                scope === 'trash'
                  ? 'Trash is empty'
                  : scope === 'archived'
                    ? 'No archived notes'
                    : 'No matching entries'
              }
              description={
                scope === 'active'
                  ? 'Try clearing your search or filter criteria, or create a new entry.'
                  : 'Items you archive or delete appear here so you can restore them anytime.'
              }
              actionLabel={scope === 'active' ? 'Reset Filters' : undefined}
              onAction={
                scope === 'active'
                  ? () => {
                      setSearchQuery('');
                      setTypeFilter('all');
                      setCategoryFilter('all');
                      setTagFilter('all');
                      setPinnedOnly(false);
                      setSensitiveOnly(false);
                    }
                  : undefined
              }
            />
          )
        ) : (
          <div
            className={
              viewMode === 'compact'
                ? 'space-y-2'
                : 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4'
            }
          >
            {filteredEntries.map((entry) => {
              const isLocked = Boolean(entry.sensitive && entry.encryptedPayload && !isUnlocked);
              return (
                <div
                  key={entry.id}
                  draggable={sortMode === 'custom'}
                  onDragStart={() => setDragEntryId(entry.id)}
                  onDragOver={(e) => {
                    if (sortMode === 'custom') e.preventDefault();
                  }}
                  onDrop={() => {
                    if (sortMode === 'custom') void handleCustomDrop(entry.id);
                  }}
                  className={sortMode === 'custom' ? 'cursor-grab' : undefined}
                >
                  <NoteCard
                    entry={entry}
                    compact={viewMode === 'compact'}
                    isLocked={isLocked}
                    isTrash={scope === 'trash'}
                    isArchived={scope === 'archived'}
                    onEdit={(e) => {
                      setEditingEntry(e);
                      setInitialDraft(null);
                      setEditorOpen(true);
                    }}
                    onTogglePin={handleTogglePin}
                    onToggleListItem={handleToggleListItem}
                    onArchive={(e) => void archiveWithUndo(e)}
                    onDelete={(e) => void deleteWithUndo(e)}
                    onRestore={(e) => void restoreEntry(e.id)}
                    onPurge={(e) => void purgeEntry(e.id)}
                    onCopy={copyToClipboard}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating Add Button on Module Page */}
      <button
        type="button"
        onClick={() => {
          setEditingEntry(null);
          setInitialDraft(null);
          setEditorOpen(true);
        }}
        aria-label="New Note Entry"
        title="New Note Entry (shortcut: n)"
        className="no-print fixed bottom-20 right-4 lg:bottom-6 lg:right-6 z-30 inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg hover:bg-primary/90 transition-transform active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <Plus className="h-5 w-5" aria-hidden="true" />
      </button>

      {/* Modals */}
      <NoteEditorModal
        open={editorOpen}
        editingEntry={editingEntry}
        initialDraft={initialDraft}
        categories={categories}
        isVaultUnlocked={isUnlocked}
        onAddCategory={addCategory}
        onSave={handleSaveEditor}
        onClose={() => setEditorOpen(false)}
      />

      <WordPracticeModal
        open={practiceOpen}
        wordEntries={wordEntries}
        onRecordPractice={handleRecordPractice}
        onClose={() => setPracticeOpen(false)}
      />

      <ImportExportDialog
        open={importExportOpen}
        rawEntries={rawEntries}
        onBulkCreate={async (drafts) => {
          for (const d of drafts) {
            await createEntry(d);
          }
        }}
        onImportJson={importRawJsonEntries}
        onClose={() => setImportExportOpen(false)}
      />

    </ModuleShell>
  );
};

export default NotesVaultModule;
