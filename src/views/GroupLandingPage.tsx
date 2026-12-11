import React, { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ArrowRight, ChevronRight, Lock, Plus, Star } from 'lucide-react';
import { toast } from 'sonner';
import {
  ACCENT_SURFACE_CLASSES,
  REGISTRY,
  TARGET_GROUPS,
  getDisabledModuleIds,
  type RegistryEntry,
  type TargetGroupDefinition,
  type TopSection,
} from '../core/registry';
import { useApp } from '../context/AppContext';
import { Card } from '../components/ui/primitives';
import { cn } from '../lib/utils';

interface GroupLandingPageProps {
  section: TopSection;
}

export const GroupLandingPage: React.FC<GroupLandingPageProps> = ({ section }) => {
  const { groupSlug } = useParams<{ groupSlug: string }>();
  const { pinnedIds, togglePinModule, featureFlags } = useApp();
  const [disabledIds, setDisabledIds] = useState<Set<string>>(new Set());
  const [summaries, setSummaries] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  const group: TargetGroupDefinition | undefined = useMemo(
    () => TARGET_GROUPS.find((g) => g.section === section && g.slug === groupSlug),
    [section, groupSlug],
  );

  const modules: RegistryEntry[] = useMemo(() => {
    if (!group) return [];
    return REGISTRY.filter(
      (m) => m.group === group.id && !disabledIds.has(m.id) && featureFlags[m.id] !== 'hidden',
    ).sort((a, b) => a.order - b.order);
  }, [group, disabledIds, featureFlags]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void getDisabledModuleIds().then((disabled) => {
      if (!active) return;
      setDisabledIds(disabled);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!group) return;
    let active = true;
    const groupModules = REGISTRY.filter((m) => m.group === group.id);
    void Promise.all(
      groupModules.map(async (m) => {
        try {
          const text = await m.getSummary();
          return [m.id, text] as const;
        } catch {
          return [m.id, 'Ready'] as const;
        }
      }),
    ).then((entries) => {
      if (!active) return;
      setSummaries(Object.fromEntries(entries));
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [group]);

  if (!group) {
    return <Navigate to="/" replace />;
  }

  const GroupIcon = group.icon;
  const pinnedSet = new Set(pinnedIds);

  return (
    <div className="space-y-6">
      {/* Breadcrumb & Group Header */}
      <div className="border-b border-border pb-5 space-y-2">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs text-muted-foreground"
        >
          <Link to="/" className="hover:text-foreground transition-colors">
            Home
          </Link>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="capitalize">{group.section}</span>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="font-medium text-foreground">{group.title}</span>
        </nav>

        <div className="flex items-start justify-between gap-4 pt-1">
          <div className="flex items-center gap-3">
            <span
              className={cn(
                'flex h-11 w-11 items-center justify-center rounded-xl shrink-0',
                ACCENT_SURFACE_CLASSES[group.accent],
              )}
            >
              <GroupIcon className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-2xl font-bold tracking-tight text-foreground">
                  {group.title}
                </h1>
                <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-mono tabular-nums text-muted-foreground">
                  {modules.length} {modules.length === 1 ? 'module' : 'modules'}
                </span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground max-w-2xl">{group.description}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Sub-item Module Cards Grid (2-column on mobile, 3-column on desktop) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {modules.map((mod) => {
          const Icon = mod.icon;
          const isPinned = pinnedSet.has(mod.id);
          return (
            <Card
              key={mod.id}
              className="flex flex-col justify-between p-4 sm:p-5 transition-colors hover:border-primary/50"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to={mod.route}
                    className="flex items-center gap-3 min-w-0 flex-1 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                  >
                    <span
                      className={cn(
                        'flex h-10 w-10 items-center justify-center rounded-lg shrink-0',
                        ACCENT_SURFACE_CLASSES[mod.accent],
                      )}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <h2 className="text-base font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                          {mod.title}
                        </h2>
                        {featureFlags[mod.id] === 'beta' && (
                          <span className="shrink-0 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-amber-700 dark:text-amber-300">
                            Beta
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-mono tabular-nums text-muted-foreground truncate">
                        {loading ? 'Loading...' : (summaries[mod.id] ?? 'Ready')}
                      </p>
                    </div>
                  </Link>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        void togglePinModule(mod.id).then((nowPinned) => {
                          toast.success(nowPinned ? `Pinned ${mod.title}` : `Unpinned ${mod.title}`);
                        });
                      }}
                      aria-label={isPinned ? `Unpin ${mod.title}` : `Pin ${mod.title}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-amber-500 transition-colors cursor-pointer"
                    >
                      <Star
                        className={
                          isPinned ? 'h-4 w-4 fill-amber-500 text-amber-500' : 'h-4 w-4'
                        }
                      />
                    </button>
                    {mod.quickAdd && (
                      <Link
                        to={mod.quickAdd.route}
                        title={mod.quickAdd.label}
                        aria-label={mod.quickAdd.label}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-primary/10 hover:text-primary transition-colors"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                </div>

                <p className="text-xs text-muted-foreground leading-relaxed">{mod.description}</p>

                {/* Sub-item tabs preview links when present */}
                {mod.subItems.length > 0 && (
                  <div className="pt-1 flex flex-wrap gap-1.5">
                    {mod.subItems.map((sub) => (
                      <Link
                        key={sub.id}
                        to={sub.route}
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2.5 py-1 text-xs font-medium text-foreground hover:border-primary/50 hover:bg-primary/5 transition-colors"
                      >
                        <span>{sub.title}</span>
                        <ArrowRight className="h-3 w-3 text-muted-foreground" />
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-border/70 flex items-center justify-between text-xs">
                <Link
                  to={mod.route}
                  className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline"
                >
                  <span>Open {mod.title}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                {mod.sensitive && (
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <Lock className="h-3 w-3" />
                    <span>Sensitive</span>
                  </span>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
};
