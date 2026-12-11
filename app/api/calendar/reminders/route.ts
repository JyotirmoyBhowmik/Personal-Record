import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import type { ReminderKind } from '../../../../src/core/engines';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { verifyLevel2Access, writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import {
  aggregateReminders,
  applyReminderAction,
  BUILTIN_REMINDER_SOURCE_IDS,
} from '../../../../src/lib/reminder-sources';
import { isSensitiveModuleSlug } from '../../../../src/lib/sensitive-modules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_KINDS = new Set<ReminderKind | 'all'>([
  'all',
  'due',
  'expiry',
  'maintenance',
  'appointment',
  'follow-up',
]);

const SENSITIVE_ACTION_TARGETS = new Set([
  'investment_accounts',
  'fd_sip_instruments',
  'insurance_policies',
  'loan_accounts',
  'vault_documents',
  'asset_items',
  'asset_maintenance_tasks',
  'asset_lends',
  'dr_services',
  'network_changes',
]);

const reminderActionSchema = z.object({
  actionTarget: z.string().min(1).max(64),
  sourceModule: z.string().min(1).max(64).optional(),
  recordId: z.string().uuid(),
  action: z.enum(['done', 'snooze']),
  snoozeDays: z.number().int().min(1).max(365).optional(),
});

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'calendar-reminders-get',
    maxPerMinute: 90,
  });
  if (!guard.ok) return guard.response;

  const { searchParams } = new URL(request.url);
  const from = searchParams.get('from') || undefined;
  const to = searchParams.get('to') || undefined;
  const moduleFilter = searchParams.get('module') || 'all';
  const rawKind = (searchParams.get('kind') || 'all') as ReminderKind | 'all';
  const kindFilter = VALID_KINDS.has(rawKind) ? rawKind : 'all';
  const onlyOverdue = searchParams.get('overdue') === 'true' || searchParams.get('view') === 'overdue';
  const includeOverdue = searchParams.get('includeOverdue') !== 'false';
  const page = Number(searchParams.get('page') || 1);
  const pageSize = Number(searchParams.get('pageSize') || 50);

  const level2 = await verifyLevel2Access(guard.session.sid, { touchActivity: false });

  const result = await aggregateReminders({
    from,
    to,
    includeOverdue,
    moduleFilter,
    kindFilter,
    onlyOverdue,
    page: Number.isFinite(page) ? page : 1,
    pageSize: Number.isFinite(pageSize) ? pageSize : 50,
    level2Unlocked: level2.unlocked,
  });

  return NextResponse.json(
    {
      ok: true,
      ...result,
      level2Unlocked: level2.unlocked,
      builtinSourceCount: BUILTIN_REMINDER_SOURCE_IDS.length,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'calendar-reminders-action',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const parsed = reminderActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid reminder action payload.', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { actionTarget, sourceModule, recordId, action, snoozeDays } = parsed.data;
  const requiresSensitiveUnlock =
    SENSITIVE_ACTION_TARGETS.has(actionTarget) ||
    (sourceModule ? isSensitiveModuleSlug(sourceModule) : false);

  if (requiresSensitiveUnlock) {
    const level2 = await verifyLevel2Access(guard.session.sid, { touchActivity: true });
    if (!level2.unlocked) {
      return NextResponse.json(
        {
          error: 'Level 2 sensitive module unlock required to modify this record.',
          code: 'LEVEL2_LOCKED',
          requiresLevel2: true,
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  const result = await applyReminderAction({
    actionTarget,
    recordId,
    action,
    snoozeDays,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error || 'Record not found or could not be updated.' },
      { status: 404 },
    );
  }

  await writeDatabaseAuditLog({
    actor: guard.session.role === 'admin' ? 'admin' : 'user',
    action: `calendar.reminder_${action}`,
    target: `${actionTarget}:${recordId}`,
    meta: { snoozeDays: snoozeDays ?? null, newDate: result.newDate ?? null },
    ip: guard.ip,
  });

  return NextResponse.json(
    { ...result, ok: true },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
