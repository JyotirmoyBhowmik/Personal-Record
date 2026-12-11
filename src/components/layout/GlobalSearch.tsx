import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Plus, Search, X } from 'lucide-react';
import type { GlobalSearchEngine, SearchHit } from '../../core/search';
import {
  ACCENT_ICON_CLASSES,
  HOME_QUICK_ADD_ACTIONS,
  MODULE_REGISTRY,
  MODULE_REGISTRY_BY_ID,
  recordRecentRecord,
} from '../../core/moduleRegistry';
import { canonicalizeRoute } from '../../core/redirects';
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
 * Command Palette (`Ctrl/Cmd + K`):
 * Focus-trapped modal offering live MiniSearch across records/modules + "Add ..." actions.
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

  const debouncedQuery = useDebouncedValue(query, 120);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    void import('../../core/search').then(({ createLiveSearchEngine }) =>
      createLiveSearchEngine().then(setEngine),
    );
    window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => {
      previousFocusRef.current?.focus();
    };
  }, [open]);

  const searchOutput = useMemo(() => {
    if (!engine || !debouncedQuery.trim()) return null;
    return engine.search(debouncedQuery, { includeActions: true, limit: 35 });
  }, [engine, debouncedQuery]);

  // Default items when query is empty: featured "Add ..." actions + popular modules
  const defaultItems = useMemo<SearchHit[]>(() => {
    const addActions: SearchHit[] = HOME_QUICK_ADD_ACTIONS.map((a) => ({
      uid: `default-add:${a.moduleId}`,
      kind: 'action',
      moduleId: a.moduleId,
      moduleTitle: MODULE_REGISTRY_BY_ID[a.moduleId]?.title ?? a.label,
      recordId: `add-${a.moduleId}`,
      title: a.label,
      subtitle: `Quick add · ${MODULE_REGISTRY_BY_ID[a.moduleId]?.title ?? ''}`,
      route: a.route,
      score: 10,
      terms: [],
    }));
    const quickModules: SearchHit[] = MODULE_REGISTRY.slice(0, 8).map((m) => ({
      uid: `default-mod:${m.id}`,
      kind: 'module',
      moduleId: m.id,
      moduleTitle: m.title,
      recordId: m.id,
      title: m.title,
      subtitle: m.shortDescription,
      route: m.route,
      score: 5,
      terms: [],
    }));
    return [...addActions, ...quickModules];
  }, []);

  const flatHits = useMemo<SearchHit[]>(() => {
    if (!debouncedQuery.trim()) return defaultItems;
    if (!searchOutput) return [];
    const list: SearchHit[] = [...searchOutput.actions];
    for (const g of searchOutput.groups) list.push(...g.hits);
    return list;
  }, [debouncedQuery, defaultItems, searchOutput]);

  useEffect(() => {
    setActiveIndex(0);
  }, [debouncedQuery, open]);

  const handleSelect = useCallback(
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
      setQuery('');
      onClose();
      navigate(targetRoute);
    },
    [navigate, onClose],
  );

  // Focus trap & keyboard navigation inside dialog
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'Tab' && dialogRef.current) {
      const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
        'input, button, [href], [tabindex]:not([tabindex="-1"])',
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
    if (flatHits.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatHits.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatHits.length) % flatHits.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = flatHits[activeIndex];
      if (target) handleSelect(target);
    }
  };

  if (!open) return null;

  let runningIndex = -1;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-start justify-center bg-black/55 pt-14 sm:pt-20 px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette and global search"
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-xl rounded-xl border border-border bg-card shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center border-b border-border px-3.5">
          <Search aria-hidden="true" className="h-4 w-4 text-muted-foreground shrink-0" />
          <label htmlFor="command-palette-input" className="sr-only">
            Search records, modules, or add actions
          </label>
          <input
            ref={inputRef}
            id="command-palette-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search records, modules, or type 'Add...' for quick actions"
            className="h-12 w-full bg-transparent px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Close command palette"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <QuickCaptureBar
          compact
          onCaptured={() => {
            onClose();
          }}
        />

        <div className="max-h-[60vh] overflow-y-auto divide-y divide-border" role="listbox" aria-label="Command results">
          {!debouncedQuery.trim() ? (
            <>
              <div className="py-2">
                <div className="px-4 py-1 text-xs font-semibold text-muted-foreground">Quick Add Actions</div>
                {defaultItems
                  .filter((i) => i.kind === 'action')
                  .map((hit) => {
                    runningIndex += 1;
                    const idx = runningIndex;
                    const active = idx === activeIndex;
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
                          <Plus className="h-4 w-4 text-primary shrink-0" />
                          <span className="text-sm font-medium text-foreground truncate">{hit.title}</span>
                        </div>
                        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      </button>
                    );
                  })}
              </div>

              <div className="py-2">
                <div className="px-4 py-1 text-xs font-semibold text-muted-foreground">Jump to Module</div>
                {defaultItems
                  .filter((i) => i.kind === 'module')
                  .map((hit) => {
                    runningIndex += 1;
                    const idx = runningIndex;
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
                        <div className="flex items-center gap-3 min-w-0">
                          {Icon && (
                            <Icon
                              aria-hidden="true"
                              className={cn(
                                'h-4 w-4 shrink-0',
                                mod ? ACCENT_ICON_CLASSES[mod.accentColor] : 'text-primary',
                              )}
                            />
                          )}
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-foreground truncate">{hit.title}</div>
                            <div className="text-xs text-muted-foreground truncate">{hit.subtitle}</div>
                          </div>
                        </div>
                      </button>
                    );
                  })}
              </div>
            </>
          ) : !searchOutput || searchOutput.totalHits === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-muted-foreground">
              No records, modules, or actions match &ldquo;{query.trim()}&rdquo;.
            </div>
          ) : (
            <>
              {searchOutput.actions.length > 0 && (
                <div className="py-2">
                  <div className="px-4 py-1 text-xs font-semibold text-muted-foreground">Add Actions</div>
                  {searchOutput.actions.map((hit) => {
                    runningIndex += 1;
                    const idx = runningIndex;
                    const active = idx === activeIndex;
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
                          <Plus className="h-4 w-4 text-primary shrink-0" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-foreground truncate">
                              <HighlightedText text={hit.title} terms={hit.terms} />
                            </div>
                            <div className="text-xs text-muted-foreground truncate">{hit.subtitle}</div>
                          </div>
                        </div>
                        <span className="text-[11px] text-muted-foreground shrink-0">Quick Add</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {searchOutput.groups.map((group) => {
                const mod = MODULE_REGISTRY_BY_ID[group.moduleId];
                const Icon = mod?.icon;
                return (
                  <div key={group.moduleId} className="py-2">
                    <div className="flex items-center justify-between px-4 py-1 text-xs font-semibold text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        {Icon && (
                          <Icon
                            aria-hidden="true"
                            className={cn(
                              'h-3.5 w-3.5 shrink-0',
                              mod ? ACCENT_ICON_CLASSES[mod.accentColor] : 'text-primary',
                            )}
                          />
                        )}
                        <span>{group.moduleTitle}</span>
                      </span>
                      <span className="font-mono tabular-nums text-[11px]">{group.hits.length}</span>
                    </div>
                    {group.hits.map((hit) => {
                      runningIndex += 1;
                      const idx = runningIndex;
                      const active = idx === activeIndex;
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
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-muted/40 px-4 py-2 text-[11px] text-muted-foreground">
          <span>Use Arrow keys &amp; Enter to open</span>
          <span>Esc to close</span>
        </div>
      </div>
    </div>
  );
};
