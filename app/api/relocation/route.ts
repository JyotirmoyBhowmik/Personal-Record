import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { executeSql, isDatabaseUnavailableError } from '../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../src/db/migrate';
import {
  buildApiError,
  RelocationBulkStatusSchema,
  RelocationCreateCostSchema,
  RelocationCreateTaskSchema,
  RelocationGeneratePlanSchema,
  RelocationImportBundleSchema,
  RelocationRecomputeSchema,
  RelocationReorderTasksSchema,
} from '../../../src/db/validation';
import { requireApiAccess } from '../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../src/lib/auth-server';
import {
  checkCanStartTask,
  computeAnchorRecomputeDiff,
  computeDueDateFromAnchor,
  computePhaseReadiness,
  DEFAULT_RELOCATION_SCENARIO,
  detectDependencyCycles,
  detectUnmaskedIndianId,
  matchesAppliesIf,
  sanitizeEvidenceLinks,
  type AnchorDateKey,
  type RelocationAnchors,
  type RelocationScenario,
  type RelocationTaskLike,
  type RelocationTaskStatus,
} from '../../../src/lib/relocation-engine';
import { loadAllResolvedSettings } from '../../../src/lib/admin-settings';
import {
  auditRelocationReferenceTables,
  DEFAULT_RELOCATION_REFERENCE_TABLES,
} from '../../../src/lib/relocation-reference-data';
import { ensureFullRelocationTemplatesSeeded } from '../../../src/lib/relocation-template-sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

const PatchEntitySchema = z.discriminatedUnion('entity', [
  z.object({
    entity: z.literal('plan'),
    id: z.string().uuid(),
    title: z.string().trim().min(1).max(200).optional(),
    status: z.enum(['planning', 'in_progress', 'done', 'archived']).optional(),
    origin_city: z.string().trim().max(120).optional(),
    origin_state: z.string().trim().max(120).optional(),
    dest_city: z.string().trim().max(120).optional(),
    dest_state: z.string().trim().max(120).optional(),
    budget_total: z.coerce.number().min(0).max(1_000_000_000).optional(),
    contingency_pct: z.coerce.number().min(0).max(50).optional(),
    notes: z.string().max(4000).optional(),
  }),
  z.object({
    entity: z.literal('task'),
    id: z.string().uuid(),
    title: z.string().trim().min(1).max(300).optional(),
    phase: z.coerce.number().int().min(0).max(8).optional(),
    owner: z.enum(['me', 'family', 'hr', 'landlord', 'mover', 'other']).optional(),
    due_date: z
      .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()])
      .optional()
      .transform((v) => (v === undefined ? undefined : v && v.trim() ? v.trim() : null)),
    status: z.enum(['todo', 'doing', 'blocked', 'done', 'skipped']).optional(),
    blocked_reason: z.string().max(500).optional(),
    override_reason: z.string().max(500).optional(),
    depends_on: z.array(z.string().uuid()).max(50).optional(),
    est_cost: z.coerce.number().min(0).optional(),
    actual_cost: z.coerce.number().min(0).optional(),
    evidence_links: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
    notes: z.string().max(4000).optional(),
  }),
  z.object({
    entity: z.literal('cost'),
    id: z.string().uuid(),
    category: z.string().trim().min(1).max(80).optional(),
    item: z.string().trim().min(1).max(240).optional(),
    estimate: z.coerce.number().min(0).optional(),
    actual: z.coerce.number().min(0).optional(),
    paid_on: z
      .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()])
      .optional()
      .transform((v) => (v === undefined ? undefined : v && v.trim() ? v.trim() : null)),
    who_pays: z.enum(['self', 'employer', 'shared']).optional(),
    reimbursable: z.boolean().optional(),
    claim_status: z
      .enum(['not_applicable', 'draft', 'submitted', 'approved', 'reimbursed', 'rejected'])
      .optional(),
    claim_deadline: z
      .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()])
      .optional()
      .transform((v) => (v === undefined ? undefined : v && v.trim() ? v.trim() : null)),
    reimbursed_on: z
      .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()])
      .optional()
      .transform((v) => (v === undefined ? undefined : v && v.trim() ? v.trim() : null)),
    receipt_ref: z.string().max(300).optional(),
    notes: z.string().max(2000).optional(),
  }),
]);

const DeleteEntitySchema = z.object({
  entity: z.enum(['plan', 'task', 'cost']),
  id: z.string().uuid(),
});

function extractAnchorsFromPlan(row: Record<string, unknown>): RelocationAnchors {
  const fmt = (v: unknown): string | null => {
    if (!v) return null;
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    const s = String(v).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  };
  return {
    decision_on: fmt(row.decision_on),
    notice_given_on: fmt(row.notice_given_on),
    last_working_day: fmt(row.last_working_day),
    relieving_date: fmt(row.relieving_date),
    move_out_date: fmt(row.move_out_date),
    move_in_date: fmt(row.move_in_date),
    joining_date: fmt(row.joining_date),
  };
}

