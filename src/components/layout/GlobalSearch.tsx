import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Clock, Filter, Lock, Plus, Search, Sparkles, X } from 'lucide-react';
import type { GlobalSearchEngine, SearchHit } from '../../core/search';
import {
  ACCENT_ICON_CLASSES,
  MODULE_REGISTRY,
  MODULE_REGISTRY_BY_ID,
  recordRecentRecord,
} from '../../core/moduleRegistry';
import { canonicalizeRoute } from '../../core/redirects';
import { apiFetch } from '../../lib/csrf-client';
import {
  COMMAND_PALETTE_ACTIONS,
  SUGGESTED_NATURAL_QUERIES,
  clearRecentSearches,
  loadRecentSearches,
  parseNaturalSearchQuery,
  saveRecentSearch,
  type SearchV2Hit,
  type SearchV2TypeFilter,
} from '../../lib/search-v2-shared';
import { cn } from '../../lib/utils';
import { QuickCaptureBar } from '../QuickCaptureBar';

function splitHighlightSegments(
  text: string,
  terms: string[],
): Array<{ text: string; match: boolean }> {
  if (!text) return [];
  const cleaned = Array.from(
    new Set(
      terms
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)
        .sort((a, b) => b.length - a.length),
    ),
  );
  if (cleaned.length === 0) return [{ text, match: false }];
  const escaped = cleaned.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'gi');
  return text
    .split(re)
    .filter((part) => part.length > 0)
    .map((part) => ({
      text: part,
      match: cleaned.some((t) => t.toLowerCase() === part.toLowerCase()),
    }));
}

export const HighlightedText: React.FC<{ text: string; terms: string[]; className?: string }> = ({
  text,
  terms,
  className,
}) => {
  const segments = useMemo(() => splitHighlightSegments(text, terms), [text, terms]);
  return (
    <span className={className}>
      {segments.map((seg, idx) =>
        seg.match ? (
          <mark
            key={idx}
            className="rounded-xs bg-amber-200/80 dark:bg-amber-500/30 text-foreground px-0.5 font-medium"
          >
            {seg.text}
          </mark>
        ) : (
          <React.Fragment key={idx}>{seg.text}</React.Fragment>
        ),
      )}
    </span>
  );
};

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

/**
 * Top-bar global search field:
 * - Focuses on `/`
 * - Debounces input and queries MiniSearch across all modules + stored records
 * - Groups results by module with match highlighting
 * - Supports ArrowUp / ArrowDown / Enter / Escape keyboard navigation
 */
