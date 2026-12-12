import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { executeSql, isDatabaseUnavailableError } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { buildApiError } from '../../../../src/db/validation';
import { loadAllResolvedSettings } from '../../../../src/lib/admin-settings';
import { DEFAULT_EXIT_SETTLEMENT_REFERENCE } from '../../../../src/lib/admin-types';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import { detectUnmaskedIndianId, minimiseIdToLast4 } from '../../../../src/lib/relocation-engine';
import {
  DEFAULT_FORM12B_SUMMARY,
  DEFAULT_INSURANCE_BENEFITS,
  DEFAULT_PF_UAN_CHECKLIST,
  FNF_COMPONENT_DEFAULTS,
  buildDefaultExitTaxDocuments,
  buildEscalationDrafts,
  computeExitClocks,
  computeLastWorkingDay,
  reconcileFnfStatement,
  type ClockAStartMode,
  type FnfComponentType,
  type FnfDirection,
  type FnfItemLike,
  type FnfStatus,
} from '../../../../src/lib/relocation-exit-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

const OptionalIsoDateSchema = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v && v.trim() ? v.trim() : null));

const UpsertExitPlanSchema = z.object({
  action: z.literal('upsert_exit_plan'),
  planId: z.string().uuid(),
  resignation_letter_date: OptionalIsoDateSchema,
  notice_period_days: z.coerce.number().int().min(0).max(365).optional(),
  buyout_option: z.enum(['none', 'employer_waiver', 'employee_buyout', 'partial_buyout']).optional(),
  buyout_cost: z.coerce.number().min(0).max(1_000_000_000).optional(),
  last_working_day: OptionalIsoDateSchema,
  leave_balance_days: z.coerce.number().min(0).max(500).optional(),
  early_release_status: z.enum(['not_requested', 'requested', 'approved', 'declined']).optional(),
  relieving_date: OptionalIsoDateSchema,
  company_fnf_policy_days: z.coerce.number().int().min(0).max(365).optional(),
  clock_a_start_mode: z.enum(['last_working_day', 'relieving_date', 'custom']).optional(),
  clock_a_custom_start: OptionalIsoDateSchema,
  gratuity_payable_date: OptionalIsoDateSchema,
  legal_entity_checklist: z.record(z.string(), z.unknown()).optional(),
  offboarding_hygiene: z.record(z.string(), z.unknown()).optional(),
  calculator_inputs: z.record(z.string(), z.unknown()).optional(),
  tax_documents: z.array(z.record(z.string(), z.unknown())).max(40).optional(),
  form12b_summary: z.record(z.string(), z.unknown()).optional(),
  pf_uan_checklist: z.record(z.string(), z.unknown()).optional(),
  insurance_benefits: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().max(4000).optional(),
  syncAnchors: z.boolean().optional(),
});

const CreateHandoverSchema = z.object({
  action: z.literal('create_handover'),
  planId: z.string().uuid(),
  category: z.enum(['responsibility', 'project', 'shared_account', 'credential', 'asset']).default('responsibility'),
  title: z.string().trim().min(1).max(240),
  receiver_name: z.string().trim().max(120).default(''),
  status: z.enum(['todo', 'in_progress', 'handed_over', 'verified']).default('todo'),
  due_date: OptionalIsoDateSchema,
  evidence_ref: z.string().trim().max(300).default(''),
  linked_module: z.enum(['work-journal', 'knowledge-base', 'operations', 'vault']).nullable().optional(),
  linked_record_ref: z.string().trim().max(200).default(''),
  notes: z.string().max(2000).default(''),
});

const CreateFnfSchema = z.object({
  action: z.literal('create_fnf'),
  planId: z.string().uuid(),
  component_type: z.enum([
    'final_salary',
    'leave_encashment',
    'bonus_variable',
    'gratuity',
    'notice_pay_recovery',
    'relocation_clawback',
    'pending_reimbursements',
    'loan_advance_recovery',
    'share_plan',
    'other',
  ]),
  label: z.string().trim().min(1).max(240),
  direction: z.enum(['credit', 'deduction']).default('credit'),
  expected_amount: z.coerce.number().min(0).max(1_000_000_000).default(0),
  statement_amount: z.union([z.coerce.number().min(0).max(1_000_000_000), z.null()]).optional(),
  actual_amount: z.coerce.number().min(0).max(1_000_000_000).default(0),
  calc_source: z.enum(['calculated', 'manual']).default('manual'),
  received_date: OptionalIsoDateSchema,
  status: z.enum(['expected', 'statement_received', 'received', 'disputed', 'waived']).default('expected'),
  evidence_attachment_id: z.string().trim().max(300).default(''),
  discrepancy_flag: z.boolean().optional(),
  notes: z.string().max(2000).default(''),
});