function normalizeDateCol(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function serializePlan(row: Record<string, unknown>): Record<string, unknown> & RelocationAnchors & { id: string; budget_total: number; contingency_pct: number } {
  return {
    ...row,
    id: String(row.id ?? ''),
    budget_total: Number(row.budget_total ?? 0),
    contingency_pct: Number(row.contingency_pct ?? 10),
    ...extractAnchorsFromPlan(row),
  };
}

function serializeTask(row: Record<string, unknown>): Record<string, unknown> & {
  id: string;
  plan_id: string;
  phase: number;
  sort_order: number;
  due_offset_days: number;
  est_cost: number;
  actual_cost: number;
  due_date: string | null;
  last_verified: string | null;
  status: RelocationTaskStatus;
  override_reason: string;
  depends_on: string[];
  how_steps: unknown[];
  docs_needed: unknown[];
  mistakes: unknown[];
  evidence_links: unknown[];
} {
  return {
    ...row,
    id: String(row.id ?? ''),
    plan_id: String(row.plan_id ?? ''),
    phase: Number(row.phase ?? 0),
    sort_order: Number(row.sort_order ?? 0),
    due_offset_days: Number(row.due_offset_days ?? 0),
    est_cost: Number(row.est_cost ?? 0),
    actual_cost: Number(row.actual_cost ?? 0),
    due_date: normalizeDateCol(row.due_date),
    last_verified: normalizeDateCol(row.last_verified),
    status: (row.status as RelocationTaskStatus) ?? 'todo',
    override_reason: String(row.override_reason ?? ''),
    depends_on: Array.isArray(row.depends_on) ? (row.depends_on as string[]) : [],
    how_steps: Array.isArray(row.how_steps) ? row.how_steps : [],
    docs_needed: Array.isArray(row.docs_needed) ? row.docs_needed : [],
    mistakes: Array.isArray(row.mistakes) ? row.mistakes : [],
    evidence_links: Array.isArray(row.evidence_links) ? row.evidence_links : [],
  };
}

function serializeCost(row: Record<string, unknown>): Record<string, unknown> & {
  id: string;
  estimate: number;
  actual: number;
  paid_on: string | null;
  who_pays: string;
  reimbursable: boolean;
  claim_status: string;
  claim_deadline: string | null;
  reimbursed_on: string | null;
} {
  return {
    ...row,
    id: String(row.id ?? ''),
    estimate: Number(row.estimate ?? 0),
    actual: Number(row.actual ?? 0),
    paid_on: normalizeDateCol(row.paid_on),
    who_pays: String(row.who_pays ?? 'self'),
    reimbursable: Boolean(row.reimbursable),
    claim_status: String(row.claim_status ?? 'not_applicable'),
    claim_deadline: normalizeDateCol(row.claim_deadline),
    reimbursed_on: normalizeDateCol(row.reimbursed_on),
  };
}

function dbUnavailableResponse() {
  return NextResponse.json(
    buildApiError('DB_UNAVAILABLE', 'Database is temporarily unavailable. Please retry.'),
    { status: 503, headers: NO_STORE },
  );
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'bundle';
  const isExport = action === 'export';

  const guard = await requireApiAccess(request, {
    level: isExport ? 3 : 1,
    sensitiveSlug: 'relocation',
    requireCsrf: false,
    routeKey: isExport ? 'relocation-export' : 'relocation-read',
    maxPerMinute: isExport ? 30 : 120,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    await ensureFullRelocationTemplatesSeeded();

    if (action === 'templates') {
      const res = await executeSql<Record<string, unknown>>(
        `select id, key, phase, title, why, how_steps, docs_needed, mistakes, skip_consequence,
                ask_hr_script, official_link, link_verified, owner_default, due_anchor,
                due_offset_days, depends_on_keys, applies_if, est_time, est_cost_range,
                risk_level, linked_module, source, version, last_verified
         from relocation_templates
         where archived_at is null
         order by phase asc, key asc`,
      );
      return NextResponse.json(
        {
          ok: true,
          templates: res.rows.map((r) => ({ ...r, last_verified: normalizeDateCol(r.last_verified) })),
        },
        { headers: NO_STORE },
      );
    }

    if (action === 'search') {
      const q = (searchParams.get('q') || '').trim();
      const planId = searchParams.get('planId');
      if (!q) {
        return NextResponse.json({ ok: true, results: [] }, { headers: NO_STORE });
      }
      const like = `%${q}%`;
      const tasksRes = await executeSql<Record<string, unknown>>(
        planId
          ? `select id, plan_id, phase, title, status, due_date, owner, risk_level
             from relocation_tasks
             where archived_at is null and plan_id = $1::uuid
               and (search_vector @@ plainto_tsquery('english', $2) or title ilike $3 or notes ilike $3)
             order by phase asc, sort_order asc
             limit 50`
          : `select id, plan_id, phase, title, status, due_date, owner, risk_level
             from relocation_tasks
             where archived_at is null
               and (search_vector @@ plainto_tsquery('english', $1) or title ilike $2 or notes ilike $2)
             order by phase asc, sort_order asc
             limit 50`,
        planId ? [planId, q, like] : [q, like],
      );
      const costsRes = await executeSql<Record<string, unknown>>(
        planId
          ? `select id, plan_id, category, item, estimate, actual, claim_status
             from relocation_costs
             where archived_at is null and plan_id = $1::uuid
               and (search_vector @@ plainto_tsquery('english', $2) or item ilike $3 or category ilike $3)
             order by created_at desc
             limit 30`
          : `select id, plan_id, category, item, estimate, actual, claim_status
             from relocation_costs
             where archived_at is null
               and (search_vector @@ plainto_tsquery('english', $1) or item ilike $2 or category ilike $2)
             order by created_at desc
             limit 30`,
        planId ? [planId, q, like] : [q, like],
      );
      return NextResponse.json(
        {
          ok: true,
          tasks: tasksRes.rows.map(serializeTask),
          costs: costsRes.rows.map(serializeCost),
        },
        { headers: NO_STORE },
      );
    }

    const plansRes = await executeSql<Record<string, unknown>>(
      `select id, title, status, origin_city, origin_state, dest_city, dest_state, scenario,
              decision_on, notice_given_on, last_working_day, relieving_date,
              move_out_date, move_in_date, joining_date, budget_total,
              coalesce(contingency_pct, 10) as contingency_pct, automation_toggles,
              notes, tags, meta, created_at, updated_at, archived_at
       from relocation_plans
       where archived_at is null
       order by updated_at desc`,
    );
    const plans = plansRes.rows.map(serializePlan);
    const requestedPlanId = searchParams.get('planId');
    const activePlan =
      (requestedPlanId ? plans.find((p) => String(p.id) === requestedPlanId) : null) ??
      plans[0] ??
      null;

    if (isExport) {
      if (!activePlan) {
        return NextResponse.json(
          buildApiError('NOT_FOUND', 'No relocation plan found to export.'),
          { status: 404, headers: NO_STORE },
        );
      }
      const [tasksRes, costsRes] = await Promise.all([
        executeSql<Record<string, unknown>>(
          `select * from relocation_tasks where plan_id = $1::uuid and archived_at is null order by phase asc, sort_order asc`,
          [activePlan.id],
        ),
        executeSql<Record<string, unknown>>(
          `select * from relocation_costs where plan_id = $1::uuid and archived_at is null order by created_at asc`,
          [activePlan.id],
        ),
      ]);
      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: 'level2.relocation.export',
        target: String(activePlan.id),
        meta: {
          tasksCount: tasksRes.rows.length,
          costsCount: costsRes.rows.length,
          sessionId: guard.session.sid,
        },
        ip: guard.ip,
      });
      return NextResponse.json(
        {
          ok: true,
          schemaVersion: 1,
          module: 'relocation',
          exportedAt: new Date().toISOString(),
          plan: activePlan,
          tasks: tasksRes.rows.map(serializeTask),
          costs: costsRes.rows.map(serializeCost),
        },
        { headers: NO_STORE },
      );
    }

    const templatesRes = await executeSql<Record<string, unknown>>(
      `select id, key, phase, title, why, how_steps, docs_needed, mistakes, skip_consequence,
              ask_hr_script, official_link, link_verified, owner_default, due_anchor,
              due_offset_days, depends_on_keys, applies_if, est_time, est_cost_range,
              risk_level, linked_module, source, version, last_verified
       from relocation_templates
       where archived_at is null
       order by phase asc, key asc`,
    );

    let referenceAudit = auditRelocationReferenceTables(DEFAULT_RELOCATION_REFERENCE_TABLES);
    try {
      const resolvedSettings = await loadAllResolvedSettings();
      if (resolvedSettings.referenceData?.relocationReferenceTables) {
        referenceAudit = auditRelocationReferenceTables(
          resolvedSettings.referenceData.relocationReferenceTables,
        );
      }
    } catch {
      // Fall back to default reference table audit
    }

    if (!activePlan) {
      return NextResponse.json(
        {
          ok: true,
          plans: [],
          activePlan: null,
          tasks: [],
          costs: [],
          templates: templatesRes.rows.map((r) => ({
            ...r,
            last_verified: normalizeDateCol(r.last_verified),
          })),
          readiness: computePhaseReadiness([]),
          referenceAudit,
          costSummary: {
            budgetTotal: 0,
            totalEstimate: 0,
            totalActual: 0,
            selfActual: 0,
            employerActual: 0,
            reimbursablePending: 0,
            reimbursedTotal: 0,
          },
        },
        { headers: NO_STORE },
      );
    }

    const [tasksRes, costsRes] = await Promise.all([
      executeSql<Record<string, unknown>>(
        `select id, plan_id, template_key, phase, sort_order, title, why, how_steps, docs_needed,
                mistakes, skip_consequence, ask_hr_script, official_link, link_verified,
                est_time, est_cost_range, risk_level, linked_module, source, template_version,
                last_verified, due_anchor, due_offset_days, owner, due_date, status,
                blocked_reason, override_reason, depends_on, est_cost, actual_cost,
                evidence_links, notes, tags, meta, completed_at, created_at, updated_at
         from relocation_tasks
         where plan_id = $1::uuid and archived_at is null
         order by phase asc, sort_order asc, due_date asc nulls last, created_at asc`,
        [activePlan.id],
      ),
      executeSql<Record<string, unknown>>(
        `select id, plan_id, category, item, estimate, actual, paid_on, who_pays, reimbursable,
                claim_status, claim_deadline, reimbursed_on, receipt_ref, notes, tags, meta,
                created_at, updated_at
         from relocation_costs
         where plan_id = $1::uuid and archived_at is null
         order by created_at desc`,
        [activePlan.id],
      ),
    ]);

    const tasks = tasksRes.rows.map(serializeTask);
    const costs = costsRes.rows.map(serializeCost);

    const totalEstimate = costs.reduce((s, c) => s + Number(c.estimate || 0), 0);
    const totalActual = costs.reduce((s, c) => s + Number(c.actual || 0), 0);
    const selfActual = costs
      .filter((c) => c.who_pays === 'self')
      .reduce((s, c) => s + Number(c.actual || 0), 0);
    const employerActual = costs
      .filter((c) => c.who_pays === 'employer' || c.who_pays === 'shared')
      .reduce((s, c) => s + Number(c.actual || 0), 0);
    const reimbursablePending = costs
      .filter((c) => c.reimbursable && c.claim_status !== 'reimbursed' && c.claim_status !== 'rejected')
      .reduce((s, c) => s + Number(c.actual || c.estimate || 0), 0);
    const reimbursedTotal = costs
      .filter((c) => c.claim_status === 'reimbursed')
      .reduce((s, c) => s + Number(c.actual || 0), 0);

    return NextResponse.json(
      {
        ok: true,
        plans,
        activePlan,
        tasks,
        costs,
        templates: templatesRes.rows.map((r) => ({
          ...r,
          last_verified: normalizeDateCol(r.last_verified),
        })),
        readiness: computePhaseReadiness(tasks as unknown as RelocationTaskLike[]),
        referenceAudit,
        costSummary: {
          budgetTotal: Number(activePlan.budget_total ?? 0),
          totalEstimate,
          totalActual,
          selfActual,
          employerActual,
          reimbursablePending,
          reimbursedTotal,
        },
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    if (isDatabaseUnavailableError(err)) return dbUnavailableResponse();
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to load relocation workspace.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-write',
    maxPerMinute: 90,
  });
  if (!guard.ok) return guard.response;

  let rawBody: Record<string, unknown>;
  try {
    rawBody = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(buildApiError('INVALID_JSON', 'Invalid JSON body.'), {
      status: 400,
      headers: NO_STORE,
    });
  }

  try {
    await ensureDatabaseMigrated();
    const action = String(rawBody?.action || '');

    // 1. Wizard plan creation + template instantiation
    if (action === 'generate_plan') {
      const parsed = RelocationGeneratePlanSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError(
            'VALIDATION_ERROR',
            'Invalid relocation plan payload.',
            parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          ),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const piiWarning = detectUnmaskedIndianId(d.notes);
      if (piiWarning) {
        return NextResponse.json(buildApiError('DATA_MINIMISATION', piiWarning), {
          status: 400,
          headers: NO_STORE,
        });
      }

      const planRes = await executeSql<Record<string, unknown>>(
        `insert into relocation_plans (
           title, status, origin_city, origin_state, dest_city, dest_state, scenario,
           decision_on, notice_given_on, last_working_day, relieving_date,
           move_out_date, move_in_date, joining_date, budget_total, notes
         ) values (
           $1, $2, $3, $4, $5, $6, $7::jsonb,
           $8::date, $9::date, $10::date, $11::date,
           $12::date, $13::date, $14::date, $15, $16
         )
         returning *`,
        [
          d.title,
          d.status,
          d.origin_city,
          d.origin_state,
          d.dest_city,
          d.dest_state,
          JSON.stringify(d.scenario),
          d.anchors.decision_on,
          d.anchors.notice_given_on,
          d.anchors.last_working_day,
          d.anchors.relieving_date,
          d.anchors.move_out_date,
          d.anchors.move_in_date,
          d.anchors.joining_date,
          d.budget_total,
          d.notes,
        ],
      );
      const plan = serializePlan(planRes.rows[0]);

      await ensureFullRelocationTemplatesSeeded();
      const tmplRes = await executeSql<Record<string, unknown>>(
        `select * from relocation_templates where archived_at is null order by phase asc, key asc`,
      );
      const matching = tmplRes.rows.filter((t) =>
        matchesAppliesIf((t.applies_if ?? {}) as Record<string, unknown>, d.scenario as RelocationScenario),
      );

      // Pre-assign deterministic UUIDs per matching template key so depends_on_keys resolve cleanly
      const keyToUuid = new Map<string, string>();
      for (const t of matching) {
        keyToUuid.set(String(t.key), crypto.randomUUID());
      }

      const graphNodes = matching.map((t) => {
        const id = keyToUuid.get(String(t.key))!;
        const depKeys = Array.isArray(t.depends_on_keys) ? (t.depends_on_keys as string[]) : [];
        const dependsOn = depKeys
          .map((k) => keyToUuid.get(k))
          .filter((u): u is string => Boolean(u));
        return { id, dependsOn, template: t };
      });

      const cycleCheck = detectDependencyCycles(graphNodes);
      if (cycleCheck.hasCycle) {
        return NextResponse.json(
          buildApiError('DEPENDENCY_CYCLE', 'Template library contains a dependency cycle.'),
          { status: 400, headers: NO_STORE },
        );
      }

      const createdTasks: Record<string, unknown>[] = [];
      for (let idx = 0; idx < graphNodes.length; idx += 1) {
        const { id, dependsOn, template: t } = graphNodes[idx];
        const dueDate = computeDueDateFromAnchor(
          d.anchors,
          (t.due_anchor as AnchorDateKey | null) ?? null,
          Number(t.due_offset_days ?? 0),
        );
        const ins = await executeSql<Record<string, unknown>>(
          `insert into relocation_tasks (
             id, plan_id, template_key, phase, sort_order, title, why, how_steps, docs_needed,
             mistakes, skip_consequence, ask_hr_script, official_link, link_verified,
             est_time, est_cost_range, risk_level, linked_module, source, template_version,
             last_verified, due_anchor, due_offset_days, owner, due_date, status, depends_on
           ) values (
             $1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb,
             $10::jsonb, $11, $12, $13, $14,
             $15, $16, $17, $18, $19, $20,
             $21::date, $22, $23, $24, $25::date, 'todo', $26::uuid[]
           )
           returning *`,
          [
            id,
            plan.id,
            String(t.key),
            Number(t.phase),
            idx * 10,
            String(t.title),
            String(t.why ?? ''),
            JSON.stringify(t.how_steps ?? []),
            JSON.stringify(t.docs_needed ?? []),
            JSON.stringify(t.mistakes ?? []),
            String(t.skip_consequence ?? ''),
            String(t.ask_hr_script ?? ''),
            t.official_link ? String(t.official_link) : null,
            Boolean(t.link_verified),
            String(t.est_time ?? ''),
            String(t.est_cost_range ?? ''),
            String(t.risk_level ?? 'medium'),
            t.linked_module ? String(t.linked_module) : null,
            String(t.source ?? ''),
            Number(t.version ?? 1),
            normalizeDateCol(t.last_verified),
            t.due_anchor ? String(t.due_anchor) : null,
            Number(t.due_offset_days ?? 0),
            String(t.owner_default ?? 'me'),
            dueDate,
            dependsOn,
          ],
        );
        createdTasks.push(serializeTask(ins.rows[0]));
      }

      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: 'level2.relocation.plan.generate',
        target: String(plan.id),
        meta: { taskCount: createdTasks.length, sessionId: guard.session.sid },
        ip: guard.ip,
      });

      return NextResponse.json(
        { ok: true, plan, tasks: createdTasks },
        { status: 201, headers: NO_STORE },
      );
    }

    // 2. Anchor recompute preview or apply (before-and-after diff for todo tasks)
    if (action === 'recompute_preview' || action === 'recompute_apply') {
      const parsed = RelocationRecomputeSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError(
            'VALIDATION_ERROR',
            'Invalid anchor recompute request.',
            parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          ),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      if (d.notes) {
        const piiWarning = detectUnmaskedIndianId(d.notes);
        if (piiWarning) {
          return NextResponse.json(buildApiError('DATA_MINIMISATION', piiWarning), {
            status: 400,
            headers: NO_STORE,
          });
        }
      }

      const existingTasksRes = await executeSql<Record<string, unknown>>(
        `select id, title, phase, due_anchor, due_offset_days, due_date, status, risk_level, depends_on
         from relocation_tasks
         where plan_id = $1::uuid and archived_at is null
         order by phase asc, sort_order asc`,
        [d.planId],
      );
      const existingTasks = existingTasksRes.rows.map(serializeTask) as unknown as RelocationTaskLike[];
      const diff = computeAnchorRecomputeDiff(existingTasks, d.anchors);

      if (action === 'recompute_preview') {
        return NextResponse.json({ ok: true, diff }, { headers: NO_STORE });
      }

      // Apply plan anchor updates + optional scenario/fields + update ONLY todo task dates in diff
      await executeSql(
        `update relocation_plans
         set decision_on = $2::date,
             notice_given_on = $3::date,
             last_working_day = $4::date,
             relieving_date = $5::date,
             move_out_date = $6::date,
             move_in_date = $7::date,
             joining_date = $8::date,
             title = coalesce($9, title),
             origin_city = coalesce($10, origin_city),
             origin_state = coalesce($11, origin_state),
             dest_city = coalesce($12, dest_city),
             dest_state = coalesce($13, dest_state),
             budget_total = coalesce($14, budget_total),
             scenario = coalesce($15::jsonb, scenario),
             notes = coalesce($16, notes),
             updated_at = now()
         where id = $1::uuid and archived_at is null`,
        [
          d.planId,
          d.anchors.decision_on,
          d.anchors.notice_given_on,
          d.anchors.last_working_day,
          d.anchors.relieving_date,
          d.anchors.move_out_date,
          d.anchors.move_in_date,
          d.anchors.joining_date,
          d.title ?? null,
          d.origin_city ?? null,
          d.origin_state ?? null,
          d.dest_city ?? null,
          d.dest_state ?? null,
          d.budget_total ?? null,
          d.scenario ? JSON.stringify(d.scenario) : null,
          d.notes ?? null,
        ],
      );

      for (const item of diff.changes) {
        await executeSql(
          `update relocation_tasks
           set due_date = $2::date, updated_at = now()
           where id = $1::uuid and status = 'todo' and archived_at is null`,
          [item.taskId, item.nextDueDate],
        );
      }

      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: 'level2.relocation.anchors.recompute',
        target: d.planId,
        meta: { updatedTasks: diff.changes.length, sessionId: guard.session.sid },
        ip: guard.ip,
      });

      return NextResponse.json(
        { ok: true, appliedCount: diff.changes.length, diff },
        { headers: NO_STORE },
      );
    }

    // 3. Create custom task (with cycle detection + data minimisation)
    if (action === 'create_task') {
      const parsed = RelocationCreateTaskSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError(
            'VALIDATION_ERROR',
            'Invalid task payload.',
            parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          ),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const piiWarning = detectUnmaskedIndianId(d.notes);
      if (piiWarning) {
        return NextResponse.json(buildApiError('DATA_MINIMISATION', piiWarning), {
          status: 400,
          headers: NO_STORE,
        });
      }

      const newId = crypto.randomUUID();
      if (d.depends_on.length > 0) {
        const siblingsRes = await executeSql<{ id: string; depends_on: string[] | null }>(
          `select id::text, depends_on from relocation_tasks where plan_id = $1::uuid and archived_at is null`,
          [d.planId],
        );
        const nodes = [
          ...siblingsRes.rows.map((r) => ({ id: r.id, dependsOn: r.depends_on ?? [] })),
          { id: newId, dependsOn: d.depends_on },
        ];
        const cycle = detectDependencyCycles(nodes);
        if (cycle.hasCycle) {
          return NextResponse.json(
            buildApiError('DEPENDENCY_CYCLE', 'Task dependency would create a cycle.'),
            { status: 400, headers: NO_STORE },
          );
        }
      }

      const maxOrderRes = await executeSql<{ max_order: number | null }>(
        `select max(sort_order) as max_order from relocation_tasks where plan_id = $1::uuid`,
        [d.planId],
      );
      const nextOrder = Number(maxOrderRes.rows[0]?.max_order ?? 0) + 10;

      const ins = await executeSql<Record<string, unknown>>(
        `insert into relocation_tasks (
           id, plan_id, phase, sort_order, title, why, owner, due_date, due_anchor,
           due_offset_days, risk_level, est_cost, depends_on, notes, status
         ) values (
           $1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8::date, $9,
           $10, $11, $12, $13::uuid[], $14, 'todo'
         )
         returning *`,
        [
          newId,
          d.planId,
          d.phase,
          nextOrder,
          d.title,
          d.why,
          d.owner,
          d.due_date,
          d.due_anchor ?? null,
          d.due_offset_days,
          d.risk_level,
          d.est_cost,
          d.depends_on,
          d.notes,
        ],
      );
      return NextResponse.json(
        { ok: true, task: serializeTask(ins.rows[0]) },
        { status: 201, headers: NO_STORE },
      );
    }

    // 4. Bulk status change (enforcing dependency guard on 'doing')
    if (action === 'bulk_status') {
      const parsed = RelocationBulkStatusSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid bulk status payload.'),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      if (d.status === 'doing') {
        const allRes = await executeSql<Record<string, unknown>>(
          `select id, title, phase, status, depends_on from relocation_tasks where plan_id = $1::uuid and archived_at is null`,
          [d.planId],
        );
        const allTasks = allRes.rows.map(serializeTask) as unknown as RelocationTaskLike[];
        for (const tid of d.taskIds) {
          const target = allTasks.find((t) => t.id === tid);
          if (!target) continue;
          const check = checkCanStartTask(target, allTasks, d.override_reason);
          if (!check.allowed) {
            return NextResponse.json(
              {
                ...buildApiError(
                  'DEPENDENCY_OPEN',
                  `Cannot mark "${target.title}" as doing while upstream dependencies are open without an override reason.`,
                ),
                taskId: target.id,
                openDependencies: check.openDependencies,
              },
              { status: 409, headers: NO_STORE },
            );
          }
        }
      }

      const completedAtExpr = d.status === 'done' ? 'now()' : 'null';
      for (const tid of d.taskIds) {
        await executeSql(
          `update relocation_tasks
           set status = $2,
               blocked_reason = case when $2 = 'blocked' then coalesce($3, blocked_reason) else blocked_reason end,
               override_reason = case when $4 is not null and $4 <> '' then $4 else override_reason end,
               completed_at = ${completedAtExpr},
               updated_at = now()
           where id = $1::uuid and plan_id = $5::uuid and archived_at is null`,
          [tid, d.status, d.blocked_reason ?? null, d.override_reason ?? null, d.planId],
        );
      }
      return NextResponse.json(
        { ok: true, updatedCount: d.taskIds.length },
        { headers: NO_STORE },
      );
    }

    // 5. Drag-to-reorder persistence
    if (action === 'reorder_tasks') {
      const parsed = RelocationReorderTasksSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid task reorder payload.'),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      for (let i = 0; i < d.orderedTaskIds.length; i += 1) {
        await executeSql(
          `update relocation_tasks set sort_order = $2, updated_at = now()
           where id = $1::uuid and plan_id = $3::uuid`,
          [d.orderedTaskIds[i], i * 10, d.planId],
        );
      }
      return NextResponse.json({ ok: true, reordered: d.orderedTaskIds.length }, { headers: NO_STORE });
    }

    // 6. Create cost entry
    if (action === 'create_cost') {
      const parsed = RelocationCreateCostSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError(
            'VALIDATION_ERROR',
            'Invalid cost payload.',
            parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          ),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const piiWarning = detectUnmaskedIndianId(`${d.notes} ${d.receipt_ref}`);
      if (piiWarning) {
        return NextResponse.json(buildApiError('DATA_MINIMISATION', piiWarning), {
          status: 400,
          headers: NO_STORE,
        });
      }
      const ins = await executeSql<Record<string, unknown>>(
        `insert into relocation_costs (
           plan_id, category, item, estimate, actual, paid_on, who_pays,
           reimbursable, claim_status, claim_deadline, reimbursed_on, receipt_ref, notes
         ) values (
           $1::uuid, $2, $3, $4, $5, $6::date, $7,
           $8, $9, $10::date, $11::date, $12, $13
         )
         returning *`,
        [
          d.planId,
          d.category,
          d.item,
          d.estimate,
          d.actual,
          d.paid_on,
          d.who_pays,
          d.reimbursable,
          d.claim_status,
          d.claim_deadline,
          d.reimbursed_on,
          d.receipt_ref,
          d.notes,
        ],
      );
      return NextResponse.json(
        { ok: true, cost: serializeCost(ins.rows[0]) },
        { status: 201, headers: NO_STORE },
      );
    }

    // 7. Import relocation bundle JSON
    if (action === 'import_bundle') {
      const parsed = RelocationImportBundleSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid relocation import bundle.'),
          { status: 400, headers: NO_STORE },
        );
      }
      const { plan: rawPlan, tasks: rawTasks, costs: rawCosts } = parsed.data;
      const title = String(rawPlan.title || 'Imported Relocation Plan').trim().slice(0, 200);
      const notes = String(rawPlan.notes || '');
      const piiWarning = detectUnmaskedIndianId(notes);
      if (piiWarning) {
        return NextResponse.json(buildApiError('DATA_MINIMISATION', piiWarning), {
          status: 400,
          headers: NO_STORE,
        });
      }

      const scenario = {
        ...DEFAULT_RELOCATION_SCENARIO,
        ...(rawPlan.scenario && typeof rawPlan.scenario === 'object' ? rawPlan.scenario : {}),
      };
      const planRes = await executeSql<Record<string, unknown>>(
        `insert into relocation_plans (
           title, status, origin_city, origin_state, dest_city, dest_state, scenario,
           decision_on, notice_given_on, last_working_day, relieving_date,
           move_out_date, move_in_date, joining_date, budget_total, notes
         ) values (
           $1, $2, $3, $4, $5, $6, $7::jsonb,
           $8::date, $9::date, $10::date, $11::date,
           $12::date, $13::date, $14::date, $15, $16
         )
         returning *`,
        [
          title,
          ['planning', 'in_progress', 'done', 'archived'].includes(String(rawPlan.status))
            ? String(rawPlan.status)
            : 'planning',
          String(rawPlan.origin_city || '').slice(0, 120),
          String(rawPlan.origin_state || '').slice(0, 120),
          String(rawPlan.dest_city || '').slice(0, 120),
          String(rawPlan.dest_state || '').slice(0, 120),
          JSON.stringify(scenario),
          normalizeDateCol(rawPlan.decision_on),
          normalizeDateCol(rawPlan.notice_given_on),
          normalizeDateCol(rawPlan.last_working_day),
          normalizeDateCol(rawPlan.relieving_date),
          normalizeDateCol(rawPlan.move_out_date),
          normalizeDateCol(rawPlan.move_in_date),
          normalizeDateCol(rawPlan.joining_date),
          Number(rawPlan.budget_total ?? 0) || 0,
          notes,
        ],
      );
      const importedPlan = serializePlan(planRes.rows[0]);

      // Map old task IDs -> fresh UUIDs so dependencies survive export/import cleanly
      const oldToNewTaskId = new Map<string, string>();
      const preparedTasks = rawTasks.map((t, idx) => {
        const oldId = typeof t.id === 'string' && t.id ? t.id : `idx-${idx}`;
        const newId = crypto.randomUUID();
        oldToNewTaskId.set(oldId, newId);
        return { raw: t, newId, idx };
      });

      const cycleGraph = preparedTasks.map(({ raw, newId }) => ({
        id: newId,
        dependsOn: Array.isArray(raw.depends_on)
          ? raw.depends_on
              .map((dep) => oldToNewTaskId.get(String(dep)))
              .filter((u): u is string => Boolean(u))
          : [],
      }));
      const cycle = detectDependencyCycles(cycleGraph);
      if (cycle.hasCycle) {
        return NextResponse.json(
          buildApiError('DEPENDENCY_CYCLE', 'Imported tasks contain a circular dependency.'),
          { status: 400, headers: NO_STORE },
        );
      }

      let importedTasksCount = 0;
      for (let i = 0; i < preparedTasks.length; i += 1) {
        const { raw, newId } = preparedTasks[i];
        const taskNotes = String(raw.notes || '');
        const taskPii = detectUnmaskedIndianId(taskNotes);
        if (taskPii) {
          return NextResponse.json(buildApiError('DATA_MINIMISATION', taskPii), {
            status: 400,
            headers: NO_STORE,
          });
        }
        const depIds = cycleGraph[i].dependsOn;
        await executeSql(
          `insert into relocation_tasks (
             id, plan_id, template_key, phase, sort_order, title, why, how_steps, docs_needed,
             mistakes, skip_consequence, ask_hr_script, official_link, link_verified,
             est_time, est_cost_range, risk_level, linked_module, source, template_version,
             last_verified, due_anchor, due_offset_days, owner, due_date, status,
             blocked_reason, override_reason, depends_on, est_cost, actual_cost,
             evidence_links, notes
           ) values (
             $1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb,
             $10::jsonb, $11, $12, $13, $14,
             $15, $16, $17, $18, $19, $20,
             $21::date, $22, $23, $24, $25::date, $26,
             $27, $28, $29::uuid[], $30, $31,
             $32::jsonb, $33
           )`,
          [
            newId,
            importedPlan.id,
            raw.template_key ? String(raw.template_key) : null,
            Math.max(0, Math.min(8, Number(raw.phase ?? 0) || 0)),
            Number(raw.sort_order ?? i * 10) || i * 10,
            String(raw.title || 'Untitled Task').slice(0, 300),
            String(raw.why || ''),
            JSON.stringify(Array.isArray(raw.how_steps) ? raw.how_steps : []),
            JSON.stringify(Array.isArray(raw.docs_needed) ? raw.docs_needed : []),
            JSON.stringify(Array.isArray(raw.mistakes) ? raw.mistakes : []),
            String(raw.skip_consequence || ''),
            String(raw.ask_hr_script || ''),
            raw.official_link ? String(raw.official_link) : null,
            Boolean(raw.link_verified),
            String(raw.est_time || ''),
            String(raw.est_cost_range || ''),
            ['low', 'medium', 'high'].includes(String(raw.risk_level)) ? String(raw.risk_level) : 'medium',
            raw.linked_module ? String(raw.linked_module) : null,
            String(raw.source || ''),
            Number(raw.template_version ?? 1) || 1,
            normalizeDateCol(raw.last_verified),
            raw.due_anchor ? String(raw.due_anchor) : null,
            Number(raw.due_offset_days ?? 0) || 0,
            ['me', 'family', 'hr', 'landlord', 'mover', 'other'].includes(String(raw.owner))
              ? String(raw.owner)
              : 'me',
            normalizeDateCol(raw.due_date),
            ['todo', 'doing', 'blocked', 'done', 'skipped'].includes(String(raw.status))
              ? String(raw.status)
              : 'todo',
            String(raw.blocked_reason || ''),
            String(raw.override_reason || ''),
            depIds,
            Number(raw.est_cost ?? 0) || 0,
            Number(raw.actual_cost ?? 0) || 0,
            JSON.stringify(sanitizeEvidenceLinks(raw.evidence_links)),
            taskNotes,
          ],
        );
        importedTasksCount += 1;
      }

      let importedCostsCount = 0;
      for (const c of rawCosts) {
        const cNotes = String(c.notes || '');
        const cRef = String(c.receipt_ref || '');
        const cPii = detectUnmaskedIndianId(`${cNotes} ${cRef}`);
        if (cPii) {
          return NextResponse.json(buildApiError('DATA_MINIMISATION', cPii), {
            status: 400,
            headers: NO_STORE,
          });
        }
        await executeSql(
          `insert into relocation_costs (
             plan_id, category, item, estimate, actual, paid_on, who_pays,
             reimbursable, claim_status, claim_deadline, reimbursed_on, receipt_ref, notes
           ) values (
             $1::uuid, $2, $3, $4, $5, $6::date, $7,
             $8, $9, $10::date, $11::date, $12, $13
           )`,
          [
            importedPlan.id,
            String(c.category || 'other').slice(0, 80),
            String(c.item || 'Imported Cost').slice(0, 240),
            Number(c.estimate ?? 0) || 0,
            Number(c.actual ?? 0) || 0,
            normalizeDateCol(c.paid_on),
            ['self', 'employer', 'shared'].includes(String(c.who_pays)) ? String(c.who_pays) : 'self',
            Boolean(c.reimbursable),
            ['not_applicable', 'draft', 'submitted', 'approved', 'reimbursed', 'rejected'].includes(
              String(c.claim_status),
            )
              ? String(c.claim_status)
              : 'not_applicable',
            normalizeDateCol(c.claim_deadline),
            normalizeDateCol(c.reimbursed_on),
            cRef.slice(0, 300),
            cNotes.slice(0, 2000),
          ],
        );
        importedCostsCount += 1;
      }

      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: 'level2.relocation.import',
        target: String(importedPlan.id),
        meta: {
          tasksCount: importedTasksCount,
          costsCount: importedCostsCount,
          sessionId: guard.session.sid,
        },
        ip: guard.ip,
      });

      return NextResponse.json(
        {
          ok: true,
          plan: importedPlan,
          importedTasksCount,
          importedCostsCount,
        },
        { status: 201, headers: NO_STORE },
      );
    }

    return NextResponse.json(
      buildApiError('UNKNOWN_ACTION', `Unsupported relocation action "${action}".`),
      { status: 400, headers: NO_STORE },
    );
  } catch (err) {
    if (isDatabaseUnavailableError(err)) return dbUnavailableResponse();
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Failed to process relocation write.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function PATCH(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-write',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(buildApiError('INVALID_JSON', 'Invalid JSON body.'), {
      status: 400,
      headers: NO_STORE,
    });
  }

  const parsed = PatchEntitySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      buildApiError(
        'VALIDATION_ERROR',
        'Invalid update payload.',
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      ),
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    await ensureDatabaseMigrated();
    const d = parsed.data;

    if (d.entity === 'plan') {
      if (d.notes) {
        const pii = detectUnmaskedIndianId(d.notes);
        if (pii) {
          return NextResponse.json(buildApiError('DATA_MINIMISATION', pii), {
            status: 400,
            headers: NO_STORE,
          });
        }
      }
      const res = await executeSql<Record<string, unknown>>(
        `update relocation_plans
         set title = coalesce($2, title),
             status = coalesce($3, status),
             origin_city = coalesce($4, origin_city),
             origin_state = coalesce($5, origin_state),
             dest_city = coalesce($6, dest_city),
             dest_state = coalesce($7, dest_state),
             budget_total = coalesce($8, budget_total),
             contingency_pct = coalesce($9, contingency_pct),
             notes = coalesce($10, notes),
             updated_at = now()
         where id = $1::uuid and archived_at is null
         returning *`,
        [
          d.id,
          d.title ?? null,
          d.status ?? null,
          d.origin_city ?? null,
          d.origin_state ?? null,
          d.dest_city ?? null,
          d.dest_state ?? null,
          d.budget_total ?? null,
          d.contingency_pct ?? null,
          d.notes ?? null,
        ],
      );
      if (res.rows.length === 0) {
        return NextResponse.json(buildApiError('NOT_FOUND', 'Plan not found.'), {
          status: 404,
          headers: NO_STORE,
        });
      }
      return NextResponse.json({ ok: true, plan: serializePlan(res.rows[0]) }, { headers: NO_STORE });
    }

    if (d.entity === 'task') {
      if (d.notes) {
        const pii = detectUnmaskedIndianId(d.notes);
        if (pii) {
          return NextResponse.json(buildApiError('DATA_MINIMISATION', pii), {
            status: 400,
            headers: NO_STORE,
          });
        }
      }

      const currentRes = await executeSql<Record<string, unknown>>(
        `select * from relocation_tasks where id = $1::uuid and archived_at is null`,
        [d.id],
      );
      if (currentRes.rows.length === 0) {
        return NextResponse.json(buildApiError('NOT_FOUND', 'Task not found.'), {
          status: 404,
          headers: NO_STORE,
        });
      }
      const currentTask = serializeTask(currentRes.rows[0]);
      const planId = String(currentTask.plan_id);

      const siblingsRes = await executeSql<Record<string, unknown>>(
        `select id, title, phase, status, depends_on from relocation_tasks where plan_id = $1::uuid and archived_at is null`,
        [planId],
      );
      const siblings = siblingsRes.rows.map(serializeTask) as unknown as RelocationTaskLike[];

      // Cycle detection when depends_on is modified
      if (d.depends_on !== undefined) {
        const graph = siblings.map((t) => ({
          id: t.id,
          dependsOn: t.id === d.id ? d.depends_on! : (t.depends_on ?? []),
        }));
        const cycle = detectDependencyCycles(graph);
        if (cycle.hasCycle) {
          return NextResponse.json(
            buildApiError('DEPENDENCY_CYCLE', 'Updating dependencies would create a cycle.'),
            { status: 400, headers: NO_STORE },
          );
        }
      }

      // Open dependency guard when moving to 'doing'
      const nextStatus = (d.status ?? currentTask.status) as RelocationTaskStatus;
      const nextDependsOn = d.depends_on ?? (currentTask.depends_on as string[]);
      if (nextStatus === 'doing') {
        const override = d.override_reason ?? String(currentTask.override_reason || '');
        const check = checkCanStartTask({ id: d.id, depends_on: nextDependsOn }, siblings, override);
        if (!check.allowed) {
          return NextResponse.json(
            {
              ...buildApiError(
                'DEPENDENCY_OPEN',
                'Cannot mark task as doing while upstream dependencies remain open unless an override reason is provided.',
              ),
              openDependencies: check.openDependencies,
            },
            { status: 409, headers: NO_STORE },
          );
        }
      }

      const sanitizedLinks =
        d.evidence_links !== undefined ? JSON.stringify(sanitizeEvidenceLinks(d.evidence_links)) : null;

      const res = await executeSql<Record<string, unknown>>(
        `update relocation_tasks
         set title = coalesce($2, title),
             phase = coalesce($3, phase),
             owner = coalesce($4, owner),
             due_date = case when $5::boolean then $6::date else due_date end,
             status = coalesce($7, status),
             blocked_reason = coalesce($8, blocked_reason),
             override_reason = coalesce($9, override_reason),
             depends_on = coalesce($10::uuid[], depends_on),
             est_cost = coalesce($11, est_cost),
             actual_cost = coalesce($12, actual_cost),
             evidence_links = coalesce($13::jsonb, evidence_links),
             notes = coalesce($14, notes),
             completed_at = case
               when $7 = 'done' then coalesce(completed_at, now())
               when $7 is not null and $7 <> 'done' then null
               else completed_at
             end,
             updated_at = now()
         where id = $1::uuid and archived_at is null
         returning *`,
        [
          d.id,
          d.title ?? null,
          d.phase ?? null,
          d.owner ?? null,
          d.due_date !== undefined,
          d.due_date ?? null,
          d.status ?? null,
          d.blocked_reason ?? null,
          d.override_reason ?? null,
          d.depends_on ?? null,
          d.est_cost ?? null,
          d.actual_cost ?? null,
          sanitizedLinks,
          d.notes ?? null,
        ],
      );

      if (d.override_reason && d.override_reason.trim()) {
        await writeDatabaseAuditLog({
          actor: guard.session.role,
          action: 'level2.relocation.task.dependency_override',
          target: d.id,
          meta: { status: nextStatus, sessionId: guard.session.sid },
          ip: guard.ip,
        });
      }

      return NextResponse.json({ ok: true, task: serializeTask(res.rows[0]) }, { headers: NO_STORE });
    }

    // Cost update
    const pii = detectUnmaskedIndianId(`${d.notes ?? ''} ${d.receipt_ref ?? ''}`);
    if (pii) {
      return NextResponse.json(buildApiError('DATA_MINIMISATION', pii), {
        status: 400,
        headers: NO_STORE,
      });
    }
    const res = await executeSql<Record<string, unknown>>(
      `update relocation_costs
       set category = coalesce($2, category),
           item = coalesce($3, item),
           estimate = coalesce($4, estimate),
           actual = coalesce($5, actual),
           paid_on = case when $6::boolean then $7::date else paid_on end,
           who_pays = coalesce($8, who_pays),
           reimbursable = coalesce($9, reimbursable),
           claim_status = coalesce($10, claim_status),
           claim_deadline = case when $11::boolean then $12::date else claim_deadline end,
           reimbursed_on = case when $13::boolean then $14::date else reimbursed_on end,
           receipt_ref = coalesce($15, receipt_ref),
           notes = coalesce($16, notes),
           updated_at = now()
       where id = $1::uuid and archived_at is null
       returning *`,
      [
        d.id,
        d.category ?? null,
        d.item ?? null,
        d.estimate ?? null,
        d.actual ?? null,
        d.paid_on !== undefined,
        d.paid_on ?? null,
        d.who_pays ?? null,
        d.reimbursable ?? null,
        d.claim_status ?? null,
        d.claim_deadline !== undefined,
        d.claim_deadline ?? null,
        d.reimbursed_on !== undefined,
        d.reimbursed_on ?? null,
        d.receipt_ref ?? null,
        d.notes ?? null,
      ],
    );
    if (res.rows.length === 0) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Cost entry not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }
    return NextResponse.json({ ok: true, cost: serializeCost(res.rows[0]) }, { headers: NO_STORE });
  } catch (err) {
    if (isDatabaseUnavailableError(err)) return dbUnavailableResponse();
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Failed to update relocation record.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-write',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(buildApiError('INVALID_JSON', 'Invalid JSON body.'), {
      status: 400,
      headers: NO_STORE,
    });
  }
  const parsed = DeleteEntitySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(buildApiError('VALIDATION_ERROR', 'Invalid delete payload.'), {
      status: 400,
      headers: NO_STORE,
    });
  }

  try {
    await ensureDatabaseMigrated();
    const { entity, id } = parsed.data;
    const tableSql =
      entity === 'plan'
        ? 'update relocation_plans set archived_at = now(), status = \'archived\', updated_at = now() where id = $1::uuid and archived_at is null returning id'
        : entity === 'task'
          ? 'update relocation_tasks set archived_at = now(), updated_at = now() where id = $1::uuid and archived_at is null returning id'
          : 'update relocation_costs set archived_at = now(), updated_at = now() where id = $1::uuid and archived_at is null returning id';

    const res = await executeSql<{ id: string }>(tableSql, [id]);
    if (res.rows.length === 0) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Record not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }
    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: `level2.relocation.${entity}.archive`,
      target: id,
      meta: { sessionId: guard.session.sid },
      ip: guard.ip,
    });
    return NextResponse.json({ ok: true, id }, { headers: NO_STORE });
  } catch (err) {
    if (isDatabaseUnavailableError(err)) return dbUnavailableResponse();
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Failed to archive relocation record.'),
      { status: 500, headers: NO_STORE },
    );
  }
}
