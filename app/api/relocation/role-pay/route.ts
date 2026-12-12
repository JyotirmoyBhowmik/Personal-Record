import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { executeSql, isDatabaseUnavailableError } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { buildApiError } from '../../../../src/db/validation';
import { loadAllResolvedSettings } from '../../../../src/lib/admin-settings';
import {
  DEFAULT_HRA_CITY_CLASSIFICATION,
  DEFAULT_STATE_PAYROLL_DEDUCTIONS,
  DEFAULT_TAX_FRAMEWORK_REFERENCE,
} from '../../../../src/lib/admin-types';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import { detectUnmaskedIndianId, minimiseIdToLast4 } from '../../../../src/lib/relocation-engine';
import {
  DEFAULT_BENEFIT_TEMPLATES,
  DEFAULT_COL_SIDE,
  DEFAULT_COMP_SIDE,
  DEFAULT_HRA_DETAILS,
  DEFAULT_ROLE_CHANGE,
  DEFAULT_SALARY_TRANSITION,
  calculateColAndBreakEven,
  calculateOfferComparison,
  normalizeColSide,
  normalizeCompSide,
  normalizeHraDetails,
  normalizeRoleChange,
  normalizeSalaryTransition,
  type CompSide,
  type RelocationBenefitMode,
  type RelocationBenefitStatus,
  type RelocationBenefitType,
} from '../../../../src/lib/relocation-role-pay-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

const OptionalIsoDateSchema = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v && v.trim() ? v.trim() : null));

const BENEFIT_TYPES = [
  'lump_sum_allowance',
  'household_shipment',
  'temporary_accommodation',
  'travel_tickets',
  'house_hunting_trips',
  'brokerage',
  'deposit_advance',
  'school_support',
  'tax_gross_up',
  'other',
] as const;

const BENEFIT_MODES = ['lump_sum', 'actuals', 'allowance'] as const;
const BENEFIT_STATUSES = ['not_claimed', 'submitted', 'approved', 'paid'] as const;

const UpsertRolePaySchema = z.object({
  action: z.literal('upsert_role_pay'),
  planId: z.string().uuid(),
  fy: z.string().trim().min(4).max(16).optional(),
  current_comp: z.record(z.string(), z.unknown()).optional(),
  new_comp: z.record(z.string(), z.unknown()).optional(),
  hra_details: z.record(z.string(), z.unknown()).optional(),
  col_current: z.record(z.string(), z.unknown()).optional(),
  col_new: z.record(z.string(), z.unknown()).optional(),
  role_change: z.record(z.string(), z.unknown()).optional(),
  salary_transition: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().max(4000).optional(),
});

const ImportFromPayslipsSchema = z.object({
  action: z.literal('import_from_payslips'),
  planId: z.string().uuid(),
  applyToPlan: z.boolean().optional(),
});

const CreateBenefitSchema = z.object({
  action: z.literal('create_benefit'),
  planId: z.string().uuid(),
  benefit_type: z.enum(BENEFIT_TYPES).default('other'),
  label: z.string().trim().min(1).max(240),
  mode: z.enum(BENEFIT_MODES).default('actuals'),
  limit_amount: z.coerce.number().min(0).max(1_000_000_000).default(0),
  unit_note: z.string().trim().max(240).default(''),
  eligibility: z.string().trim().max(500).default(''),
  claim_deadline: OptionalIsoDateSchema,
  documents_needed: z.array(z.string().trim().max(160)).max(20).default([]),
  status: z.enum(BENEFIT_STATUSES).default('not_claimed'),
  claimed_amount: z.coerce.number().min(0).max(1_000_000_000).default(0),
  taxability_note: z
    .string()
    .trim()
    .max(500)
    .default('Ask payroll — taxability depends on employer policy and submitted proofs'),
  notes: z.string().max(2000).default(''),
});

const SeedDefaultBenefitsSchema = z.object({
  action: z.literal('seed_default_benefits'),
  planId: z.string().uuid(),
});

const SyncBenefitToCostSchema = z.object({
  action: z.literal('sync_benefit_to_cost'),
  planId: z.string().uuid(),
  benefitId: z.string().uuid(),
  who_pays: z.enum(['self', 'employer', 'shared']).optional(),
  reimbursable: z.boolean().optional(),
});

const PatchBenefitSchema = z.object({
  id: z.string().uuid(),
  benefit_type: z.enum(BENEFIT_TYPES).optional(),
  label: z.string().trim().min(1).max(240).optional(),
  mode: z.enum(BENEFIT_MODES).optional(),
  limit_amount: z.coerce.number().min(0).max(1_000_000_000).optional(),
  unit_note: z.string().trim().max(240).optional(),
  eligibility: z.string().trim().max(500).optional(),
  claim_deadline: OptionalIsoDateSchema,
  documents_needed: z.array(z.string().trim().max(160)).max(20).optional(),
  status: z.enum(BENEFIT_STATUSES).optional(),
  claimed_amount: z.coerce.number().min(0).max(1_000_000_000).optional(),
  taxability_note: z.string().trim().max(500).optional(),
  notes: z.string().max(2000).optional(),
});

