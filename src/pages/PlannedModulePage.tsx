import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Plus } from 'lucide-react';
import {
  ACCENT_SURFACE_CLASSES,
  MODULE_GROUPS_BY_ID,
  MODULE_REGISTRY_BY_ID,
} from '../core/moduleRegistry';
import { ModuleShell } from '../components/layout/ModuleShell';
import { Button, Card } from '../components/ui/primitives';
import { cn } from '../lib/utils';

export const PlannedModulePage: React.FC<{ moduleId: string }> = ({ moduleId }) => {
  const [params] = useSearchParams();
  const isAddIntent = params.get('action') === 'add';
  const mod = MODULE_REGISTRY_BY_ID[moduleId];

  if (!mod) {
    return (
      <Card className="p-8 text-center">
        <h1 className="text-lg font-semibold text-foreground">Module not found</h1>
        <div className="mt-4">
          <Link to="/">
            <Button size="sm">Return Home</Button>
          </Link>
        </div>
      </Card>
    );
  }

  const Icon = mod.icon;
  const group = MODULE_GROUPS_BY_ID[mod.group];

  return (
    <ModuleShell moduleId={moduleId}>
      <Card className="p-6 sm:p-8 max-w-2xl">
        <div className="flex items-start gap-4">
          <div
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg',
              ACCENT_SURFACE_CLASSES[mod.accentColor],
            )}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">
              {group.title} · Scheduled Next in Rollout
            </p>
            <h2 className="mt-1 text-lg font-semibold text-foreground">
              {isAddIntent && mod.quickAdd ? `${mod.quickAdd.label} — Coming Next` : `${mod.title} is registered and ready to build`}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {mod.shortDescription} This route, global search slot, quick-add trigger, and attention hooks are already wired into the central module registry so it plugs in cleanly in the next build step.
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          {mod.relatedLiveRoute && mod.relatedLiveTitle && (
            <Link to={mod.relatedLiveRoute}>
              <Button size="sm">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Open {mod.relatedLiveTitle}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </Link>
          )}
          <Link to="/">
            <Button variant="outline" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Home
            </Button>
          </Link>
        </div>
      </Card>
    </ModuleShell>
  );
};
