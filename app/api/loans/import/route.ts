import { NextResponse, type NextRequest } from 'next/server';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { LoanImportRequestSchema, buildApiError } from '../../../../src/db/validation';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import { parseLoanImportData } from '../../../../src/lib/engines/personalModulesEngine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/loans/import
 * Level 2 + CSRF protected preview & commit importer for LoanJB and Udhaar JSON/CSV exports.
 */
export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'loans-lending',
    requireCsrf: true,
    routeKey: 'loans-import',
    maxPerMinute: 20,
  });
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      buildApiError('INVALID_JSON', 'Request body must be valid JSON.'),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const parsed = LoanImportRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      buildApiError(
        'VALIDATION_ERROR',
        'Invalid import payload.',
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      ),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await ensureDatabaseMigrated();
  const preview = parseLoanImportData({
    sourceApp: parsed.data.sourceApp,
    format: parsed.data.format,
    rawContent: parsed.data.rawContent,
    fieldMapping: parsed.data.fieldMapping,
  });

  // Check existing external_ref entries so preview shows new vs update accurately
  const refs = preview.mappedRows.map((r) => r.externalRef);
  const existingSet = new Set<string>();
  if (refs.length > 0) {
    const existingRes = await executeSql<{ external_ref: string }>(
      `select external_ref from loan_accounts
       where archived_at is null and source_app = $1 and external_ref = any($2::text[])`,
      [parsed.data.sourceApp, refs],
    );
    for (const r of existingRes.rows) existingSet.add(r.external_ref);
  }

  const annotated = preview.mappedRows.map((row) => ({
    ...row,
    action: existingSet.has(row.externalRef) ? ('update' as const) : ('create' as const),
  }));

  if (parsed.data.mode === 'preview') {
    return NextResponse.json(
      {
        ok: true,
        mode: 'preview',
        sourceApp: preview.sourceApp,
        detectedColumns: preview.detectedColumns,
        suggestedMapping: preview.suggestedMapping,
        rows: annotated,
        summary: {
          totalMapped: annotated.length,
          toCreate: annotated.filter((r) => r.action === 'create').length,
          toUpdate: annotated.filter((r) => r.action === 'update').length,
          skipped: preview.skippedCount,
        },
        warnings: preview.warnings,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Commit mode: idempotent upsert by (source_app, external_ref)
  let created = 0;
  let updated = 0;
  for (const row of annotated) {
    if (row.action === 'update') {
      await executeSql(
        `update loan_accounts
         set direction = $3,
             counterparty = $4,
             loan_type = $5,
             principal_amount = $6,
             outstanding_balance = $7,
             interest_rate = $8,
             tenure_months = $9,
             emi_amount = $10,
             start_date = $11::date,
             next_due_date = $12::date,
             status = $13,
             meta = coalesce(meta, '{}'::jsonb) || $14::jsonb,
             updated_at = now()
         where archived_at is null and source_app = $1 and external_ref = $2`,
        [
          row.sourceApp,
          row.externalRef,
          row.direction,
          row.counterparty,
          row.loanType,
          row.principalAmount,
          row.outstandingBalance,
          row.interestRate,
          row.tenureMonths,
          row.emiAmount,
          row.startDate,
          row.nextDueDate,
          row.status,
          JSON.stringify({ importedNotes: row.notes || null, lastImportedAt: new Date().toISOString() }),
        ],
      );
      updated++;
    } else {
      await executeSql(
        `insert into loan_accounts (
           direction, counterparty, loan_type, principal_amount, outstanding_balance,
           interest_rate, tenure_months, emi_amount, start_date, next_due_date,
           source_app, external_ref, status, meta
         ) values (
           $1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10::date, $11, $12, $13, $14::jsonb
         )`,
        [
          row.direction,
          row.counterparty,
          row.loanType,
          row.principalAmount,
          row.outstandingBalance,
          row.interestRate,
          row.tenureMonths,
          row.emiAmount,
          row.startDate,
          row.nextDueDate,
          row.sourceApp,
          row.externalRef,
          row.status,
          JSON.stringify({ importedNotes: row.notes || null, importedAt: new Date().toISOString() }),
        ],
      );
      created++;
    }
  }

  await writeDatabaseAuditLog({
    actor: guard.session.role === 'admin' ? 'admin' : 'user',
    action: `loans.import_${parsed.data.sourceApp}`,
    target: 'loan_accounts',
    meta: { created, updated, skipped: preview.skippedCount, format: parsed.data.format },
    ip: guard.ip,
  });

  return NextResponse.json(
    {
      ok: true,
      mode: 'commit',
      sourceApp: parsed.data.sourceApp,
      created,
      updated,
      skipped: preview.skippedCount,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
