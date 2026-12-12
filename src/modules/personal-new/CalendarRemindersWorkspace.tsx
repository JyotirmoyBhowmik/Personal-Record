import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  ListChecks,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import type { ReminderItem, ReminderKind } from '../../core/engines';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, Input } from '../../components/ui/primitives';
import { apiFetch } from '../../lib/csrf-client';
import { StructuredRecordModule } from '../shared/StructuredRecordModule';

type CalendarViewTab = 'agenda' | 'month' | 'overdue' | 'manage';

function formatYmd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDaysLocal(base: Date, days: number): Date {
  const d = new Date(base.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

const KIND_LABELS: Record<ReminderKind, string> = {
  due: 'Due',
  expiry: 'Expiry',
  maintenance: 'Maintenance',
  appointment: 'Appointment',
  'follow-up': 'Follow-up',
};

export const CalendarRemindersWorkspace: React.FC = () => {
  const [activeView, setActiveView] = useState<CalendarViewTab>('agenda');
  const [items, setItems] = useState<ReminderItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [sourcesQueried, setSourcesQueried] = useState(17);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [kindFilter, setKindFilter] = useState<ReminderKind | 'all'>('all');

  const today = useMemo(() => new Date(), []);
  const [monthCursor, setMonthCursor] = useState<Date>(
    () => new Date(today.getFullYear(), today.getMonth(), 1),
  );

  // ICS range export inputs
  const [icsFrom, setIcsFrom] = useState<string>(() => formatYmd(today));
  const [icsTo, setIcsTo] = useState<string>(() => formatYmd(addDaysLocal(today, 90)));

  const rangeForView = useMemo(() => {
    if (activeView === 'month') {
      const start = new Date(monthCursor.getFullYear(), monthCursor.getMonth(), 1);
      const end = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 0);
      return { from: formatYmd(start), to: formatYmd(end), includeOverdue: false };
    }
    if (activeView === 'overdue') {
      return {
        from: formatYmd(addDaysLocal(today, -365)),
        to: formatYmd(addDaysLocal(today, -1)),
        includeOverdue: true,
      };
    }
    return {
      from: formatYmd(today),
      to: formatYmd(addDaysLocal(today, 30)),
      includeOverdue: true,
    };
  }, [activeView, monthCursor, today]);

  const loadReminders = useCallback(async () => {
    if (activeView === 'manage') return;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        from: rangeForView.from,
        to: rangeForView.to,
        includeOverdue: String(rangeForView.includeOverdue),
        module: moduleFilter,
        kind: kindFilter,
        page: String(page),
        pageSize: activeView === 'month' ? '200' : '50',
      });
      if (activeView === 'overdue') {
        params.set('overdue', 'true');
      }
      const res = await apiFetch(`/api/calendar/reminders?${params.toString()}`);
      if (!res.ok) {
        toast.error('Failed to load aggregated reminders.');
        return;
      }
      const data = (await res.json()) as {
        items?: ReminderItem[];
        total?: number;
        totalPages?: number;
        sourcesQueried?: number;
      };
      setItems(data.items || []);
      setTotal(data.total ?? 0);
      setTotalPages(data.totalPages ?? 1);
      setSourcesQueried(data.sourcesQueried ?? 17);
    } finally {
      setLoading(false);
    }
  }, [activeView, kindFilter, moduleFilter, page, rangeForView]);

  useEffect(() => {
    void loadReminders();
  }, [loadReminders]);

  const handleAction = async (
    item: ReminderItem,
    action: 'done' | 'snooze',
    snoozeDays?: number,
  ) => {
    if (!item.actionTarget) {
      toast.info('Open this record directly to update its schedule.');
      return;
    }
    setBusyId(`${item.sourceModule}:${item.recordId}`);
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
        toast.error(err.error || 'Could not update source record.');
        return;
      }
      toast.success(
        action === 'done'
          ? `Marked done in ${item.sourceLabel || item.sourceModule}`
          : `Snoozed +${snoozeDays ?? 7}d in ${item.sourceLabel || item.sourceModule}`,
      );
      await loadReminders();
    } finally {
      setBusyId(null);
    }
  };

  const distinctModules = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      map.set(item.sourceModule, item.sourceLabel || item.sourceModule);
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [items]);

  // Month grid cells
  const monthCells = useMemo(() => {
    const year = monthCursor.getFullYear();
    const month = monthCursor.getMonth();
    const firstDayOfWeek = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ dateStr: string | null; dayNum: number | null; items: ReminderItem[] }> = [];
    for (let i = 0; i < firstDayOfWeek; i++) {
      cells.push({ dateStr: null, dayNum: null, items: [] });
    }
    const byDay = new Map<string, ReminderItem[]>();
    for (const item of items) {
      const key = item.date.slice(0, 10);
      const list = byDay.get(key) || [];
      list.push(item);
      byDay.set(key, list);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = formatYmd(new Date(year, month, d));
      cells.push({ dateStr, dayNum: d, items: byDay.get(dateStr) || [] });
    }
    return cells;
  }, [items, monthCursor]);

  const icsDownloadUrl = `/api/calendar/ics?from=${encodeURIComponent(icsFrom)}&to=${encodeURIComponent(icsTo)}${
    moduleFilter !== 'all' ? `&module=${encodeURIComponent(moduleFilter)}` : ''
  }`;

  return (
    <ModuleShell
      moduleId="calendar-reminders"
      actions={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void loadReminders()}>
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </Button>
          <a
            href={icsDownloadUrl}
            download
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export .ics</span>
          </a>
        </div>
      }
    >
      <div className="space-y-4">
        {/* View Switcher & Summary */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'agenda', label: 'Agenda (Next 30d)', icon: ListChecks },
                { id: 'month', label: 'Month Grid', icon: CalendarIcon },
                { id: 'overdue', label: 'Overdue', icon: AlertTriangle },
                { id: 'manage', label: 'Manage Events & Recurring', icon: Clock },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <Button
                  key={tab.id}
                  size="sm"
                  variant={activeView === tab.id ? 'default' : 'outline'}
                  onClick={() => {
                    setActiveView(tab.id);
                    setPage(1);
                  }}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{tab.label}</span>
                </Button>
              );
            })}
          </div>

          <div className="text-xs text-muted-foreground font-mono">
            {sourcesQueried} reminder sources · {total} {total === 1 ? 'item' : 'items'}
          </div>
        </div>

        {activeView === 'manage' ? (
          <StructuredRecordModule
            moduleId="calendar-reminders"
            embedded
            tabs={[
              {
                id: 'events',
                label: 'Events & Schedule',
                panel: {
                  apiSlug: 'calendar-reminders',
                  itemLabel: 'Event',
                  primaryField: 'title',
                  subtitleField: 'category',
                  fields: [
                    { key: 'title', label: 'Event Title', kind: 'text', required: true },
                    { key: 'category', label: 'Category', kind: 'text', defaultValue: 'personal' },
                    { key: 'startsAt', label: 'Starts At', kind: 'datetime-local', required: true },
                    { key: 'endsAt', label: 'Ends At', kind: 'datetime-local' },
                    { key: 'location', label: 'Location / Link', kind: 'text' },
                    { key: 'notes', label: 'Notes', kind: 'textarea' },
                  ],
                  metrics: [
                    {
                      label: 'Scheduled Events',
                      compute: (rows) =>
                        String(rows.filter((r) => r.status !== 'cancelled').length),
                    },
                  ],
                },
              },
              {
                id: 'reminders',
                label: 'Recurring Reminders',
                panel: {
                  apiSlug: 'recurring-reminders',
                  itemLabel: 'Reminder',
                  primaryField: 'title',
                  subtitleField: 'cadence',
                  fields: [
                    { key: 'title', label: 'Reminder Title', kind: 'text', required: true },
                    {
                      key: 'cadence',
                      label: 'Cadence',
                      kind: 'select',
                      options: [
                        { value: 'daily', label: 'Daily' },
                        { value: 'weekly', label: 'Weekly' },
                        { value: 'monthly', label: 'Monthly' },
                        { value: 'quarterly', label: 'Quarterly' },
                        { value: 'yearly', label: 'Yearly' },
                        { value: 'once', label: 'One-Time' },
                      ],
                      defaultValue: 'monthly',
                    },
                    { key: 'dueDate', label: 'Next Due Date', kind: 'date', required: true },
                    { key: 'remindDaysBefore', label: 'Lead Days', kind: 'number', defaultValue: 3 },
                    {
                      key: 'status',
                      label: 'Status',
                      kind: 'select',
                      options: [
                        { value: 'pending', label: 'Pending' },
                        { value: 'completed', label: 'Completed' },
                        { value: 'snoozed', label: 'Snoozed' },
                      ],
                      defaultValue: 'pending',
                    },
                    { key: 'notes', label: 'Notes', kind: 'textarea' },
                  ],
                  metrics: [
                    {
                      label: 'Pending Reminders',
                      compute: (rows) => String(rows.filter((r) => r.status === 'pending').length),
                    },
                  ],
                },
              },
            ]}
          />
        ) : (
          <>
            {/* Filter & ICS Export Range Toolbar */}
            <Card className="p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter by module"
                  value={moduleFilter}
                  onChange={(e) => {
                    setModuleFilter(e.target.value);
                    setPage(1);
                  }}
                  className="h-8 rounded-md border border-border bg-background px-2.5 text-xs text-foreground"
                >
                  <option value="all">All Modules ({sourcesQueried} sources)</option>
                  {distinctModules.map(([slug, label]) => (
                    <option key={slug} value={slug}>
                      {label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by reminder kind"
                  value={kindFilter}
                  onChange={(e) => {
                    setKindFilter(e.target.value as ReminderKind | 'all');
                    setPage(1);
                  }}
                  className="h-8 rounded-md border border-border bg-background px-2.5 text-xs text-foreground"
                >
                  <option value="all">All Kinds</option>
                  {(Object.keys(KIND_LABELS) as ReminderKind[]).map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-muted-foreground">ICS Range:</span>
                <Input
                  type="date"
                  value={icsFrom}
                  onChange={(e) => setIcsFrom(e.target.value)}
                  className="h-8 w-36 text-xs"
                  aria-label="ICS export start date"
                />
                <span className="text-muted-foreground">to</span>
                <Input
                  type="date"
                  value={icsTo}
                  onChange={(e) => setIcsTo(e.target.value)}
                  className="h-8 w-36 text-xs"
                  aria-label="ICS export end date"
                />
                <a
                  href={icsDownloadUrl}
                  download
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>.ics</span>
                </a>
              </div>
            </Card>

            {/* Month Grid View */}
            {activeView === 'month' ? (
              <Card className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setMonthCursor(
                        new Date(monthCursor.getFullYear(), monthCursor.getMonth() - 1, 1),
                      )
                    }
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <h2 className="text-sm font-semibold text-foreground">
                    {monthCursor.toLocaleDateString('en-IN', {
                      month: 'long',
                      year: 'numeric',
                    })}
                  </h2>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setMonthCursor(
                        new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 1),
                      )
                    }
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted-foreground">
                  {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                    <div key={d} className="py-1">
                      {d}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1">
                  {monthCells.map((cell, idx) => (
                    <div
                      key={idx}
                      className={`min-h-[84px] rounded-md border p-1.5 text-left ${
                        cell.dateStr === formatYmd(today)
                          ? 'border-primary bg-primary/5'
                          : 'border-border bg-background'
                      }`}
                    >
                      {cell.dayNum !== null && (
                        <>
                          <div className="text-[11px] font-mono font-semibold text-muted-foreground mb-1">
                            {cell.dayNum}
                          </div>
                          <div className="space-y-1">
                            {cell.items.slice(0, 3).map((it) => (
                              <Link
                                key={`${it.sourceModule}:${it.recordId}`}
                                to={it.deepLink}
                                className="block truncate rounded bg-muted px-1 py-0.5 text-[10px] font-medium text-foreground hover:bg-primary/15"
                                title={`${it.title} (${it.sourceLabel || it.sourceModule})`}
                              >
                                {it.title}
                              </Link>
                            ))}
                            {cell.items.length > 3 && (
                              <div className="text-[10px] text-muted-foreground">
                                +{cell.items.length - 3} more
                              </div>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            ) : (
              /* Agenda & Overdue List Views */
              <Card className="p-4 space-y-3">
                {loading ? (
                  <div className="space-y-2">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="h-14 rounded-md bg-muted animate-pulse" />
                    ))}
                  </div>
                ) : items.length === 0 ? (
                  <div className="py-10 text-center space-y-1">
                    <p className="text-sm font-medium text-foreground">
                      {activeView === 'overdue' ? 'No overdue items' : 'Nothing scheduled in this range'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Aggregated across all {sourcesQueried} ReminderSources.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-border">
                    {items.map((item) => {
                      const key = `${item.sourceId || item.sourceModule}:${item.recordId}`;
                      const isBusy = busyId === `${item.sourceModule}:${item.recordId}`;
                      const tone =
                        item.severity === 'critical'
                          ? 'danger'
                          : item.severity === 'high' || item.severity === 'medium'
                            ? 'warn'
                            : 'neutral';
                      return (
                        <li
                          key={key}
                          className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge tone={tone}>
                                {item.overdue ? 'Overdue' : KIND_LABELS[item.kind]}
                              </Badge>
                              <span className="text-sm font-medium text-foreground truncate">
                                {item.title}
                              </span>
                              {item.locked && (
                                <span
                                  className="inline-flex items-center gap-1 text-[11px] text-violet-600 dark:text-violet-400"
                                  title="Level 2 locked — unlock sensitive modules to view amounts or modify"
                                >
                                  <Lock className="h-3 w-3" />
                                  <span>Level 2</span>
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              <span className="font-mono">{item.date.slice(0, 10)}</span>
                              <span>·</span>
                              <span>{item.sourceLabel || item.sourceModule}</span>
                              {typeof item.amountOptional === 'number' && !item.locked && (
                                <>
                                  <span>·</span>
                                  <span className="font-mono text-foreground">
                                    ₹{item.amountOptional.toLocaleString('en-IN')}
                                  </span>
                                </>
                              )}
                              {typeof item.advanceNoticeDays === 'number' && (
                                <>
                                  <span>·</span>
                                  <span>Notice: {item.advanceNoticeDays}d</span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {item.actionTarget && !item.locked && (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={isBusy}
                                  onClick={() => void handleAction(item, 'done')}
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  <span>Done</span>
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={isBusy}
                                  onClick={() => void handleAction(item, 'snooze', 1)}
                                >
                                  <span>+1d</span>
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={isBusy}
                                  onClick={() => void handleAction(item, 'snooze', 7)}
                                >
                                  <span>+7d</span>
                                </Button>
                              </>
                            )}
                            <Link
                              to={item.deepLink}
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>Open</span>
                            </Link>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {totalPages > 1 && (
                  <div className="flex items-center justify-between pt-3 border-t border-border text-xs">
                    <span className="text-muted-foreground">
                      Page {page} of {totalPages}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </Card>
            )}
          </>
        )}
      </div>
    </ModuleShell>
  );
};
