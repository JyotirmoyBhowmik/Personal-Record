import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CalendarClock,
  CheckCircle2,
  Cloud,
  Compass,
  Eye,
  EyeOff,
  GripVertical,
  IndianRupee,
  Lock,
  Monitor,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  TrendingUp,
  AlertTriangle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { Button, Card } from '../ui/primitives';
import { apiFetch } from '../../lib/csrf-client';
import { canonicalizeRoute } from '../../core/redirects';
import { cn, formatINR } from '../../lib/utils';
import {
  DASHBOARD_WIDGET_DEFINITIONS,
  getDefaultWidgetsForDevice,
  reorderWidgetList,
  toggleWidgetVisibility,
  type DashboardDeviceClass,
  type DashboardWidgetConfig,
  type DashboardWidgetId,
  type DashboardWidgetsSummary,
} from '../../lib/dashboard-widgets-shared';

interface DashboardWidgetsBoardProps {
  needsAttentionNode: React.ReactNode;
  pinnedNode: React.ReactNode;
  recentNode: React.ReactNode;
  refreshTick?: number | string;
}

function detectDeviceClass(): DashboardDeviceClass {
  if (typeof window === 'undefined') return 'desktop';
  return window.matchMedia('(max-width: 767px)').matches ? 'mobile' : 'desktop';
}

