import { NextResponse, type NextRequest } from 'next/server';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import {
  getGoLiveDiagnosticsReport,
  runGoLiveDiagnosticAction,
} from '../../../../src/lib/golive-diagnostics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: false,
    routeKey: 'admin-golive-get',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const report = await getGoLiveDiagnosticsReport();
  return NextResponse.json(
    { ok: true, report },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: true,
    routeKey: 'admin-golive-post',
    maxPerMinute: 20,
  });
  if (!guard.ok) return guard.response;

  let body: { action?: unknown };
  try {
    body = (await request.json()) as { action?: unknown };
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const action = String(body.action || '').trim();
  if (!action) {
    return NextResponse.json(
      { error: 'Diagnostic action is required.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const out = await runGoLiveDiagnosticAction({ action, ip: guard.ip });
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: `admin.golive_${action}`,
      target: 'golive_diagnostics',
      meta: { ok: out.ok, overallStatus: out.report.overallStatus },
      ip: guard.ip,
    });
    return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Go-live diagnostic failed.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
