import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  GitBranch,
  Play,
  Plus,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select } from '../../../components/ui/primitives';
import { RELOCATION_PHASES, checkCanStartTask } from '../../../lib/relocation-engine';
import { STATUS_LABELS, statusTextClass, type RelocationTaskDto } from './types';

interface RelocationDependenciesViewProps {
  tasks: RelocationTaskDto[];
  onSelectTask: (task: RelocationTaskDto) => void;
  onPatchTask: (
    taskId: string,
    patch: Record<string, unknown>,
  ) => Promise<{
    ok: boolean;
    needsOverride?: boolean;
    openDependencies?: Array<{ id: string; title: string; status: string }>;
  }>;
}

export const RelocationDependenciesView: React.FC<RelocationDependenciesViewProps> = ({
  tasks,
  onSelectTask,
  onPatchTask,
}) => {
  const [editingDepTaskId, setEditingDepTaskId] = useState<string | null>(null);
  const [selectedNewDepId, setSelectedNewDepId] = useState('');
  const [overrideTarget, setOverrideTarget] = useState<{
    task: RelocationTaskDto;
    openDeps: Array<{ id: string; title: string; status: string }>;
  } | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const downstreamMap = useMemo(() => {
    const map = new Map<string, RelocationTaskDto[]>();
    for (const t of tasks) {
      for (const depId of t.depends_on ?? []) {
        const list = map.get(depId) ?? [];
        list.push(t);
        map.set(depId, list);
      }
    }
    return map;
  }, [tasks]);

  const handleStartTask = async (task: RelocationTaskDto) => {
    const guard = checkCanStartTask(task, tasks, task.override_reason);
    if (!guard.allowed) {
      setOverrideTarget({ task, openDeps: guard.openDependencies });
      setOverrideReason(task.override_reason || '');
      return;
    }
    setBusyId(task.id);
    try {
      await onPatchTask(task.id, { status: 'doing' });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmOverride = async () => {
    if (!overrideTarget) return;
    if (overrideReason.trim().length < 3) {
      toast.error('Please enter a brief written reason (at least 3 characters).');
      return;
    }
    setBusyId(overrideTarget.task.id);
    try {
      const res = await onPatchTask(overrideTarget.task.id, {
        status: 'doing',
        override_reason: overrideReason.trim(),
      });
      if (res.ok) {
        setOverrideTarget(null);
        setOverrideReason('');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleAddDependency = async (task: RelocationTaskDto) => {
    if (!selectedNewDepId) return;
    if (task.depends_on.includes(selectedNewDepId)) {
      toast.error('That prerequisite is already linked.');
      return;
    }
    setBusyId(task.id);
    try {
      const nextDeps = [...task.depends_on, selectedNewDepId];
      const res = await onPatchTask(task.id, { depends_on: nextDeps });
      if (res.ok) {
        setSelectedNewDepId('');
        setEditingDepTaskId(null);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveDependency = async (task: RelocationTaskDto, depIdToRemove: string) => {
    setBusyId(task.id);
    try {
      const nextDeps = task.depends_on.filter((id) => id !== depIdToRemove);
      await onPatchTask(task.id, { depends_on: nextDeps });
    } finally {
      setBusyId(null);
    }
  };

  const phasesWithTasks = RELOCATION_PHASES.map((phase) => ({
    phase,
    items: tasks.filter((t) => t.phase === phase.id),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-primary" />
          <span>
            Tasks with open upstream prerequisites cannot be marked <strong>In Progress</strong>{' '}
            unless overridden with a written reason. Circular dependencies are blocked.
          </span>
        </div>
        <span className="tabular-nums">
          {tasks.filter((t) => t.depends_on.length > 0).length} of {tasks.length} tasks have
          prerequisites
        </span>
      </div>

      {phasesWithTasks.map(({ phase, items }) => (
        <Card key={phase.id} className="overflow-hidden">
          <div className="border-b border-border bg-muted/30 px-4 py-2.5 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
              Phase {phase.id} · {phase.title}
            </h3>
            <span className="text-xs text-muted-foreground tabular-nums">
              {items.length} task(s)
            </span>
          </div>

          <div className="divide-y divide-border">
            {items.map((task) => {
              const upstream = (task.depends_on ?? [])
                .map((id) => byId.get(id))
                .filter((t): t is RelocationTaskDto => Boolean(t));
              const openUpstream = upstream.filter(
                (u) => u.status !== 'done' && u.status !== 'skipped',
              );
              const downstream = downstreamMap.get(task.id) ?? [];
              const isEditingDeps = editingDepTaskId === task.id;

              return (
                <div key={task.id} className="p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectTask(task)}
                        className="text-left text-sm font-medium text-foreground hover:text-primary transition-colors"
                      >
                        {task.title}
                      </button>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground mt-0.5 tabular-nums">
                        <span className={statusTextClass(task.status)}>
                          {STATUS_LABELS[task.status]}
                        </span>
                        <span>·</span>
                        <span>Due: {task.due_date ?? 'Undated'}</span>
                        {task.override_reason && (
                          <>
                            <span>·</span>
                            <span className="text-amber-700 dark:text-amber-400">
                              Override: {task.override_reason}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {task.status !== 'doing' && task.status !== 'done' && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busyId === task.id}
                          onClick={() => void handleStartTask(task)}
                        >
                          <Play className="h-3.5 w-3.5" />
                          <span>{openUpstream.length > 0 ? 'Start (Override)' : 'Start'}</span>
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setEditingDepTaskId(isEditingDeps ? null : task.id);
                          setSelectedNewDepId('');
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Prereq</span>
                      </Button>
                    </div>
                  </div>

                  {/* Upstream & Downstream edges */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1 font-medium text-muted-foreground">
                        <ArrowUpRight className="h-3.5 w-3.5" />
                        <span>Depends on (Upstream)</span>
                      </div>
                      {upstream.length === 0 ? (
                        <p className="text-muted-foreground pl-4">No prerequisites — ready to start</p>
                      ) : (
                        <ul className="space-y-1 pl-4">
                          {upstream.map((u) => {
                            const isOpen = u.status !== 'done' && u.status !== 'skipped';
                            return (
                              <li
                                key={u.id}
                                className="flex items-center justify-between gap-2 rounded border border-border px-2.5 py-1.5"
                              >
                                <button
                                  type="button"
                                  onClick={() => onSelectTask(u)}
                                  className="text-left truncate hover:underline text-foreground"
                                >
                                  <span className="text-muted-foreground mr-1">P{u.phase}</span>
                                  {u.title}
                                </button>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span
                                    className={
                                      isOpen
                                        ? 'text-amber-700 dark:text-amber-400 font-medium'
                                        : 'text-emerald-700 dark:text-emerald-400'
                                    }
                                  >
                                    {STATUS_LABELS[u.status]}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void handleRemoveDependency(task, u.id)}
                                    className="text-muted-foreground hover:text-red-600"
                                    aria-label={`Remove dependency ${u.title}`}
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1 font-medium text-muted-foreground">
                        <ArrowDownRight className="h-3.5 w-3.5" />
                        <span>Unlocks (Downstream)</span>
                      </div>
                      {downstream.length === 0 ? (
                        <p className="text-muted-foreground pl-4">No downstream dependents</p>
                      ) : (
                        <ul className="space-y-1 pl-4">
                          {downstream.map((d) => (
                            <li
                              key={d.id}
                              className="flex items-center justify-between gap-2 rounded border border-border px-2.5 py-1.5"
                            >
                              <button
                                type="button"
                                onClick={() => onSelectTask(d)}
                                className="text-left truncate hover:underline text-foreground"
                              >
                                <span className="text-muted-foreground mr-1">P{d.phase}</span>
                                {d.title}
                              </button>
                              <span className={`shrink-0 ${statusTextClass(d.status)}`}>
                                {STATUS_LABELS[d.status]}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* Inline prerequisite picker */}
                  {isEditingDeps && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
                      <Select
                        value={selectedNewDepId}
                        onChange={(e) => setSelectedNewDepId(e.target.value)}
                        className="flex-1 min-w-[220px]"
                      >
                        <option value="">Select upstream prerequisite task...</option>
                        {tasks
                          .filter((cand) => cand.id !== task.id && !task.depends_on.includes(cand.id))
                          .map((cand) => (
                            <option key={cand.id} value={cand.id}>
                              P{cand.phase} · {cand.title}
                            </option>
                          ))}
                      </Select>
                      <Button
                        size="sm"
                        disabled={!selectedNewDepId || busyId === task.id}
                        onClick={() => void handleAddDependency(task)}
                      >
                        Add Prerequisite
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      ))}

      {/* Dependency Override Modal */}
      {overrideTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Override Open Dependency"
        >
          <Card className="w-full max-w-md p-5 space-y-4 bg-card">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Upstream prerequisites are still open
                </h3>
                <p className="text-xs text-muted-foreground mt-1">
                  <strong>{overrideTarget.task.title}</strong> depends on the following open task(s):
                </p>
              </div>
            </div>
            <ul className="list-disc pl-6 text-xs text-foreground space-y-1">
              {overrideTarget.openDeps.map((d) => (
                <li key={d.id}>
                  {d.title} ({d.status})
                </li>
              ))}
            </ul>
            <div>
              <Label htmlFor="override-reason-input">Written override reason</Label>
              <Input
                id="override-reason-input"
                autoFocus
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Explain why you are starting this task early..."
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setOverrideTarget(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={overrideReason.trim().length < 3 || busyId === overrideTarget.task.id}
                onClick={() => void handleConfirmOverride()}
              >
                Override &amp; Start
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
