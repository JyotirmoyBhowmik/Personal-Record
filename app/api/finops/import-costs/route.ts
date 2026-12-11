import { NextRequest, NextResponse } from 'next/server';
import { requireApiAccess } from '@/src/lib/api-guard';
import { executeSql } from '@/src/db/index';
import { ensureDatabaseMigrated } from '@/src/db/migrate';
import { buildApiError, FinopsCostImportSchema } from '@/src/db/validation';
import {
  computeFinopsRunRateForecast,
  parseFinopsCostExport,
} from '@/src/lib/engines/professionalModulesEngine';
import { writeDatabaseAuditLog } from '@/src/lib/auth-server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST /api/finops/import-costs
 * Parses an uploaded cloud cost export (CSV or JSON), updates actual spend,
 * computes a simple run-rate end-of-month forecast, updates budget status,
 * and records an import snapshot on `finops_budgets`.
 */
export async function POST(req: NextRequest) {
  const guard = await requireApiAccess(req, {
    level: 1,
    requireCsrf: true,
    routeKey: 'finops:import-costs',
    maxPerMinute: 40,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const raw = await req.json();
    const parsed = FinopsCostImportSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        buildApiError(
          'VALIDATION_ERROR',
          'Invalid cost export import payload.',
          parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        ),
        { status: 400 },
      );
    }

    const { budgetId, format, rawContent, dayOfMonth, daysInMonth } = parsed.data;

    const existing = await executeSql<{
      id: string;
      budget_name: string;
      monthly_limit_usd: string;
      alert_threshold_pct: number;
      period_month: string;
      cost_exports: unknown[];
    }>(
      `select id::text, budget_name, monthly_limit_usd::text, alert_threshold_pct, period_month, cost_exports
       from finops_budgets
       where id = $1::uuid and archived_at is null`,
      [budgetId],
    );
    const budget = existing.rows[0];
    if (!budget) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'FinOps budget not found.'), { status: 404 });
    }

    let importSummary;
    try {
      importSummary = parseFinopsCostExport(format, rawContent);
    } catch {
      return NextResponse.json(
        buildApiError('PARSE_ERROR', 'Unable to parse cost export. Check CSV columns or JSON syntax.'),
        { status: 400 },
      );
    }

    if (importSummary.rowCount === 0) {
      return NextResponse.json(
        buildApiError(
          'EMPTY_IMPORT',
          'No valid cost rows found. Include an amount/cost column (e.g. cost, amount, unblended_cost).',
        ),
        { status: 400 },
      );
    }

    const now = new Date();
    const effectiveDay = dayOfMonth ?? now.getUTCDate();
    const effectiveDaysInMonth =
      daysInMonth ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();

    const forecast = computeFinopsRunRateForecast({
      actualSpendUsd: importSummary.totalUsd,
      monthlyLimitUsd: Number(budget.monthly_limit_usd || 0),
      alertThresholdPct: Number(budget.alert_threshold_pct || 80),
      dayOfMonth: effectiveDay,
      daysInMonth: effectiveDaysInMonth,
    });

    const historyEntry = {
      importedAt: now.toISOString(),
      format,
      rowCount: importSummary.rowCount,
      totalUsd: importSummary.totalUsd,
      forecastUsd: forecast.forecastSpendUsd,
      topServices: importSummary.byService.slice(0, 8),
    };
    const nextHistory = [
      historyEntry,
      ...(Array.isArray(budget.cost_exports) ? budget.cost_exports : []),
    ].slice(0, 12);

    await executeSql(
      `update finops_budgets
       set current_spend_usd = $2,
           actual_spend_usd = $2,
           forecast_spend_usd = $3,
           status = $4,
           last_import_at = now(),
           cost_exports = $5::jsonb,
           updated_at = now()
       where id = $1::uuid`,
      [budgetId, forecast.actualSpendUsd, forecast.forecastSpendUsd, forecast.status, JSON.stringify(nextHistory)],
    );

    await writeDatabaseAuditLog({
      actor: 'owner',
      action: 'finops.import_costs',
      target: budgetId,
      ip: guard.ip,
      meta: {
        budgetId,
        rowCount: importSummary.rowCount,
        actualSpendUsd: forecast.actualSpendUsd,
        forecastSpendUsd: forecast.forecastSpendUsd,
        status: forecast.status,
      },
    });

    return NextResponse.json({
      ok: true,
      importSummary: {
        rowCount: importSummary.rowCount,
        totalUsd: importSummary.totalUsd,
        byService: importSummary.byService.slice(0, 10),
      },
      forecast,
    });
  } catch (err) {
    console.error('[api/finops/import-costs] POST error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to import FinOps cost export.'),
      { status: 500 },
    );
  }
}