function formatZodIssues(err: z.ZodError) {
  return err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}

function checkMinimisationStrings(fields: Array<string | undefined | null>): string | null {
  for (const raw of fields) {
    if (!raw) continue;
    const warning = detectUnmaskedIndianId(raw);
    if (warning) return warning;
  }
  return null;
}

function benefitTypeToCostCategory(type: RelocationBenefitType): string {
  switch (type) {
    case 'household_shipment':
      return 'movers';
    case 'temporary_accommodation':
      return 'temporary_stay';
    case 'travel_tickets':
    case 'house_hunting_trips':
      return 'travel';
    case 'brokerage':
    case 'deposit_advance':
      return 'housing';
    case 'school_support':
      return 'school_family';
    case 'lump_sum_allowance':
    case 'tax_gross_up':
    default:
      return 'relocation_benefit';
  }
}

function benefitStatusToClaimStatus(status: RelocationBenefitStatus): string {
  switch (status) {
    case 'submitted':
      return 'submitted';
    case 'approved':
      return 'approved';
    case 'paid':
      return 'reimbursed';
    case 'not_claimed':
    default:
      return 'draft';
  }
}

function defaultWhoPaysForBenefit(mode: RelocationBenefitMode, status: RelocationBenefitStatus): 'self' | 'employer' | 'shared' {
  if (mode === 'lump_sum' || status === 'paid') return 'employer';
  return 'self';
}

function toIsoDate(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function coerceBenefitRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    plan_id: String(r.plan_id),
    benefit_type: String(r.benefit_type ?? 'other') as RelocationBenefitType,
    label: String(r.label ?? ''),
    mode: String(r.mode ?? 'actuals') as RelocationBenefitMode,
    limit_amount: Number(r.limit_amount ?? 0),
    unit_note: String(r.unit_note ?? ''),
    eligibility: String(r.eligibility ?? ''),
    claim_deadline: toIsoDate(r.claim_deadline),
    documents_needed: Array.isArray(r.documents_needed) ? r.documents_needed.map(String) : [],
    status: String(r.status ?? 'not_claimed') as RelocationBenefitStatus,
    claimed_amount: Number(r.claimed_amount ?? 0),
    taxability_note: String(
      r.taxability_note ?? 'Ask payroll — taxability depends on employer policy and submitted proofs',
    ),
    linked_cost_id: r.linked_cost_id ? String(r.linked_cost_id) : null,
    notes: String(r.notes ?? ''),
    created_at: r.created_at ? (r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at)) : null,
    updated_at: r.updated_at ? (r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at)) : null,
  };
}

async function queryRows<T extends Record<string, unknown> = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await executeSql<T>(sql, params);
  return res.rows;
}

