import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, Wrench } from 'lucide-react';
import type { HomeAttentionEntry } from '../engine';
import type { HomeMaintenanceTask } from '../types';

interface NeedsAttentionViewProps {
  entries: HomeAttentionEntry[];
  maintenanceTasks: HomeMaintenanceTask[];
  onSelectItem: (itemId: string) => void;
  onCompleteMaintenance: (taskId: string) => Promise<void>;
}

type AttentionFilter = 'all' | 'maintenance' | 'warranty' | 'condition';

export const NeedsAttentionView: React.FC<NeedsAttentionViewProps> = ({
  entries,
  maintenanceTasks,
  onSelectItem,
  onCompleteMaintenance,
}) => {
  const [filter, setFilter] = useState<AttentionFilter>('all');

  const taskIdByAlertId = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of maintenanceTasks) {
      map.set(`hi-maint-${t.id}`, t.id);
    }
    return map;
  }, [maintenanceTasks]);

  const counts = useMemo(() => {
    let maintenance = 0;
    let warranty = 0;
    let condition = 0;
    for (const e of entries) {
      if (e.kind === 'maintenance-overdue' || e.kind === 'maintenance-due') maintenance += 1;
      else if (e.kind === 'warranty-expiring') warranty += 1;
      else condition += 1;
    }
    return { all: entries.length, maintenance, warranty, condition };
  }, [entries]);

  const filtered = useMemo(() => {
    if (filter === 'all') return entries;
    if (filter === 'maintenance') {
      return entries.filter((e) => e.kind === 'maintenance-overdue' || e.kind === 'maintenance-due');
    }
    if (filter === 'warranty') return entries.filter((e) => e.kind === 'warranty-expiring');
    return entries.filter((e) => e.kind === 'replace-soon' || e.kind === 'needs-repair');
  }, [entries, filter]);

  const iconFor = (kind: HomeAttentionEntry['kind']) => {
    if (kind === 'maintenance-overdue' || kind === 'maintenance-due') return Wrench;
    if (kind === 'warranty-expiring') return ShieldAlert;
    return AlertTriangle;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Needs Attention
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Overdue or upcoming maintenance, warranties expiring within 60 days, and items flagged for
            repair or replacement.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'maintenance', label: `Maintenance (${counts.maintenance})` },
              { id: 'warranty', label: `Warranties (${counts.warranty})` },
              { id: 'condition', label: `Repair / Replace (${counts.condition})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[34px] px-3 rounded-md text-xs font-medium cursor-pointer ${
                filter === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-2">
          <CheckCircle2 className="w-7 h-7 text-emerald-600 dark:text-emerald-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            All clear in this view
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No overdue maintenance, expiring warranties, or repair items right now.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          {filtered.map((entry) => {
            const Icon = iconFor(entry.kind);
            const taskId = taskIdByAlertId.get(entry.id);
            return (
              <div
                key={entry.id}
                className="p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => onSelectItem(entry.itemId)}
                  className="flex items-start gap-3 text-left min-w-0 flex-1 cursor-pointer group"
                >
                  <span
                    className={`mt-0.5 inline-flex h-8 w-8 items-center justify-center rounded-lg shrink-0 ${
                      entry.severity === 'high'
                        ? 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400'
                        : 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-teal-700 dark:group-hover:text-teal-400 truncate">
                      {entry.title}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {entry.detail}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  {taskId && (
                    <button
                      type="button"
                      onClick={() => void onCompleteMaintenance(taskId)}
                      className="min-h-[38px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Done today</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectItem(entry.itemId)}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Open item
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