export const GlobalSearchInput: React.FC<{
  inputRef: React.RefObject<HTMLInputElement | null>;
  onOpenPalette: () => void;
}> = ({ inputRef, onOpenPalette }) => {
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);
  const [rawQuery, setRawQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [engine, setEngine] = useState<GlobalSearchEngine | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const debouncedQuery = useDebouncedValue(rawQuery, 150);

  const refreshEngine = useCallback(async () => {
    const { createLiveSearchEngine } = await import('../../core/search');
    const next = await createLiveSearchEngine();
    setEngine(next);
  }, []);

  useEffect(() => {
    if (open) {
      void refreshEngine();
    }
  }, [open, refreshEngine]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const searchOutput = useMemo(() => {
    if (!engine || !debouncedQuery.trim()) return null;
    return engine.search(debouncedQuery, { includeActions: true, limit: 30 });
  }, [engine, debouncedQuery]);

  const flatHits = useMemo<SearchHit[]>(() => {
    if (!searchOutput) return [];
    const list: SearchHit[] = [];
    for (const g of searchOutput.groups) {
      list.push(...g.hits);
    }
    list.push(...searchOutput.actions);
    return list;
  }, [searchOutput]);

  useEffect(() => {
    setActiveIndex(0);
  }, [debouncedQuery]);

  const handleSelectHit = useCallback(
    (hit: SearchHit) => {
      const targetRoute = canonicalizeRoute(hit.route);
      if (hit.kind === 'record') {
        void recordRecentRecord({
          moduleId: hit.moduleId,
          recordId: hit.recordId,
          title: hit.title,
          subtitle: hit.subtitle,
          route: targetRoute,
        });
      }
      setOpen(false);
      setRawQuery('');
      navigate(targetRoute);
    },
    [navigate],
  );

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
      return;
    }
    if (!open || flatHits.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatHits.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatHits.length) % flatHits.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = flatHits[activeIndex];
      if (target) handleSelectHit(target);
    }
  };

  let runningIndex = -1;

  return (
    <div ref={containerRef} className="relative flex-1 max-w-md">
      <label htmlFor="global-search-input" className="sr-only">
        Search modules and records
      </label>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
      />
      <input
        ref={inputRef}
        id="global-search-input"
        type="search"
        value={rawQuery}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setRawQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        placeholder="Search records & modules..."
        autoComplete="off"
        role="combobox"
        aria-expanded={open && Boolean(rawQuery.trim())}
        aria-controls="global-search-results"
        aria-autocomplete="list"
        className="h-9 w-full rounded-md border border-border bg-background pl-9 pr-20 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
        {rawQuery ? (
          <button
            type="button"
            onClick={() => {
              setRawQuery('');
              inputRef.current?.focus();
            }}
            className="rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Clear search"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenPalette}
            className="hidden sm:inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            title="Press / to search or Ctrl+K for command palette"
            aria-label="Open command palette"
          >
            <span>/</span>
            <span aria-hidden="true">·</span>
            <span>Ctrl K</span>
          </button>
        )}
      </div>

      {open && rawQuery.trim().length > 0 && (
        <div
          id="global-search-results"
          role="listbox"
          aria-label="Global search results"
          className="absolute left-0 right-0 top-full mt-1.5 z-50 max-h-[70vh] overflow-y-auto rounded-lg border border-border bg-card shadow-lg"
        >
          {!searchOutput || searchOutput.totalHits === 0 ? (
            <div className="px-4 py-6 text-center text-sm text-muted-foreground">
              No records or modules match &ldquo;{rawQuery.trim()}&rdquo;.
            </div>
          ) : (
            <div className="divide-y divide-border">
              {searchOutput.groups.map((group) => {
                const mod = MODULE_REGISTRY_BY_ID[group.moduleId];
                const Icon = mod?.icon;
                return (
                  <div key={group.moduleId} className="py-1.5">
                    <div className="flex items-center justify-between px-3 py-1 text-xs font-semibold text-muted-foreground">
                      <span className="flex items-center gap-1.5 truncate">
                        {Icon && (
                          <Icon
                            aria-hidden="true"
                            className={cn(
                              'h-3.5 w-3.5 shrink-0',
                              mod ? ACCENT_ICON_CLASSES[mod.accentColor] : 'text-primary',
                            )}
                          />
                        )}
                        <span className="truncate">{group.moduleTitle}</span>
                      </span>
                      <span className="font-mono tabular-nums text-[11px]">{group.hits.length}</span>
                    </div>
                    {group.hits.map((hit) => {
                      runningIndex += 1;
                      const idx = runningIndex;
                      const isActive = idx === activeIndex;
                      return (
                        <button
                          key={hit.uid}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => handleSelectHit(hit)}
                          className={cn(
                            'flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors cursor-pointer',
                            isActive ? 'bg-muted text-foreground' : 'hover:bg-muted/60',
                          )}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-foreground truncate">
                              <HighlightedText text={hit.title} terms={hit.terms} />
                            </div>
                            <div className="text-xs text-muted-foreground truncate">
                              <HighlightedText text={hit.subtitle} terms={hit.terms} />
                            </div>
                          </div>
                          <span className="text-[11px] text-muted-foreground whitespace-nowrap shrink-0">
                            {hit.kind === 'record' ? 'Record' : 'Module'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}

              {searchOutput.actions.length > 0 && (
                <div className="py-1.5">
                  <div className="px-3 py-1 text-xs font-semibold text-muted-foreground">Quick Add</div>
                  {searchOutput.actions.map((hit) => {
                    runningIndex += 1;
                    const idx = runningIndex;
                    const isActive = idx === activeIndex;
                    return (
                      <button
                        key={hit.uid}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => handleSelectHit(hit)}
                        className={cn(
                          'flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors cursor-pointer',
                          isActive ? 'bg-muted text-foreground' : 'hover:bg-muted/60',
                        )}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Plus className="h-3.5 w-3.5 text-primary shrink-0" />
                          <span className="text-sm font-medium text-foreground truncate">
                            <HighlightedText text={hit.title} terms={hit.terms} />
                          </span>
                        </div>
                        <span className="text-[11px] text-muted-foreground whitespace-nowrap shrink-0">
                          Action
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/**
 * Command Palette & Search v2 (`Ctrl/Cmd + K`):
 * Typo-tolerant server + local search, rule-based natural queries, filters (module/type/date/tag),
 * recent searches, result previews, "Level 2 locked" placeholders, and command actions.
 */
export const CommandPalette: React.FC<{
  open: boolean;
  onClose: () => void;
}> = ({ open, onClose }) => {
  const navigate = useNavigate();
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const [query, setQuery] = useState('');
  const [engine, setEngine] = useState<GlobalSearchEngine | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  // Search v2 filters
  const [showFilters, setShowFilters] = useState(false);
  const [moduleFilter, setModuleFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<SearchV2TypeFilter>('all');
  const [tagFilter, setTagFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [serverHits, setServerHits] = useState<SearchV2Hit[]>([]);
  const [serverIntentLabel, setServerIntentLabel] = useState<string | null>(null);
  const [serverLoading, setServerLoading] = useState(false);

  const debouncedQuery = useDebouncedValue(query, 150);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    setRecentSearches(loadRecentSearches());
    void import('../../core/search').then(({ createLiveSearchEngine }) =>
      createLiveSearchEngine().then(setEngine),
    );
    window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => {
      previousFocusRef.current?.focus();
    };
  }, [open]);

  const hasActiveFilter = Boolean(
    moduleFilter || typeFilter !== 'all' || tagFilter.trim() || dateFrom || dateTo,
  );

  // Query server Search v2 API when query or filters are active
  useEffect(() => {
    if (!open) return;
    if (!debouncedQuery.trim() && !hasActiveFilter) {
      setServerHits([]);
      setServerIntentLabel(null);
      setServerLoading(false);
      return;
    }

    const controller = new AbortController();
    setServerLoading(true);
    const params = new URLSearchParams();
    if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
    if (moduleFilter) params.set('module', moduleFilter);
    if (typeFilter !== 'all') params.set('type', typeFilter);
    if (tagFilter.trim()) params.set('tag', tagFilter.trim());
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);

    void apiFetch(`/api/search?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as {
          ok?: boolean;
          hits?: SearchV2Hit[];
          parsed?: { intentLabel?: string | null };
        };
      })
      .then((data) => {
        if (!data || !data.ok) return;
        setServerHits(Array.isArray(data.hits) ? data.hits : []);
        setServerIntentLabel(data.parsed?.intentLabel ?? null);
      })
      .catch(() => {
        // Fallback smoothly to client index if offline or aborted
      })
      .finally(() => {
        setServerLoading(false);
      });

    return () => controller.abort();
  }, [open, debouncedQuery, moduleFilter, typeFilter, tagFilter, dateFrom, dateTo, hasActiveFilter]);

  const localSearchOutput = useMemo(() => {
    if (!engine || !debouncedQuery.trim()) return null;
    return engine.search(debouncedQuery, { includeActions: true, limit: 25 });
  }, [engine, debouncedQuery]);

  const parsedLocal = useMemo(
    () =>
      parseNaturalSearchQuery(debouncedQuery, {
        module: moduleFilter || null,
        type: typeFilter,
        tag: tagFilter || null,
        dateFrom: dateFrom || null,
        dateTo: dateTo || null,
      }),
    [debouncedQuery, moduleFilter, typeFilter, tagFilter, dateFrom, dateTo],
  );

  // Default items when query and filters are empty
  const defaultHits = useMemo<SearchV2Hit[]>(() => {
    const commandHits: SearchV2Hit[] = COMMAND_PALETTE_ACTIONS.map((a) => ({
      uid: `cmd:${a.id}`,
      kind: 'action',
      moduleId: a.moduleId,
      moduleTitle: MODULE_REGISTRY_BY_ID[a.moduleId]?.title ?? 'Action',
      recordId: a.id,
      title: a.title,
      subtitle: a.subtitle,
      preview: `${a.title} — ${a.subtitle}`,
      route: a.route,
      tags: a.keywords.slice(0, 3),
      score: 100,
      actionId: a.id,
    }));
    const quickModules: SearchV2Hit[] = MODULE_REGISTRY.slice(0, 6).map((m) => ({
      uid: `default-mod:${m.id}`,
      kind: 'module',
      moduleId: m.id,
      moduleTitle: m.title,
      recordId: m.id,
      title: m.title,
      subtitle: m.shortDescription,
      preview: m.shortDescription,
      route: m.route,
      tags: [m.category],
      score: 50,
    }));
    return [...commandHits, ...quickModules];
  }, []);

  // Merge server Search v2 hits + local MiniSearch hits cleanly with deduplication
  const mergedHits = useMemo<SearchV2Hit[]>(() => {
    if (!debouncedQuery.trim() && !hasActiveFilter) {
      return defaultHits;
    }

    const byUid = new Map<string, SearchV2Hit>();
    for (const hit of serverHits) {
      byUid.set(hit.uid, hit);
    }

    if (localSearchOutput) {
      const localAll: SearchHit[] = [
        ...localSearchOutput.actions,
        ...localSearchOutput.groups.flatMap((g) => g.hits),
      ];
      for (const lh of localAll) {
        if (typeFilter !== 'all' && lh.kind !== typeFilter) continue;
        if (moduleFilter && lh.moduleId !== moduleFilter) continue;
        const uid =
          lh.kind === 'record'
            ? `rec:${lh.moduleId}:${lh.recordId}`
            : lh.kind === 'action'
              ? `local-act:${lh.recordId}`
              : `mod:${lh.moduleId}`;
        if (!byUid.has(uid)) {
          byUid.set(uid, {
            uid,
            kind: lh.kind,
            moduleId: lh.moduleId,
            moduleTitle: lh.moduleTitle,
            recordId: lh.recordId,
            title: lh.title,
            subtitle: lh.subtitle,
            preview: `${lh.moduleTitle} · ${lh.subtitle || lh.title}`,
            route: lh.route,
            tags: [],
            score: Math.min(85, Math.round(lh.score * 10)),
          });
        }
      }
    }

    return Array.from(byUid.values()).sort((a, b) => b.score - a.score).slice(0, 40);
  }, [
    debouncedQuery,
    hasActiveFilter,
    defaultHits,
    serverHits,
    localSearchOutput,
    typeFilter,
    moduleFilter,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [debouncedQuery, moduleFilter, typeFilter, tagFilter, dateFrom, dateTo, open]);

  const activeHit = mergedHits[activeIndex] ?? null;

  const handleSelect = useCallback(
    (hit: SearchV2Hit) => {
      if (query.trim()) {
        setRecentSearches(saveRecentSearch(query.trim()));
      }
      const cmdAction = hit.actionId
        ? COMMAND_PALETTE_ACTIONS.find((a) => a.id === hit.actionId)
        : undefined;
      if (cmdAction?.eventName && typeof window !== 'undefined') {
        setQuery('');
        onClose();
        window.dispatchEvent(new CustomEvent(cmdAction.eventName));
        return;
      }

      const targetRoute = canonicalizeRoute(hit.route);
      if (hit.kind === 'record' && !hit.locked) {
        void recordRecentRecord({
          moduleId: hit.moduleId,
          recordId: hit.recordId,
          title: hit.title,
          subtitle: hit.subtitle,
          route: targetRoute,
        });
      }
      setQuery('');
      onClose();
      navigate(targetRoute);
    },
    [navigate, onClose, query],
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'Tab' && dialogRef.current) {
      const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
        'input, select, button, [href], [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length > 0) {
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
      return;
    }
    if (mergedHits.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % mergedHits.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + mergedHits.length) % mergedHits.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = mergedHits[activeIndex];
      if (target) handleSelect(target);
    }
  };

  if (!open) return null;

  const activeIntentLabel = serverIntentLabel || parsedLocal.intentLabel;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-start justify-center bg-black/55 pt-10 sm:pt-16 px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette and Search v2"
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-3xl rounded-xl border border-border bg-card shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top search input row */}
        <div className="flex items-center border-b border-border px-3.5">
          <Search aria-hidden="true" className="h-4 w-4 text-muted-foreground shrink-0" />
          <label htmlFor="command-palette-input" className="sr-only">
            Search records, natural queries, modules, or actions
          </label>
          <input
            ref={inputRef}
            id="command-palette-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder='Try "warranties expiring this month", "unpaid invoices", or "Add expense"...'
            className="h-12 w-full bg-transparent px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={cn(
              'mr-1 inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
              showFilters || hasActiveFilter
                ? 'bg-primary/15 text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
            aria-expanded={showFilters}
          >
            <Filter className="h-3.5 w-3.5" />
            <span>Filters</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Close command palette"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Collapsible filter bar */}
        {showFilters && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 border-b border-border bg-muted/30 px-3.5 py-2.5 text-xs">
            <select
              aria-label="Filter by module"
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              className="rounded-md border border-border bg-background px-2 py-1.5 text-foreground"
            >
              <option value="">All modules</option>
              {MODULE_REGISTRY.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as SearchV2TypeFilter)}
              className="rounded-md border border-border bg-background px-2 py-1.5 text-foreground"
            >
              <option value="all">All types</option>
              <option value="record">Records</option>
              <option value="module">Modules</option>
              <option value="action">Actions</option>
            </select>
            <input
              type="text"
              aria-label="Filter by tag"
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
              placeholder="Tag..."
              className="rounded-md border border-border bg-background px-2 py-1.5 text-foreground placeholder:text-muted-foreground"
            />
            <input
              type="date"
              aria-label="Date from"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="rounded-md border border-border bg-background px-2 py-1.5 text-foreground"
            />
            <div className="flex items-center gap-1">
              <input
                type="date"
                aria-label="Date to"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-foreground"
              />
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setModuleFilter('');
                    setTypeFilter('all');
                    setTagFilter('');
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className="rounded-md px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                  title="Clear filters"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}

        {/* Active natural query intent banner */}
        {activeIntentLabel && (
          <div className="flex items-center justify-between border-b border-border bg-primary/5 px-4 py-1.5 text-xs text-primary">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Sparkles className="h-3.5 w-3.5" />
              Natural query matched: {activeIntentLabel}
            </span>
            {serverLoading && <span className="text-muted-foreground">Searching...</span>}
          </div>
        )}

        <QuickCaptureBar
          compact
          onCaptured={() => {
            onClose();
          }}
        />

        {/* Recent searches & natural query suggestions when query is empty */}
        {!debouncedQuery.trim() && !hasActiveFilter && (
          <div className="border-b border-border bg-muted/20 px-4 py-2.5 space-y-2">
            {recentSearches.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="inline-flex items-center gap-1 text-muted-foreground mr-1">
                  <Clock className="h-3 w-3" />
                  Recent:
                </span>
                {recentSearches.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setQuery(item)}
                    className="rounded border border-border bg-background px-2 py-0.5 text-foreground hover:bg-muted transition-colors"
                  >
                    {item}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    clearRecentSearches();
                    setRecentSearches([]);
                  }}
                  className="ml-auto text-[11px] text-muted-foreground hover:text-foreground"
                >
                  Clear
                </button>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="inline-flex items-center gap-1 text-muted-foreground mr-1">
                <Sparkles className="h-3 w-3" />
                Try:
              </span>
              {SUGGESTED_NATURAL_QUERIES.map((sq) => (
                <button
                  key={sq}
                  type="button"
                  onClick={() => setQuery(sq)}
                  className="rounded border border-border/70 bg-background px-2 py-0.5 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                >
                  {sq}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Split layout: scrollable hits list (left) + live preview pane (right on sm+) */}
        <div className="grid grid-cols-1 sm:grid-cols-12 max-h-[55vh]">
          <div
            className="sm:col-span-7 overflow-y-auto divide-y divide-border sm:border-r sm:border-border"
            role="listbox"
            aria-label="Search results"
          >
            {mergedHits.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-muted-foreground">
                {serverLoading
                  ? 'Searching across modules...'
                  : `No records, modules, or actions match "${query.trim() || 'current filters'}".`}
              </div>
            ) : (
              mergedHits.map((hit, idx) => {
                const active = idx === activeIndex;
                const mod = MODULE_REGISTRY_BY_ID[hit.moduleId];
                const Icon = mod?.icon;
                return (
                  <button
                    key={hit.uid}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelect(hit)}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer',
                      active ? 'bg-muted text-foreground' : 'hover:bg-muted/60',
                    )}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {hit.locked ? (
                        <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      ) : hit.kind === 'action' ? (
                        <Plus className="h-4 w-4 text-primary shrink-0" />
                      ) : Icon ? (
                        <Icon
                          aria-hidden="true"
                          className={cn(
                            'h-4 w-4 shrink-0',
                            mod ? ACCENT_ICON_CLASSES[mod.accentColor] : 'text-primary',
                          )}
                        />
                      ) : (
                        <Search className="h-4 w-4 text-muted-foreground shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-foreground truncate">
                          {hit.locked ? (
                            <span className="text-amber-700 dark:text-amber-300">{hit.title}</span>
                          ) : (
                            <HighlightedText
                              text={hit.title}
                              terms={parsedLocal.cleanQuery.split(/\s+/).filter(Boolean)}
                            />
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">
                          {hit.moduleTitle} · {hit.subtitle}
                        </div>
                      </div>
                    </div>
                    <span className="text-[11px] text-muted-foreground whitespace-nowrap shrink-0">
                      {hit.locked
                        ? 'Level 2 locked'
                        : hit.kind === 'action'
                          ? 'Action'
                          : hit.kind === 'module'
                            ? 'Module'
                            : 'Record'}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* Result preview panel */}
          <div className="hidden sm:flex sm:col-span-5 flex-col justify-between bg-muted/20 p-4 overflow-y-auto">
            {activeHit ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {activeHit.moduleTitle}
                  </span>
                  <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                    {activeHit.locked ? 'Level 2 Locked' : activeHit.kind}
                  </span>
                </div>
                <h4 className="text-sm font-semibold text-foreground leading-snug">
                  {activeHit.title}
                </h4>
                <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap">
                  {activeHit.preview || activeHit.subtitle}
                </p>
                {activeHit.date && (
                  <div className="text-xs text-muted-foreground">
                    Date:{' '}
                    <span className="font-mono tabular-nums text-foreground">
                      {activeHit.date.slice(0, 10)}
                    </span>
                  </div>
                )}
                {activeHit.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {activeHit.tags.slice(0, 6).map((tag) => (
                      <span
                        key={tag}
                        className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
                {activeHit.locked && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-200">
                    Sensitive record preview is hidden until Level 2 is unlocked. Press Enter to open
                    the module and unlock.
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">
                Select a result to inspect its preview, date, and tags.
              </div>
            )}

            {activeHit && (
              <button
                type="button"
                onClick={() => handleSelect(activeHit)}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
              >
                <span>{activeHit.locked ? 'Unlock & Open' : 'Open'}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-border bg-muted/40 px-4 py-2 text-[11px] text-muted-foreground">
          <span>Tip: use inline filters like module:bills tag:tax after:2026-01-01</span>
          <span>↑↓ Navigate · Enter Open · Esc Close</span>
        </div>
      </div>
    </div>
  );
};

