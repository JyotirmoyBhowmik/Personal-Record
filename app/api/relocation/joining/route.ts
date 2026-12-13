import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { buildApiError } from '../../../../src/db/validation';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import { detectUnmaskedIndianId, minimiseIdToLast4 } from '../../../../src/lib/relocation-engine';
import {
  computeAccessRequestSla,
  normalizeBeforeJoiningDocs,
  normalizeBgvTracker,
  normalizeDayOneWeekOne,
  normalizeItPrivilegedAccess,
  normalizePlan306090,
  type AccessRequestCategory,
  type AccessRequestStatus,
} from '../../../../src/lib/relocation-joining-engine';

const NO_STORE = { 'Cache-Control': 'no-store' };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v.trim());
}

function toIsoDate(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function formatZodIssues(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>,
): Array<{ path: string; message: string }> {
  return issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

function checkFreeTextMinimisation(texts: Array<string | null | undefined>): string | null {
  for (const t of texts) {
    if (!t) continue;
    const hit = detectUnmaskedIndianId(t);
    if (hit) return hit;
  }
  return null;
}

async function ensurePlanExists(planId: string) {
  const res = await executeSql<{
    id: string;
    title: string;
    origin_city: string;
    dest_city: string;
    dest_state: string;
    joining_date: string | null;
  }>(
    `select id::text, title, origin_city, dest_city, dest_state, joining_date::text
     from relocation_plans
     where id = $1::uuid and archived_at is null
     limit 1`,
    [planId],
  );
  return res.rows[0] ?? null;
}

async function ensureJoiningPlanRow(planId: string) {
  const existing = await executeSql<{
    id: string;
    plan_id: string;
    before_joining_docs: unknown;
    bgv_tracker: unknown;
    day_one_week_one: unknown;
    insurance_enrolment_deadline: string | null;
    it_role_mode: boolean;
    it_privileged_access: unknown;
    plan_30_60_90: unknown;
    notes: string;
    updated_at: string;
  }>(
    `select id::text, plan_id::text, before_joining_docs, bgv_tracker, day_one_week_one,
            insurance_enrolment_deadline::text, it_role_mode, it_privileged_access,
            plan_30_60_90, notes, updated_at::text
     from relocation_joining_plans
     where plan_id = $1::uuid and archived_at is null
     limit 1`,
    [planId],
  );
  if (existing.rows[0]) return existing.rows[0];

  const inserted = await executeSql<{
    id: string;
    plan_id: string;
    before_joining_docs: unknown;
    bgv_tracker: unknown;
    day_one_week_one: unknown;
    insurance_enrolment_deadline: string | null;
    it_role_mode: boolean;
    it_privileged_access: unknown;
    plan_30_60_90: unknown;
    notes: string;
    updated_at: string;
  }>(
    `insert into relocation_joining_plans
      (plan_id, before_joining_docs, bgv_tracker, day_one_week_one, it_role_mode, it_privileged_access, plan_30_60_90, notes)
     values ($1::uuid, $2::jsonb, $3::jsonb, $4::jsonb, false, $5::jsonb, $6::jsonb, '')
     on conflict (plan_id) do update set updated_at = now()
     returning id::text, plan_id::text, before_joining_docs, bgv_tracker, day_one_week_one,
               insurance_enrolment_deadline::text, it_role_mode, it_privileged_access,
               plan_30_60_90, notes, updated_at::text`,
    [
      planId,
      JSON.stringify(normalizeBeforeJoiningDocs({})),
      JSON.stringify(normalizeBgvTracker({})),
      JSON.stringify(normalizeDayOneWeekOne({})),
      JSON.stringify(normalizeItPrivilegedAccess({})),
      JSON.stringify(normalizePlan306090({})),
    ],
  );
  return inserted.rows[0];
}

// =============================================================================
// ZOD SCHEMAS
// =============================================================================

const AccessCategoryEnum = z.enum([
  'core',
  'identity_mfa',
  'engineering',
  'privileged_it',
  'facilities',
  'hr_payroll',
  'other',
]);

const AccessStatusEnum = z.enum(['requested', 'approved', 'provisioned', 'blocked', 'rejected']);

const UpsertJoiningPlanSchema = z.object({
  action: z.literal('upsert_joining_plan'),
  planId: z.string().uuid(),
  before_joining_docs: z.unknown().optional(),
  bgv_tracker: z.unknown().optional(),
  day_one_week_one: z.unknown().optional(),
  insurance_enrolment_deadline: z.string().nullable().optional(),
  it_role_mode: z.boolean().optional(),
  it_privileged_access: z.unknown().optional(),
  plan_30_60_90: z.unknown().optional(),
  notes: z.string().max(4000).optional(),
});

const CreateAccessRequestSchema = z.object({
  action: z.literal('create_access_request'),
  planId: z.string().uuid(),
  system_name: z.string().trim().min(1).max(200),
  category: AccessCategoryEnum.optional().default('core'),
  ticket_id: z.string().trim().max(80).optional().default(''),
  requested_on: z.string().optional(),
  approver: z.string().trim().max(160).optional().default(''),
  status: AccessStatusEnum.optional().default('requested'),
  sla_days: z.number().int().min(0).max(180).optional().default(3),
  sla_due_date: z.string().nullable().optional(),
  privileged: z.boolean().optional().default(false),
  notes: z.string().max(2000).optional().default(''),
});

const EscalateAccessRequestSchema = z.object({
  action: z.literal('escalate_access_request'),
  planId: z.string().uuid(),
  id: z.string().uuid(),
  escalation_notes: z.string().trim().min(2).max(1000),
});

const LogCheckinWorkJournalSchema = z.object({
  action: z.literal('log_checkin_to_work_journal'),
  planId: z.string().uuid(),
  milestone: z.enum(['day30', 'day60', 'day90']),
  title: z.string().trim().max(200).optional(),
  body: z.string().trim().max(5000).optional(),
  outcomes: z.string().trim().max(2000).optional(),
});

const PostBodySchema = z.discriminatedUnion('action', [
  UpsertJoiningPlanSchema,
  CreateAccessRequestSchema,
  EscalateAccessRequestSchema,
  LogCheckinWorkJournalSchema,
]);

const PatchAccessRequestSchema = z.object({
  entity: z.literal('access_request'),
  id: z.string().uuid(),
  system_name: z.string().trim().min(1).max(200).optional(),
  category: AccessCategoryEnum.optional(),
  ticket_id: z.string().trim().max(80).optional(),
  requested_on: z.string().optional(),
  approver: z.string().trim().max(160).optional(),
  status: AccessStatusEnum.optional(),
  sla_days: z.number().int().min(0).max(180).optional(),
  sla_due_date: z.string().nullable().optional(),
  escalated_on: z.string().nullable().optional(),
  escalation_notes: z.string().max(1000).optional(),
  privileged: z.boolean().optional(),
  notes: z.string().max(2000).optional(),
});

// =============================================================================
// GET /api/relocation/joining?planId=<uuid>
// =============================================================================

export async function GET(request: NextRequest) {
  await ensureDatabaseMigrated();

  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    routeKey: 'relocation-joining-get',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  const planId = request.nextUrl.searchParams.get('planId') ?? '';
  if (!isUuid(planId)) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'Valid planId UUID is required.'),
      { status: 400, headers: NO_STORE },
    );
  }

  const plan = await ensurePlanExists(planId);
  if (!plan) {
    return NextResponse.json(
      buildApiError('NOT_FOUND', 'Relocation plan not found.'),
      { status: 404, headers: NO_STORE },
    );
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  const [planRow, accessRes, opsRunbooksRes, opsChangesRes, kbRes, journalRes] = await Promise.all([
    ensureJoiningPlanRow(planId),
    executeSql<{
      id: string;
      plan_id: string;
      system_name: string;
      category: AccessRequestCategory;
      ticket_id: string;
      requested_on: string;
      approver: string;
      status: AccessRequestStatus;
      sla_days: number;
      sla_due_date: string | null;
      escalated_on: string | null;
      escalation_notes: string;
      privileged: boolean;
      notes: string;
    }>(
      `select id::text, plan_id::text, system_name, category, ticket_id,
              requested_on::text, approver, status, sla_days, sla_due_date::text,
              escalated_on::text, escalation_notes, privileged, notes
       from relocation_access_requests
       where plan_id = $1::uuid and archived_at is null
       order by requested_on desc, created_at desc`,
      [planId],
    ),
    executeSql<{ cnt: number }>(`select count(*)::int as cnt from sre_runbooks where archived_at is null`),
    executeSql<{ cnt: number }>(`select count(*)::int as cnt from network_changes where archived_at is null`),
    executeSql<{ cnt: number }>(`select count(*)::int as cnt from kb_articles where archived_at is null`),
    executeSql<{ id: string; title: string; entry_date: string }>(
      `select id::text, title, entry_date::text
       from work_journal_entries
       where archived_at is null
       order by entry_date desc, created_at desc
       limit 8`,
    ),
  ]);

  const accessRequests = accessRes.rows.map((r) => {
    const reqOn = toIsoDate(r.requested_on) ?? todayIso;
    const due = toIsoDate(r.sla_due_date);
    const esc = toIsoDate(r.escalated_on);
    const sla = computeAccessRequestSla({
      requestedOn: reqOn,
      slaDays: r.sla_days,
      slaDueDate: due,
      status: r.status,
      escalatedOn: esc,
      todayIso,
    });
    return {
      ...r,
      requested_on: reqOn,
      sla_due_date: sla.effectiveDueDate,
      escalated_on: esc,
      sla,
    };
  });

  const overdueCount = accessRequests.filter((r) => r.sla.isOverdue).length;
  const needsEscalationCount = accessRequests.filter((r) => r.sla.needsEscalation).length;

  return NextResponse.json(
    {
      ok: true,
      plan,
      joiningPlan: {
        id: planRow.id,
        plan_id: planRow.plan_id,
        before_joining_docs: normalizeBeforeJoiningDocs(planRow.before_joining_docs),
        bgv_tracker: normalizeBgvTracker(planRow.bgv_tracker),
        day_one_week_one: normalizeDayOneWeekOne(planRow.day_one_week_one),
        insurance_enrolment_deadline: toIsoDate(planRow.insurance_enrolment_deadline),
        it_role_mode: Boolean(planRow.it_role_mode),
        it_privileged_access: normalizeItPrivilegedAccess(planRow.it_privileged_access),
        plan_30_60_90: normalizePlan306090(planRow.plan_30_60_90),
        notes: planRow.notes || '',
        updated_at: planRow.updated_at,
      },
      accessRequests,
      accessSummary: {
        total: accessRequests.length,
        provisioned: accessRequests.filter((r) => r.status === 'provisioned').length,
        overdueCount,
        needsEscalationCount,
      },
      linkedSummary: {
        runbooksCount: opsRunbooksRes.rows[0]?.cnt ?? 0,
        changesCount: opsChangesRes.rows[0]?.cnt ?? 0,
        kbArticlesCount: kbRes.rows[0]?.cnt ?? 0,
        recentJournalEntries: journalRes.rows.map((j) => ({
          ...j,
          entry_date: toIsoDate(j.entry_date) ?? '',
        })),
      },
    },
    { status: 200, headers: NO_STORE },
  );
}

