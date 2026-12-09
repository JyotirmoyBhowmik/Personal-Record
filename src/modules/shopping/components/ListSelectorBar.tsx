import React, { useState } from 'react';
import {
  Archive,
  Calendar,
  Copy,
  Edit3,
  Plus,
  RotateCcw,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import {
  LIST_COLOR_OPTIONS,
  QUICK_LIST_ID,
  SHOPPING_TEMPLATES,
  shoppingListDraftSchema,
  type ShoppingList,
  type ShoppingListColor,
  type ShoppingListDraft,
} from '../types';
import { formatInrAmount } from '../engine';
import { Button, Input, Label, Textarea } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';

interface ListSelectorBarProps {
  lists: ShoppingList[];
  activeList: ShoppingList | null;
  countsByList: Record<string, { unchecked: number; checked: number; urgent: number }>;
  hasCompletedTrips: boolean;
  showArchived: boolean;
  onToggleShowArchived: () => void;
  onSelectList: (id: string) => void;
  onCreateList: (draft: ShoppingListDraft) => Promise<ShoppingList>;
  onUpdateList: (id: string, patch: Partial<ShoppingListDraft>) => Promise<ShoppingList>;
  onArchiveList: (id: string) => Promise<void>;
  onRestoreList: (id: string) => Promise<void>;
  onCreateFromTemplate: (templateId: string) => Promise<ShoppingList>;
  onCreateFromLastCompleted: () => Promise<ShoppingList>;
}

export const ListSelectorBar: React.FC<ListSelectorBarProps> = ({
  lists,
  activeList,
  countsByList,
  hasCompletedTrips,
  showArchived,
  onToggleShowArchived,
  onSelectList,
  onCreateList,
  onUpdateList,
  onArchiveList,
  onRestoreList,
  onCreateFromTemplate,
  onCreateFromLastCompleted,
}) => {
  const [modalMode, setModalMode] = useState<'create' | 'edit' | 'templates' | null>(null);
  const [name, setName] = useState('');
  const [store, setStore] = useState('');
  const [plannedDate, setPlannedDate] = useState('');
  const [budgetText, setBudgetText] = useState('');
  const [color, setColor] = useState<ShoppingListColor>('emerald');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const visibleLists = lists.filter((l) => (showArchived ? true : !l.archived));
  const archivedCount = lists.filter((l) => l.archived).length;

  const openCreate = () => {
    setName('');
    setStore('');
    setPlannedDate('');
    setBudgetText('');
    setColor('emerald');
    setNotes('');
    setError('');
    setModalMode('create');
  };

  const openEdit = (list: ShoppingList) => {
    setName(list.name);
    setStore(list.store ?? '');
    setPlannedDate(list.plannedDate ?? '');
    setBudgetText(list.budget !== undefined ? String(list.budget) : '');
    setColor(list.color);
    setNotes(list.notes ?? '');
    setError('');
    setModalMode('edit');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const parsedBudget = budgetText.trim() ? Number(budgetText) : undefined;
    const candidate: ShoppingListDraft = {
      name,
      store,
      plannedDate,
      budget: parsedBudget,
      color,
      notes,
    };
    const res = shoppingListDraftSchema.safeParse(candidate);
    if (!res.success) {
      setError(res.error.issues[0]?.message ?? 'Please check the list fields.');
      return;
    }

    setBusy(true);
    try {
      if (modalMode === 'edit' && activeList) {
        await onUpdateList(activeList.id, candidate);
      } else {
        await onCreateList(candidate);
      }
      setModalMode(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save list.');
    } finally {
      setBusy(false);
    }
  };

  const colorMap = Object.fromEntries(LIST_COLOR_OPTIONS.map((c) => [c.id, c]));

  return (
    <div className="space-y-3">
      {/* Horizontal list selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex items-center gap-1.5 overflow-x-auto pb-1 max-w-full"
          role="tablist"
          aria-label="Shopping lists"
        >
          {visibleLists.map((list) => {
            const selected = activeList?.id === list.id;
            const counts = countsByList[list.id] ?? { unchecked: 0, checked: 0, urgent: 0 };
            const swatch = colorMap[list.color]?.swatchClass ?? 'bg-emerald-500';
            return (
              <button
                key={list.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onSelectList(list.id)}
                className={cn(
                  'inline-flex min-h-[42px] items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  selected
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground hover:bg-muted/50',
                  list.archived && 'opacity-65',
                )}
              >
                <span className={cn('h-2 w-2 rounded-xs shrink-0', swatch)} aria-hidden="true" />
                <span>{list.name}</span>
                <span className="font-mono tabular-nums text-[11px] text-muted-foreground">
                  {counts.unchecked}
                </span>
                {list.status === 'done' && (
                  <span className="text-[11px] text-emerald-700 dark:text-emerald-400">Done</span>
                )}
                {list.archived && <span className="text-[11px] text-muted-foreground">Archived</span>}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New List</span>
          </Button>
          <Button variant="outline" size="sm" onClick={() => setModalMode('templates')}>
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Templates</span>
          </Button>
          {archivedCount > 0 && (
            <Button variant="ghost" size="sm" onClick={onToggleShowArchived}>
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{showArchived ? 'Hide Archived' : `Archived (${archivedCount})`}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Selected list metadata bar (unboxed clean typography) */}
      {activeList && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-foreground truncate">{activeList.name}</h2>
              {activeList.status === 'done' && (
                <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  · Completed
                </span>
              )}
              {activeList.archived && (
                <span className="text-xs font-medium text-muted-foreground">· Archived</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
              {activeList.store && (
                <span className="inline-flex items-center gap-1">
                  <Store className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{activeList.store}</span>
                </span>
              )}
              {activeList.plannedDate && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{activeList.plannedDate}</span>
                </span>
              )}
              {activeList.budget !== undefined && activeList.budget > 0 && (
                <span className="font-mono tabular-nums">
                  Budget {formatInrAmount(activeList.budget)}
                </span>
              )}
              {activeList.notes && <span className="truncate max-w-md">{activeList.notes}</span>}
              {!activeList.store && !activeList.plannedDate && !activeList.budget && !activeList.notes && (
                <span>Add items below or set a store and budget in Edit List.</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Button variant="outline" size="sm" onClick={() => openEdit(activeList)}>
              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Edit List</span>
            </Button>
            {activeList.id !== QUICK_LIST_ID && !activeList.archived && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void onArchiveList(activeList.id)}
                aria-label={`Archive ${activeList.name}`}
              >
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Archive</span>
              </Button>
            )}
            {activeList.archived && (
              <Button variant="outline" size="sm" onClick={() => void onRestoreList(activeList.id)}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Restore</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Create / Edit List Modal */}
      {(modalMode === 'create' || modalMode === 'edit') && (
        <div
          className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={modalMode === 'edit' ? 'Edit shopping list' : 'Create shopping list'}
          onClick={() => setModalMode(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setModalMode(null);
          }}
        >
          <div
            className="w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-foreground">
                {modalMode === 'edit' ? 'Edit Shopping List' : 'New Shopping List'}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
              <div>
                <Label htmlFor="list-name">List Name</Label>
                <Input
                  id="list-name"
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={modalMode === 'edit' && activeList?.id === QUICK_LIST_ID}
                  placeholder="e.g. Weekend DMart Run"
                  aria-invalid={Boolean(error)}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="list-store">Store (optional)</Label>
                  <Input
                    id="list-store"
                    value={store}
                    onChange={(e) => setStore(e.target.value)}
                    placeholder="e.g. Blinkit, DMart"
                  />
                </div>
                <div>
                  <Label htmlFor="list-date">Planned Date (optional)</Label>
                  <Input
                    id="list-date"
                    type="date"
                    value={plannedDate}
                    onChange={(e) => setPlannedDate(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="list-budget">Budget in INR (optional)</Label>
                <Input
                  id="list-budget"
                  type="number"
                  min={0}
                  step="any"
                  value={budgetText}
                  onChange={(e) => setBudgetText(e.target.value)}
                  placeholder="e.g. 3000"
                />
              </div>

              <div>
                <Label>List Colour</Label>
                <div className="flex flex-wrap gap-2">
                  {LIST_COLOR_OPTIONS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setColor(c.id)}
                      aria-pressed={color === c.id}
                      className={cn(
                        'inline-flex h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium cursor-pointer',
                        color === c.id
                          ? 'border-primary bg-primary/10 text-foreground'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <span className={cn('h-2.5 w-2.5 rounded-xs', c.swatchClass)} aria-hidden="true" />
                      <span>{c.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <Label htmlFor="list-notes">Notes (optional)</Label>
                <Textarea
                  id="list-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Carry reusable bags, check loyalty voucher..."
                />
              </div>

              {error && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {error}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-border">
                <Button variant="outline" size="sm" onClick={() => setModalMode(null)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={busy}>
                  {busy ? 'Saving...' : modalMode === 'edit' ? 'Save Changes' : 'Create List'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Templates & Repeat Last Completed Modal */}
      {modalMode === 'templates' && (
        <div
          className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create shopping list from template"
          onClick={() => setModalMode(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setModalMode(null);
          }}
        >
          <div
            className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl space-y-4 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-foreground">Create List from Template</h3>
                <p className="text-xs text-muted-foreground">
                  Pre-populates items using your Catalogue&apos;s latest learned INR prices.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                aria-label="Close templates"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {hasCompletedTrips && (
              <div className="rounded-lg border border-border bg-muted/40 p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-foreground">Repeat Last Completed List</div>
                  <p className="text-xs text-muted-foreground">
                    Clone every item and quantity from your most recent completed shopping trip.
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    void onCreateFromLastCompleted().then(() => setModalMode(null));
                  }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Repeat</span>
                </Button>
              </div>
            )}

            <div className="divide-y divide-border rounded-lg border border-border">
              {SHOPPING_TEMPLATES.map((tpl) => (
                <div key={tpl.id} className="p-3.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-foreground">{tpl.name}</div>
                    <p className="text-xs text-muted-foreground mt-0.5">{tpl.description}</p>
                    <p className="text-xs text-muted-foreground mt-1 font-mono tabular-nums">
                      {tpl.items.length} items · {tpl.store} · Budget {formatInrAmount(tpl.budget)}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      void onCreateFromTemplate(tpl.id).then(() => setModalMode(null));
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Use</span>
                  </Button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