async function loadRolePayBundle(planId: string) {
  const planRows = await queryRows<Record<string, unknown>>(
    `select id, title, origin_city, origin_state, dest_city, dest_state, budget_total, scenario, joining_date, last_working_day
     from relocation_plans
     where id = $1::uuid and archived_at is null
     limit 1`,
    [planId],
  );
  if (planRows.length === 0) return null;
  const plan = planRows[0];

  const [rolePayRows, benefitRows, costAggRows, payslipAggRows, settings] = await Promise.all([
    queryRows<Record<string, unknown>>(
      `select * from relocation_role_pay_plans where plan_id = $1::uuid and archived_at is null limit 1`,
      [planId],
    ),
    queryRows<Record<string, unknown>>(
      `select * from relocation_benefits
       where plan_id = $1::uuid and archived_at is null
       order by created_at asc`,
      [planId],
    ),
    queryRows<{ total_estimate: string; total_actual: string }>(
      `select
         coalesce(sum(estimate), 0)::text as total_estimate,
         coalesce(sum(actual), 0)::text as total_actual
       from relocation_costs
       where plan_id = $1::uuid and archived_at is null`,
      [planId],
    ),
    queryRows<{ cnt: string }>(
      `select count(*)::text as cnt from payslip_entries where archived_at is null`,
      [],
    ),
    loadAllResolvedSettings(),
  ]);

  const refData = settings.referenceData;
  const taxFramework = refData.taxFramework ?? DEFAULT_TAX_FRAMEWORK_REFERENCE;
  const hraCityClassification = refData.hraCityClassification ?? DEFAULT_HRA_CITY_CLASSIFICATION;
  const statePayrollDeductions =
    refData.statePayrollDeductions && refData.statePayrollDeductions.length > 0
      ? refData.statePayrollDeductions
      : DEFAULT_STATE_PAYROLL_DEDUCTIONS;

  const originCity = String(plan.origin_city ?? '');
  const originState = String(plan.origin_state ?? '');
  const destCity = String(plan.dest_city ?? '');
  const destState = String(plan.dest_state ?? '');

  const rawRp = rolePayRows[0] ?? null;
  const fy = String(rawRp?.fy ?? taxFramework.currentFy ?? '2026-27');
  const currentComp = normalizeCompSide(rawRp?.current_comp, originCity, originState);
  const newComp = normalizeCompSide(rawRp?.new_comp, destCity, destState);
  const hraDetails = normalizeHraDetails(rawRp?.hra_details, originCity, destCity);
  const colCurrent = normalizeColSide(rawRp?.col_current);
  const colNew = normalizeColSide(rawRp?.col_new);
  const roleChange = normalizeRoleChange(rawRp?.role_change);
  const salaryTransition = normalizeSalaryTransition(rawRp?.salary_transition);

  const rolePayPlan = {
    id: rawRp ? String(rawRp.id) : null,
    plan_id: planId,
    fy,
    current_comp: currentComp,
    new_comp: newComp,
    hra_details: hraDetails,
    col_current: colCurrent,
    col_new: colNew,
    role_change: roleChange,
    salary_transition: salaryTransition,
    notes: String(rawRp?.notes ?? ''),
    updated_at: rawRp?.updated_at ? String(rawRp.updated_at) : null,
  };

  const benefits = benefitRows.map(coerceBenefitRow);
  const comparison = calculateOfferComparison(currentComp, newComp, hraDetails, refData, fy);

  // Move cost estimate uses max(relocation_costs estimates/actuals, plan.budget_total)
  const costEst = Number(costAggRows[0]?.total_estimate ?? 0);
  const costAct = Number(costAggRows[0]?.total_actual ?? 0);
  const planBudget = Number(plan.budget_total ?? 0);
  const estimatedMoveCostInr = Math.max(costEst, costAct, planBudget);

  // Lump sum combines new_comp.relocation_allowance and any lump_sum benefit limits if higher
  const lumpSumBenefitTotal = benefits
    .filter((b) => b.mode === 'lump_sum')
    .reduce((acc, b) => acc + Math.max(b.limit_amount, b.claimed_amount), 0);
  const relocationLumpSumInr = Math.max(newComp.relocation_allowance, lumpSumBenefitTotal);

  const colSummary = calculateColAndBreakEven({
    colCurrent,
    colNew,
    currentMonthlyInHand: comparison.current.recommendedInHandMonthly,
    newMonthlyInHand: comparison.newOffer.recommendedInHandMonthly,
    relocationLumpSumInr,
    estimatedMoveCostInr,
  });

  return {
    plan: {
      id: String(plan.id),
      title: String(plan.title ?? ''),
      origin_city: originCity,
      origin_state: originState,
      dest_city: destCity,
      dest_state: destState,
      budget_total: planBudget,
    },
    rolePayPlan,
    benefits,
    comparison,
    colSummary,
    payslipCount: Number(payslipAggRows[0]?.cnt ?? 0),
    relocationCostsTotal: estimatedMoveCostInr,
    referenceData: {
      taxFramework,
      hraCityClassification,
      statePayrollDeductions,
      cessAndRebate: refData.cessAndRebate,
      verificationNotice: refData.verificationNotice,
    },
  };
}

