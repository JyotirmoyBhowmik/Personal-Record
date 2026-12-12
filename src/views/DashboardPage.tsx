import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  GripVertical,
  Lock,
  Moon,
  Plus,
  Star,
  Tag,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  HOME_QUICK_ADD_ACTIONS,
  MODULE_REGISTRY_BY_ID,
  getAllModuleSummaries,
  getRecentRecords,
  recordRecentRecord,
  type RecentRecordEntry,
} from '../core/moduleRegistry';
import {
  ACCENT_ICON_CLASSES,
  ACCENT_SURFACE_CLASSES,
  REGISTRY,
  REGISTRY_BY_ID,
  canonicalizeRoute,
  findRegistryEntryByRouteOrId,
  getDisabledModuleIds,
  getRegistrySections,
  type RegistryEntry,
} from '../core/registry';
import { db } from '../lib/db';
import { useApp } from '../context/AppContext';
import { apiFetch } from '../lib/csrf-client';
import type { NeedsAttentionV2Item, NeedsAttentionV2Response } from '../lib/needs-attention-v2';
import { Badge, Button, Card } from '../components/ui/primitives';
import { QuickCaptureBar } from '../components/QuickCaptureBar';
import { GlobalTagBrowserModal } from '../components/RecordLinksAndTagsPanel';
import { DashboardWidgetsBoard } from '../components/dashboard/DashboardWidgetsBoard';
import { cn } from '../lib/utils';

const QuickAddNoteSheet = lazy(() =>
  import('../modules/notes-vault/components/QuickAddNoteSheet').then((m) => ({
    default: m.QuickAddNoteSheet,
  })),
);
const QuickAddShoppingSheet = lazy(() =>
  import('../modules/shopping/components/QuickAddShoppingSheet').then((m) => ({
    default: m.QuickAddShoppingSheet,
  })),
);
const QuickAddWardrobeSheet = lazy(() =>
  import('../modules/wardrobe/components/QuickAddWardrobeSheet').then((m) => ({
    default: m.QuickAddWardrobeSheet,
  })),
);
const QuickAddKitchenSheet = lazy(() =>
  import('../modules/kitchen/components/QuickAddKitchenSheet').then((m) => ({
    default: m.QuickAddKitchenSheet,
  })),
);
const QuickAddThingSheet = lazy(() =>
  import('../modules/personal-things/components/QuickAddThingSheet').then((m) => ({
    default: m.QuickAddThingSheet,
  })),
);
const QuickAddHomeItemSheet = lazy(() =>
  import('../modules/home-inventory/components/QuickAddHomeItemSheet').then((m) => ({
    default: m.QuickAddHomeItemSheet,
  })),
);

function getGreetingAndDate(): { greeting: string; dateLabel: string } {
  const now = new Date();
  const hour = now.getHours();
  const greeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const dateLabel = new Intl.DateTimeFormat('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);
  return { greeting, dateLabel };
}

function formatRelativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 60_000) return 'Just now';
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

interface ModuleLauncherCardProps {
  mod: RegistryEntry;
  summary: string | undefined;
  summariesLoading: boolean;
  isPinned: boolean;
  onTogglePin: (moduleId: string, title: string) => void;
  onQuickAddNote: () => void;
  onQuickAddShopping: () => void;
  onQuickAddWardrobe: () => void;
  onQuickAddKitchen: () => void;
  onQuickAddPersonalThing: () => void;
  onQuickAddHomeItem: () => void;
}

