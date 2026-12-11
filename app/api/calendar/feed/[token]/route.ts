import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit } from '../../../../../api/_lib/security';
import { getNextClientIp } from '../../../../../src/lib/api-guard';
import {
  getSecurityGateConfig,
  writeDatabaseAuditLog,
} from '../../../../../src/lib/auth-server';
import { verifyIcsFeedToken } from '../../../../../src/lib/ics-feed-tokens';
import { generateIcsCalendar } from '../../../../../src/lib/ics-generator';
import { aggregateReminders } from '../../../../../src/lib/reminder-sources';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/calendar/feed/<token> (also supports <token>.ics)
 *
 * Optional, explicit gate-exception subscription feed (default OFF in /admin/security):
 * - Rate-limited via database-backed `checkRateLimit`.
 * - Returns 404 (never 401/200) when disabled OR for any missing/invalid/revoked token.
 * - Logs every access attempt (allowed & rejected) in `audit_log`.
 * - Emits titles and dates ONLY — ZERO amounts, ZERO document numbers/serials,
 *   and ZERO items from Level 2 sensitive modules.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const ip = getNextClientIp(request);

  // 1. Database-backed rate limit per subnet
  const rl = await checkRateLimit(ip, 'calendar-ics-feed', 30, 60_000);
  if (!rl.allowed) {
    await writeDatabaseAuditLog({
      actor: 'ics_feed',
      action: 'calendar.ics_feed_rate_limited',
      target: '/api/calendar/feed',
      meta: { retryAfterSec: rl.retryAfterSec },
      ip,
    });
    return new NextResponse('Too Many Requests', {
      status: 429,
      headers: {
        'Cache-Control': 'no-store',
        'Retry-After': String(rl.retryAfterSec),
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  // 2. Confirm admin toggle is explicitly enabled (default OFF)
  const cfg = await getSecurityGateConfig();
  if (!cfg.icsFeedExceptionEnabled) {
    await writeDatabaseAuditLog({
      actor: 'ics_feed',
      action: 'calendar.ics_feed_rejected_disabled',
      target: '/api/calendar/feed',
      meta: { reason: 'toggle_disabled' },
      ip,
    });
    return new NextResponse('Not Found', {
      status: 404,
      headers: {
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  // 3. Constant-time SHA-256 verification of the 256-bit token
  const { token } = await context.params;
  const verification = await verifyIcsFeedToken(token);
  if (!verification.ok) {
    await writeDatabaseAuditLog({
      actor: 'ics_feed',
      action: 'calendar.ics_feed_rejected_token',
      target: '/api/calendar/feed',
      meta: { reason: 'invalid_or_revoked_token' },
      ip,
    });
    return new NextResponse('Not Found', {
      status: 404,
      headers: {
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  // 4. Aggregate non-sensitive reminders for [-7d, +180d] and strip everything except title + date
  const now = new Date();
  const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const aggregated = await aggregateReminders({
    from,
    to,
    includeOverdue: true,
    page: 1,
    pageSize: 500,
    level2Unlocked: false,
    now,
  });

  const icsBody = generateIcsCalendar(aggregated.items, {
    calendarName: 'Personal Record Feed',
    mode: 'subscription_feed',
    now,
  });

  await writeDatabaseAuditLog({
    actor: 'ics_feed',
    action: 'calendar.ics_feed_served',
    target: verification.tokenId || 'feed',
    meta: { totalQueried: aggregated.items.length },
    ip,
  });

  return new NextResponse(icsBody, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Cache-Control': 'private, max-age=300',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
