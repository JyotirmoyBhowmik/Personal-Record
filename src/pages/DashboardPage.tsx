import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRight, Clock, Lock, Search, Star } from 'lucide-react';
import {
  MODULES,
  MODULE_BY_ID,
  PERSONAL_CATEGORIES,
  PROFESSIONAL_CATEGORIES,
  type ModuleDefinition,
} from '../lib/modules';
import { db, toggleFavoriteModule } from '../lib/db';
import { Card, Input, SegmentedTabs } from '../components/ui/primitives';

export const DashboardPage: React.FC = () => {
  const [search, setSearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState<'all' | 'personal' | 'professional'>('all');

  const favorites = useLiveQuery(() => db.favorites.toArray(), [], []);
  const recents = useLiveQuery(
    () => db.recents.orderBy('visitedAt').reverse().limit(6).toArray(),
    [],
    [],
  );
  const storedCount = useLiveQuery(() => db.moduleStates.count(), [], 0);
  const vaultCount = useLiveQuery(() => db.vaultItems.count(), [], 0);

  const favIds = useMemo(() => new Set(favorites.map((f) => f.moduleId)), [favorites]);

  const filteredModules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return MODULES.filter((m) => {
      if (sectionFilter !== 'all' && m.section !== sectionFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.shortDesc.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
      );
    });
  }, [search, sectionFilter]);

  const favoriteModules = useMemo(
    () => favorites.map((f) => MODULE_BY_ID[f.moduleId]).filter(Boolean),
    [favorites],
  );

  const recentModules = useMemo(
    () => recents.map((r) => MODULE_BY_ID[r.moduleId]).filter(Boolean),
    [recents],
  );

  const renderCard = (m: ModuleDefinition) => {
    const Icon = m.icon;
    const isFav = favIds.has(m.id);
    return (
      <div
        key={m.id}
        className="group relative flex flex-col justify-between rounded-lg border border-border bg-card p-4 transition-colors duration-150 hover:border-primary/50"
      >
        <div>
          <div className="flex items-start justify-between gap-2">
            <Link
              to={m.route}
              className="flex items-center gap-2.5 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
            >
              <Icon className="h-4 w-4 text-primary shrink-0" />
              <h3 className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                {m.title}
              </h3>
            </Link>
            <button
              type="button"
              onClick={() => void toggleFavoriteModule(m.id)}
              aria-label={isFav ? `Remove ${m.title} from favorites` : `Favorite ${m.title}`}
              className="rounded p-1 text-muted-foreground hover:text-amber-500 transition-colors shrink-0 cursor-pointer"
            >
              <Star className={isFav ? 'h-3.5 w-3.5 fill-amber-500 text-amber-500' : 'h-3.5 w-3.5'} />
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground line-clamp-2">
            {m.shortDesc}
          </p>
        </div>

        <div className="mt-4 pt-3 border-t border-border/70 flex items-center justify-between text-xs text-muted-foreground">
          <div className="flex items-center gap-1.5 truncate">
            <span>{m.offlineCapable ? 'Offline' : 'Server'}</span>
            {m.aiPowered && (
              <>
                <span aria-hidden="true">·</span>
                <span>AI</span>
              </>
            )}
            {m.sensitive && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <Lock className="h-3 w-3" />
                  PIN
                </span>
              </>
            )}
          </div>
          <Link
            to={m.route}
            className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary transition-colors whitespace-nowrap shrink-0"
          >
            Open
            <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      </div>
    );
  };

  const renderSection = (
    title: string,
    subtitle: string,
    section: 'personal' | 'professional',
    categories: readonly string[],
  ) => {
    const inSection = filteredModules.filter((m) => m.section === section);
    if (inSection.length === 0) return null;

    return (
      <section className="space-y-6">
        <div className="border-b border-border pb-3">
          <h2 className="text-lg font-bold tracking-tight text-foreground">{title}</h2>
          <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>
        </div>

        <div className="space-y-6">
          {categories.map((cat) => {
            const items = inSection.filter((m) => m.category === cat);
            if (items.length === 0) return null;
            return (
              <div key={cat} className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">{cat}</h3>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {items.length} {items.length === 1 ? 'module' : 'modules'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                  {items.map(renderCard)}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-8">
      {/* Header & Workspace Controls */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs text-muted-foreground">
            personal.jyotirmoyb.com · Local-First Workspace · India (INR / GST)
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Personal &amp; Architecture Command Hub
          </h1>
          <p className="mt-1.5 text-sm text-muted-foreground max-w-2xl">
            27 self-contained tools for Indian personal finance, household logistics, network security auditing, cloud reliability, and consulting operations.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter modules..."
              className="pl-9"
              aria-label="Filter modules"
            />
          </div>
          <SegmentedTabs
            value={sectionFilter}
            onChange={setSectionFilter}
            options={[
              { value: 'all', label: 'All (27)' },
              { value: 'personal', label: 'Personal (12)' },
              { value: 'professional', label: 'Professional (15)' },
            ]}
          />
        </div>
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Total Modules</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-foreground">
            {MODULES.length}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">12 Personal · 15 Professional</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Active Datasets</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-foreground">
            {storedCount}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">Stored in browser IndexedDB</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Encrypted Vault Docs</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-foreground">
            {vaultCount}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">AES-256-GCM local cipher</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Favorites Pinned</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-foreground">
            {favoriteModules.length}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">Quick access shortcuts</div>
        </Card>
      </div>

      {/* Favorites & Recently Used */}
      {!search && (favoriteModules.length > 0 || recentModules.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {favoriteModules.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Star className="h-4 w-4 text-amber-500" />
                <span>Favorites</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {favoriteModules.map((m) => {
                  const Icon = m.icon;
                  return (
                    <Link
                      key={m.id}
                      to={m.route}
                      className="flex items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 hover:border-primary/50 transition-colors"
                    >
                      <Icon className="h-4 w-4 text-primary shrink-0" />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-foreground truncate">{m.title}</div>
                        <div className="text-xs text-muted-foreground truncate">{m.category}</div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {recentModules.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Clock className="h-4 w-4 text-muted-foreground" />
                <span>Recently Used</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {recentModules.map((m) => {
                  const Icon = m.icon;
                  return (
                    <Link
                      key={m.id}
                      to={m.route}
                      className="flex items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 hover:border-primary/50 transition-colors"
                    >
                      <Icon className="h-4 w-4 text-primary shrink-0" />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-foreground truncate">{m.title}</div>
                        <div className="text-xs text-muted-foreground truncate">{m.category}</div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Section A: PERSONAL (strictly first) */}
      {renderSection(
        'A. Personal',
        'Indian personal finance (INR / New & Old Tax Regime), household maintenance, encrypted vault, and learning.',
        'personal',
        PERSONAL_CATEGORIES,
      )}

      {/* Section B: PROFESSIONAL (strictly second) */}
      {renderSection(
        'B. Professional',
        'Network & security auditing, cloud platform engineering, AI productivity, and GST small-business operations.',
        'professional',
        PROFESSIONAL_CATEGORIES,
      )}

      {filteredModules.length === 0 && (
        <Card className="p-10 text-center">
          <p className="text-sm font-medium text-foreground">No modules found for &ldquo;{search}&rdquo;</p>
          <p className="mt-1 text-xs text-muted-foreground">Try searching by keyword like tax, firewall, vault, or invoice.</p>
        </Card>
      )}
    </div>
  );
};
