import { NextResponse, type NextRequest } from 'next/server';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { verifyLevel2Access, writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import { generateIcsCalendar } from '../../../../src/lib/ics-generator';
import { aggregateReminders } from '../../../../src/lib/reminder-sources';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/calendar/ics?from=YYYY-MM-DD&to=YYYY-MM-DD
 * Authenticated RFC 5545 .ics export for any range.
 */
export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'calendar-ics-export',
    maxPerMinute: 30,
  });
  if (!guard.ok) return guard.response;

  const { searchParams } = new URL(request.url);
  const now = new Date();
  const defaultFrom = now.toISOString().slice(0, 10);
  const defaultTo = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const from = searchParams.get('from') || defaultFrom;
  const to = searchParams.get('to') || defaultTo;
  const moduleFilter = searchParams.get('module') || 'all';
  const includeOverdue = searchParams.get('includeOverdue') !== 'false';

  const level2 = await verifyLevel2Access(guard.session.sid, { touchActivity: false });

  const aggregated = await aggregateReminders({
    from,
    to,
    includeOverdue,
    moduleFilter,
    page: 1,
    pageSize: 500,
    level2Unlocked: level2.unlocked,
  });

  const icsContent = generateIcsCalendar(aggregated.items, {
    calendarName: 'Personal Record Reminders',
    mode: 'authenticated',
    now,
  });

  await writeDatabaseAuditLog({
    actor: guard.session.role === 'admin' ? 'admin' : 'user',
    action: 'calendar.ics_export',
    target: `${from}..${to}`,
    meta: { count: aggregated.items.length, moduleFilter },
    ip: guard.ip,
  });

  const safeFrom = from.replace(/[^0-9-]/g, '').slice(0, 10) || 'export';
  const safeTo = to.replace(/[^0-9-]/g, '').slice(0, 10) || 'range';

  return new NextResponse(icsContent, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="personal-record-${safeFrom}-to-${safeTo}.ics"`,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