const SeedDefaultFnfSchema = z.object({
  action: z.literal('seed_default_fnf'),
  planId: z.string().uuid(),
});

const ApplyCalculatorSchema = z.object({
  action: z.literal('apply_calculator_to_fnf'),
  planId: z.string().uuid(),
  component_type: z.enum([
    'final_salary',
    'leave_encashment',
    'bonus_variable',
    'gratuity',
    'notice_pay_recovery',
    'relocation_clawback',
  ]),
  label: z.string().trim().min(1).max(240),
  direction: z.enum(['credit', 'deduction']),
  expected_amount: z.coerce.number().min(0).max(1_000_000_000),
  notes: z.string().max(2000).default(''),
});

const PatchEntitySchema = z.discriminatedUnion('entity', [
  z.object({
    entity: z.literal('handover'),
    id: z.string().uuid(),
    category: z.enum(['responsibility', 'project', 'shared_account', 'credential', 'asset']).optional(),
    title: z.string().trim().min(1).max(240).optional(),
    receiver_name: z.string().trim().max(120).optional(),
    status: z.enum(['todo', 'in_progress', 'handed_over', 'verified']).optional(),
    due_date: OptionalIsoDateSchema,
    evidence_ref: z.string().trim().max(300).optional(),
    linked_module: z.enum(['work-journal', 'knowledge-base', 'operations', 'vault']).nullable().optional(),
    linked_record_ref: z.string().trim().max(200).optional(),
    notes: z.string().max(2000).optional(),
  }),
  z.object({
    entity: z.literal('fnf'),
    id: z.string().uuid(),
    label: z.string().trim().min(1).max(240).optional(),
    direction: z.enum(['credit', 'deduction']).optional(),
    expected_amount: z.coerce.number().min(0).max(1_000_000_000).optional(),
    statement_amount: z.union([z.coerce.number().min(0).max(1_000_000_000), z.null()]).optional(),
    actual_amount: z.coerce.number().min(0).max(1_000_000_000).optional(),
    calc_source: z.enum(['calculated', 'manual']).optional(),
    received_date: OptionalIsoDateSchema,
    status: z.enum(['expected', 'statement_received', 'received', 'disputed', 'waived']).optional(),
    evidence_attachment_id: z.string().trim().max(300).optional(),
    discrepancy_flag: z.boolean().optional(),
    notes: z.string().max(2000).optional(),
  }),
]);

const DeleteEntitySchema = z.object({
  entity: z.enum(['handover', 'fnf']),
  id: z.string().uuid(),
});

