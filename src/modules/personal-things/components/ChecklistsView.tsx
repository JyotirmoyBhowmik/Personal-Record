import React, { useMemo, useState } from 'react';
import {
  Archive,
  CheckSquare,
  Copy,
  ListChecks,
  MapPin,
  Plus,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { getChecklistProgress } from '../engine';
import type {
  CarryChecklist,
  CarryChecklistDraft,
  CarryChecklistItem,
  PersonalThing,
} from '../types';

interface ChecklistsViewProps {
  things: PersonalThing[];
  checklists: CarryChecklist[];
  onCreateChecklist: (draft: CarryChecklistDraft) => Promise<CarryChecklist>;
  onUpdateChecklist: (
    id: string,
    patch: Partial<CarryChecklistDraft>,
  ) => Promise<unknown>;
  onToggleItem: (checklistId: string, itemId: string) => Promise<unknown>;
  onResetChecklist: (checklistId: string, name: string) => Promise<void>;
  onDuplicateChecklist: (checklistId: string, newName?: string) => Promise<CarryChecklist>;
  onArchiveChecklist: (checklistId: string, name: string) => Promise<void>;
  onAddStarterChecklists: () => Promise<void>;
}

export const ChecklistsView: React.FC<ChecklistsViewProps> = ({
  things,
  checklists,
  onCreateChecklist,
  onUpdateChecklist,
  onToggleItem,
  onResetChecklist,
  onDuplicateChecklist,
  onArchiveChecklist,
  onAddStarterChecklists,
}) => {
  const activeChecklists = useMemo(
    () => checklists.filter((c) => !c.archived),
    [checklists],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newNotes, setNewNotes] = useState('');

  // Add item to active checklist
  const [freeTextLine, setFreeTextLine] = useState('');
  const [selectedThingId, setSelectedThingId] = useState('');

  const activeChecklist = useMemo(() => {
    if (selectedId) {
      const found = activeChecklists.find((c) => c.id === selectedId);
      if (found) return found;
    }
    return activeChecklists[0] ?? null;
  }, [activeChecklists, selectedId]);

  const thingMap = useMemo(() => {
    const map = new Map<string, PersonalThing>();
    for (const t of things) map.set(t.id, t);
    return map;
  }, [things]);

  const activeThings = useMemo(
    () => things.filter((t) => !t.archived).sort((a, b) => a.name.localeCompare(b.name)),
    [things],
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const created = await onCreateChecklist({
        name: newName.trim(),
        notes: newNotes.trim() || undefined,
        items: [],
      });
      setSelectedId(created.id);
      setNewName('');
      setNewNotes('');
      setShowNewForm(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create checklist.');
    }
  };

  const handleAddFreeLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChecklist || !freeTextLine.trim()) return;
    const item: CarryChecklistItem = {
      id: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'text',
      label: freeTextLine.trim(),
      checked: false,
    };
    await onUpdateChecklist(activeChecklist.id, {
      items: [...activeChecklist.items, item],
    });
    setFreeTextLine('');
  };

  const handleAddLinkedThing = async () => {
    if (!activeChecklist || !selectedThingId) return;
    const thing = thingMap.get(selectedThingId);
    if (!thing) return;
    if (activeChecklist.items.some((i) => i.thingId === thing.id)) {
      toast.info(`"${thing.name}" is already in this checklist.`);
      return;
    }
    const item: CarryChecklistItem = {
      id: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'thing',
      thingId: thing.id,
      label: thing.name,
      checked: false,
    };
    await onUpdateChecklist(activeChecklist.id, {
      items: [...activeChecklist.items, item],
    });
    setSelectedThingId('');
  };

  const handleRemoveLine = async (itemId: string) => {
    if (!activeChecklist) return;
    await onUpdateChecklist(activeChecklist.id, {
      items: activeChecklist.items.filter((i) => i.id !== itemId),
    });
  };

  const progress = activeChecklist ? getChecklistProgress(activeChecklist) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Carry Checklists
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Pack your Office bag, Travel bag, or Gym bag in Run Mode — reset with one tap or duplicate for a new trip.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {activeChecklists.length === 0 && (
            <button
              type="button"
              onClick={() => void onAddStarterChecklists()}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Add starter bags
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowNewForm((v) => !v)}
            className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>New checklist</span>
          </button>
        </div>
      </div>

      {showNewForm && (
        <form
          onSubmit={handleCreate}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Checklist name (e.g. Office bag, Goa trip)"
            className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
          />
          <input
            type="text"
            value={newNotes}
            onChange={(e) => setNewNotes(e.target.value)}
            placeholder="Short note (optional)"
            className="sm:w-56 min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
          />
          <button
            type="submit"
            className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium shrink-0"
          >
            Create
          </button>
        </form>
      )}

      {activeChecklists.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
          <ListChecks className="w-8 h-8 text-indigo-500 mx-auto" />
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            No carry checklists yet
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Create named bag checklists combining your tracked Personal Things and free-text essentials.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Checklist Selector Sidebar */}
          <div className="lg:col-span-4 space-y-2">
            {activeChecklists.map((list) => {
              const p = getChecklistProgress(list);
              const isSelected = activeChecklist?.id === list.id;
              return (
                <button
                  key={list.id}
                  type="button"
                  onClick={() => setSelectedId(list.id)}
                  className={`w-full text-left p-3.5 rounded-2xl border transition-colors ${
                    isSelected
                      ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {list.name}
                    </span>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0">
                      {p.checked}/{p.total}
                    </span>
                  </div>
                  {list.notes && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {list.notes}
                    </p>
                  )}
                  <div className="mt-2 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-indigo-600 transition-all"
                      style={{ width: `${p.percent}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Checklist Run Mode */}
          {activeChecklist && progress && (
            <div className="lg:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                    {activeChecklist.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {progress.checked} of {progress.total} packed ({progress.percent}%)
                    {activeChecklist.notes ? ` · ${activeChecklist.notes}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void onResetChecklist(activeChecklist.id, activeChecklist.name)
                    }
                    className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const copy = await onDuplicateChecklist(activeChecklist.id);
                      setSelectedId(copy.id);
                    }}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Duplicate for trip</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onArchiveChecklist(activeChecklist.id, activeChecklist.name)
                    }
                    aria-label="Archive checklist"
                    className="min-h-[40px] min-w-[40px] rounded-xl border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 flex items-center justify-center"
                  >
                    <Archive className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Large Touch Checkboxes (Run Mode) */}
              {activeChecklist.items.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
                  Add items from your catalog or type free-text lines below.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activeChecklist.items.map((item) => {
                    const linkedThing = item.thingId ? thingMap.get(item.thingId) : undefined;
                    return (
                      <li key={item.id} className="flex items-center gap-2 py-1">
                        <button
                          type="button"
                          onClick={() => void onToggleItem(activeChecklist.id, item.id)}
                          className="flex-1 min-h-[48px] px-2 -mx-2 rounded-xl flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                        >
                          {item.checked ? (
                            <CheckSquare className="w-6 h-6 text-indigo-600 dark:text-indigo-400 shrink-0" />
                          ) : (
                            <Square className="w-6 h-6 text-slate-400 shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p
                              className={`text-sm font-medium ${
                                item.checked
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {linkedThing?.name ?? item.label}
                            </p>
                            {linkedThing && (
                              <p className="text-xs text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1">
                                <MapPin className="w-3 h-3" />
                                <span>{linkedThing.currentLocation}</span>
                                {linkedThing.status !== 'In use' && (
                                  <span className="text-amber-600 dark:text-amber-400">
                                    · {linkedThing.status}
                                  </span>
                                )}
                              </p>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveLine(item.id)}
                          aria-label={`Remove ${item.label}`}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* Add Item Controls (Linked PersonalThing or Free Text) */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <form onSubmit={handleAddFreeLine} className="flex gap-2">
                  <input
                    type="text"
                    value={freeTextLine}
                    onChange={(e) => setFreeTextLine(e.target.value)}
                    placeholder="Add free-text line (e.g. Boarding pass, Spare cash)..."
                    className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                  <button
                    type="submit"
                    className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium shrink-0"
                  >
                    Add
                  </button>
                </form>

                {activeThings.length > 0 && (
                  <div className="flex gap-2">
                    <select
                      value={selectedThingId}
                      onChange={(e) => setSelectedThingId(e.target.value)}
                      className="flex-1 min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    >
                      <option value="">Link a tracked Personal Thing...</option>
                      {activeThings.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} — {t.currentLocation}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!selectedThingId}
                      onClick={() => void handleAddLinkedThing()}
                      className="min-h-[44px] px-4 rounded-xl border border-indigo-600 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 disabled:opacity-40 text-sm font-medium shrink-0"
                    >
                      Link item
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