// =============================================================================
// POST /api/relocation/joining
// =============================================================================

export async function POST(request: NextRequest) {
  await ensureDatabaseMigrated();

  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-joining-post',
    maxPerMinute: 90,
  });
  if (!guard.ok) return guard.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(buildApiError('BAD_JSON', 'Invalid JSON body.'), {
      status: 400,
      headers: NO_STORE,
    });
  }

  const parsed = PostBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'Invalid joining request.', formatZodIssues(parsed.error.issues)),
      { status: 400, headers: NO_STORE },
    );
  }

  const body = parsed.data;
  const plan = await ensurePlanExists(body.planId);
  if (!plan) {
    return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation plan not found.'), {
      status: 404,
      headers: NO_STORE,
    });
  }

  if (body.action === 'upsert_joining_plan') {
    const existing = await ensureJoiningPlanRow(body.planId);
    const nextDocs =
      body.before_joining_docs !== undefined
        ? normalizeBeforeJoiningDocs(body.before_joining_docs)
        : normalizeBeforeJoiningDocs(existing.before_joining_docs);
    const nextBgv =
      body.bgv_tracker !== undefined
        ? normalizeBgvTracker(body.bgv_tracker)
        : normalizeBgvTracker(existing.bgv_tracker);
    const nextDayOne =
      body.day_one_week_one !== undefined
        ? normalizeDayOneWeekOne(body.day_one_week_one)
        : normalizeDayOneWeekOne(existing.day_one_week_one);
    const nextIt =
      body.it_privileged_access !== undefined
        ? normalizeItPrivilegedAccess(body.it_privileged_access)
        : normalizeItPrivilegedAccess(existing.it_privileged_access);
    const next306090 =
      body.plan_30_60_90 !== undefined
        ? normalizePlan306090(body.plan_30_60_90)
        : normalizePlan306090(existing.plan_30_60_90);
    const nextInsDeadline =
      body.insurance_enrolment_deadline !== undefined
        ? toIsoDate(body.insurance_enrolment_deadline)
        : toIsoDate(existing.insurance_enrolment_deadline);
    const nextItRole = body.it_role_mode !== undefined ? body.it_role_mode : Boolean(existing.it_role_mode);
    const nextNotes = body.notes !== undefined ? body.notes : existing.notes || '';

    // Enforce last-4-digit minimisation on UAN, salary bank, and BGV case ref
    if (nextDocs.uanLast4) nextDocs.uanLast4 = minimiseIdToLast4(nextDocs.uanLast4) ?? '';
    if (nextDocs.salaryBankLast4) nextDocs.salaryBankLast4 = minimiseIdToLast4(nextDocs.salaryBankLast4) ?? '';
    if (nextBgv.caseRefLast4) nextBgv.caseRefLast4 = minimiseIdToLast4(nextBgv.caseRefLast4) ?? '';

    const piiHit = checkFreeTextMinimisation([
      nextNotes,
      nextDocs.notes,
      nextBgv.discrepancyNotes,
      nextIt.notes,
      ...nextDocs.items.map((i) => i.notes),
      ...nextDayOne.items.map((i) => i.notes),
    ]);
    if (piiHit) {
      return NextResponse.json(
        buildApiError('DATA_MINIMISATION', `${piiHit} Store only last 4 digits of UAN/bank/IDs and link documents in Vault.`),
        { status: 400, headers: NO_STORE },
      );
    }

    const upd = await executeSql<{ id: string; updated_at: string }>(
      `update relocation_joining_plans
       set before_joining_docs = $2::jsonb,
           bgv_tracker = $3::jsonb,
           day_one_week_one = $4::jsonb,
           insurance_enrolment_deadline = $5::date,
           it_role_mode = $6,
           it_privileged_access = $7::jsonb,
           plan_30_60_90 = $8::jsonb,
           notes = $9,
           updated_at = now()
       where plan_id = $1::uuid and archived_at is null
       returning id::text, updated_at::text`,
      [
        body.planId,
        JSON.stringify(nextDocs),
        JSON.stringify(nextBgv),
        JSON.stringify(nextDayOne),
        nextInsDeadline,
        nextItRole,
        JSON.stringify(nextIt),
        JSON.stringify(next306090),
        nextNotes,
      ],
    );

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.joining.plan.upsert',
      target: upd.rows[0]?.id ?? existing.id,
      meta: { planId: body.planId, itRoleMode: nextItRole },
      ip: guard.ip,
    });

    return NextResponse.json(
      {
        ok: true,
        joiningPlan: {
          id: upd.rows[0]?.id ?? existing.id,
          plan_id: body.planId,
          before_joining_docs: nextDocs,
          bgv_tracker: nextBgv,
          day_one_week_one: nextDayOne,
          insurance_enrolment_deadline: nextInsDeadline,
          it_role_mode: nextItRole,
          it_privileged_access: nextIt,
          plan_30_60_90: next306090,
          notes: nextNotes,
          updated_at: upd.rows[0]?.updated_at ?? existing.updated_at,
        },
      },
      { status: 200, headers: NO_STORE },
    );
  }

  if (body.action === 'create_access_request') {
    const piiHit = checkFreeTextMinimisation([body.system_name, body.approver, body.notes]);
    if (piiHit) {
      return NextResponse.json(
        buildApiError('DATA_MINIMISATION', `${piiHit} Keep raw ID numbers out of access tickets.`),
        { status: 400, headers: NO_STORE },
      );
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const reqOn = toIsoDate(body.requested_on) ?? todayIso;
    const sla = computeAccessRequestSla({
      requestedOn: reqOn,
      slaDays: body.sla_days,
      slaDueDate: toIsoDate(body.sla_due_date),
      status: body.status,
      todayIso,
    });

    const ins = await executeSql<{ id: string }>(
      `insert into relocation_access_requests
        (plan_id, system_name, category, ticket_id, requested_on, approver, status,
         sla_days, sla_due_date, privileged, notes)
       values ($1::uuid, $2, $3, $4, $5::date, $6, $7, $8, $9::date, $10, $11)
       returning id::text`,
      [
        body.planId,
        body.system_name,
        body.category,
        body.ticket_id,
        reqOn,
        body.approver,
        body.status,
        body.sla_days,
        sla.effectiveDueDate,
        body.privileged || body.category === 'privileged_it',
        body.notes,
      ],
    );

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.joining.access.create',
      target: ins.rows[0]?.id,
      meta: { planId: body.planId, category: body.category, slaDueDate: sla.effectiveDueDate },
      ip: guard.ip,
    });

    return NextResponse.json(
      { ok: true, id: ins.rows[0]?.id, sla },
      { status: 201, headers: NO_STORE },
    );
  }

  if (body.action === 'escalate_access_request') {
    const piiHit = checkFreeTextMinimisation([body.escalation_notes]);
    if (piiHit) {
      return NextResponse.json(
        buildApiError('DATA_MINIMISATION', `${piiHit} Keep raw ID numbers out of escalation notes.`),
        { status: 400, headers: NO_STORE },
      );
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const upd = await executeSql<{ id: string; system_name: string }>(
      `update relocation_access_requests
       set escalated_on = $2::date,
           escalation_notes = $3,
           updated_at = now()
       where id = $1::uuid and plan_id = $4::uuid and archived_at is null
       returning id::text, system_name`,
      [body.id, todayIso, body.escalation_notes, body.planId],
    );

    if (!upd.rows[0]) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Access request not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.joining.access.escalate',
      target: body.id,
      meta: { planId: body.planId, escalatedOn: todayIso },
      ip: guard.ip,
    });

    return NextResponse.json({ ok: true, id: body.id, escalated_on: todayIso }, { status: 200, headers: NO_STORE });
  }

  if (body.action === 'log_checkin_to_work_journal') {
    const existing = await ensureJoiningPlanRow(body.planId);
    const plan306090 = normalizePlan306090(existing.plan_30_60_90);
    const phase = plan306090[body.milestone];
    const label = body.milestone === 'day30' ? 'Day 30' : body.milestone === 'day60' ? 'Day 60' : 'Day 90';
    const entryTitle = body.title?.trim() || `${label} Onboarding Check-in — ${plan.title}`;
    const entryBody =
      body.body?.trim() ||
      [
        phase.goals ? `Goals:\n${phase.goals}` : '',
        phase.stakeholders ? `Stakeholders:\n${phase.stakeholders}` : '',
        phase.quickWins ? `Quick Wins:\n${phase.quickWins}` : '',
        phase.learning ? `Learning:\n${phase.learning}` : '',
      ]
        .filter(Boolean)
        .join('\n\n') ||
      `${label} relocation onboarding check-in.`;

    const piiHit = checkFreeTextMinimisation([entryTitle, entryBody, body.outcomes]);
    if (piiHit) {
      return NextResponse.json(
        buildApiError('DATA_MINIMISATION', `${piiHit} Keep raw ID numbers out of Work Journal entries.`),
        { status: 400, headers: NO_STORE },
      );
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const wjRes = await executeSql<{ id: string }>(
      `insert into work_journal_entries (entry_date, entry_kind, title, body, outcomes, project_name, meta, tags)
       values ($1::date, 'one_on_one', $2, $3, $4, $5, $6::jsonb, $7::text[])
       returning id::text`,
      [
        toIsoDate(phase.checkinDate) || todayIso,
        entryTitle,
        entryBody,
        body.outcomes?.trim() || phase.quickWins || null,
        plan.title,
        JSON.stringify({ relocationPlanId: body.planId, milestone: body.milestone }),
        ['relocation', 'onboarding', body.milestone],
      ],
    );

    const entryId = wjRes.rows[0]?.id ?? '';
    plan306090[body.milestone] = {
      ...phase,
      workJournalEntryId: entryId,
    };

    await executeSql(
      `update relocation_joining_plans set plan_30_60_90 = $2::jsonb, updated_at = now() where plan_id = $1::uuid`,
      [body.planId, JSON.stringify(plan306090)],
    );

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.joining.work_journal.log',
      target: entryId,
      meta: { planId: body.planId, milestone: body.milestone },
      ip: guard.ip,
    });

    return NextResponse.json(
      { ok: true, workJournalEntryId: entryId, plan_30_60_90: plan306090 },
      { status: 201, headers: NO_STORE },
    );
  }

  return NextResponse.json(buildApiError('UNSUPPORTED_ACTION', 'Unsupported action.'), {
    status: 400,
    headers: NO_STORE,
  });
}