function normalizeDateCol(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function sanitizeJsonStringsForPii(obj: unknown): string | null {
  if (!obj) return null;
  const serialized = typeof obj === 'string' ? obj : JSON.stringify(obj);
  return detectUnmaskedIndianId(serialized);
}

function maskPfAndInsuranceFields(
  pfInput: Record<string, unknown> | undefined,
  insInput: Record<string, unknown> | undefined,
) {
  const pf = pfInput ? { ...pfInput } : undefined;
  if (pf) {
    if (typeof pf.uanLast4 === 'string' && pf.uanLast4.trim()) {
      pf.uanLast4 = minimiseIdToLast4(pf.uanLast4) ?? '';
    }
    if (typeof pf.claimIdLast4 === 'string' && pf.claimIdLast4.trim()) {
      pf.claimIdLast4 = minimiseIdToLast4(pf.claimIdLast4) ?? '';
    }
  }
  const ins = insInput ? { ...insInput } : undefined;
  if (ins) {
    if (typeof ins.npsPranLast4 === 'string' && ins.npsPranLast4.trim()) {
      ins.npsPranLast4 = minimiseIdToLast4(ins.npsPranLast4) ?? '';
    }
  }
  return { pf, ins };
}

function serializeExitPlan(
  row: Record<string, unknown> | null,
  planRow: Record<string, unknown>,
  ref: typeof DEFAULT_EXIT_SETTLEMENT_REFERENCE,
) {
  const resignationDate = normalizeDateCol(row?.resignation_letter_date ?? planRow.notice_given_on);
  const noticePeriodDays = Number(row?.notice_period_days ?? 60);
  const computedLwd = computeLastWorkingDay(resignationDate, noticePeriodDays);
  const lastWorkingDay = normalizeDateCol(row?.last_working_day ?? planRow.last_working_day) ?? computedLwd;
  const relievingDate = normalizeDateCol(row?.relieving_date ?? planRow.relieving_date);

  const rawDocs = Array.isArray(row?.tax_documents) && row.tax_documents.length > 0
    ? row.tax_documents
    : buildDefaultExitTaxDocuments(ref);

  return {
    id: row?.id ? String(row.id) : null,
    plan_id: String(planRow.id),
    resignation_letter_date: resignationDate,
    notice_period_days: noticePeriodDays,
    computed_last_working_day: computedLwd,
    buyout_option: String(row?.buyout_option ?? 'none'),
    buyout_cost: Number(row?.buyout_cost ?? 0),
    last_working_day: lastWorkingDay,
    leave_balance_days: Number(row?.leave_balance_days ?? 0),
    early_release_status: String(row?.early_release_status ?? 'not_requested'),
    relieving_date: relievingDate,
    company_fnf_policy_days: Number(row?.company_fnf_policy_days ?? ref.wagesClock.defaultCompanyPolicyDays),
    clock_a_start_mode: String(row?.clock_a_start_mode ?? 'last_working_day') as ClockAStartMode,
    clock_a_custom_start: normalizeDateCol(row?.clock_a_custom_start),
    gratuity_payable_date: normalizeDateCol(row?.gratuity_payable_date),
    legal_entity_checklist:
      row?.legal_entity_checklist && typeof row.legal_entity_checklist === 'object'
        ? row.legal_entity_checklist
        : {},
    offboarding_hygiene:
      row?.offboarding_hygiene && typeof row.offboarding_hygiene === 'object'
        ? row.offboarding_hygiene
        : {},
    calculator_inputs:
      row?.calculator_inputs && typeof row.calculator_inputs === 'object'
        ? row.calculator_inputs
        : {},
    tax_documents: rawDocs,
    form12b_summary: {
      ...DEFAULT_FORM12B_SUMMARY,
      ...(row?.form12b_summary && typeof row.form12b_summary === 'object' ? row.form12b_summary : {}),
    },
    pf_uan_checklist: {
      ...DEFAULT_PF_UAN_CHECKLIST,
      ...(row?.pf_uan_checklist && typeof row.pf_uan_checklist === 'object' ? row.pf_uan_checklist : {}),
    },
    insurance_benefits: {
      ...DEFAULT_INSURANCE_BENEFITS,
      ...(row?.insurance_benefits && typeof row.insurance_benefits === 'object'
        ? row.insurance_benefits
        : {}),
    },
    notes: String(row?.notes ?? ''),
    updated_at: row?.updated_at ? String(row.updated_at) : null,
  };
}

function serializeHandover(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    plan_id: String(row.plan_id),
    category: String(row.category ?? 'responsibility'),
    title: String(row.title ?? ''),
    receiver_name: String(row.receiver_name ?? ''),
    status: String(row.status ?? 'todo'),
    due_date: normalizeDateCol(row.due_date),
    evidence_ref: String(row.evidence_ref ?? ''),
    linked_module: row.linked_module ? String(row.linked_module) : null,
    linked_record_ref: String(row.linked_record_ref ?? ''),
    notes: String(row.notes ?? ''),
    created_at: row.created_at ? String(row.created_at) : null,
    updated_at: row.updated_at ? String(row.updated_at) : null,
  };
}

