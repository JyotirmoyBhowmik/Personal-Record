export type DashboardDeviceClass = 'desktop' | 'mobile';

export type DashboardWidgetId =
  | 'needs_attention'
  | 'next_7_days'
  | 'relocation_countdown'
  | 'pinned'
  | 'recent'
  | 'net_worth_trend'
  | 'month_spend'
  | 'cloud_cost_budget'
  | 'system_health';

export interface DashboardWidgetConfig {
  id: DashboardWidgetId;
  visible: boolean;
  span?: 'half' | 'full';
}

export interface DashboardWidgetDefinition {
  id: DashboardWidgetId;
  title: string;
  description: string;
  defaultSpan: 'half' | 'full';
  sensitive?: boolean;
}

export const DASHBOARD_WIDGET_DEFINITIONS: DashboardWidgetDefinition[] = [
  {
    id: 'needs_attention',
    title: 'Needs Attention',
    description: 'Overdue reminders, low stock, unpaid invoices, and backup alerts.',
    defaultSpan: 'half',
  },
  {
    id: 'next_7_days',
    title: 'Next 7 Days',
    description: 'Upcoming bills, appointments, renewals, and scheduled drills.',
    defaultSpan: 'half',
  },
  {
    id: 'relocation_countdown',
    title: 'Relocation Countdown',
    description: 'Days to last working day, move day, joining day, next 5 tasks, and cost vs budget (Level 2).',
    defaultSpan: 'half',
    sensitive: true,
  },
  {
    id: 'pinned',
    title: 'Pinned',
    description: 'Quick-launch strip of your pinned modules with live summaries.',
    defaultSpan: 'full',
  },
  {
    id: 'net_worth_trend',
    title: 'Net Worth Trend',
    description: 'Snapshot history of assets, liabilities, and net worth (Level 2).',
    defaultSpan: 'half',
    sensitive: true,
  },
  {
    id: 'month_spend',
    title: "This Month's Spend",
    description: 'Recurring subscriptions, utilities, splits, and business expenses.',
    defaultSpan: 'half',
  },
  {
    id: 'cloud_cost_budget',
    title: 'Cloud Cost vs Budget',
    description: 'Actual & projected cloud spend compared to FinOps monthly limits.',
    defaultSpan: 'half',
  },
  {
    id: 'system_health',
    title: 'System Health',
    description: 'Postgres status, homelab nodes, DR readiness, outbox, and data hygiene.',
    defaultSpan: 'half',
  },
  {
    id: 'recent',
    title: 'Recent',
    description: 'Most recently viewed or edited records across modules.',
    defaultSpan: 'full',
  },
];

export const VALID_WIDGET_IDS = new Set<DashboardWidgetId>(
  DASHBOARD_WIDGET_DEFINITIONS.map((d) => d.id),
);

export const DEFAULT_DESKTOP_WIDGETS: DashboardWidgetConfig[] = [
  { id: 'needs_attention', visible: true, span: 'half' },
  { id: 'next_7_days', visible: true, span: 'half' },
  { id: 'relocation_countdown', visible: true, span: 'half' },
  { id: 'net_worth_trend', visible: true, span: 'half' },
  { id: 'pinned', visible: true, span: 'full' },
  { id: 'month_spend', visible: true, span: 'half' },
  { id: 'cloud_cost_budget', visible: true, span: 'half' },
  { id: 'system_health', visible: true, span: 'half' },
  { id: 'recent', visible: true, span: 'full' },
];

export const DEFAULT_MOBILE_WIDGETS: DashboardWidgetConfig[] = [
  { id: 'needs_attention', visible: true, span: 'full' },
  { id: 'next_7_days', visible: true, span: 'full' },
  { id: 'relocation_countdown', visible: true, span: 'full' },
  { id: 'pinned', visible: true, span: 'full' },
  { id: 'month_spend', visible: true, span: 'full' },
  { id: 'net_worth_trend', visible: true, span: 'full' },
  { id: 'cloud_cost_budget', visible: true, span: 'full' },
  { id: 'system_health', visible: true, span: 'full' },
  { id: 'recent', visible: true, span: 'full' },
];