const ModuleLauncherCard: React.FC<ModuleLauncherCardProps> = ({
  mod,
  summary,
  summariesLoading,
  isPinned,
  onTogglePin,
  onQuickAddNote,
  onQuickAddShopping,
  onQuickAddWardrobe,
  onQuickAddKitchen,
  onQuickAddPersonalThing,
  onQuickAddHomeItem,
}) => {
  const navigate = useNavigate();
  const Icon = mod.icon;
  const pressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);

  const clearTimer = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('button')) return;
    longPressedRef.current = false;
    clearTimer();
    pressTimerRef.current = window.setTimeout(() => {
      longPressedRef.current = true;
      onTogglePin(mod.id, mod.title);
    }, 520);
  };

  const handleCardClick = (e: React.MouseEvent) => {
    if (longPressedRef.current) {
      e.preventDefault();
      longPressedRef.current = false;
    }
  };

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerUp={clearTimer}
      onPointerCancel={clearTimer}
      onPointerLeave={clearTimer}
      className="group relative flex flex-col justify-between rounded-lg border border-border bg-card p-3.5 sm:p-4 transition-colors duration-150 hover:border-primary/50"
    >
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <Link
            to={mod.route}
            onClick={handleCardClick}
            className="flex items-center gap-2.5 min-w-0 flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
          >
            <span
              className={cn(
                'flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-md shrink-0',
                ACCENT_SURFACE_CLASSES[mod.accent],
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                {mod.title}
              </span>
            </span>
          </Link>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onTogglePin(mod.id, mod.title)}
              aria-label={isPinned ? `Unpin ${mod.title}` : `Pin ${mod.title}`}
              aria-pressed={isPinned}
              title={isPinned ? 'Unpin module' : 'Pin module (or long-press card)'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-amber-500 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Star
                aria-hidden="true"
                className={
                  isPinned ? 'h-3.5 w-3.5 fill-amber-500 text-amber-500' : 'h-3.5 w-3.5'
                }
              />
            </button>

            {mod.quickAdd && (
              <button
                type="button"
                onClick={() => {
                  if (mod.id === 'notes-vault') {
                    onQuickAddNote();
                  } else if (mod.id === 'shopping') {
                    onQuickAddShopping();
                  } else if (mod.id === 'wardrobe') {
                    onQuickAddWardrobe();
                  } else if (mod.id === 'kitchen') {
                    onQuickAddKitchen();
                  } else if (mod.id === 'personal-things') {
                    onQuickAddPersonalThing();
                  } else if (mod.id === 'home-inventory') {
                    onQuickAddHomeItem();
                  } else {
                    navigate(mod.quickAdd!.route);
                  }
                }}
                aria-label={mod.quickAdd.label}
                title={mod.quickAdd.label}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-primary/10 hover:text-primary transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Sub-items quick pills (e.g., Bills -> Subscriptions / Utilities / Dues) */}
        {mod.subItems.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5">
            {mod.subItems.map((sub) => (
              <Link
                key={sub.id}
                to={sub.route}
                className="rounded bg-muted/80 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-primary/10 hover:text-primary transition-colors"
              >
                {sub.title}
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* One-line live summary from getSummary() */}
      <div className="mt-3 pt-2.5 border-t border-border/70 flex items-center justify-between gap-2 text-xs">
        {summariesLoading ? (
          <div className="h-4 w-24 rounded bg-muted animate-pulse" aria-hidden="true" />
        ) : (
          <Link
            to={mod.route}
            onClick={handleCardClick}
            className="text-muted-foreground hover:text-foreground transition-colors truncate font-mono tabular-nums"
          >
            {summary ?? 'Ready'}
          </Link>
        )}

        <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground shrink-0">
          {mod.sensitive && <Lock className="h-3 w-3" aria-label="PIN-protectable" />}
        </span>
      </div>
    </div>
  );
};

export const DashboardPage: React.FC = () => {
  const {
    homePrefs,
    collapsedGroups,
    toggleGroupCollapsed,
    pinnedIds,
    togglePinModule,
    reorderPinnedModules,
  } = useApp();

  const { greeting, dateLabel } = useMemo(() => getGreetingAndDate(), []);

  const dbVersionTick = useLiveQuery(async () => {
    const [
      sCount,
      vCount,
      fCount,
      rCount,
      nCount,
      shopListCount,
      shopItemCount,
      wardrobeCount,
      kitchenCount,
      kitchenLpgCount,
      personalThingsCount,
      personalLendsCount,
      homeRoomsCount,
      homeItemsCount,
      homeTasksCount,
    ] = await Promise.all([
      db.moduleStates.count(),
      db.vaultItems.count(),
      db.favorites.count(),
      db.settings.count(),
      db.notesEntries.count(),
      db.shoppingLists.count(),
      db.shoppingItems.count(),
      db.wardrobeItems.count(),
      db.kitchenItems.count(),
      db.kitchenLpgEntries.count(),
      db.personalThings.count(),
      db.personalThingLends.count(),
      db.homeRooms.count(),
      db.homeItems.count(),
      db.homeMaintenanceTasks.count(),
    ]);
    return `${sCount}:${vCount}:${fCount}:${rCount}:${nCount}:${shopListCount}:${shopItemCount}:${wardrobeCount}:${kitchenCount}:${kitchenLpgCount}:${personalThingsCount}:${personalLendsCount}:${homeRoomsCount}:${homeItemsCount}:${homeTasksCount}`;
  }, [], 'init');

  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  const [quickShoppingOpen, setQuickShoppingOpen] = useState(false);
  const [quickWardrobeOpen, setQuickWardrobeOpen] = useState(false);
  const [quickKitchenOpen, setQuickKitchenOpen] = useState(false);
  const [quickPersonalThingOpen, setQuickPersonalThingOpen] = useState(false);
  const [quickHomeItemOpen, setQuickHomeItemOpen] = useState(false);

  const [disabledIds, setDisabledIds] = useState<Set<string>>(new Set());
  const [summaries, setSummaries] = useState<Record<string, string>>({});
  const [summariesLoading, setSummariesLoading] = useState(true);
  const [attentionV2, setAttentionV2] = useState<NeedsAttentionV2Response | null>(null);
  const [attentionLoading, setAttentionLoading] = useState(true);
  const [attentionBusyId, setAttentionBusyId] = useState<string | null>(null);
  const [showQuietItems, setShowQuietItems] = useState(false);
  const [tagBrowserOpen, setTagBrowserOpen] = useState(false);
  const [recentRecords, setRecentRecords] = useState<RecentRecordEntry[]>([]);
  const [recentLoading, setRecentLoading] = useState(true);

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const loadNeedsAttentionV2 = useCallback(async () => {
    setAttentionLoading(true);
    try {
      const res = await apiFetch('/api/needs-attention');
      if (res.ok) {
        const json = (await res.json()) as NeedsAttentionV2Response;
        setAttentionV2(json);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setAttentionLoading(false);
    }
  }, []);

  const handleAttentionAction = useCallback(
    async (item: NeedsAttentionV2Item, action: 'done' | 'snooze', snoozeDays?: number) => {
      if (!item.actionTarget) return;
      setAttentionBusyId(item.id);
      try {
        const res = await apiFetch('/api/calendar/reminders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actionTarget: item.actionTarget,
            sourceModule: item.sourceModule,
            recordId: item.recordId,
            action,
            snoozeDays,
          }),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          toast.error(err.error || 'Could not update item.');
          return;
        }
        toast.success(action === 'done' ? `Marked done: ${item.title}` : `Snoozed +${snoozeDays ?? 7}d`);
        await loadNeedsAttentionV2();
      } finally {
        setAttentionBusyId(null);
      }
    },
    [loadNeedsAttentionV2],
  );

  useEffect(() => {
    let active = true;
    const run = () => {
      if (!active) return;
      setSummariesLoading(true);
      setRecentLoading(true);

      void getDisabledModuleIds().then((set) => {
        if (active) setDisabledIds(set);
      });

      void getAllModuleSummaries()
        .then(async (legacyMap) => {
          const mergedBills = await REGISTRY_BY_ID['bills']?.getSummary();
          if (!active) return;
          setSummaries({
            ...legacyMap,
            bills: mergedBills ?? `${legacyMap['subscriptions'] ?? '0 subs'} · ${legacyMap['utility-meters'] ?? '0 readings'}`,
          });
          setSummariesLoading(false);
        })
        .catch(() => {
          if (active) setSummariesLoading(false);
        });

      void loadNeedsAttentionV2();

      void getRecentRecords(6)
        .then((recs) => {
          if (!active) return;
          setRecentRecords(recs);
          setRecentLoading(false);
        })
        .catch(() => {
          if (active) setRecentLoading(false);
        });
    };

    const delayMs = dbVersionTick === 'init' ? 150 : 40;
    const timer = window.setTimeout(run, delayMs);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [dbVersionTick, loadNeedsAttentionV2]);

  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const pinnedModules = useMemo(
    () =>
      pinnedIds
        .map((id) => REGISTRY_BY_ID[id] ?? findRegistryEntryByRouteOrId(id))
        .filter((m): m is RegistryEntry => Boolean(m)),
    [pinnedIds],
  );

  const handleTogglePin = useCallback(
    (moduleId: string, title: string) => {
      void togglePinModule(moduleId).then((nowPinned) => {
        toast.success(nowPinned ? `Pinned ${title}` : `Unpinned ${title}`);
      });
    },
    [togglePinModule],
  );

  const sections = useMemo(() => getRegistrySections(disabledIds), [disabledIds]);
  const { visibleSections } = homePrefs;

  return (
    <div className="space-y-8">
      {/* Greeting line with the date + Global Tag Browser trigger */}
      <section aria-labelledby="home-greeting" className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">{dateLabel}</p>
          <h1
            id="home-greeting"
            className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground"
          >
            {greeting}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => window.dispatchEvent(new CustomEvent('pr:open-receipt-capture'))}
          >
            <Camera className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Scan Receipt</span>
          </Button>
          <Button size="sm" variant="outline" onClick={() => setTagBrowserOpen(true)}>
            <Tag className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tag Browser</span>
          </Button>
        </div>
      </section>

      {/* Quick Capture (Rule-based + Optional Redacted AI) */}
      <QuickCaptureBar onCaptured={() => void loadNeedsAttentionV2()} />

      {/* Quick Add row */}
      {visibleSections.quickAdd && (
        <section aria-labelledby="section-quick-add" className="space-y-3">
          <h2 id="section-quick-add" className="text-sm font-semibold text-foreground">
            Quick Add
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
            {HOME_QUICK_ADD_ACTIONS.map((action) => {
              const Icon = action.icon;
              const inner = (
                <>
                  <span
                    className={cn(
                      'flex h-8 w-8 items-center justify-center rounded-md shrink-0',
                      ACCENT_SURFACE_CLASSES[action.accentColor],
                    )}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="text-xs sm:text-sm font-medium text-foreground leading-snug line-clamp-2">
                    {action.label}
                  </span>
                </>
              );

              if (
                action.moduleId === 'notes-vault' ||
                action.moduleId === 'shopping' ||
                action.moduleId === 'wardrobe' ||
                action.moduleId === 'kitchen' ||
                action.moduleId === 'home-inventory'
              ) {
                return (
                  <button
                    key={action.moduleId}
                    type="button"
                    onClick={() => {
                      if (action.moduleId === 'notes-vault') setQuickNoteOpen(true);
                      else if (action.moduleId === 'shopping') setQuickShoppingOpen(true);
                      else if (action.moduleId === 'wardrobe') setQuickWardrobeOpen(true);
                      else if (action.moduleId === 'kitchen') setQuickKitchenOpen(true);
                      else setQuickHomeItemOpen(true);
                    }}
                    className="flex min-h-[52px] items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-3 text-left transition-colors duration-150 hover:border-primary/50 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                  >
                    {inner}
                  </button>
                );
              }

              return (
                <Link
                  key={action.moduleId}
                  to={canonicalizeRoute(action.route)}
                  className="flex min-h-[52px] items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-3 text-left transition-colors duration-150 hover:border-primary/50 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {inner}
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* Configurable Dashboard Widgets (per-device order & visibility saved server-side) */}
      <DashboardWidgetsBoard
        refreshTick={dbVersionTick}
        pinnedNode={
        <section aria-labelledby="section-pinned" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id="section-pinned" className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Star className="h-4 w-4 text-amber-500" aria-hidden="true" />
              <span>Pinned</span>
            </h2>
            {pinnedModules.length > 1 && (
              <span className="text-xs text-muted-foreground">Drag or use arrows to reorder</span>
            )}
          </div>

          {pinnedModules.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-card/50 px-5 py-6 text-center">
              <p className="text-sm font-medium text-foreground">No pinned modules yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Click the star icon or long-press any module card below to pin it here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {pinnedModules.map((mod, idx) => {
                const Icon = mod.icon;
                const isOver = dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;
                return (
                  <div
                    key={mod.id}
                    draggable
                    onDragStart={() => setDragIndex(idx)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverIndex(idx);
                    }}
                    onDragLeave={() => setDragOverIndex(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragIndex !== null && dragIndex !== idx) {
                        void reorderPinnedModules(dragIndex, idx);
                      }
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2.5 transition-colors',
                      isOver && 'border-primary bg-primary/5',
                    )}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <GripVertical
                        className="h-4 w-4 text-muted-foreground shrink-0 cursor-grab hidden sm:block"
                        aria-hidden="true"
                      />
                      <Link
                        to={mod.route}
                        className="flex items-center gap-2.5 min-w-0 flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                      >
                        <Icon
                          className={cn('h-4 w-4 shrink-0', ACCENT_ICON_CLASSES[mod.accent])}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-foreground truncate">{mod.title}</div>
                          <div className="text-xs text-muted-foreground font-mono tabular-nums truncate">
                            {summariesLoading ? '...' : (summaries[mod.id] ?? 'Ready')}
                          </div>
                        </div>
                      </Link>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {pinnedModules.length > 1 && (
                        <>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => void reorderPinnedModules(idx, idx - 1)}
                            aria-label={`Move ${mod.title} earlier`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 cursor-pointer"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === pinnedModules.length - 1}
                            onClick={() => void reorderPinnedModules(idx, idx + 1)}
                            aria-label={`Move ${mod.title} later`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 cursor-pointer"
                          >
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => handleTogglePin(mod.id, mod.title)}
                        aria-label={`Unpin ${mod.title}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded text-amber-500 hover:bg-muted cursor-pointer"
                      >
                        <Star className="h-3.5 w-3.5 fill-amber-500" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
        }
        needsAttentionNode={
            <section aria-labelledby="section-attention" className="h-full">
              <Card className="p-4 sm:p-5 h-full">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
                  <h2
                    id="section-attention"
                    className="flex items-center gap-2 text-sm font-semibold text-foreground"
                  >
                    <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                    <span>Needs Attention</span>
                  </h2>
                  <div className="flex items-center gap-2">
                    {attentionV2?.quietHours.active && (
                      <Badge tone="neutral">
                        <Moon className="h-3 w-3 inline mr-1" />
                        Quiet Hours ({attentionV2.quietHours.start}–{attentionV2.quietHours.end})
                      </Badge>
                    )}
                    {!attentionLoading && attentionV2 && (
                      <span className="text-xs font-mono tabular-nums text-muted-foreground">
                        {attentionV2.counts.total}{' '}
                        {attentionV2.counts.total === 1 ? 'item' : 'items'}
                      </span>
                    )}
                  </div>
                </div>

                {attentionLoading ? (
                  <div className="mt-3 space-y-2.5" aria-label="Loading attention items">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-11 rounded-md bg-muted animate-pulse" />
                    ))}
                  </div>
                ) : !attentionV2 || attentionV2.counts.total === 0 ? (
                  <div className="py-6 text-center">
                    <p className="text-sm font-medium text-foreground">All clear</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      No overdue reminders, low stock, unpaid invoices, or backup alerts.
                    </p>
                  </div>
                ) : (
                  <div className="mt-3 space-y-4">
                    {(
                      [
                        {
                          key: 'critical' as const,
                          label: 'Critical & Overdue',
                          tone: 'danger' as const,
                          items: attentionV2.groups.critical,
                        },
                        {
                          key: 'soon' as const,
                          label: 'Due Soon',
                          tone: 'warn' as const,
                          items: attentionV2.groups.soon,
                        },
                        {
                          key: 'attention' as const,
                          label: 'Attention',
                          tone: 'neutral' as const,
                          items: attentionV2.groups.attention,
                        },
                      ] as const
                    ).map((group) => {
                      if (group.items.length === 0) return null;
                      const suppressedByQuiet =
                        attentionV2.quietHours.active &&
                        group.key !== 'critical' &&
                        !showQuietItems;
                      if (suppressedByQuiet) {
                        return (
                          <div
                            key={group.key}
                            className="flex items-center justify-between rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
                          >
                            <span>
                              {group.label}: {group.items.length} muted during quiet hours
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowQuietItems(true)}
                              className="font-medium text-foreground underline cursor-pointer"
                            >
                              Show
                            </button>
                          </div>
                        );
                      }
                      return (
                        <div key={group.key} className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <Badge tone={group.tone}>{group.label}</Badge>
                            <span className="text-[11px] font-mono text-muted-foreground">
                              {group.items.length}
                            </span>
                          </div>
                          <ul className="divide-y divide-border/70">
                            {group.items.slice(0, 6).map((item) => {
                              const isBusy = attentionBusyId === item.id;
                              return (
                                <li
                                  key={item.id}
                                  className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 text-sm font-medium text-foreground truncate">
                                      {item.locked && (
                                        <Lock
                                          className="h-3 w-3 text-violet-500 shrink-0"
                                          aria-label="Level 2 locked"
                                        />
                                      )}
                                      <span className="truncate">{item.title}</span>
                                    </div>
                                    <div className="text-xs text-muted-foreground truncate">
                                      {item.subtitle}
                                      {typeof item.amountOptional === 'number' && !item.locked
                                        ? ` · ₹${item.amountOptional.toLocaleString('en-IN')}`
                                        : ''}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {item.canMarkDone && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={isBusy}
                                        onClick={() => void handleAttentionAction(item, 'done')}
                                        aria-label={`Mark ${item.title} done`}
                                      >
                                        <Check className="h-3 w-3" />
                                        <span>Done</span>
                                      </Button>
                                    )}
                                    {item.canSnooze && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={isBusy}
                                        onClick={() => void handleAttentionAction(item, 'snooze', 7)}
                                        aria-label={`Snooze ${item.title} 7 days`}
                                      >
                                        <span>+7d</span>
                                      </Button>
                                    )}
                                    <Link
                                      to={canonicalizeRoute(item.deepLink)}
                                      className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground hover:bg-muted"
                                    >
                                      <span>Open</span>
                                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                                    </Link>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </section>
        }
        recentNode={
            <section aria-labelledby="section-recent" className="h-full">
              <Card className="p-4 sm:p-5 h-full">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-border">
                  <h2
                    id="section-recent"
                    className="flex items-center gap-2 text-sm font-semibold text-foreground"
                  >
                    <Clock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <span>Recent Records</span>
                  </h2>
                  <span className="text-xs text-muted-foreground">Last 6 touched</span>
                </div>

                {recentLoading ? (
                  <div className="mt-3 space-y-2.5" aria-label="Loading recent records">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-11 rounded-md bg-muted animate-pulse" />
                    ))}
                  </div>
                ) : recentRecords.length === 0 ? (
                  <div className="py-6 text-center">
                    <p className="text-sm font-medium text-foreground">No recent records yet</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Records you open or edit in any module will show up here for fast return.
                    </p>
                  </div>
                ) : (
                  <ul className="mt-2 divide-y divide-border/70">
                    {recentRecords.map((rec) => {
                      const mod =
                        findRegistryEntryByRouteOrId(rec.moduleId) ??
                        MODULE_REGISTRY_BY_ID[rec.moduleId];
                      const Icon = mod?.icon;
                      const canonicalRecRoute = canonicalizeRoute(rec.route);
                      return (
                        <li key={rec.key}>
                          <Link
                            to={canonicalRecRoute}
                            onClick={() => {
                              void recordRecentRecord({
                                moduleId: rec.moduleId,
                                recordId: rec.recordId,
                                title: rec.title,
                                subtitle: rec.subtitle,
                                route: canonicalRecRoute,
                              });
                            }}
                            className="flex items-center justify-between gap-3 py-2.5 px-1.5 -mx-1.5 rounded-md hover:bg-muted/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {Icon && (
                                <Icon
                                  aria-hidden="true"
                                  className="h-4 w-4 shrink-0 text-primary"
                                />
                              )}
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-foreground truncate">
                                  {rec.title}
                                </div>
                                <div className="text-xs text-muted-foreground truncate">
                                  {mod?.title ?? rec.moduleId}
                                  {rec.subtitle ? ` · ${rec.subtitle}` : ''}
                                </div>
                              </div>
                            </div>
                            <span className="text-[11px] font-mono tabular-nums text-muted-foreground whitespace-nowrap shrink-0">
                              {formatRelativeTime(rec.touchedAt)}
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>
            </section>
        }
      />

      {tagBrowserOpen && (
        <GlobalTagBrowserModal onClose={() => setTagBrowserOpen(false)} />
      )}

      {/* Two Top-Level Sections: PERSONAL then PROFESSIONAL */}
      <div className="space-y-10">
        {sections.map((topSection) => (
          <section
            key={topSection.section}
            aria-labelledby={`top-section-${topSection.section}`}
            className="space-y-6"
          >
            <div className="flex items-baseline justify-between border-b-2 border-border pb-2">
              <div>
                <h2
                  id={`top-section-${topSection.section}`}
                  className="text-xl font-bold tracking-tight text-foreground uppercase"
                >
                  {topSection.title}
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">{topSection.description}</p>
              </div>
              <span className="text-xs font-mono text-muted-foreground">
                {topSection.groups.reduce((sum, g) => sum + g.modules.length, 0)} modules
              </span>
            </div>

            <div className="space-y-6">
              {topSection.groups.map(({ group, modules: mods }) => {
                if (mods.length === 0) return null;
                const isCollapsed = Boolean(collapsedGroups[group.id]);
                const panelId = `group-panel-${group.id}`;
                const GroupIcon = group.icon;

                return (
                  <div
                    key={group.id}
                    aria-labelledby={`group-heading-${group.id}`}
                    className="space-y-3"
                  >
                    <div className="flex items-center justify-between gap-3 border-b border-border/70 pb-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => toggleGroupCollapsed(group.id)}
                          aria-expanded={!isCollapsed}
                          aria-controls={panelId}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer shrink-0"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                        <span
                          className={cn(
                            'flex h-7 w-7 items-center justify-center rounded-md shrink-0',
                            ACCENT_SURFACE_CLASSES[group.accent],
                          )}
                        >
                          <GroupIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <Link
                              to={group.route}
                              id={`group-heading-${group.id}`}
                              className="text-base font-bold tracking-tight text-foreground hover:text-primary transition-colors"
                            >
                              {group.title}
                            </Link>
                            <span className="text-xs font-mono tabular-nums text-muted-foreground">
                              {mods.length}
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground truncate hidden sm:block">
                            {group.description}
                          </p>
                        </div>
                      </div>

                      <Link
                        to={group.route}
                        className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-primary shrink-0"
                      >
                        <span>Group view</span>
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </div>

                    {!isCollapsed && (
                      <div
                        id={panelId}
                        className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 lg:gap-4"
                      >
                        {mods.map((mod) => (
                          <ModuleLauncherCard
                            key={mod.id}
                            mod={mod}
                            summary={summaries[mod.id]}
                            summariesLoading={summariesLoading}
                            isPinned={pinnedSet.has(mod.id)}
                            onTogglePin={handleTogglePin}
                            onQuickAddNote={() => setQuickNoteOpen(true)}
                            onQuickAddShopping={() => setQuickShoppingOpen(true)}
                            onQuickAddWardrobe={() => setQuickWardrobeOpen(true)}
                            onQuickAddKitchen={() => setQuickKitchenOpen(true)}
                            onQuickAddPersonalThing={() => setQuickPersonalThingOpen(true)}
                            onQuickAddHomeItem={() => setQuickHomeItemOpen(true)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {/* Lazy-loaded Quick-Add Sheets */}
      <Suspense fallback={null}>
        {quickNoteOpen && (
          <QuickAddNoteSheet open={quickNoteOpen} onClose={() => setQuickNoteOpen(false)} />
        )}
        {quickShoppingOpen && (
          <QuickAddShoppingSheet
            open={quickShoppingOpen}
            onClose={() => setQuickShoppingOpen(false)}
          />
        )}
        {quickWardrobeOpen && (
          <QuickAddWardrobeSheet
            open={quickWardrobeOpen}
            onClose={() => setQuickWardrobeOpen(false)}
            showOpenModuleLink
          />
        )}
        {quickKitchenOpen && (
          <QuickAddKitchenSheet
            open={quickKitchenOpen}
            onClose={() => setQuickKitchenOpen(false)}
            showOpenModuleLink
          />
        )}
        {quickPersonalThingOpen && (
          <QuickAddThingSheet
            open={quickPersonalThingOpen}
            onClose={() => setQuickPersonalThingOpen(false)}
          />
        )}
        {quickHomeItemOpen && (
          <QuickAddHomeItemSheet
            open={quickHomeItemOpen}
            onClose={() => setQuickHomeItemOpen(false)}
            showOpenModuleLink
          />
        )}
      </Suspense>
    </div>
  );
};