function serializeFnf(row: Record<string, unknown>): FnfItemLike & {
  plan_id: string;
  calc_source: string;
  received_date: string | null;
  evidence_attachment_id: string;
  notes: string;
} {
  return {
    id: String(row.id),
    plan_id: String(row.plan_id),
    component_type: String(row.component_type ?? 'other') as FnfComponentType,
    label: String(row.label ?? ''),
    direction: String(row.direction ?? 'credit') as FnfDirection,
    expected_amount: Number(row.expected_amount ?? 0),
    statement_amount:
      row.statement_amount === null || row.statement_amount === undefined
        ? null
        : Number(row.statement_amount),
    actual_amount: Number(row.actual_amount ?? 0),
    calc_source: String(row.calc_source ?? 'manual'),
    received_date: normalizeDateCol(row.received_date),
    status: String(row.status ?? 'expected') as FnfStatus,
    evidence_attachment_id: String(row.evidence_attachment_id ?? ''),
    discrepancy_flag: Boolean(row.discrepancy_flag),
    notes: String(row.notes ?? ''),
  };
}

function dbUnavailableResponse() {
  return NextResponse.json(
    buildApiError('DB_UNAVAILABLE', 'Database is temporarily unavailable. Please retry.'),
    { status: 503, headers: NO_STORE },
  );
}

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    requireCsrf: false,
    routeKey: 'relocation-exit-read',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  const { searchParams } = new URL(request.url);
  const planId = searchParams.get('planId');
  if (!planId || !/^[0-9a-f-]{36}$/i.test(planId)) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'Valid planId UUID is required.'),
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    await ensureDatabaseMigrated();
    const [{ referenceData }, planRes] = await Promise.all([
      loadAllResolvedSettings(),
      executeSql<Record<string, unknown>>(
        `select id, title, scenario, notice_given_on, last_working_day, relieving_date, joining_date
         from relocation_plans
         where id = $1::uuid and archived_at is null`,
        [planId],
      ),
    ]);

    if (planRes.rows.length === 0) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation plan not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }
    const planRow = planRes.rows[0];
    const exitRef = referenceData.exitSettlement ?? DEFAULT_EXIT_SETTLEMENT_REFERENCE;

    const [exitRes, handoverRes, fnfRes] = await Promise.all([
      executeSql<Record<string, unknown>>(
        `select * from relocation_exit_plans where plan_id = $1::uuid and archived_at is null`,
        [planId],
      ),
      executeSql<Record<string, unknown>>(
        `select * from relocation_handover_items
         where plan_id = $1::uuid and archived_at is null
         order by due_date asc nulls last, created_at asc`,
        [planId],
      ),
      executeSql<Record<string, unknown>>(
        `select * from relocation_fnf_items
         where plan_id = $1::uuid and archived_at is null
         order by direction asc, created_at asc`,
        [planId],
      ),
    ]);

    const exitPlan = serializeExitPlan(exitRes.rows[0] ?? null, planRow, exitRef);
    const handoverItems = handoverRes.rows.map(serializeHandover);
    const fnfItems = fnfRes.rows.map(serializeFnf);

    const todayIso = new Date().toISOString().slice(0, 10);
    const clocks = computeExitClocks(
      {
        lastWorkingDay: exitPlan.last_working_day,
        relievingDate: exitPlan.relieving_date,
        clockAStartMode: exitPlan.clock_a_start_mode,
        clockACustomStart: exitPlan.clock_a_custom_start,
        gratuityPayableDate: exitPlan.gratuity_payable_date,
        companyFnfPolicyDays: exitPlan.company_fnf_policy_days,
      },
      todayIso,
      exitRef,
    );
    const reconciliation = reconcileFnfStatement(fnfItems);
    const discrepancySummary = reconciliation.lines
      .filter((l) => l.hasDiscrepancy)
      .map((l) => `${l.label}: ${l.reason}`)
      .join('; ');
    const escalationDrafts = buildEscalationDrafts({
      planTitle: String(planRow.title ?? 'Relocation'),
      lastWorkingDay: exitPlan.last_working_day,
      relievingDate: exitPlan.relieving_date,
      expectedNetInr: reconciliation.expectedNet,
      clocks,
      discrepancySummary,
    });

    return NextResponse.json(
      {
        ok: true,
        exitPlan,
        handoverItems,
        fnfItems,
        clocks,
        reconciliation,
        escalationDrafts,
        referenceData: exitRef,
        legalEntityChange: Boolean(
          planRow.scenario &&
            typeof planRow.scenario === 'object' &&
            (planRow.scenario as Record<string, unknown>).legal_entity_change,
        ),
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    if (isDatabaseUnavailableError(err)) return dbUnavailableResponse();
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to load Exit & Settlement workspace.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-exit-write',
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

    if (action === 'upsert_exit_plan') {
      const parsed = UpsertExitPlanSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError(
            'VALIDATION_ERROR',
            'Invalid exit plan payload.',
            parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          ),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const { pf, ins } = maskPfAndInsuranceFields(d.pf_uan_checklist, d.insurance_benefits);

      const piiWarning =
        detectUnmaskedIndianId(d.notes) ||
        sanitizeJsonStringsForPii(d.tax_documents) ||
        sanitizeJsonStringsForPii(d.form12b_summary) ||
        sanitizeJsonStringsForPii(pf) ||
        sanitizeJsonStringsForPii(ins);
      if (piiWarning) {
        return NextResponse.json(buildApiError('DATA_MINIMISATION', piiWarning), {
          status: 400,
          headers: NO_STORE,
        });
      }

      const existingRes = await executeSql<Record<string, unknown>>(
        `select * from relocation_exit_plans where plan_id = $1::uuid`,
        [d.planId],
      );
      const prev = existingRes.rows[0] ?? null;

      const resignationDate =
        d.resignation_letter_date !== undefined
          ? d.resignation_letter_date
          : normalizeDateCol(prev?.resignation_letter_date);
      const noticeDays = d.notice_period_days ?? Number(prev?.notice_period_days ?? 60);
      const lwd =
        d.last_working_day !== undefined
          ? d.last_working_day
          : normalizeDateCol(prev?.last_working_day) ??
            computeLastWorkingDay(resignationDate, noticeDays);
      const relievingDate =
        d.relieving_date !== undefined ? d.relieving_date : normalizeDateCol(prev?.relieving_date);

      const upsertRes = await executeSql<Record<string, unknown>>(
        `insert into relocation_exit_plans (
           plan_id, resignation_letter_date, notice_period_days, buyout_option, buyout_cost,
           last_working_day, leave_balance_days, early_release_status, relieving_date,
           company_fnf_policy_days, clock_a_start_mode, clock_a_custom_start, gratuity_payable_date,
           legal_entity_checklist, offboarding_hygiene, calculator_inputs, tax_documents,
           form12b_summary, pf_uan_checklist, insurance_benefits, notes, updated_at
         ) values (
           $1::uuid, $2::date, $3, $4, $5,
           $6::date, $7, $8, $9::date,
           $10, $11, $12::date, $13::date,
           $14::jsonb, $15::jsonb, $16::jsonb, $17::jsonb,
           $18::jsonb, $19::jsonb, $20::jsonb, $21, now()
         )
         on conflict (plan_id) do update set
           resignation_letter_date = excluded.resignation_letter_date,
           notice_period_days = excluded.notice_period_days,
           buyout_option = excluded.buyout_option,
           buyout_cost = excluded.buyout_cost,
           last_working_day = excluded.last_working_day,
           leave_balance_days = excluded.leave_balance_days,
           early_release_status = excluded.early_release_status,
           relieving_date = excluded.relieving_date,
           company_fnf_policy_days = excluded.company_fnf_policy_days,
           clock_a_start_mode = excluded.clock_a_start_mode,
           clock_a_custom_start = excluded.clock_a_custom_start,
           gratuity_payable_date = excluded.gratuity_payable_date,
           legal_entity_checklist = excluded.legal_entity_checklist,
           offboarding_hygiene = excluded.offboarding_hygiene,
           calculator_inputs = excluded.calculator_inputs,
           tax_documents = excluded.tax_documents,
           form12b_summary = excluded.form12b_summary,
           pf_uan_checklist = excluded.pf_uan_checklist,
           insurance_benefits = excluded.insurance_benefits,
           notes = excluded.notes,
           archived_at = null,
           updated_at = now()
         returning *`,
        [
          d.planId,
          resignationDate,
          noticeDays,
          d.buyout_option ?? String(prev?.buyout_option ?? 'none'),
          d.buyout_cost ?? Number(prev?.buyout_cost ?? 0),
          lwd,
          d.leave_balance_days ?? Number(prev?.leave_balance_days ?? 0),
          d.early_release_status ?? String(prev?.early_release_status ?? 'not_requested'),
          relievingDate,
          d.company_fnf_policy_days ?? Number(prev?.company_fnf_policy_days ?? 45),
          d.clock_a_start_mode ?? String(prev?.clock_a_start_mode ?? 'last_working_day'),
          d.clock_a_custom_start !== undefined
            ? d.clock_a_custom_start
            : normalizeDateCol(prev?.clock_a_custom_start),
          d.gratuity_payable_date !== undefined
            ? d.gratuity_payable_date
            : normalizeDateCol(prev?.gratuity_payable_date),
          JSON.stringify(d.legal_entity_checklist ?? prev?.legal_entity_checklist ?? {}),
          JSON.stringify(d.offboarding_hygiene ?? prev?.offboarding_hygiene ?? {}),
          JSON.stringify(d.calculator_inputs ?? prev?.calculator_inputs ?? {}),
          JSON.stringify(d.tax_documents ?? prev?.tax_documents ?? []),
          JSON.stringify(d.form12b_summary ?? prev?.form12b_summary ?? {}),
          JSON.stringify(pf ?? prev?.pf_uan_checklist ?? {}),
          JSON.stringify(ins ?? prev?.insurance_benefits ?? {}),
          d.notes ?? String(prev?.notes ?? ''),
        ],
      );

      if (d.syncAnchors) {
        await executeSql(
          `update relocation_plans
           set notice_given_on = coalesce($2::date, notice_given_on),
               last_working_day = coalesce($3::date, last_working_day),
               relieving_date = coalesce($4::date, relieving_date),
               updated_at = now()
           where id = $1::uuid`,
          [d.planId, resignationDate, lwd, relievingDate],
        );
      }

      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: 'level2.relocation.exit.upsert',
        target: d.planId,
        meta: { sessionId: guard.session.sid },
        ip: guard.ip,
      });

      return NextResponse.json({ ok: true, exitPlan: upsertRes.rows[0] }, { headers: NO_STORE });
    }

    if (action === 'create_handover') {
      const parsed = CreateHandoverSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError(
            'VALIDATION_ERROR',
            'Invalid handover item payload.',
            parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          ),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const pii = detectUnmaskedIndianId(`${d.title} ${d.notes} ${d.evidence_ref}`);
      if (pii) {
        return NextResponse.json(buildApiError('DATA_MINIMISATION', pii), {
          status: 400,
          headers: NO_STORE,
        });
      }
      const ins = await executeSql<Record<string, unknown>>(
        `insert into relocation_handover_items (
           plan_id, category, title, receiver_name, status, due_date,
           evidence_ref, linked_module, linked_record_ref, notes
         ) values (
           $1::uuid, $2, $3, $4, $5, $6::date, $7, $8, $9, $10
         )
         returning *`,
        [
          d.planId,
          d.category,
          d.title,
          d.receiver_name,
          d.status,
          d.due_date ?? null,
          d.evidence_ref,
          d.linked_module ?? null,
          d.linked_record_ref,
          d.notes,
        ],
      );
      return NextResponse.json(
        { ok: true, handoverItem: serializeHandover(ins.rows[0]) },
        { status: 201, headers: NO_STORE },
      );
    }

    if (action === 'seed_default_fnf') {
      const parsed = SeedDefaultFnfSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(buildApiError('VALIDATION_ERROR', 'Invalid seed_default_fnf payload.'), {
          status: 400,
          headers: NO_STORE,
        });
      }
      const existing = await executeSql<{ cnt: string }>(
        `select count(*)::text as cnt from relocation_fnf_items where plan_id = $1::uuid and archived_at is null`,
        [parsed.data.planId],
      );
      if (Number(existing.rows[0]?.cnt ?? 0) > 0) {
        return NextResponse.json({ ok: true, created: 0 }, { headers: NO_STORE });
      }
      for (const comp of FNF_COMPONENT_DEFAULTS) {
        await executeSql(
          `insert into relocation_fnf_items (
             plan_id, component_type, label, direction, expected_amount, actual_amount, calc_source, status
           ) values ($1::uuid, $2, $3, $4, 0, 0, 'manual', 'expected')`,
          [parsed.data.planId, comp.component_type, comp.label, comp.direction],
        );
      }
      return NextResponse.json(
        { ok: true, created: FNF_COMPONENT_DEFAULTS.length },
        { status: 201, headers: NO_STORE },
      );
    }

    if (action === 'create_fnf') {
      const parsed = CreateFnfSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError(
            'VALIDATION_ERROR',
            'Invalid F&F component payload.',
            parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          ),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const pii = detectUnmaskedIndianId(`${d.label} ${d.notes}`);
      if (pii) {
        return NextResponse.json(buildApiError('DATA_MINIMISATION', pii), {
          status: 400,
          headers: NO_STORE,
        });
      }
      const autoDiscrepancy =
        d.discrepancy_flag ??
        (d.statement_amount !== undefined &&
          d.statement_amount !== null &&
          Math.abs(d.statement_amount - d.expected_amount) > 1);
      const ins = await executeSql<Record<string, unknown>>(
        `insert into relocation_fnf_items (
           plan_id, component_type, label, direction, expected_amount, statement_amount,
           actual_amount, calc_source, received_date, status, evidence_attachment_id,
           discrepancy_flag, notes
         ) values (
           $1::uuid, $2, $3, $4, $5, $6,
           $7, $8, $9::date, $10, $11,
           $12, $13
         )
         returning *`,
        [
          d.planId,
          d.component_type,
          d.label,
          d.direction,
          d.expected_amount,
          d.statement_amount ?? null,
          d.actual_amount,
          d.calc_source,
          d.received_date ?? null,
          d.status,
          d.evidence_attachment_id,
          autoDiscrepancy,
          d.notes,
        ],
      );
      return NextResponse.json(
        { ok: true, fnfItem: serializeFnf(ins.rows[0]) },
        { status: 201, headers: NO_STORE },
      );
    }

    if (action === 'apply_calculator_to_fnf') {
      const parsed = ApplyCalculatorSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid calculator application payload.'),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const existing = await executeSql<{ id: string }>(
        `select id::text from relocation_fnf_items
         where plan_id = $1::uuid and component_type = $2 and archived_at is null
         order by created_at asc limit 1`,
        [d.planId, d.component_type],
      );
      let row: Record<string, unknown>;
      if (existing.rows.length > 0) {
        const upd = await executeSql<Record<string, unknown>>(
          `update relocation_fnf_items
           set label = $2,
               direction = $3,
               expected_amount = $4,
               calc_source = 'calculated',
               notes = case when $5 <> '' then $5 else notes end,
               updated_at = now()
           where id = $1::uuid
           returning *`,
          [existing.rows[0].id, d.label, d.direction, d.expected_amount, d.notes],
        );
        row = upd.rows[0];
      } else {
        const ins = await executeSql<Record<string, unknown>>(
          `insert into relocation_fnf_items (
             plan_id, component_type, label, direction, expected_amount, actual_amount,
             calc_source, status, notes
           ) values ($1::uuid, $2, $3, $4, $5, 0, 'calculated', 'expected', $6)
           returning *`,
          [d.planId, d.component_type, d.label, d.direction, d.expected_amount, d.notes],
        );
        row = ins.rows[0];
      }
      return NextResponse.json(
        { ok: true, fnfItem: serializeFnf(row) },
        { status: 200, headers: NO_STORE },
      );
    }

    return NextResponse.json(
      buildApiError('UNKNOWN_ACTION', `Unsupported exit settlement action "${action}".`),
      { status: 400, headers: NO_STORE },
    );
  } catch (err) {
    if (isDatabaseUnavailableError(err)) return dbUnavailableResponse();
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Failed to process Exit & Settlement write.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function PATCH(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-exit-write',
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

    if (d.entity === 'handover') {
      const pii = detectUnmaskedIndianId(`${d.title ?? ''} ${d.notes ?? ''} ${d.evidence_ref ?? ''}`);
      if (pii) {
        return NextResponse.json(buildApiError('DATA_MINIMISATION', pii), {
          status: 400,
          headers: NO_STORE,
        });
      }
      const res = await executeSql<Record<string, unknown>>(
        `update relocation_handover_items
         set category = coalesce($2, category),
             title = coalesce($3, title),
             receiver_name = coalesce($4, receiver_name),
             status = coalesce($5, status),
             due_date = case when $6::boolean then $7::date else due_date end,
             evidence_ref = coalesce($8, evidence_ref),
             linked_module = case when $9::boolean then $10 else linked_module end,
             linked_record_ref = coalesce($11, linked_record_ref),
             notes = coalesce($12, notes),
             updated_at = now()
         where id = $1::uuid and archived_at is null
         returning *`,
        [
          d.id,
          d.category ?? null,
          d.title ?? null,
          d.receiver_name ?? null,
          d.status ?? null,
          d.due_date !== undefined,
          d.due_date ?? null,
          d.evidence_ref ?? null,
          d.linked_module !== undefined,
          d.linked_module ?? null,
          d.linked_record_ref ?? null,
          d.notes ?? null,
        ],
      );
      if (res.rows.length === 0) {
        return NextResponse.json(buildApiError('NOT_FOUND', 'Handover item not found.'), {
          status: 404,
          headers: NO_STORE,
        });
      }
      return NextResponse.json(
        { ok: true, handoverItem: serializeHandover(res.rows[0]) },
        { headers: NO_STORE },
      );
    }

    const pii = detectUnmaskedIndianId(`${d.label ?? ''} ${d.notes ?? ''}`);
    if (pii) {
      return NextResponse.json(buildApiError('DATA_MINIMISATION', pii), {
        status: 400,
        headers: NO_STORE,
      });
    }
    const res = await executeSql<Record<string, unknown>>(
      `update relocation_fnf_items
       set label = coalesce($2, label),
           direction = coalesce($3, direction),
           expected_amount = coalesce($4, expected_amount),
           statement_amount = case when $5::boolean then $6::numeric else statement_amount end,
           actual_amount = coalesce($7, actual_amount),
           calc_source = coalesce($8, calc_source),
           received_date = case when $9::boolean then $10::date else received_date end,
           status = coalesce($11, status),
           evidence_attachment_id = coalesce($12, evidence_attachment_id),
           discrepancy_flag = coalesce($13, discrepancy_flag),
           notes = coalesce($14, notes),
           updated_at = now()
       where id = $1::uuid and archived_at is null
       returning *`,
      [
        d.id,
        d.label ?? null,
        d.direction ?? null,
        d.expected_amount ?? null,
        d.statement_amount !== undefined,
        d.statement_amount ?? null,
        d.actual_amount ?? null,
        d.calc_source ?? null,
        d.received_date !== undefined,
        d.received_date ?? null,
        d.status ?? null,
        d.evidence_attachment_id ?? null,
        d.discrepancy_flag ?? null,
        d.notes ?? null,
      ],
    );
    if (res.rows.length === 0) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'F&F component not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }
    return NextResponse.json(
      { ok: true, fnfItem: serializeFnf(res.rows[0]) },
      { headers: NO_STORE },
    );
  } catch (err) {
    if (isDatabaseUnavailableError(err)) return dbUnavailableResponse();
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Failed to update Exit & Settlement record.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-exit-write',
    maxPerMinute: 90,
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
    const table =
      parsed.data.entity === 'handover' ? 'relocation_handover_items' : 'relocation_fnf_items';
    const res = await executeSql(
      `update ${table} set archived_at = now(), updated_at = now() where id = $1::uuid and archived_at is null`,
      [parsed.data.id],
    );
    if (res.rowCount === 0) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Record not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }
    return NextResponse.json({ ok: true, archived: parsed.data.id }, { headers: NO_STORE });
  } catch (err) {
    if (isDatabaseUnavailableError(err)) return dbUnavailableResponse();
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Failed to archive Exit & Settlement record.'),
      { status: 500, headers: NO_STORE },
    );
  }
}