export async function GET(request: NextRequest) {
  const access = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    requireCsrf: false,
    routeKey: 'relocation-role-pay-read',
    maxPerMinute: 120,
  });
  if (!access.ok) return access.response;

  try {
    await ensureDatabaseMigrated();
    const { searchParams } = new URL(request.url);
    const planId = searchParams.get('planId')?.trim() || '';
    if (!planId || !z.string().uuid().safeParse(planId).success) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'Valid planId UUID query parameter is required.'),
        { status: 400, headers: NO_STORE },
      );
    }

    const bundle = await loadRolePayBundle(planId);
    if (!bundle) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation plan not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }

    return NextResponse.json({ ok: true, ...bundle }, { headers: NO_STORE });
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(buildApiError('DB_UNAVAILABLE', 'Database temporarily unavailable.'), {
        status: 503,
        headers: NO_STORE,
      });
    }
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', err instanceof Error ? err.message : 'Failed to load Role & Pay data.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function POST(request: NextRequest) {
  const access = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-role-pay-write',
    maxPerMinute: 90,
  });
  if (!access.ok) return access.response;

  try {
    await ensureDatabaseMigrated();
    const rawBody = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const action = typeof rawBody?.action === 'string' ? rawBody.action : '';

    const schemaByAction = {
      upsert_role_pay: UpsertRolePaySchema,
      import_from_payslips: ImportFromPayslipsSchema,
      create_benefit: CreateBenefitSchema,
      seed_default_benefits: SeedDefaultBenefitsSchema,
      sync_benefit_to_cost: SyncBenefitToCostSchema,
    } as const;

    const targetSchema = schemaByAction[action as keyof typeof schemaByAction];
    if (!targetSchema) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'Unsupported or missing Role & Pay action.'),
        { status: 400, headers: NO_STORE },
      );
    }

    const parsed = targetSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'Invalid Role & Pay request payload.', formatZodIssues(parsed.error)),
        { status: 400, headers: NO_STORE },
      );
    }

    const body = parsed.data;
    const planRows = await queryRows<Record<string, unknown>>(
      `select id, origin_city, origin_state, dest_city, dest_state
       from relocation_plans
       where id = $1::uuid and archived_at is null
       limit 1`,
      [body.planId],
    );
    if (planRows.length === 0) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation plan not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }
    const plan = planRows[0];

    // -------------------------------------------------------------------------
    // 1. Upsert Role & Pay Plan
    // -------------------------------------------------------------------------
    if (body.action === 'upsert_role_pay') {
      const originCity = String(plan.origin_city ?? '');
      const originState = String(plan.origin_state ?? '');
      const destCity = String(plan.dest_city ?? '');
      const destState = String(plan.dest_state ?? '');

      const currentComp = body.current_comp
        ? normalizeCompSide(body.current_comp, originCity, originState)
        : undefined;
      const newComp = body.new_comp
        ? normalizeCompSide(body.new_comp, destCity, destState)
        : undefined;
      const hraDetails = body.hra_details
        ? normalizeHraDetails(body.hra_details, originCity, destCity)
        : undefined;
      const colCurrent = body.col_current ? normalizeColSide(body.col_current) : undefined;
      const colNew = body.col_new ? normalizeColSide(body.col_new) : undefined;
      const roleChange = body.role_change ? normalizeRoleChange(body.role_change) : undefined;
      const salaryTransition = body.salary_transition
        ? normalizeSalaryTransition(body.salary_transition)
        : undefined;

      // Auto-minimise Landlord PANs & Salary Bank Account to last 4 digits only
      if (hraDetails) {
        if (hraDetails.current.landlord_pan_last4.trim()) {
          hraDetails.current.landlord_pan_last4 = minimiseIdToLast4(hraDetails.current.landlord_pan_last4) ?? '';
        }
        if (hraDetails.new_city.landlord_pan_last4.trim()) {
          hraDetails.new_city.landlord_pan_last4 = minimiseIdToLast4(hraDetails.new_city.landlord_pan_last4) ?? '';
        }
      }
      if (salaryTransition && salaryTransition.new_bank_account_last4.trim()) {
        salaryTransition.new_bank_account_last4 = minimiseIdToLast4(salaryTransition.new_bank_account_last4) ?? '';
      }

      // Enforce data minimisation on free-text notes & narrative fields (reject raw PAN/Aadhaar/UAN)
      const minimisationWarning = checkMinimisationStrings([
        body.notes,
        currentComp?.joining_bonus_clawback_terms,
        newComp?.joining_bonus_clawback_terms,
        hraDetails?.current.landlord_name,
        hraDetails?.new_city.landlord_name,
        roleChange?.scope,
        roleChange?.kras_goals,
        roleChange?.probation_terms,
        roleChange?.policies_to_acknowledge,
        roleChange?.learning_plan,
        salaryTransition?.overlap_or_gap_notes,
        salaryTransition?.previous_employer_form12b_note,
        salaryTransition?.first_payslip_discrepancies,
      ]);
      if (minimisationWarning) {
        return NextResponse.json(
          buildApiError('DATA_MINIMISATION_VIOLATION', minimisationWarning),
          { status: 400, headers: NO_STORE },
        );
      }

      const existing = await queryRows<Record<string, unknown>>(
        `select * from relocation_role_pay_plans where plan_id = $1::uuid limit 1`,
        [body.planId],
      );

      const finalFy = body.fy ?? String(existing[0]?.fy ?? DEFAULT_TAX_FRAMEWORK_REFERENCE.currentFy);
      const finalCurrentComp = currentComp ?? normalizeCompSide(existing[0]?.current_comp, originCity, originState);
      const finalNewComp = newComp ?? normalizeCompSide(existing[0]?.new_comp, destCity, destState);
      const finalHra = hraDetails ?? normalizeHraDetails(existing[0]?.hra_details, originCity, destCity);
      const finalColCur = colCurrent ?? normalizeColSide(existing[0]?.col_current);
      const finalColNew = colNew ?? normalizeColSide(existing[0]?.col_new);
      const finalRole = roleChange ?? normalizeRoleChange(existing[0]?.role_change);
      const finalSalTrans = salaryTransition ?? normalizeSalaryTransition(existing[0]?.salary_transition);
      const finalNotes = body.notes ?? String(existing[0]?.notes ?? '');

      await executeSql(
        `insert into relocation_role_pay_plans (
           plan_id, fy, current_comp, new_comp, hra_details, col_current, col_new,
           role_change, salary_transition, notes, updated_at, archived_at
         ) values (
           $1::uuid, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb,
           $8::jsonb, $9::jsonb, $10, now(), null
         )
         on conflict (plan_id) do update set
           fy = excluded.fy,
           current_comp = excluded.current_comp,
           new_comp = excluded.new_comp,
           hra_details = excluded.hra_details,
           col_current = excluded.col_current,
           col_new = excluded.col_new,
           role_change = excluded.role_change,
           salary_transition = excluded.salary_transition,
           notes = excluded.notes,
           updated_at = now(),
           archived_at = null`,
        [
          body.planId,
          finalFy,
          JSON.stringify(finalCurrentComp),
          JSON.stringify(finalNewComp),
          JSON.stringify(finalHra),
          JSON.stringify(finalColCur),
          JSON.stringify(finalColNew),
          JSON.stringify(finalRole),
          JSON.stringify(finalSalTrans),
          finalNotes,
        ],
      );

      await writeDatabaseAuditLog({
        actor: access.session.role,
        action: 'level2.relocation.role_pay.upsert',
        target: body.planId,
        meta: { sessionId: access.session.sid, fy: finalFy },
        ip: access.ip,
      });

      const bundle = await loadRolePayBundle(body.planId);
      return NextResponse.json({ ok: true, ...bundle }, { headers: NO_STORE });
    }

    // -------------------------------------------------------------------------
    // 2. Import Current Figures from Income & Payslips (`payslip_entries`)
    // -------------------------------------------------------------------------
    if (body.action === 'import_from_payslips') {
      const payslips = await queryRows<Record<string, unknown>>(
        `select employer, pay_period, fiscal_year, pay_date, basic_pay, hra, allowances,
                components, epf_deduction, tds_deduction, other_deductions, gross_pay, net_pay
         from payslip_entries
         where archived_at is null
         order by pay_date desc, created_at desc
         limit 12`,
        [],
      );

      if (payslips.length === 0) {
        return NextResponse.json(
          buildApiError(
            'NO_PAYSLIPS_FOUND',
            'No payslip entries found in Income & Payslips. Add at least one payslip first.',
          ),
          { status: 404, headers: NO_STORE },
        );
      }

      const latest = payslips[0];
      const latestComp = (latest.components && typeof latest.components === 'object'
        ? latest.components
        : {}) as Record<string, unknown>;

      const monthlyBasic = Math.max(0, Number(latest.basic_pay ?? 0));
      const monthlyHra = Math.max(0, Number(latest.hra ?? 0));
      const monthlyAllowances = Math.max(0, Number(latest.allowances ?? 0));
      const monthlyEpf = Math.max(0, Number(latest.epf_deduction ?? 0));
      const monthlyDa = Math.max(0, Number(latestComp.da ?? 0));
      const monthlyShift = Math.max(0, Number(latestComp.shift_allowance ?? latestComp.shift_city_allowance ?? 0));
      const annualLta = Math.max(0, Number(latestComp.lta_annual ?? Number(latestComp.lta ?? 0) * 12));
      const annualBonus = Math.max(0, Number(latestComp.bonus_annual ?? Number(latestComp.bonus ?? 0) * 12));
      const annualEmployerPf = Math.max(0, Number(latestComp.employer_pf_annual ?? monthlyEpf * 12));

      const importedComp: CompSide = {
        ...DEFAULT_COMP_SIDE,
        basic: Math.round(monthlyBasic * 12),
        da: Math.round(monthlyDa * 12),
        hra: Math.round(monthlyHra * 12),
        special_allowance: Math.round(monthlyAllowances * 12),
        lta: Math.round(annualLta),
        bonus_variable: Math.round(annualBonus),
        employer_pf: Math.round(annualEmployerPf),
        employee_pf_annual: Math.round(monthlyEpf * 12),
        shift_city_allowance: Math.round(monthlyShift * 12),
        city: String(plan.origin_city ?? ''),
        state: String(plan.origin_state ?? ''),
      };

      if (body.applyToPlan) {
        const existing = await queryRows<Record<string, unknown>>(
          `select * from relocation_role_pay_plans where plan_id = $1::uuid limit 1`,
          [body.planId],
        );
        const mergedCurrent: CompSide = {
          ...normalizeCompSide(existing[0]?.current_comp, String(plan.origin_city ?? ''), String(plan.origin_state ?? '')),
          ...importedComp,
        };
        await executeSql(
          `insert into relocation_role_pay_plans (plan_id, fy, current_comp, new_comp, hra_details, col_current, col_new, role_change, salary_transition, updated_at)
           values ($1::uuid, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, now())
           on conflict (plan_id) do update set
             current_comp = excluded.current_comp,
             updated_at = now(),
             archived_at = null`,
          [
            body.planId,
            String(existing[0]?.fy ?? DEFAULT_TAX_FRAMEWORK_REFERENCE.currentFy),
            JSON.stringify(mergedCurrent),
            JSON.stringify(existing[0]?.new_comp ?? DEFAULT_COMP_SIDE),
            JSON.stringify(existing[0]?.hra_details ?? DEFAULT_HRA_DETAILS),
            JSON.stringify(existing[0]?.col_current ?? DEFAULT_COL_SIDE),
            JSON.stringify(existing[0]?.col_new ?? DEFAULT_COL_SIDE),
            JSON.stringify(existing[0]?.role_change ?? DEFAULT_ROLE_CHANGE),
            JSON.stringify(existing[0]?.salary_transition ?? DEFAULT_SALARY_TRANSITION),
          ],
        );
      }

      await writeDatabaseAuditLog({
        actor: access.session.role,
        action: 'level2.relocation.role_pay.import_payslips',
        target: body.planId,
        meta: { sessionId: access.session.sid, payslipsRead: payslips.length, applied: Boolean(body.applyToPlan) },
        ip: access.ip,
      });

      const bundle = await loadRolePayBundle(body.planId);
      return NextResponse.json(
        {
          ok: true,
          importedComp,
          sourceSummary: {
            employer: String(latest.employer ?? ''),
            payPeriod: String(latest.pay_period ?? ''),
            fiscalYear: String(latest.fiscal_year ?? ''),
            payslipsScanned: payslips.length,
          },
          ...bundle,
        },
        { headers: NO_STORE },
      );
    }

    // -------------------------------------------------------------------------
    // 3. Create Relocation Benefit
    // -------------------------------------------------------------------------
    if (body.action === 'create_benefit') {
      const warn = checkMinimisationStrings([
        body.label,
        body.eligibility,
        body.taxability_note,
        body.notes,
      ]);
      if (warn) {
        return NextResponse.json(buildApiError('DATA_MINIMISATION_VIOLATION', warn), {
          status: 400,
          headers: NO_STORE,
        });
      }

      const inserted = await queryRows<Record<string, unknown>>(
        `insert into relocation_benefits (
           plan_id, benefit_type, label, mode, limit_amount, unit_note, eligibility,
           claim_deadline, documents_needed, status, claimed_amount, taxability_note, notes
         ) values (
           $1::uuid, $2, $3, $4, $5, $6, $7, $8::date, $9::jsonb, $10, $11, $12, $13
         ) returning *`,
        [
          body.planId,
          body.benefit_type,
          body.label,
          body.mode,
          body.limit_amount,
          body.unit_note,
          body.eligibility,
          body.claim_deadline ?? null,
          JSON.stringify(body.documents_needed),
          body.status,
          body.claimed_amount,
          body.taxability_note,
          body.notes,
        ],
      );

      await writeDatabaseAuditLog({
        actor: access.session.role,
        action: 'level2.relocation.benefit.create',
        target: String(inserted[0]?.id ?? body.planId),
        meta: { sessionId: access.session.sid, planId: body.planId, benefitType: body.benefit_type },
        ip: access.ip,
      });

      return NextResponse.json(
        { ok: true, benefit: coerceBenefitRow(inserted[0]) },
        { status: 201, headers: NO_STORE },
      );
    }

    // -------------------------------------------------------------------------
    // 4. Seed Standard Employer Relocation Benefits (idempotent by benefit_type)
    // -------------------------------------------------------------------------
    if (body.action === 'seed_default_benefits') {
      const existingRows = await queryRows<{ benefit_type: string }>(
        `select benefit_type from relocation_benefits where plan_id = $1::uuid and archived_at is null`,
        [body.planId],
      );
      const existingTypes = new Set(existingRows.map((r) => r.benefit_type));

      let createdCount = 0;
      for (const tpl of DEFAULT_BENEFIT_TEMPLATES) {
        if (existingTypes.has(tpl.benefit_type)) continue;
        await executeSql(
          `insert into relocation_benefits (
             plan_id, benefit_type, label, mode, limit_amount, unit_note, eligibility,
             documents_needed, status, claimed_amount, taxability_note
           ) values (
             $1::uuid, $2, $3, $4, 0, $5, $6, $7::jsonb, 'not_claimed', 0, $8
           )`,
          [
            body.planId,
            tpl.benefit_type,
            tpl.label,
            tpl.mode,
            tpl.unit_note,
            tpl.eligibility,
            JSON.stringify(tpl.documents_needed),
            tpl.taxability_note,
          ],
        );
        createdCount += 1;
      }

      await writeDatabaseAuditLog({
        actor: access.session.role,
        action: 'level2.relocation.benefit.seed',
        target: body.planId,
        meta: { sessionId: access.session.sid, createdCount },
        ip: access.ip,
      });

      const bundle = await loadRolePayBundle(body.planId);
      return NextResponse.json({ ok: true, createdCount, ...bundle }, { headers: NO_STORE });
    }

    // -------------------------------------------------------------------------
    // 5. Sync Benefit -> `relocation_costs` (preserves who_pays + reimbursable)
    // -------------------------------------------------------------------------
    if (body.action === 'sync_benefit_to_cost') {
      const bRows = await queryRows<Record<string, unknown>>(
        `select * from relocation_benefits
         where id = $1::uuid and plan_id = $2::uuid and archived_at is null
         limit 1`,
        [body.benefitId, body.planId],
      );
      if (bRows.length === 0) {
        return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation benefit not found.'), {
          status: 404,
          headers: NO_STORE,
        });
      }
      const benefit = coerceBenefitRow(bRows[0]);

      const category = benefitTypeToCostCategory(benefit.benefit_type);
      const whoPays = body.who_pays ?? defaultWhoPaysForBenefit(benefit.mode, benefit.status);
      const reimbursable = body.reimbursable ?? true;
      const claimStatus = benefitStatusToClaimStatus(benefit.status);
      const costNotes = `[Synced from Relocation Benefits] ${benefit.eligibility ? `${benefit.eligibility}. ` : ''}Taxability: ${benefit.taxability_note}`;

      let costId = benefit.linked_cost_id;
      if (costId) {
        const updatedCost = await queryRows<{ id: string }>(
          `update relocation_costs
           set category = $1,
               item = $2,
               estimate = $3,
               actual = $4,
               who_pays = $5,
               reimbursable = $6,
               claim_status = $7,
               claim_deadline = $8::date,
               notes = $9,
               updated_at = now(),
               archived_at = null
           where id = $10::uuid and plan_id = $11::uuid
           returning id`,
          [
            category,
            benefit.label,
            benefit.limit_amount,
            benefit.claimed_amount,
            whoPays,
            reimbursable,
            claimStatus,
            benefit.claim_deadline,
            costNotes,
            costId,
            body.planId,
          ],
        );
        if (updatedCost.length === 0) {
          costId = null;
        }
      }

      if (!costId) {
        const insertedCost = await queryRows<{ id: string }>(
          `insert into relocation_costs (
             plan_id, category, item, estimate, actual, who_pays, reimbursable,
             claim_status, claim_deadline, notes, meta
           ) values (
             $1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::date, $10, $11::jsonb
           ) returning id`,
          [
            body.planId,
            category,
            benefit.label,
            benefit.limit_amount,
            benefit.claimed_amount,
            whoPays,
            reimbursable,
            claimStatus,
            benefit.claim_deadline,
            costNotes,
            JSON.stringify({ source: 'relocation_benefits', benefit_id: benefit.id }),
          ],
        );
        costId = insertedCost[0].id;
        await executeSql(
          `update relocation_benefits set linked_cost_id = $1::uuid, updated_at = now() where id = $2::uuid`,
          [costId, benefit.id],
        );
      }

      await writeDatabaseAuditLog({
        actor: access.session.role,
        action: 'level2.relocation.benefit.sync_cost',
        target: benefit.id,
        meta: { sessionId: access.session.sid, planId: body.planId, costId, whoPays, reimbursable },
        ip: access.ip,
      });

      const bundle = await loadRolePayBundle(body.planId);
      return NextResponse.json({ ok: true, linkedCostId: costId, ...bundle }, { headers: NO_STORE });
    }

    return NextResponse.json(buildApiError('BAD_REQUEST', 'Unsupported action.'), {
      status: 400,
      headers: NO_STORE,
    });
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(buildApiError('DB_UNAVAILABLE', 'Database temporarily unavailable.'), {
        status: 503,
        headers: NO_STORE,
      });
    }
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', err instanceof Error ? err.message : 'Role & Pay write failed.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function PATCH(request: NextRequest) {
  const access = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-role-pay-write',
    maxPerMinute: 120,
  });
  if (!access.ok) return access.response;

  try {
    await ensureDatabaseMigrated();
    const rawBody = await request.json().catch(() => null);
    const parsed = PatchBenefitSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'Invalid benefit patch payload.', formatZodIssues(parsed.error)),
        { status: 400, headers: NO_STORE },
      );
    }

    const body = parsed.data;
    const warn = checkMinimisationStrings([
      body.label,
      body.eligibility,
      body.taxability_note,
      body.notes,
    ]);
    if (warn) {
      return NextResponse.json(buildApiError('DATA_MINIMISATION_VIOLATION', warn), {
        status: 400,
        headers: NO_STORE,
      });
    }

    const existing = await queryRows<Record<string, unknown>>(
      `select * from relocation_benefits where id = $1::uuid and archived_at is null limit 1`,
      [body.id],
    );
    if (existing.length === 0) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation benefit not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }

    const cur = coerceBenefitRow(existing[0]);
    const nextType = body.benefit_type ?? cur.benefit_type;
    const nextLabel = body.label ?? cur.label;
    const nextMode = body.mode ?? cur.mode;
    const nextLimit = body.limit_amount ?? cur.limit_amount;
    const nextUnit = body.unit_note ?? cur.unit_note;
    const nextElig = body.eligibility ?? cur.eligibility;
    const nextDeadline = body.claim_deadline !== undefined ? body.claim_deadline : cur.claim_deadline;
    const nextDocs = body.documents_needed ?? cur.documents_needed;
    const nextStatus = body.status ?? cur.status;
    const nextClaimed = body.claimed_amount ?? cur.claimed_amount;
    const nextTaxNote = body.taxability_note ?? cur.taxability_note;
    const nextNotes = body.notes ?? cur.notes;

    const updated = await queryRows<Record<string, unknown>>(
      `update relocation_benefits
       set benefit_type = $1,
           label = $2,
           mode = $3,
           limit_amount = $4,
           unit_note = $5,
           eligibility = $6,
           claim_deadline = $7::date,
           documents_needed = $8::jsonb,
           status = $9,
           claimed_amount = $10,
           taxability_note = $11,
           notes = $12,
           updated_at = now()
       where id = $13::uuid
       returning *`,
      [
        nextType,
        nextLabel,
        nextMode,
        nextLimit,
        nextUnit,
        nextElig,
        nextDeadline,
        JSON.stringify(nextDocs),
        nextStatus,
        nextClaimed,
        nextTaxNote,
        nextNotes,
        body.id,
      ],
    );

    // Keep linked relocation_costs row synced if already linked
    if (cur.linked_cost_id) {
      await executeSql(
        `update relocation_costs
         set category = $1,
             item = $2,
             estimate = $3,
             actual = $4,
             who_pays = $5,
             reimbursable = true,
             claim_status = $6,
             claim_deadline = $7::date,
             updated_at = now()
         where id = $8::uuid and archived_at is null`,
        [
          benefitTypeToCostCategory(nextType),
          nextLabel,
          nextLimit,
          nextClaimed,
          defaultWhoPaysForBenefit(nextMode, nextStatus),
          benefitStatusToClaimStatus(nextStatus),
          nextDeadline,
          cur.linked_cost_id,
        ],
      );
    }

    await writeDatabaseAuditLog({
      actor: access.session.role,
      action: 'level2.relocation.benefit.update',
      target: body.id,
      meta: { sessionId: access.session.sid, status: nextStatus },
      ip: access.ip,
    });

    return NextResponse.json({ ok: true, benefit: coerceBenefitRow(updated[0]) }, { headers: NO_STORE });
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(buildApiError('DB_UNAVAILABLE', 'Database temporarily unavailable.'), {
        status: 503,
        headers: NO_STORE,
      });
    }
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', err instanceof Error ? err.message : 'Failed to update benefit.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const access = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-role-pay-write',
    maxPerMinute: 90,
  });
  if (!access.ok) return access.response;

  try {
    await ensureDatabaseMigrated();
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id')?.trim() || '';
    if (!id || !z.string().uuid().safeParse(id).success) {
      return NextResponse.json(buildApiError('VALIDATION_ERROR', 'Valid benefit id UUID is required.'), {
        status: 400,
        headers: NO_STORE,
      });
    }

    const updated = await queryRows<{ id: string }>(
      `update relocation_benefits
       set archived_at = now(), updated_at = now()
       where id = $1::uuid and archived_at is null
       returning id`,
      [id],
    );
    if (updated.length === 0) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation benefit not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }

    await writeDatabaseAuditLog({
      actor: access.session.role,
      action: 'level2.relocation.benefit.archive',
      target: id,
      meta: { sessionId: access.session.sid },
      ip: access.ip,
    });

    return NextResponse.json({ ok: true, id }, { headers: NO_STORE });
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(buildApiError('DB_UNAVAILABLE', 'Database temporarily unavailable.'), {
        status: 503,
        headers: NO_STORE,
      });
    }
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', err instanceof Error ? err.message : 'Failed to delete benefit.'),
      { status: 500, headers: NO_STORE },
    );
  }
}
