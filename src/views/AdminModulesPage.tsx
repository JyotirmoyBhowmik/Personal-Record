import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Boxes,
  CheckCircle2,
  ChevronRight,
  Lock,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  ACCENT_SURFACE_CLASSES,
  ADMIN_NAV_ITEMS,
  REGISTRY,
  TARGET_GROUPS_BY_ID,
  getDisabledModuleIds,
  setModuleEnabledState,
  type TopSection,
} from '../core/registry';
import { Card, Input } from '../components/ui/primitives';
import { cn } from '../lib/utils';

export const AdminModulesPage: React.FC = () => {
  const location = useLocation();
  const [disabledIds, setDisabledIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [sectionFilter, setSectionFilter] = useState<'all' | TopSection>('all');

  useEffect(() => {
    void getDisabledModuleIds().then(setDisabledIds);
  }, []);

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return REGISTRY.filter((m) => {
      if (sectionFilter !== 'all' && m.section !== sectionFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.route.toLowerCase().includes(q) ||
        m.keywords.some((k) => k.toLowerCase().includes(q))
      );
    }).sort((a, b) => a.order - b.order);
  }, [query, sectionFilter]);

  const handleToggleModule = async (moduleId: string, title: string, currentlyEnabled: boolean) => {
    const nextDisabled = await setModuleEnabledState(moduleId, !currentlyEnabled);
    setDisabledIds(new Set(nextDisabled));
    toast.success(`${!currentlyEnabled ? 'Enabled' : 'Hidden'} ${title}`);
  };

  return (
    <div className="space-y-6">
      {/* Breadcrumb & Admin Sub-Nav (hidden from main module grid) */}
      <div className="border-b border-border pb-4 space-y-3">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs text-muted-foreground"
        >
          <Link to="/" className="hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <Link to="/admin/modules" className="hover:text-foreground">
            Admin
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="font-medium text-foreground">Modules Registry</span>
        </nav>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Boxes className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                Admin · Module Registry
              </h1>
              <p className="text-xs text-muted-foreground">
                Generated directly from <code>src/core/registry.ts</code> ({REGISTRY.length} canonical modules across 10 target groups).
              </p>
            </div>
          </div>
        </div>

        {/* Hidden Admin Section Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2">
          {ADMIN_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              location.pathname === item.route ||
              (item.route === '/admin/modules' && location.pathname === '/admin');
            return (
              <Link
                key={item.id}
                to={item.route}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.title}</span>
              </Link>
            );
          })}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter registry by title, route, or keyword..."
            className="pl-9"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <SlidersHorizontal className="h-4 w-4 text-muted-foreground mr-1" />
          {(['all', 'personal', 'professional'] as const).map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => setSectionFilter(sec)}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors cursor-pointer',
                sectionFilter === sec
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:text-foreground',
              )}
            >
              {sec}
            </button>
          ))}
        </div>
      </div>

      {/* Registry Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-semibold">#</th>
                <th className="px-4 py-3 font-semibold">Module</th>
                <th className="px-4 py-3 font-semibold">Group</th>
                <th className="px-4 py-3 font-semibold">Canonical Route &amp; 301 Legacy</th>
                <th className="px-4 py-3 font-semibold">Sub-Items</th>
                <th className="px-4 py-3 font-semibold text-right">Enabled</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredModules.map((mod) => {
                const Icon = mod.icon;
                const group = TARGET_GROUPS_BY_ID[mod.group];
                const isEnabled = mod.enabled && !disabledIds.has(mod.id);
                return (
                  <tr key={mod.id} className="hover:bg-muted/30">
                    <td className="px-4 py-3 font-mono text-muted-foreground">{mod.order}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex h-8 w-8 items-center justify-center rounded-md shrink-0',
                            ACCENT_SURFACE_CLASSES[mod.accent],
                          )}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <div>
                          <div className="flex items-center gap-1.5 font-semibold text-foreground">
                            <Link to={mod.route} className="hover:text-primary hover:underline">
                              {mod.title}
                            </Link>
                            {mod.sensitive && (
                              <Lock className="h-3 w-3 text-violet-500" aria-label="Sensitive / PIN-protectable" />
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground line-clamp-1 max-w-xs">
                            {mod.description}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        to={group.route}
                        className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 font-medium text-foreground hover:text-primary"
                      >
                        <span className="capitalize text-muted-foreground">{mod.section}</span>
                        <span>/</span>
                        <span>{group.title}</span>
                      </Link>
                    </td>
                    <td className="px-4 py-3 font-mono">
                      <div className="text-foreground">{mod.route}</div>
                      {mod.legacyRoutes.map((lr) => (
                        <div key={lr} className="text-[11px] text-muted-foreground">
                          301 ← {lr}
                        </div>
                      ))}
                    </td>
                    <td className="px-4 py-3">
                      {mod.subItems.length === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {mod.subItems.map((s) => (
                            <Link
                              key={s.id}
                              to={s.route}
                              className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-foreground hover:text-primary"
                            >
                              {s.title}
                            </Link>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isEnabled}
                        onClick={() => void handleToggleModule(mod.id, mod.title, isEnabled)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer',
                          isEnabled
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                            : 'bg-muted text-muted-foreground',
                        )}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{isEnabled ? 'Enabled' : 'Hidden'}</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};