export function getDefaultWidgetsForDevice(
  deviceClass: DashboardDeviceClass,
): DashboardWidgetConfig[] {
  const base = deviceClass === 'mobile' ? DEFAULT_MOBILE_WIDGETS : DEFAULT_DESKTOP_WIDGETS;
  return base.map((w) => ({ ...w }));
}

export function normalizeWidgetLayout(
  input: unknown,
  deviceClass: DashboardDeviceClass,
): DashboardWidgetConfig[] {
  const defaults = getDefaultWidgetsForDevice(deviceClass);
  const defaultById = new Map(defaults.map((w) => [w.id, w]));
  const result: DashboardWidgetConfig[] = [];
  const seen = new Set<DashboardWidgetId>();

  if (Array.isArray(input)) {
    for (const raw of input) {
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      const id = String(obj.id ?? '') as DashboardWidgetId;
      if (!VALID_WIDGET_IDS.has(id) || seen.has(id)) continue;
      seen.add(id);
      const def = defaultById.get(id)!;
      result.push({
        id,
        visible: typeof obj.visible === 'boolean' ? obj.visible : def.visible,
        span: obj.span === 'half' || obj.span === 'full' ? obj.span : def.span,
      });
    }
  }

  for (const def of defaults) {
    if (!seen.has(def.id)) {
      result.push({ ...def });
    }
  }

  return result;
}

export function reorderWidgetList(
  widgets: DashboardWidgetConfig[],
  fromIndex: number,
  toIndex: number,
): DashboardWidgetConfig[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= widgets.length ||
    toIndex >= widgets.length ||
    fromIndex === toIndex
  ) {
    return widgets;
  }
  const next = [...widgets];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function toggleWidgetVisibility(
  widgets: DashboardWidgetConfig[],
  id: DashboardWidgetId,
): DashboardWidgetConfig[] {
  return widgets.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w));
}

export interface DashboardWidgetsSummary {
  generatedAt: string;
  level2Unlocked: boolean;
  next7Days: {
    total: number;
    items: Array<{
      id: string;
      title: string;
      sourceModule: string;
      date: string;
      kind: string;
      severity: string;
      amountOptional?: number;
      deepLink: string;
      locked: boolean;
    }>;
  };
  netWorthTrend: {
    locked: boolean;
    snapshotCount: number;
    latestNetWorthInr: number | null;
    deltaInr: number | null;
    points: Array<{
      date: string;
      netWorthInr: number;
      assetsInr: number;
      liabilitiesInr: number;
    }>;
  };
  monthSpend: {
    monthLabel: string;
    totalInr: number;
    sensitiveLocked: boolean;
    breakdown: Array<{ label: string; amountInr: number; locked?: boolean }>;
  };
  cloudCostVsBudget: {
    totalActualUsd: number;
    totalForecastUsd: number;
    totalLimitUsd: number;
    overBudgetCount: number;
    budgets: Array<{
      id: string;
      name: string;
      provider: string;
      actualUsd: number;
      forecastUsd: number;
      limitUsd: number;
      status: string;
    }>;
  };
  systemHealth: {
    dbOk: boolean;
    dbLatencyMs: number;
    homelabTotal: number;
    homelabOnline: number;
    drOverdue: number;
    outboxFailed: number;
    lastBackupAt: string | null;
  };
  relocationCountdown: {
    locked: boolean;
    hasActivePlan: boolean;
    planId: string | null;
    planTitle: string | null;
    routeLabel: string | null;
    daysToLastWorkingDay: number | null;
    lastWorkingDay: string | null;
    daysToMoveDay: number | null;
    moveDay: string | null;
    daysToJoiningDay: number | null;
    joiningDay: string | null;
    nextTasks: Array<{
      id: string;
      title: string;
      phase: number;
      dueDate: string | null;
      status: string;
      riskLevel: string;
    }>;
    budgetTotal: number;
    totalEstimate: number;
    totalActual: number;
    overBudget: boolean;
  };
}