export const DashboardWidgetsBoard: React.FC<DashboardWidgetsBoardProps> = ({
  needsAttentionNode,
  pinnedNode,
  recentNode,
  refreshTick = 0,
}) => {
  const [deviceClass, setDeviceClass] = useState<DashboardDeviceClass>(() => detectDeviceClass());
  const [layout, setLayout] = useState<DashboardWidgetConfig[]>(() =>
    getDefaultWidgetsForDevice(detectDeviceClass()),
  );
  const [summary, setSummary] = useState<DashboardWidgetsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const defById = useMemo(
    () => new Map(DASHBOARD_WIDGET_DEFINITIONS.map((d) => [d.id, d])),
    [],
  );

  const loadWidgets = useCallback(async (targetDevice: DashboardDeviceClass) => {
    setLoading(true);
    try {
      const res = await apiFetch(
        `/api/dashboard/widgets?deviceClass=${encodeURIComponent(targetDevice)}`,
      );
      if (res.ok) {
        const json = (await res.json()) as {
          layout?: DashboardWidgetConfig[];
          summary?: DashboardWidgetsSummary;
        };
        if (Array.isArray(json.layout) && json.layout.length > 0) {
          setLayout(json.layout);
        }
        if (json.summary) {
          setSummary(json.summary);
        }
      }
    } catch {
      // Keep default layout on transient error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWidgets(deviceClass);
  }, [deviceClass, refreshTick, loadWidgets]);

  useEffect(() => {
    const onUnlocked = () => void loadWidgets(deviceClass);
    window.addEventListener('pr:level2-unlocked', onUnlocked);
    return () => window.removeEventListener('pr:level2-unlocked', onUnlocked);
  }, [deviceClass, loadWidgets]);

  const persistLayout = useCallback(
    async (next: DashboardWidgetConfig[], targetDevice: DashboardDeviceClass) => {
      setLayout(next);
      setSaving(true);
      try {
        const res = await apiFetch('/api/dashboard/widgets', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceClass: targetDevice, widgets: next }),
        });
        if (!res.ok) {
          toast.error('Could not save dashboard layout.');
        }
      } catch {
        toast.error('Offline: dashboard layout will sync when back online.');
      } finally {
        setSaving(false);
      }
    },
    [],
  );

  const handleReorder = (fromIdx: number, toIdx: number) => {
    const next = reorderWidgetList(layout, fromIdx, toIdx);
    if (next !== layout) {
      void persistLayout(next, deviceClass);
    }
  };

  const handleToggleVisible = (id: DashboardWidgetId) => {
    const next = toggleWidgetVisibility(layout, id);
    void persistLayout(next, deviceClass);
  };

  const handleReset = () => {
    const defaults = getDefaultWidgetsForDevice(deviceClass);
    void persistLayout(defaults, deviceClass).then(() => {
      toast.success(`Reset ${deviceClass} dashboard layout to defaults.`);
    });
  };

  const renderBuiltInWidget = (id: DashboardWidgetId): React.ReactNode => {
    if (id === 'needs_attention') return needsAttentionNode;
    if (id === 'pinned') return pinnedNode;
    if (id === 'recent') return recentNode;

    if (id === 'next_7_days') {
      const items = summary?.next7Days.items ?? [];
      return (
        <Card className="p-4 sm:p-5 h-full">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-border">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <CalendarClock className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Next 7 Days</span>
            </div>
            <Link
              to="/personal/plan-learn/calendar-reminders"
              className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
            >
              <span>Calendar</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          </div>
          {loading && !summary ? (
            <div className="mt-3 space-y-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-9 rounded bg-muted animate-pulse" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="py-6 text-center">
              <p className="text-sm font-medium text-foreground">Clear week ahead</p>
              <p className="mt-1 text-xs text-muted-foreground">
                No bills, appointments, renewals, or drills scheduled in the next 7 days.
              </p>
            </div>
          ) : (
            <ul className="mt-2 divide-y divide-border/70">
              {items.slice(0, 6).map((item) => (
                <li key={item.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium text-foreground truncate">
                      {item.locked && (
                        <Lock className="h-3 w-3 text-muted-foreground shrink-0" aria-label="Level 2 locked" />
                      )}
                      <span className="truncate">{item.title}</span>
                    </div>
                    <div className="text-muted-foreground">
                      <span className="font-mono tabular-nums">{item.date}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{item.kind}</span>
                      {typeof item.amountOptional === 'number' && !item.locked && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="font-mono tabular-nums">{formatINR(item.amountOptional)}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <Link
                    to={canonicalizeRoute(item.deepLink)}
                    className="shrink-0 text-xs font-medium text-primary hover:underline"
                  >
                    Open
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      );
    }

    if (id === 'relocation_countdown') {
      const rc = summary?.relocationCountdown;
      const fmtDays = (days: number | null, dateStr: string | null) => {
        if (!dateStr || days === null) return { primary: 'Not set', sub: 'Set anchor' };
        if (days > 0) return { primary: `T-${days}d`, sub: dateStr };
        if (days === 0) return { primary: 'Today', sub: dateStr };
        return { primary: `T+${Math.abs(days)}d`, sub: dateStr };
      };
      const lwd = fmtDays(rc?.daysToLastWorkingDay ?? null, rc?.lastWorkingDay ?? null);
      const move = fmtDays(rc?.daysToMoveDay ?? null, rc?.moveDay ?? null);
      const join = fmtDays(rc?.daysToJoiningDay ?? null, rc?.joiningDay ?? null);

      return (
        <Card className="p-4 sm:p-5 h-full">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-border">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground min-w-0">
              <Compass className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
              <span className="truncate">Relocation Countdown</span>
            </div>
            <Link
              to="/personal/life-events/relocation"
              className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1 shrink-0"
            >
              <span>Relocation</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          </div>

          {rc?.locked ? (
            <div className="py-6 text-center space-y-2">
              <Lock className="h-5 w-5 mx-auto text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-medium text-foreground">Level 2 Locked</p>
              <p className="text-xs text-muted-foreground">
                Unlock Level 2 to view relocation dates, tasks, and budget totals.
              </p>
            </div>
          ) : !rc || !rc.hasActivePlan ? (
            <div className="py-6 text-center space-y-2">
              <p className="text-sm font-medium text-foreground">No active relocation plan</p>
              <p className="text-xs text-muted-foreground">
                Start a move plan in Life Events → Relocation to track countdowns, tasks, and cash flow here.
              </p>
            </div>
          ) : (
            <div className="mt-3 space-y-3" data-sensitive-value="true">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-foreground truncate">{rc.planTitle}</span>
                {rc.routeLabel && (
                  <span className="text-muted-foreground truncate">{rc.routeLabel}</span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="rounded-md border border-border/70 p-2">
                  <div className="text-[11px] text-muted-foreground">Last Working Day</div>
                  <div className="mt-0.5 text-sm font-bold font-mono tabular-nums text-foreground">
                    {lwd.primary}
                  </div>
                  <div className="text-[10px] font-mono text-muted-foreground">{lwd.sub}</div>
                </div>
                <div className="rounded-md border border-border/70 p-2">
                  <div className="text-[11px] text-muted-foreground">Move Day</div>
                  <div className="mt-0.5 text-sm font-bold font-mono tabular-nums text-foreground">
                    {move.primary}
                  </div>
                  <div className="text-[10px] font-mono text-muted-foreground">{move.sub}</div>
                </div>
                <div className="rounded-md border border-border/70 p-2">
                  <div className="text-[11px] text-muted-foreground">Joining Day</div>
                  <div className="mt-0.5 text-sm font-bold font-mono tabular-nums text-foreground">
                    {join.primary}
                  </div>
                  <div className="text-[10px] font-mono text-muted-foreground">{join.sub}</div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/20 px-2.5 py-2 text-xs">
                <span className="text-muted-foreground">Cost vs Budget</span>
                <span
                  className={cn(
                    'font-mono tabular-nums font-semibold',
                    rc.overBudget ? 'text-red-600 dark:text-red-400' : 'text-foreground',
                  )}
                >
                  {formatINR(rc.totalActual)} / {formatINR(rc.budgetTotal)}
                </span>
              </div>

              {rc.nextTasks.length > 0 && (
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground mb-1">
                    Next {Math.min(5, rc.nextTasks.length)} Tasks
                  </div>
                  <ul className="divide-y divide-border/70 text-xs">
                    {rc.nextTasks.slice(0, 5).map((t) => (
                      <li key={t.id} className="py-1.5 flex items-center justify-between gap-2">
                        <span className="truncate text-foreground">{t.title}</span>
                        <span className="shrink-0 font-mono tabular-nums text-[11px] text-muted-foreground">
                          {t.dueDate ?? `P${t.phase}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </Card>
      );
    }

    if (id === 'net_worth_trend') {
      const nw = summary?.netWorthTrend;
      return (
        <Card className="p-4 sm:p-5 h-full">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-border">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>Net Worth Trend</span>
            </div>
            <Link
              to="/personal/money/net-worth"
              className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
            >
              <span>Net Worth</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          </div>

          {nw?.locked ? (
            <div className="py-6 text-center space-y-2">
              <Lock className="h-5 w-5 mx-auto text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-medium text-foreground">Level 2 Locked</p>
              <p className="text-xs text-muted-foreground">
                {nw.snapshotCount} snapshot{nw.snapshotCount === 1 ? '' : 's'} stored. Unlock Level 2 in Net Worth to view figures.
              </p>
            </div>
          ) : !nw || nw.points.length === 0 ? (
            <div className="py-6 text-center space-y-2">
              <p className="text-sm font-medium text-foreground">No net worth snapshots yet</p>
              <p className="text-xs text-muted-foreground">
                Record your first snapshot in Net Worth to track monthly trajectory.
              </p>
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              <div className="flex items-baseline justify-between gap-2" data-sensitive-value="true">
                <div className="text-xl font-bold font-mono tabular-nums text-foreground">
                  {formatINR(nw.latestNetWorthInr ?? 0)}
                </div>
                {nw.deltaInr !== null && (
                  <div
                    className={cn(
                      'text-xs font-mono tabular-nums',
                      nw.deltaInr >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400',
                    )}
                  >
                    {nw.deltaInr >= 0 ? '+' : ''}
                    {formatINR(nw.deltaInr)} vs prior
                  </div>
                )}
              </div>
              <div className="h-36 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={nw.points} margin={{ top: 4, right: 6, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} tickFormatter={(v) => `${Math.round(Number(v) / 100000)}L`} />
                    <Tooltip formatter={(val) => formatINR(Number(val ?? 0))} />
                    <Area
                      type="monotone"
                      dataKey="netWorthInr"
                      stroke="#10b981"
                      fill="#10b981"
                      fillOpacity={0.18}
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </Card>
      );
    }

    if (id === 'month_spend') {
      const spend = summary?.monthSpend;
      return (
        <Card className="p-4 sm:p-5 h-full">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-border">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <IndianRupee className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>This Month&apos;s Spend</span>
            </div>
            <span className="text-xs text-muted-foreground">{spend?.monthLabel ?? ''}</span>
          </div>
          <div className="mt-3 space-y-3" data-sensitive-value="true">
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-xl font-bold font-mono tabular-nums text-foreground">
                {formatINR(spend?.totalInr ?? 0)}
              </div>
              {spend?.sensitiveLocked && (
                <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span>Sensitive items excluded</span>
                </span>
              )}
            </div>
            <ul className="divide-y divide-border/70 text-xs">
              {(spend?.breakdown ?? []).map((row) => (
                <li key={row.label} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="text-muted-foreground truncate">{row.label}</span>
                  <span className="font-mono tabular-nums font-medium text-foreground">
                    {row.locked ? 'Locked' : formatINR(row.amountInr)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      );
    }

    if (id === 'cloud_cost_budget') {
      const cc = summary?.cloudCostVsBudget;
      return (
        <Card className="p-4 sm:p-5 h-full">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-border">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Cloud className="h-4 w-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>Cloud Cost vs Budget</span>
            </div>
            <Link
              to="/professional/cloud-platform/iac-drift-cost"
              className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
            >
              <span>FinOps</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          </div>
          {!cc || cc.budgets.length === 0 ? (
            <div className="py-6 text-center">
              <p className="text-sm font-medium text-foreground">No FinOps budgets yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Add monthly cloud budgets in IaC Drift &amp; FinOps to track run-rate forecasts.
              </p>
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <div className="font-mono tabular-nums">
                  <span className="text-lg font-bold text-foreground">${cc.totalActualUsd.toLocaleString()}</span>
                  <span className="text-muted-foreground"> / ${cc.totalLimitUsd.toLocaleString()} limit</span>
                </div>
                <span className="font-mono tabular-nums text-muted-foreground">
                  EOM forecast: ${cc.totalForecastUsd.toLocaleString()}
                </span>
              </div>
              <div className="h-36 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={cc.budgets.slice(0, 5)} margin={{ top: 4, right: 6, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v) => `$${Number(v ?? 0).toLocaleString()}`} />
                    <Bar dataKey="actualUsd" name="Actual" fill="#0ea5e9" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="limitUsd" name="Limit" fill="#94a3b8" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </Card>
      );
    }

    // system_health
    const sh = summary?.systemHealth;
    return (
      <Card className="p-4 sm:p-5 h-full">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-border">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Activity className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>System Health</span>
          </div>
          <Link
            to="/admin/data"
            className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
          >
            <span>Data &amp; Quality</span>
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
          <div className="rounded-md border border-border/70 p-2.5">
            <div className="text-muted-foreground">Database</div>
            <div className="mt-1 flex items-center gap-1.5 font-mono tabular-nums font-semibold text-foreground">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>{sh?.dbOk ? `OK · ${sh.dbLatencyMs}ms` : 'Checking...'}</span>
            </div>
          </div>
          <div className="rounded-md border border-border/70 p-2.5">
            <div className="text-muted-foreground">Homelab Nodes</div>
            <div className="mt-1 font-mono tabular-nums font-semibold text-foreground">
              {sh ? `${sh.homelabOnline} / ${sh.homelabTotal} online` : '—'}
            </div>
          </div>
          <div className="rounded-md border border-border/70 p-2.5">
            <div className="text-muted-foreground">DR Drills Overdue</div>
            <div className="mt-1 flex items-center gap-1.5 font-mono tabular-nums font-semibold text-foreground">
              {sh && sh.drOverdue > 0 && (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              )}
              <span>{sh ? sh.drOverdue : '—'}</span>
            </div>
          </div>
          <div className="rounded-md border border-border/70 p-2.5">
            <div className="text-muted-foreground">Outbox Failures</div>
            <div className="mt-1 font-mono tabular-nums font-semibold text-foreground">
              {sh ? sh.outboxFailed : '—'}
            </div>
          </div>
        </div>
      </Card>
    );
  };

  const visibleWidgets = layout.filter((w) => w.visible);

  return (
    <section aria-label="Configurable dashboard widgets" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-muted-foreground">
          <span>Home widgets</span>
          <span aria-hidden="true"> · </span>
          <span className="capitalize">{deviceClass} layout</span>
          <span aria-hidden="true"> · </span>
          <span className="font-mono tabular-nums">
            {visibleWidgets.length}/{layout.length} visible
          </span>
          {saving && <span> · Saving...</span>}
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setCustomizeOpen((prev) => !prev)}
            aria-expanded={customizeOpen}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{customizeOpen ? 'Done customizing' : 'Customize widgets'}</span>
          </Button>
        </div>
      </div>

      {customizeOpen && (
        <Card className="p-4 space-y-3 border-primary/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Configure Home Widgets (Saved per Device Class)
              </h3>
              <p className="text-xs text-muted-foreground">
                Drag rows or use arrows to reorder, and hide any widget. Desktop and Mobile layouts save independently on the server.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="inline-flex items-center gap-1 rounded-md bg-muted p-1">
                <button
                  type="button"
                  onClick={() => setDeviceClass('desktop')}
                  className={cn(
                    'inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors',
                    deviceClass === 'desktop'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Desktop</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDeviceClass('mobile')}
                  className={cn(
                    'inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors',
                    deviceClass === 'mobile'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Mobile</span>
                </button>
              </div>
              <Button type="button" size="sm" variant="ghost" onClick={handleReset}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset</span>
              </Button>
            </div>
          </div>

          <ul className="divide-y divide-border/70">
            {layout.map((widget, idx) => {
              const def = defById.get(widget.id);
              if (!def) return null;
              return (
                <li
                  key={widget.id}
                  draggable
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverIdx(idx);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIdx !== null && dragIdx !== idx) {
                      handleReorder(dragIdx, idx);
                    }
                    setDragIdx(null);
                    setDragOverIdx(null);
                  }}
                  onDragEnd={() => {
                    setDragIdx(null);
                    setDragOverIdx(null);
                  }}
                  className={cn(
                    'py-2 flex items-center justify-between gap-3 text-xs rounded px-1',
                    dragOverIdx === idx && dragIdx !== idx && 'bg-primary/10',
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <GripVertical className="h-4 w-4 text-muted-foreground cursor-grab shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="font-medium text-foreground">{def.title}</div>
                      <div className="text-muted-foreground truncate">{def.description}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={idx === 0}
                      onClick={() => handleReorder(idx, idx - 1)}
                      aria-label={`Move ${def.title} up`}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={idx === layout.length - 1}
                      onClick={() => handleReorder(idx, idx + 1)}
                      aria-label={`Move ${def.title} down`}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleToggleVisible(widget.id)}
                      aria-label={widget.visible ? `Hide ${def.title}` : `Show ${def.title}`}
                    >
                      {widget.visible ? (
                        <>
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Shown</span>
                        </>
                      ) : (
                        <>
                          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Hidden</span>
                        </>
                      )}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {/* Draggable Live Widget Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {visibleWidgets.map((w) => {
          const globalIndex = layout.findIndex((x) => x.id === w.id);
          const spanClass =
            deviceClass === 'mobile' || w.span === 'full' ? 'lg:col-span-12' : 'lg:col-span-6';
          return (
            <div
              key={w.id}
              draggable={customizeOpen}
              onDragStart={() => customizeOpen && setDragIdx(globalIndex)}
              onDragOver={(e) => {
                if (!customizeOpen) return;
                e.preventDefault();
                setDragOverIdx(globalIndex);
              }}
              onDrop={(e) => {
                if (!customizeOpen) return;
                e.preventDefault();
                if (dragIdx !== null && dragIdx !== globalIndex) {
                  handleReorder(dragIdx, globalIndex);
                }
                setDragIdx(null);
                setDragOverIdx(null);
              }}
              onDragEnd={() => {
                setDragIdx(null);
                setDragOverIdx(null);
              }}
              className={cn(
                spanClass,
                customizeOpen && 'ring-1 ring-dashed ring-primary/40 rounded-lg cursor-grab',
                dragOverIdx === globalIndex && dragIdx !== globalIndex && 'ring-2 ring-primary',
              )}
            >
              {renderBuiltInWidget(w.id)}
            </div>
          );
        })}
      </div>
    </section>
  );
};