// =============================================================================
// PATCH /api/relocation/joining
// =============================================================================

export async function PATCH(request: NextRequest) {
  await ensureDatabaseMigrated();

  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-joining-patch',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(buildApiError('BAD_JSON', 'Invalid JSON body.'), {
      status: 400,
      headers: NO_STORE,
    });
  }

  const parsed = PatchAccessRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'Invalid access request update.', formatZodIssues(parsed.error.issues)),
      { status: 400, headers: NO_STORE },
    );
  }

  const body = parsed.data;
  const piiHit = checkFreeTextMinimisation([body.system_name, body.approver, body.escalation_notes, body.notes]);
  if (piiHit) {
    return NextResponse.json(
      buildApiError('DATA_MINIMISATION', `${piiHit} Keep raw ID numbers out of access requests.`),
      { status: 400, headers: NO_STORE },
    );
  }

  // Load current row so SLA due date recomputes cleanly when requested_on / sla_days change
  const currentRes = await executeSql<{
    id: string;
    requested_on: string;
    sla_days: number;
    sla_due_date: string | null;
    status: AccessRequestStatus;
    escalated_on: string | null;
  }>(
    `select id::text, requested_on::text, sla_days, sla_due_date::text, status, escalated_on::text
     from relocation_access_requests
     where id = $1::uuid and archived_at is null
     limit 1`,
    [body.id],
  );
  const current = currentRes.rows[0];
  if (!current) {
    return NextResponse.json(buildApiError('NOT_FOUND', 'Access request not found.'), {
      status: 404,
      headers: NO_STORE,
    });
  }

  const nextRequestedOn =
    body.requested_on !== undefined ? (toIsoDate(body.requested_on) ?? toIsoDate(current.requested_on) ?? new Date().toISOString().slice(0, 10)) : (toIsoDate(current.requested_on) ?? new Date().toISOString().slice(0, 10));
  const nextSlaDays = body.sla_days !== undefined ? body.sla_days : current.sla_days;
  const nextStatus = body.status ?? current.status;
  const explicitDue =
    body.sla_due_date !== undefined
      ? toIsoDate(body.sla_due_date)
      : body.requested_on !== undefined || body.sla_days !== undefined
        ? null
        : toIsoDate(current.sla_due_date);

  const sla = computeAccessRequestSla({
    requestedOn: nextRequestedOn,
    slaDays: nextSlaDays,
    slaDueDate: explicitDue,
    status: nextStatus,
    escalatedOn: body.escalated_on !== undefined ? toIsoDate(body.escalated_on) : toIsoDate(current.escalated_on),
  });

  const sets: string[] = [];
  const params: unknown[] = [body.id];
  const push = (col: string, val: unknown, cast = '') => {
    params.push(val);
    sets.push(`${col} = $${params.length}${cast}`);
  };

  if (body.system_name !== undefined) push('system_name', body.system_name);
  if (body.category !== undefined) push('category', body.category);
  if (body.ticket_id !== undefined) push('ticket_id', body.ticket_id);
  if (body.requested_on !== undefined) push('requested_on', nextRequestedOn, '::date');
  if (body.approver !== undefined) push('approver', body.approver);
  if (body.status !== undefined) push('status', body.status);
  if (body.sla_days !== undefined) push('sla_days', nextSlaDays);
  if (body.sla_due_date !== undefined || body.requested_on !== undefined || body.sla_days !== undefined) {
    push('sla_due_date', sla.effectiveDueDate, '::date');
  }
  if (body.escalated_on !== undefined) push('escalated_on', toIsoDate(body.escalated_on), '::date');
  if (body.escalation_notes !== undefined) push('escalation_notes', body.escalation_notes);
  if (body.privileged !== undefined) push('privileged', body.privileged);
  if (body.notes !== undefined) push('notes', body.notes);

  if (sets.length > 0) {
    await executeSql(
      `update relocation_access_requests set ${sets.join(', ')}, updated_at = now() where id = $1::uuid and archived_at is null`,
      params,
    );
  }

  await writeDatabaseAuditLog({
    actor: guard.session.role,
    action: 'level2.relocation.joining.access.update',
    target: body.id,
    meta: { status: nextStatus },
    ip: guard.ip,
  });

  return NextResponse.json({ ok: true, id: body.id, sla }, { status: 200, headers: NO_STORE });
}

// =============================================================================
// DELETE /api/relocation/joining
// =============================================================================

export async function DELETE(request: NextRequest) {
  await ensureDatabaseMigrated();

  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-joining-delete',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(buildApiError('BAD_JSON', 'Invalid JSON body.'), {
      status: 400,
      headers: NO_STORE,
    });
  }

  const parsed = z
    .object({ entity: z.literal('access_request'), id: z.string().uuid() })
    .safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'Valid entity and id are required.'),
      { status: 400, headers: NO_STORE },
    );
  }

  const del = await executeSql<{ id: string }>(
    `update relocation_access_requests
     set archived_at = now(), updated_at = now()
     where id = $1::uuid and archived_at is null
     returning id::text`,
    [parsed.data.id],
  );
  if (!del.rows[0]) {
    return NextResponse.json(buildApiError('NOT_FOUND', 'Access request not found.'), {
      status: 404,
      headers: NO_STORE,
    });
  }

  await writeDatabaseAuditLog({
    actor: guard.session.role,
    action: 'level2.relocation.joining.access.archive',
    target: parsed.data.id,
    ip: guard.ip,
  });

  return NextResponse.json({ ok: true, id: parsed.data.id }, { status: 200, headers: NO_STORE });
}
