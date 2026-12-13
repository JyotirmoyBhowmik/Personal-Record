import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import {
  aggregateReminders,
  ensureBuiltinReminderSourcesRegistered,
} from './reminder-sources';

import {
  normalizeWidgetLayout,
  type DashboardDeviceClass,
  type DashboardWidgetConfig,
  type DashboardWidgetsSummary,
} from './dashboard-widgets-shared';

export * from './dashboard-widgets-shared';

export async function getDashboardWidgetLayoutServer(
  deviceClass: DashboardDeviceClass,
): Promise<{ deviceClass: DashboardDeviceClass; widgets: DashboardWidgetConfig[]; updatedAt: string }> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{ widgets: unknown; updated_at: string }>(
    `select widgets, updated_at::text from dashboard_widget_layouts where device_class = $1`,
    [deviceClass],
  );
  const row = res.rows[0];
  return {
    deviceClass,
    widgets: normalizeWidgetLayout(row?.widgets, deviceClass),
    updatedAt: row?.updated_at ?? new Date().toISOString(),
  };
}

export async function saveDashboardWidgetLayoutServer(
  deviceClass: DashboardDeviceClass,
  widgets: unknown,
): Promise<{ deviceClass: DashboardDeviceClass; widgets: DashboardWidgetConfig[]; updatedAt: string }> {
  await ensureDatabaseMigrated();
  const normalized = normalizeWidgetLayout(widgets, deviceClass);
  const res = await executeSql<{ updated_at: string }>(
    `insert into dashboard_widget_layouts (device_class, widgets, updated_at)
     values ($1, $2::jsonb, now())
     on conflict (device_class)
     do update set widgets = excluded.widgets, updated_at = now()
     returning updated_at::text`,
    [deviceClass, JSON.stringify(normalized)],
  );
  return {
    deviceClass,
    widgets: normalized,
    updatedAt: res.rows[0]?.updated_at ?? new Date().toISOString(),
  };
}



