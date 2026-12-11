import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, beforeAll } from 'vitest';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { executeSql } from '../src/db/index';
import {
  buildDashboardWidgetsSummary,
  DASHBOARD_WIDGET_DEFINITIONS,
  getDashboardWidgetLayoutServer,
  normalizeWidgetLayout,
  reorderWidgetList,
  saveDashboardWidgetLayoutServer,
  toggleWidgetVisibility,
} from '../src/lib/dashboard-widgets';

describe('Enhancement 1 — Configurable Dashboard Widgets', () => {
  beforeAll(async () => {
    await ensureDatabaseMigrated();
  });

  it('ships idempotent migration 0042_dashboard_widgets.sql with ROLLBACK block', async () => {
    const sqlPath = path.join(process.cwd(), 'db', 'migrations', '0042_dashboard_widgets.sql');
    const sql = await fs.readFile(sqlPath, 'utf8');
    expect(sql).toContain('create table if not exists dashboard_widget_layouts');
    expect(sql).toContain('-- ROLLBACK');

    // Re-run migration SQL statements idempotently
    for (const stmt of sql
      .split(/;\s*\n/)
      .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
      .filter(Boolean)) {
      await executeSql(stmt);
    }
    const res = await executeSql<{ device_class: string }>(
      `select device_class from dashboard_widget_layouts order by device_class`,
    );
    expect(res.rows.map((r) => r.device_class)).toEqual(['desktop', 'mobile']);
  });

  it('defines all 8 required widgets and supports pure reorder/hide/normalize', () => {
    const ids = DASHBOARD_WIDGET_DEFINITIONS.map((d) => d.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'needs_attention',
        'next_7_days',
        'pinned',
        'recent',
        'net_worth_trend',
        'month_spend',
        'cloud_cost_budget',
        'system_health',
      ]),
    );

    const normalized = normalizeWidgetLayout(
      [{ id: 'system_health', visible: true }, { id: 'invalid_id', visible: true }],
      'desktop',
    );
    expect(normalized[0].id).toBe('system_health');
    expect(normalized).toHaveLength(8);

    const reordered = reorderWidgetList(normalized, 0, 2);
    expect(reordered[2].id).toBe('system_health');

    const hidden = toggleWidgetVisibility(reordered, 'system_health');
    expect(hidden.find((w) => w.id === 'system_health')?.visible).toBe(false);
  });

  it('persists desktop and mobile layouts independently in Postgres', async () => {
    const desktopCustom = [
      { id: 'cloud_cost_budget', visible: true, span: 'half' },
      { id: 'system_health', visible: false, span: 'half' },
    ];
    const mobileCustom = [
      { id: 'next_7_days', visible: true, span: 'full' },
      { id: 'recent', visible: false, span: 'full' },
    ];

    await saveDashboardWidgetLayoutServer('desktop', desktopCustom);
    await saveDashboardWidgetLayoutServer('mobile', mobileCustom);

    const desktopLoaded = await getDashboardWidgetLayoutServer('desktop');
    const mobileLoaded = await getDashboardWidgetLayoutServer('mobile');

    expect(desktopLoaded.widgets[0].id).toBe('cloud_cost_budget');
    expect(desktopLoaded.widgets.find((w) => w.id === 'system_health')?.visible).toBe(false);
    expect(mobileLoaded.widgets[0].id).toBe('next_7_days');
    expect(mobileLoaded.widgets.find((w) => w.id === 'recent')?.visible).toBe(false);
    expect(mobileLoaded.widgets.find((w) => w.id === 'system_health')?.visible).toBe(true);
  });

  it('computes live summary and hides Net Worth / Business Expense figures when Level 2 is locked', async () => {
    await executeSql(
      `insert into net_worth_snapshots (snapshot_date, total_assets, total_liabilities, net_worth)
       values ('2026-11-01', 5000000, 1000000, 4000000), ('2026-12-01', 5500000, 900000, 4600000)`,
    );
    await executeSql(
      `insert into finops_budgets (budget_name, provider, monthly_limit_usd, current_spend_usd, actual_spend_usd, forecast_spend_usd)
       values ('Prod AWS', 'aws', 1000, 750, 750, 980)`,
    );

    const lockedSummary = await buildDashboardWidgetsSummary({ level2Unlocked: false });
    expect(lockedSummary.netWorthTrend.locked).toBe(true);
    expect(lockedSummary.netWorthTrend.points).toHaveLength(0);
    expect(lockedSummary.netWorthTrend.latestNetWorthInr).toBeNull();
    expect(lockedSummary.monthSpend.sensitiveLocked).toBe(true);
    expect(lockedSummary.cloudCostVsBudget.totalActualUsd).toBeGreaterThanOrEqual(750);
    expect(lockedSummary.systemHealth.dbOk).toBe(true);

    const unlockedSummary = await buildDashboardWidgetsSummary({ level2Unlocked: true });
    expect(unlockedSummary.netWorthTrend.locked).toBe(false);
    expect(unlockedSummary.netWorthTrend.points.length).toBeGreaterThanOrEqual(2);
    expect(unlockedSummary.netWorthTrend.latestNetWorthInr).toBe(4600000);
    expect(unlockedSummary.netWorthTrend.deltaInr).toBe(600000);
  });
});