function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export async function buildDashboardWidgetsSummary(opts: {
  level2Unlocked: boolean;
  now?: Date;
}): Promise<DashboardWidgetsSummary> {
  await ensureDatabaseMigrated();
  const now = opts.now ?? new Date();
  const startDate = toIsoDate(now);
  const endDate = toIsoDate(new Date(now.getTime() + 7 * 86_400_000));
  const monthPrefix = startDate.slice(0, 7);
  const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(
    now,
  );

  ensureBuiltinReminderSourcesRegistered();
  const dbStart = Date.now();
  const [
    next7Res,
    nwRes,
    subsRes,
    utilRes,
    splitsRes,
    bizExpRes,
    finopsRes,
    homelabRes,
    drRes,
    outboxRes,
    backupRes,
    relocPlanRes,
  ] = await Promise.all([
    aggregateReminders({
      from: startDate,
      to: endDate,
      level2Unlocked: opts.level2Unlocked,
      page: 1,
      pageSize: 12,
    }).catch(() => ({ total: 0, items: [] })),
    executeSql<{
      snapshot_date: string;
      total_assets: string;
      total_liabilities: string;
      net_worth: string;
    }>(
      `select snapshot_date::text, total_assets::text, total_liabilities::text, net_worth::text
       from net_worth_snapshots
       where archived_at is null
       order by snapshot_date desc
       limit 6`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ amount: string; billing_cycle: string }>(
      `select amount::text, billing_cycle from subscriptions where archived_at is null and status = 'active'`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ total: string }>(
      `select coalesce(sum(bill_amount), 0)::text as total
       from utility_meter_readings
       where archived_at is null and to_char(reading_date, 'YYYY-MM') = $1`,
      [monthPrefix],
    ).catch(() => ({ rows: [{ total: '0' }] })),
    executeSql<{ total: string }>(
      `select coalesce(sum(amount), 0)::text as total
       from expense_entries
       where archived_at is null and to_char(expense_date, 'YYYY-MM') = $1`,
      [monthPrefix],
    ).catch(() => ({ rows: [{ total: '0' }] })),
    opts.level2Unlocked
      ? executeSql<{ total: string }>(
          `select coalesce(sum(amount_inr + coalesce(gst_amount_inr, 0)), 0)::text as total
           from business_expenses
           where archived_at is null and to_char(expense_date, 'YYYY-MM') = $1`,
          [monthPrefix],
        ).catch(() => ({ rows: [{ total: '0' }] }))
      : Promise.resolve({ rows: [{ total: '0' }] }),
    executeSql<{
      id: string;
      budget_name: string;
      provider: string;
      monthly_limit_usd: string;
      actual_spend_usd: string;
      current_spend_usd: string;
      forecast_spend_usd: string;
      status: string;
    }>(
      `select id::text, budget_name, provider, monthly_limit_usd::text,
              coalesce(actual_spend_usd, current_spend_usd, 0)::text as actual_spend_usd,
              coalesce(current_spend_usd, 0)::text as current_spend_usd,
              coalesce(forecast_spend_usd, 0)::text as forecast_spend_usd,
              status
       from finops_budgets
       where archived_at is null
       order by monthly_limit_usd desc
       limit 8`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ total: string; online: string }>(
      `select count(*)::text as total,
              count(*) filter (where status in ('online', 'healthy', 'up'))::text as online
       from homelab_nodes
       where archived_at is null`,
    ).catch(() => ({ rows: [{ total: '0', online: '0' }] })),
    executeSql<{ overdue: string }>(
      `select count(*)::text as overdue
       from dr_services
       where archived_at is null
         and (status in ('failed', 'breach', 'overdue') or (next_drill_date is not null and next_drill_date < current_date))`,
    ).catch(() => ({ rows: [{ overdue: '0' }] })),
    executeSql<{ failed: string }>(
      `select count(*)::text as failed from notifications_outbox where status = 'failed'`,
    ).catch(() => ({ rows: [{ failed: '0' }] })),
    executeSql<{ value: string }>(
      `select value from app_settings where key = 'last_backup_at' limit 1`,
    ).catch(() => ({ rows: [] })),
    executeSql<{
      id: string;
      title: string;
      origin_city: string;
      dest_city: string;
      last_working_day: string | null;
      move_out_date: string | null;
      move_in_date: string | null;
      joining_date: string | null;
      budget_total: string;
    }>(
      `select id::text, title, origin_city, dest_city,
              last_working_day::text, move_out_date::text, move_in_date::text,
              joining_date::text, budget_total::text
       from relocation_plans
       where archived_at is null and status in ('planning', 'in_progress')
       order by updated_at desc
       limit 1`,
    ).catch(() => ({ rows: [] })),
  ]);
  const dbLatencyMs = Math.max(1, Date.now() - dbStart);

  // Relocation countdown (Level 2 protected — never leak plan details when locked)
  const activeRelocPlan = relocPlanRes.rows[0] ?? null;
  let relocationCountdown: DashboardWidgetsSummary['relocationCountdown'] = {
    locked: !opts.level2Unlocked,
    hasActivePlan: Boolean(activeRelocPlan),
    planId: null,
    planTitle: null,
    routeLabel: null,
    daysToLastWorkingDay: null,
    lastWorkingDay: null,
    daysToMoveDay: null,
    moveDay: null,
    daysToJoiningDay: null,
    joiningDay: null,
    nextTasks: [],
    budgetTotal: 0,
    totalEstimate: 0,
    totalActual: 0,
    overBudget: false,
  };

  if (opts.level2Unlocked && activeRelocPlan) {
    const [nextTasksRes, costAggRes] = await Promise.all([
      executeSql<{
        id: string;
        title: string;
        phase: number;
        due_date: string | null;
        status: string;
        risk_level: string;
      }>(
        `select id::text, title, phase, due_date::text, status, risk_level
         from relocation_tasks
         where plan_id = $1::uuid and archived_at is null
           and status in ('todo', 'doing', 'blocked')
         order by due_date asc nulls last, phase asc, sort_order asc
         limit 5`,
        [activeRelocPlan.id],
      ).catch(() => ({ rows: [] })),
      executeSql<{ est: string; act: string }>(
        `select coalesce(sum(estimate), 0)::text as est,
                coalesce(sum(actual), 0)::text as act
         from relocation_costs
         where plan_id = $1::uuid and archived_at is null`,
        [activeRelocPlan.id],
      ).catch(() => ({ rows: [{ est: '0', act: '0' }] })),
    ]);

    const diffDays = (iso: string | null): number | null => {
      if (!iso) return null;
      const target = new Date(`${iso.slice(0, 10)}T00:00:00Z`).getTime();
      const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
      if (Number.isNaN(target)) return null;
      return Math.round((target - base) / 86_400_000);
    };

    const moveDay = activeRelocPlan.move_out_date ?? activeRelocPlan.move_in_date ?? null;
    const budgetTotal = Math.round(Number(activeRelocPlan.budget_total || 0));
    const totalEstimate = Math.round(Number(costAggRes.rows[0]?.est || 0));
    const totalActual = Math.round(Number(costAggRes.rows[0]?.act || 0));

    relocationCountdown = {
      locked: false,
      hasActivePlan: true,
      planId: activeRelocPlan.id,
      planTitle: activeRelocPlan.title,
      routeLabel:
        activeRelocPlan.origin_city && activeRelocPlan.dest_city
          ? `${activeRelocPlan.origin_city} → ${activeRelocPlan.dest_city}`
          : null,
      daysToLastWorkingDay: diffDays(activeRelocPlan.last_working_day),
      lastWorkingDay: activeRelocPlan.last_working_day ? activeRelocPlan.last_working_day.slice(0, 10) : null,
      daysToMoveDay: diffDays(moveDay),
      moveDay: moveDay ? moveDay.slice(0, 10) : null,
      daysToJoiningDay: diffDays(activeRelocPlan.joining_date),
      joiningDay: activeRelocPlan.joining_date ? activeRelocPlan.joining_date.slice(0, 10) : null,
      nextTasks: nextTasksRes.rows.map((t) => ({
        id: t.id,
        title: t.title,
        phase: t.phase,
        dueDate: t.due_date ? t.due_date.slice(0, 10) : null,
        status: t.status,
        riskLevel: t.risk_level,
      })),
      budgetTotal,
      totalEstimate,
      totalActual,
      overBudget: budgetTotal > 0 && totalActual > budgetTotal,
    };
  }

  // Subscriptions monthly equivalent
  let subsMonthlyInr = 0;
  for (const s of subsRes.rows) {
    const amt = Number(s.amount || 0);
    const cycle = String(s.billing_cycle || 'monthly').toLowerCase();
    if (cycle === 'yearly' || cycle === 'annual') subsMonthlyInr += amt / 12;
    else if (cycle === 'quarterly') subsMonthlyInr += amt / 3;
    else if (cycle === 'weekly') subsMonthlyInr += amt * 4.33;
    else subsMonthlyInr += amt;
  }
  subsMonthlyInr = Math.round(subsMonthlyInr);
  const utilitiesInr = Math.round(Number(utilRes.rows[0]?.total || 0));
  const splitsInr = Math.round(Number(splitsRes.rows[0]?.total || 0));
  const bizExpInr = opts.level2Unlocked ? Math.round(Number(bizExpRes.rows[0]?.total || 0)) : 0;

  const breakdown: DashboardWidgetsSummary['monthSpend']['breakdown'] = [
    { label: 'Subscriptions (monthly eq.)', amountInr: subsMonthlyInr },
    { label: 'Utilities', amountInr: utilitiesInr },
    { label: 'Shared Splits', amountInr: splitsInr },
    opts.level2Unlocked
      ? { label: 'Business Expenses', amountInr: bizExpInr }
      : { label: 'Business Expenses (Level 2 locked)', amountInr: 0, locked: true },
  ];

  // Net worth points (never expose values when Level 2 is locked)
  const orderedNw = [...nwRes.rows].reverse();
  const nwPoints = opts.level2Unlocked
    ? orderedNw.map((r) => ({
        date: String(r.snapshot_date).slice(0, 10),
        netWorthInr: Math.round(Number(r.net_worth || 0)),
        assetsInr: Math.round(Number(r.total_assets || 0)),
        liabilitiesInr: Math.round(Number(r.total_liabilities || 0)),
      }))
    : [];
  const latestNw = nwPoints.length > 0 ? nwPoints[nwPoints.length - 1].netWorthInr : null;
  const prevNw = nwPoints.length > 1 ? nwPoints[nwPoints.length - 2].netWorthInr : null;

  // FinOps budgets
  const budgets = finopsRes.rows.map((b) => {
    const actualUsd = Number(b.actual_spend_usd || b.current_spend_usd || 0);
    const forecastUsd = Number(b.forecast_spend_usd || actualUsd);
    const limitUsd = Number(b.monthly_limit_usd || 0);
    return {
      id: b.id,
      name: b.budget_name,
      provider: b.provider,
      actualUsd: Math.round(actualUsd * 100) / 100,
      forecastUsd: Math.round(forecastUsd * 100) / 100,
      limitUsd: Math.round(limitUsd * 100) / 100,
      status: b.status,
    };
  });

  return {
    generatedAt: now.toISOString(),
    level2Unlocked: opts.level2Unlocked,
    next7Days: {
      total: next7Res.total,
      items: next7Res.items.slice(0, 8).map((i) => ({
        id: `${i.sourceModule}:${i.recordId}:${i.date}`,
        title: i.title,
        sourceModule: i.sourceModule,
        date: i.date,
        kind: i.kind,
        severity: i.severity,
        amountOptional: i.locked ? undefined : i.amountOptional,
        deepLink: i.deepLink,
        locked: Boolean(i.locked),
      })),
    },
    netWorthTrend: {
      locked: !opts.level2Unlocked,
      snapshotCount: nwRes.rows.length,
      latestNetWorthInr: latestNw,
      deltaInr: latestNw !== null && prevNw !== null ? latestNw - prevNw : null,
      points: nwPoints,
    },
    monthSpend: {
      monthLabel,
      totalInr: subsMonthlyInr + utilitiesInr + splitsInr + bizExpInr,
      sensitiveLocked: !opts.level2Unlocked,
      breakdown,
    },
    cloudCostVsBudget: {
      totalActualUsd: Math.round(budgets.reduce((s, b) => s + b.actualUsd, 0) * 100) / 100,
      totalForecastUsd: Math.round(budgets.reduce((s, b) => s + b.forecastUsd, 0) * 100) / 100,
      totalLimitUsd: Math.round(budgets.reduce((s, b) => s + b.limitUsd, 0) * 100) / 100,
      overBudgetCount: budgets.filter((b) => b.status === 'exceeded' || b.actualUsd > b.limitUsd).length,
      budgets,
    },
    systemHealth: {
      dbOk: true,
      dbLatencyMs,
      homelabTotal: Number(homelabRes.rows[0]?.total || 0),
      homelabOnline: Number(homelabRes.rows[0]?.online || 0),
      drOverdue: Number(drRes.rows[0]?.overdue || 0),
      outboxFailed: Number(outboxRes.rows[0]?.failed || 0),
      lastBackupAt: backupRes.rows[0]?.value ?? null,
    },
    relocationCountdown,
  };
}
