import { NextResponse, type NextRequest } from 'next/server';
import Decimal from 'decimal.js';
import { z } from 'zod';
import { executeSql, isDatabaseUnavailableError } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { buildApiError } from '../../../../src/db/validation';
import { loadAllResolvedSettings } from '../../../../src/lib/admin-settings';
import { DEFAULT_STATE_STAMP_DUTY_REFERENCE } from '../../../../src/lib/admin-types';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import { detectUnmaskedIndianId } from '../../../../src/lib/relocation-engine';
import {
  DEFAULT_BUDGET_CONFIG,
  DEFAULT_DECISION_AID,
  DEFAULT_LISTING_SCORES,
  DEFAULT_OLD_HOME_EXIT,
  DEFAULT_SEARCH_WEIGHTS,
  computeDecisionAid,
  computeDepositSummary,
  computeHousingBudgetMeter,
  computeNoticeDueDate,
  createDefaultAgreementMoveIn,
  createDefaultScamSafety,
  createDefaultVisitChecklist,
  lookupStateStampDuty,
  normalizeAgreementMoveIn,
  normalizeBudgetConfig,
  normalizeDecisionAid,
  normalizeListingScores,
  normalizeOldHomeExit,
  normalizeScamSafety,
  normalizeSearchWeights,
  normalizeVisitChecklist,
  scoreListing,
  type HousingPipelineStage,
} from '../../../../src/lib/relocation-housing-engine';
import {
  calculateOfferComparison,
  normalizeCompSide,
  normalizeHraDetails,
} from '../../../../src/lib/relocation-role-pay-engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

const STAGES = [
  'shortlist',
  'contacted',
  'visit_scheduled',
  'visited',
  'negotiating',
  'rejected',
  'chosen',
] as const;

const SOURCES = ['portal', 'broker', 'friend', 'direct'] as const;
const FURNISHINGS = ['unfurnished', 'semi_furnished', 'fully_furnished'] as const;

const OptionalIsoDateSchema = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v && v.trim() ? v.trim() : null));

const OptionalTimestampSchema = z
  .union([z.string().min(10).max(40), z.literal(''), z.null()])
  .optional()
  .transform((v) => {
    if (v === undefined) return undefined;
    if (!v || !v.trim()) return null;
    const d = new Date(v.trim());
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  });

const OptionalUuidSchema = z
  .union([z.string().uuid(), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v && v.trim() ? v.trim() : null));

const UpsertHousingPlanSchema = z.object({
  action: z.literal('upsert_housing_plan'),
  planId: z.string().uuid(),
  old_home_exit: z.record(z.string(), z.unknown()).optional(),
  search_weights: z.record(z.string(), z.unknown()).optional(),
  budget_config: z.record(z.string(), z.unknown()).optional(),
  scam_safety: z.record(z.string(), z.unknown()).optional(),
  agreement_move_in: z.record(z.string(), z.unknown()).optional(),
  decision_aid: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().max(4000).optional(),
});

const SyncDepositNetWorthSchema = z.object({
  action: z.literal('sync_deposit_to_net_worth'),
  planId: z.string().uuid(),
});

const CreateListingSchema = z.object({
  action: z.literal('create_listing'),
  planId: z.string().uuid(),
  stage: z.enum(STAGES).default('shortlist'),
  title: z.string().trim().min(1).max(200),
  source: z.enum(SOURCES).default('portal'),
  rent: z.coerce.number().min(0).max(10_000_000).default(0),
  deposit_months: z.coerce.number().min(0).max(36).default(2),
  maintenance: z.coerce.number().min(0).max(1_000_000).default(0),
  brokerage: z.coerce.number().min(0).max(10_000_000).default(0),
  locality: z.string().trim().max(180).default(''),
  size_type: z.string().trim().max(120).default(''),
  floor: z.string().trim().max(80).default(''),
  furnishing: z.enum(FURNISHINGS).default('semi_furnished'),
  parking: z.string().trim().max(160).default(''),
  pet_policy: z.string().trim().max(240).default(''),
  tenant_restrictions: z.string().trim().max(400).default(''),
  commute_minutes: z.coerce.number().int().min(0).max(600).default(0),
  commute_mode: z.string().trim().max(80).default('metro'),
  safety_notes: z.string().trim().max(500).default(''),
  water_power_backup: z.string().trim().max(300).default(''),
  internet_providers: z.string().trim().max(300).default(''),
  nearby_essentials: z.string().trim().max(400).default(''),
  society_rules: z.string().trim().max(500).default(''),
  available_from: OptionalIsoDateSchema,
  contact_vault_id: OptionalUuidSchema,
  contact_name: z.string().trim().max(160).default(''),
  photos: z.array(z.record(z.string(), z.unknown())).max(30).default([]),
  scores: z.record(z.string(), z.unknown()).optional(),
  visit_scheduled_at: OptionalTimestampSchema,
  visit_checklist: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().max(2000).default(''),
});

const ScheduleVisitCalendarSchema = z.object({
  action: z.literal('schedule_visit_calendar'),
  planId: z.string().uuid(),
  listingId: z.string().uuid(),
  visit_scheduled_at: z.string().min(10).max(40),
  duration_minutes: z.coerce.number().int().min(15).max(480).default(60),
  location: z.string().trim().max(240).optional(),
  notes: z.string().trim().max(1000).optional(),
});

const PatchListingSchema = z.object({
  id: z.string().uuid(),
  stage: z.enum(STAGES).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  source: z.enum(SOURCES).optional(),
  rent: z.coerce.number().min(0).max(10_000_000).optional(),
  deposit_months: z.coerce.number().min(0).max(36).optional(),
  maintenance: z.coerce.number().min(0).max(1_000_000).optional(),
  brokerage: z.coerce.number().min(0).max(10_000_000).optional(),
  locality: z.string().trim().max(180).optional(),
  size_type: z.string().trim().max(120).optional(),
  floor: z.string().trim().max(80).optional(),
  furnishing: z.enum(FURNISHINGS).optional(),
  parking: z.string().trim().max(160).optional(),
  pet_policy: z.string().trim().max(240).optional(),
  tenant_restrictions: z.string().trim().max(400).optional(),
  commute_minutes: z.coerce.number().int().min(0).max(600).optional(),
  commute_mode: z.string().trim().max(80).optional(),
  safety_notes: z.string().trim().max(500).optional(),
  water_power_backup: z.string().trim().max(300).optional(),
  internet_providers: z.string().trim().max(300).optional(),
  nearby_essentials: z.string().trim().max(400).optional(),
  society_rules: z.string().trim().max(500).optional(),
  available_from: OptionalIsoDateSchema,
  contact_vault_id: OptionalUuidSchema,
  contact_name: z.string().trim().max(160).optional(),
  photos: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
  scores: z.record(z.string(), z.unknown()).optional(),
  visit_scheduled_at: OptionalTimestampSchema,
  visit_checklist: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().max(2000).optional(),
});

async function queryRows<T extends Record<string, unknown>>(
  sqlText: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await executeSql<T>(sqlText, params);
  return res.rows;
}

function toIsoDate(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString().slice(0, 10);
  const s = String(val).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function toIsoTimestamp(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
  const d = new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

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

interface PlanRow extends Record<string, unknown> {
  id: string;
  title: string;
  origin_city: string;
  origin_state: string;
  dest_city: string;
  dest_state: string;
  move_out_date: unknown;
  move_in_date: unknown;
  joining_date: unknown;
}

interface HousingPlanRow extends Record<string, unknown> {
  id: string;
  plan_id: string;
  old_home_exit: Record<string, unknown>;
  search_weights: Record<string, unknown>;
  budget_config: Record<string, unknown>;
  scam_safety: Record<string, unknown>;
  agreement_move_in: Record<string, unknown>;
  decision_aid: Record<string, unknown>;
  notes: string;
  created_at: unknown;
  updated_at: unknown;
}

interface ListingRow extends Record<string, unknown> {
  id: string;
  plan_id: string;
  stage: HousingPipelineStage;
  title: string;
  source: 'portal' | 'broker' | 'friend' | 'direct';
  rent: string | number;
  deposit_months: string | number;
  maintenance: string | number;
  brokerage: string | number;
  locality: string;
  size_type: string;
  floor: string;
  furnishing: 'unfurnished' | 'semi_furnished' | 'fully_furnished';
  parking: string;
  pet_policy: string;
  tenant_restrictions: string;
  commute_minutes: number;
  commute_mode: string;
  safety_notes: string;
  water_power_backup: string;
  internet_providers: string;
  nearby_essentials: string;
  society_rules: string;
  available_from: unknown;
  contact_vault_id: string | null;
  contact_name: string;
  photos: unknown[];
  scores: Record<string, unknown>;
  visit_scheduled_at: unknown;
  visit_calendar_event_id: string | null;
  visit_checklist: Record<string, unknown>;
  notes: string;
  created_at: unknown;
  updated_at: unknown;
}

async function ensureHousingPlanRow(plan: PlanRow): Promise<HousingPlanRow> {
  const existing = await queryRows<HousingPlanRow>(
    `select id::text, plan_id::text, old_home_exit, search_weights, budget_config,
            scam_safety, agreement_move_in, decision_aid, notes, created_at, updated_at
     from relocation_housing_plans
     where plan_id = $1::uuid and archived_at is null
     limit 1`,
    [plan.id],
  );
  if (existing[0]) return existing[0];

  const inserted = await queryRows<HousingPlanRow>(
    `insert into relocation_housing_plans (
       plan_id, old_home_exit, search_weights, budget_config, scam_safety,
       agreement_move_in, decision_aid, notes
     ) values ($1::uuid, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, '')
     on conflict (plan_id) do update set updated_at = now()
     returning id::text, plan_id::text, old_home_exit, search_weights, budget_config,
               scam_safety, agreement_move_in, decision_aid, notes, created_at, updated_at`,
    [
      plan.id,
      JSON.stringify(DEFAULT_OLD_HOME_EXIT),
      JSON.stringify(DEFAULT_SEARCH_WEIGHTS),
      JSON.stringify(DEFAULT_BUDGET_CONFIG),
      JSON.stringify(createDefaultScamSafety()),
      JSON.stringify(createDefaultAgreementMoveIn(plan.dest_state || '')),
      JSON.stringify(DEFAULT_DECISION_AID),
    ],
  );
  return inserted[0];
}

async function upsertDepositReceivableAccount(params: {
  plan: PlanRow;
  existingAccountId: string | null;
  landlordName: string;
  outstandingReceivableInr: number;
  depositStatus: string;
  expectedRefundDate: string | null;
}): Promise<{ accountId: string; syncedAt: string }> {
  const syncedAt = new Date().toISOString();
  const accountName = `Relocation Deposit Receivable — ${params.plan.title}`.slice(0, 180);
  const institution = params.landlordName.trim() || `${params.plan.origin_city || 'Old Home'} Landlord`;
  const balance = Math.max(0, Number(params.outstandingReceivableInr) || 0);
  const meta = {
    source: 'relocation-housing-deposit',
    relocationPlanId: params.plan.id,
    depositStatus: params.depositStatus,
    expectedRefundDate: params.expectedRefundDate,
    syncedAt,
  };

  if (params.existingAccountId) {
    const updated = await queryRows<{ id: string }>(
      `update net_worth_manual_accounts
       set account_name = $2,
           bucket = 'asset',
           category = 'receivable',
           balance_inr = $3,
           as_of_date = current_date,
           institution = $4,
           meta = $5::jsonb,
           archived_at = null,
           updated_at = now()
       where id = $1::uuid
       returning id::text`,
      [params.existingAccountId, accountName, balance, institution, JSON.stringify(meta)],
    );
    if (updated[0]?.id) {
      return { accountId: updated[0].id, syncedAt };
    }
  }

  const inserted = await queryRows<{ id: string }>(
    `insert into net_worth_manual_accounts (
       account_name, bucket, category, balance_inr, as_of_date, institution, meta, tags
     ) values ($1, 'asset', 'receivable', $2, current_date, $3, $4::jsonb, $5::text[])
     returning id::text`,
    [accountName, balance, institution, JSON.stringify(meta), ['relocation', 'deposit-receivable']],
  );
  return { accountId: inserted[0].id, syncedAt };
}

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    routeKey: 'relocation-housing-read',
    maxPerMinute: 120,
    requireCsrf: false,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const planId = request.nextUrl.searchParams.get('planId')?.trim() || '';
    if (!/^[0-9a-f-]{36}$/i.test(planId)) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'Valid planId UUID is required.'),
        { status: 400, headers: NO_STORE },
      );
    }

    const plans = await queryRows<PlanRow>(
      `select id::text, title, origin_city, origin_state, dest_city, dest_state,
              move_out_date, move_in_date, joining_date
       from relocation_plans
       where id = $1::uuid and archived_at is null
       limit 1`,
      [planId],
    );
    const plan = plans[0];
    if (!plan) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation plan not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }

    const [housingRow, listingRows, rolePayRows, vaultContactRows, settings] = await Promise.all([
      ensureHousingPlanRow(plan),
      queryRows<ListingRow>(
        `select id::text, plan_id::text, stage, title, source, rent, deposit_months, maintenance,
                brokerage, locality, size_type, floor, furnishing, parking, pet_policy,
                tenant_restrictions, commute_minutes, commute_mode, safety_notes,
                water_power_backup, internet_providers, nearby_essentials, society_rules,
                available_from, contact_vault_id::text, contact_name, photos, scores,
                visit_scheduled_at, visit_calendar_event_id::text, visit_checklist, notes,
                created_at, updated_at
         from relocation_housing_listings
         where plan_id = $1::uuid and archived_at is null
         order by created_at desc`,
        [planId],
      ),
      queryRows<{
        fy: string;
        current_comp: Record<string, unknown>;
        new_comp: Record<string, unknown>;
        hra_details: Record<string, unknown>;
      }>(
        `select fy, current_comp, new_comp, hra_details
         from relocation_role_pay_plans
         where plan_id = $1::uuid and archived_at is null
         limit 1`,
        [planId],
      ),
      queryRows<{
        id: string;
        name: string;
        relationship: string;
        display_stub: string;
        emergency: boolean;
      }>(
        `select id::text, name, relationship, display_stub, emergency
         from vault_contacts
         where archived_at is null
         order by name asc
         limit 100`,
      ).catch(() => []),
      loadAllResolvedSettings(),
    ]);

    const oldHomeExit = normalizeOldHomeExit(housingRow.old_home_exit);
    const searchWeights = normalizeSearchWeights(housingRow.search_weights);
    const budgetConfig = normalizeBudgetConfig(housingRow.budget_config);
    const scamSafety = normalizeScamSafety(housingRow.scam_safety);
    const agreementMoveIn = normalizeAgreementMoveIn(
      housingRow.agreement_move_in,
      plan.dest_state || '',
    );
    const decisionAid = normalizeDecisionAid(housingRow.decision_aid);

    // Derive Role & Pay income & HRA tax saving context for Budget Meter
    let rolePayContext = {
      hasRolePayData: false,
      fy: settings.referenceData.taxFramework?.currentFy ?? '2026-27',
      monthlyInHandNewInr: 0,
      monthlyHraExemptionNewInr: 0,
      monthlyHraTaxSavingInr: 0,
      recommendedRegime: 'new' as 'new' | 'old',
      hraCityBucket: 'non_metro_40' as 'metro_50' | 'non_metro_40',
    };

    if (rolePayRows[0]) {
      const rp = rolePayRows[0];
      const effectiveFy = rp.fy || rolePayContext.fy;
      const curComp = normalizeCompSide(
        rp.current_comp,
        plan.origin_city || '',
        plan.origin_state || '',
      );
      const newComp = normalizeCompSide(
        rp.new_comp,
        plan.dest_city || '',
        plan.dest_state || '',
      );
      const hraDetails = normalizeHraDetails(
        rp.hra_details,
        plan.origin_city || '',
        plan.dest_city || '',
      );

      const withHra = calculateOfferComparison(
        curComp,
        newComp,
        hraDetails,
        settings.referenceData,
        effectiveFy,
      );

      // Compute exact marginal monthly tax saving from HRA under Old Regime (comparing with vs without new rent)
      const withoutNewRent = calculateOfferComparison(
        curComp,
        newComp,
        {
          ...hraDetails,
          new_city: { ...hraDetails.new_city, monthly_rent_paid: 0 },
        },
        settings.referenceData,
        effectiveFy,
      );

      const annualHraTaxDiff = Decimal.max(
        0,
        new Decimal(withoutNewRent.newOffer.oldRegimeTaxAnnual).minus(
          withHra.newOffer.oldRegimeTaxAnnual,
        ),
      );
      const monthlyHraTaxSaving = annualHraTaxDiff
        .div(12)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        .toNumber();

      rolePayContext = {
        hasRolePayData: withHra.newOffer.recommendedInHandMonthly > 0,
        fy: effectiveFy,
        monthlyInHandNewInr: withHra.newOffer.recommendedInHandMonthly,
        monthlyHraExemptionNewInr: withHra.newOffer.hraExemptionMonthly,
        monthlyHraTaxSavingInr: monthlyHraTaxSaving,
        recommendedRegime: withHra.newOffer.recommendedRegime,
        hraCityBucket: withHra.newOffer.hraClassification.isMetro
          ? 'metro_50'
          : 'non_metro_40',
      };
    }

    const effectiveMonthlyIncome =
      budgetConfig.useRolePayIncome && rolePayContext.monthlyInHandNewInr > 0
        ? rolePayContext.monthlyInHandNewInr
        : budgetConfig.manualMonthlyInHandInr;

    const listings = listingRows.map((row) => {
      const normScores = normalizeListingScores(row.scores);
      const scoreResult = scoreListing(normScores, searchWeights);
      const rentNum = Number(row.rent) || 0;
      const maintNum = Number(row.maintenance) || 0;
      const budgetMeter = computeHousingBudgetMeter({
        monthlyRentInr: rentNum,
        monthlyMaintenanceInr: maintNum,
        monthlyUtilitiesInr: budgetConfig.estimatedMonthlyUtilitiesInr,
        monthlyInHandIncomeInr: effectiveMonthlyIncome,
        monthlyHraTaxSavingInr: rolePayContext.monthlyHraTaxSavingInr,
        useHraEffect: budgetConfig.useHraTaxEffect,
        comfortableLimitPct: budgetConfig.comfortableLimitPct,
        stretchLimitPct: budgetConfig.stretchLimitPct,
      });

      return {
        id: row.id,
        plan_id: row.plan_id,
        stage: row.stage,
        title: row.title,
        source: row.source,
        rent: rentNum,
        deposit_months: Number(row.deposit_months) || 0,
        maintenance: maintNum,
        brokerage: Number(row.brokerage) || 0,
        locality: row.locality || '',
        size_type: row.size_type || '',
        floor: row.floor || '',
        furnishing: row.furnishing,
        parking: row.parking || '',
        pet_policy: row.pet_policy || '',
        tenant_restrictions: row.tenant_restrictions || '',
        commute_minutes: Number(row.commute_minutes) || 0,
        commute_mode: row.commute_mode || 'metro',
        safety_notes: row.safety_notes || '',
        water_power_backup: row.water_power_backup || '',
        internet_providers: row.internet_providers || '',
        nearby_essentials: row.nearby_essentials || '',
        society_rules: row.society_rules || '',
        available_from: toIsoDate(row.available_from),
        contact_vault_id: row.contact_vault_id,
        contact_name: row.contact_name || '',
        photos: Array.isArray(row.photos) ? row.photos : [],
        scores: normScores,
        weightedScore: scoreResult.weightedScore,
        scoreBreakdown: scoreResult.breakdown,
        budgetMeter,
        visit_scheduled_at: toIsoTimestamp(row.visit_scheduled_at),
        visit_calendar_event_id: row.visit_calendar_event_id,
        visit_checklist: normalizeVisitChecklist(row.visit_checklist),
        notes: row.notes || '',
        created_at: toIsoTimestamp(row.created_at),
        updated_at: toIsoTimestamp(row.updated_at),
      };
    });

    const moveOutDate = toIsoDate(plan.move_out_date);
    const noticeSummary = computeNoticeDueDate({
      moveOutDate,
      leaseNoticePeriodDays: oldHomeExit.leaseNoticePeriodDays,
      customNoticeDueDate: oldHomeExit.customNoticeDueDate,
      noticeSentDate: oldHomeExit.noticeSentDate,
      noticeAcknowledged: oldHomeExit.noticeAcknowledged,
    });
    const depositSummary = computeDepositSummary(oldHomeExit.deposit);
    const decisionAidSummary = computeDecisionAid(decisionAid);
    const stampDutyEntries =
      settings.referenceData.stateStampDutyRegistration ?? DEFAULT_STATE_STAMP_DUTY_REFERENCE;
    const stampDutyRef = lookupStateStampDuty(
      agreementMoveIn.agreementState || plan.dest_state,
      stampDutyEntries,
    );

    return NextResponse.json(
      {
        ok: true,
        planAnchors: {
          planId: plan.id,
          title: plan.title,
          originCity: plan.origin_city || '',
          originState: plan.origin_state || '',
          destCity: plan.dest_city || '',
          destState: plan.dest_state || '',
          moveOutDate,
          moveInDate: toIsoDate(plan.move_in_date),
          joiningDate: toIsoDate(plan.joining_date),
        },
        housingPlan: {
          id: housingRow.id,
          plan_id: housingRow.plan_id,
          old_home_exit: oldHomeExit,
          search_weights: searchWeights,
          budget_config: budgetConfig,
          scam_safety: scamSafety,
          agreement_move_in: agreementMoveIn,
          decision_aid: decisionAid,
          notes: housingRow.notes || '',
          updated_at: toIsoTimestamp(housingRow.updated_at),
        },
        listings,
        rolePayContext,
        vaultContacts: vaultContactRows.map((c) => ({
          id: c.id,
          name: c.name,
          relationship: c.relationship,
          displayStub: c.display_stub,
          emergency: c.emergency,
        })),
        stampDutyRef,
        allStampDutyStates: stampDutyEntries.map((e) => e.state),
        noticeSummary,
        depositSummary,
        decisionAidSummary,
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(
        buildApiError('DB_UNAVAILABLE', 'Database temporarily unavailable.'),
        { status: 503, headers: NO_STORE },
      );
    }
    console.error('[api/relocation/housing GET] error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Failed to load Relocation Housing workspace.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    routeKey: 'relocation-housing-write',
    maxPerMinute: 60,
    requireCsrf: true,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const raw = await request.json().catch(() => null);
    if (!raw || typeof raw !== 'object') {
      return NextResponse.json(buildApiError('VALIDATION_ERROR', 'Invalid JSON body.'), {
        status: 400,
        headers: NO_STORE,
      });
    }

    const action = (raw as { action?: string }).action;

    // 1. Upsert housing plan
    if (action === 'upsert_housing_plan') {
      const parsed = UpsertHousingPlanSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid housing plan payload.', formatZodIssues(parsed.error)),
          { status: 400, headers: NO_STORE },
        );
      }

      const d = parsed.data;
      const plans = await queryRows<PlanRow>(
        `select id::text, title, origin_city, origin_state, dest_city, dest_state,
                move_out_date, move_in_date, joining_date
         from relocation_plans where id = $1::uuid and archived_at is null limit 1`,
        [d.planId],
      );
      const plan = plans[0];
      if (!plan) {
        return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation plan not found.'), {
          status: 404,
          headers: NO_STORE,
        });
      }

      const current = await ensureHousingPlanRow(plan);
      const nextOldHomeExit = d.old_home_exit
        ? normalizeOldHomeExit(d.old_home_exit)
        : normalizeOldHomeExit(current.old_home_exit);
      const nextSearchWeights = d.search_weights
        ? normalizeSearchWeights(d.search_weights)
        : normalizeSearchWeights(current.search_weights);
      const nextBudgetConfig = d.budget_config
        ? normalizeBudgetConfig(d.budget_config)
        : normalizeBudgetConfig(current.budget_config);
      const nextScamSafety = d.scam_safety
        ? normalizeScamSafety(d.scam_safety)
        : normalizeScamSafety(current.scam_safety);
      const nextAgreementMoveIn = d.agreement_move_in
        ? normalizeAgreementMoveIn(d.agreement_move_in, plan.dest_state || '')
        : normalizeAgreementMoveIn(current.agreement_move_in, plan.dest_state || '');
      const nextDecisionAid = d.decision_aid
        ? normalizeDecisionAid(d.decision_aid)
        : normalizeDecisionAid(current.decision_aid);
      const nextNotes = d.notes !== undefined ? d.notes : current.notes || '';

      // Data minimisation scan on free-text notes & messages (reject raw PAN/Aadhaar/UAN)
      const minWarn = checkMinimisationStrings([
        nextNotes,
        nextOldHomeExit.noticeDraftMessage,
        nextOldHomeExit.deposit.conditions,
        nextOldHomeExit.handoverInspection.notes,
        nextScamSafety.notes,
        nextAgreementMoveIn.propertyAddress,
        nextAgreementMoveIn.societyMoveIn.notes,
        ...nextAgreementMoveIn.firstWeekIssues.map((i) => `${i.title} ${i.landlordResponse}`),
      ]);
      if (minWarn) {
        return NextResponse.json(buildApiError('DATA_MINIMISATION_ERROR', minWarn), {
          status: 400,
          headers: NO_STORE,
        });
      }

      // If deposit receivable is already linked to Net Worth, keep balance in sync automatically
      if (nextOldHomeExit.deposit.netWorthAccountId) {
        const depSummary = computeDepositSummary(nextOldHomeExit.deposit);
        const synced = await upsertDepositReceivableAccount({
          plan,
          existingAccountId: nextOldHomeExit.deposit.netWorthAccountId,
          landlordName: nextOldHomeExit.landlordName,
          outstandingReceivableInr: depSummary.outstandingReceivableInr,
          depositStatus: depSummary.status,
          expectedRefundDate: nextOldHomeExit.deposit.expectedRefundDate,
        });
        nextOldHomeExit.deposit.netWorthAccountId = synced.accountId;
        nextOldHomeExit.deposit.netWorthSyncedAt = synced.syncedAt;
      }

      const updated = await queryRows<HousingPlanRow>(
        `update relocation_housing_plans
         set old_home_exit = $2::jsonb,
             search_weights = $3::jsonb,
             budget_config = $4::jsonb,
             scam_safety = $5::jsonb,
             agreement_move_in = $6::jsonb,
             decision_aid = $7::jsonb,
             notes = $8,
             updated_at = now()
         where plan_id = $1::uuid
         returning id::text, plan_id::text, old_home_exit, search_weights, budget_config,
                   scam_safety, agreement_move_in, decision_aid, notes, created_at, updated_at`,
        [
          d.planId,
          JSON.stringify(nextOldHomeExit),
          JSON.stringify(nextSearchWeights),
          JSON.stringify(nextBudgetConfig),
          JSON.stringify(nextScamSafety),
          JSON.stringify(nextAgreementMoveIn),
          JSON.stringify(nextDecisionAid),
          nextNotes,
        ],
      );

      await writeDatabaseAuditLog({
        actor: guard.session.role === 'admin' ? 'admin' : 'user',
        action: 'relocation.housing.plan_saved',
        target: `relocation_housing_plans:${updated[0].id}`,
        meta: { planId: d.planId },
        ip: guard.ip,
      });

      return NextResponse.json(
        {
          ok: true,
          housingPlan: {
            id: updated[0].id,
            plan_id: updated[0].plan_id,
            old_home_exit: nextOldHomeExit,
            search_weights: nextSearchWeights,
            budget_config: nextBudgetConfig,
            scam_safety: nextScamSafety,
            agreement_move_in: nextAgreementMoveIn,
            decision_aid: nextDecisionAid,
            notes: nextNotes,
          },
          depositSummary: computeDepositSummary(nextOldHomeExit.deposit),
          decisionAidSummary: computeDecisionAid(nextDecisionAid),
        },
        { headers: NO_STORE },
      );
    }

    // 2. Sync Old Home security deposit receivable to Net Worth
    if (action === 'sync_deposit_to_net_worth') {
      const parsed = SyncDepositNetWorthSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Valid planId UUID is required.', formatZodIssues(parsed.error)),
          { status: 400, headers: NO_STORE },
        );
      }

      const plans = await queryRows<PlanRow>(
        `select id::text, title, origin_city, origin_state, dest_city, dest_state,
                move_out_date, move_in_date, joining_date
         from relocation_plans where id = $1::uuid and archived_at is null limit 1`,
        [parsed.data.planId],
      );
      const plan = plans[0];
      if (!plan) {
        return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation plan not found.'), {
          status: 404,
          headers: NO_STORE,
        });
      }

      const housingRow = await ensureHousingPlanRow(plan);
      const exitState = normalizeOldHomeExit(housingRow.old_home_exit);
      const depSummary = computeDepositSummary(exitState.deposit);

      const synced = await upsertDepositReceivableAccount({
        plan,
        existingAccountId: exitState.deposit.netWorthAccountId,
        landlordName: exitState.landlordName,
        outstandingReceivableInr: depSummary.outstandingReceivableInr,
        depositStatus: depSummary.status,
        expectedRefundDate: exitState.deposit.expectedRefundDate,
      });

      exitState.deposit.netWorthAccountId = synced.accountId;
      exitState.deposit.netWorthSyncedAt = synced.syncedAt;

      await executeSql(
        `update relocation_housing_plans
         set old_home_exit = $2::jsonb, updated_at = now()
         where plan_id = $1::uuid`,
        [plan.id, JSON.stringify(exitState)],
      );

      await writeDatabaseAuditLog({
        actor: guard.session.role === 'admin' ? 'admin' : 'user',
        action: 'relocation.housing.deposit_synced_net_worth',
        target: `net_worth_manual_accounts:${synced.accountId}`,
        meta: {
          planId: plan.id,
          outstandingReceivableInr: depSummary.outstandingReceivableInr,
          status: depSummary.status,
        },
        ip: guard.ip,
      });

      return NextResponse.json(
        {
          ok: true,
          accountId: synced.accountId,
          syncedAt: synced.syncedAt,
          outstandingReceivableInr: depSummary.outstandingReceivableInr,
          depositSummary: depSummary,
        },
        { headers: NO_STORE },
      );
    }

    // 3. Create new home search listing
    if (action === 'create_listing') {
      const parsed = CreateListingSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid listing payload.', formatZodIssues(parsed.error)),
          { status: 400, headers: NO_STORE },
        );
      }

      const d = parsed.data;
      const minWarn = checkMinimisationStrings([
        d.title,
        d.locality,
        d.tenant_restrictions,
        d.safety_notes,
        d.society_rules,
        d.notes,
      ]);
      if (minWarn) {
        return NextResponse.json(buildApiError('DATA_MINIMISATION_ERROR', minWarn), {
          status: 400,
          headers: NO_STORE,
        });
      }

      const normScores = d.scores ? normalizeListingScores(d.scores) : { ...DEFAULT_LISTING_SCORES };
      const normChecklist = d.visit_checklist
        ? normalizeVisitChecklist(d.visit_checklist)
        : createDefaultVisitChecklist();

      const inserted = await queryRows<ListingRow>(
        `insert into relocation_housing_listings (
           plan_id, stage, title, source, rent, deposit_months, maintenance, brokerage,
           locality, size_type, floor, furnishing, parking, pet_policy, tenant_restrictions,
           commute_minutes, commute_mode, safety_notes, water_power_backup, internet_providers,
           nearby_essentials, society_rules, available_from, contact_vault_id, contact_name,
           photos, scores, visit_scheduled_at, visit_checklist, notes
         ) values (
           $1::uuid, $2, $3, $4, $5, $6, $7, $8,
           $9, $10, $11, $12, $13, $14, $15,
           $16, $17, $18, $19, $20,
           $21, $22, $23::date, $24::uuid, $25,
           $26::jsonb, $27::jsonb, $28::timestamptz, $29::jsonb, $30
         )
         returning id::text, plan_id::text, stage, title, source, rent, deposit_months, maintenance,
                   brokerage, locality, size_type, floor, furnishing, parking, pet_policy,
                   tenant_restrictions, commute_minutes, commute_mode, safety_notes,
                   water_power_backup, internet_providers, nearby_essentials, society_rules,
                   available_from, contact_vault_id::text, contact_name, photos, scores,
                   visit_scheduled_at, visit_calendar_event_id::text, visit_checklist, notes,
                   created_at, updated_at`,
        [
          d.planId,
          d.stage,
          d.title,
          d.source,
          d.rent,
          d.deposit_months,
          d.maintenance,
          d.brokerage,
          d.locality,
          d.size_type,
          d.floor,
          d.furnishing,
          d.parking,
          d.pet_policy,
          d.tenant_restrictions,
          d.commute_minutes,
          d.commute_mode,
          d.safety_notes,
          d.water_power_backup,
          d.internet_providers,
          d.nearby_essentials,
          d.society_rules,
          d.available_from ?? null,
          d.contact_vault_id ?? null,
          d.contact_name,
          JSON.stringify(d.photos),
          JSON.stringify(normScores),
          d.visit_scheduled_at ?? null,
          JSON.stringify(normChecklist),
          d.notes,
        ],
      );

      await writeDatabaseAuditLog({
        actor: guard.session.role === 'admin' ? 'admin' : 'user',
        action: 'relocation.housing.listing_created',
        target: `relocation_housing_listings:${inserted[0].id}`,
        meta: { planId: d.planId, stage: d.stage },
        ip: guard.ip,
      });

      return NextResponse.json(
        { ok: true, listing: inserted[0] },
        { status: 201, headers: NO_STORE },
      );
    }

    // 4. Schedule visit on Calendar (inserts/updates calendar_events & links listing)
    if (action === 'schedule_visit_calendar') {
      const parsed = ScheduleVisitCalendarSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid visit scheduling payload.', formatZodIssues(parsed.error)),
          { status: 400, headers: NO_STORE },
        );
      }

      const d = parsed.data;
      const startDt = new Date(d.visit_scheduled_at);
      if (Number.isNaN(startDt.getTime())) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid visit_scheduled_at timestamp.'),
          { status: 400, headers: NO_STORE },
        );
      }
      const endDt = new Date(startDt.getTime() + d.duration_minutes * 60_000);

      const listings = await queryRows<ListingRow>(
        `select id::text, plan_id::text, stage, title, locality, visit_calendar_event_id::text
         from relocation_housing_listings
         where id = $1::uuid and plan_id = $2::uuid and archived_at is null
         limit 1`,
        [d.listingId, d.planId],
      );
      const listing = listings[0];
      if (!listing) {
        return NextResponse.json(buildApiError('NOT_FOUND', 'Listing not found.'), {
          status: 404,
          headers: NO_STORE,
        });
      }

      const calTitle = `House Visit: ${listing.title}`;
      const calLocation = d.location || listing.locality || '';
      const calNotes =
        d.notes || `Relocation property visit (linked to listing ${listing.id}).`;
      const calMeta = {
        source: 'relocation-housing-visit',
        planId: d.planId,
        listingId: listing.id,
      };

      let calendarEventId = listing.visit_calendar_event_id;
      if (calendarEventId) {
        const upd = await queryRows<{ id: string }>(
          `update calendar_events
           set title = $2,
               category = 'relocation',
               starts_at = $3::timestamptz,
               ends_at = $4::timestamptz,
               location = $5,
               status = 'scheduled',
               notes = $6,
               meta = $7::jsonb,
               archived_at = null,
               updated_at = now()
           where id = $1::uuid
           returning id::text`,
          [
            calendarEventId,
            calTitle,
            startDt.toISOString(),
            endDt.toISOString(),
            calLocation,
            calNotes,
            JSON.stringify(calMeta),
          ],
        );
        if (!upd[0]?.id) {
          calendarEventId = null;
        }
      }

      if (!calendarEventId) {
        const ins = await queryRows<{ id: string }>(
          `insert into calendar_events (
             title, category, starts_at, ends_at, all_day, location, status, notes, meta, tags
           ) values ($1, 'relocation', $2::timestamptz, $3::timestamptz, false, $4, 'scheduled', $5, $6::jsonb, $7::text[])
           returning id::text`,
          [
            calTitle,
            startDt.toISOString(),
            endDt.toISOString(),
            calLocation,
            calNotes,
            JSON.stringify(calMeta),
            ['relocation', 'housing-visit'],
          ],
        );
        calendarEventId = ins[0].id;
      }

      const nextStage: HousingPipelineStage =
        listing.stage === 'visited' ||
        listing.stage === 'negotiating' ||
        listing.stage === 'chosen'
          ? listing.stage
          : 'visit_scheduled';

      await executeSql(
        `update relocation_housing_listings
         set visit_scheduled_at = $2::timestamptz,
             visit_calendar_event_id = $3::uuid,
             stage = $4,
             updated_at = now()
         where id = $1::uuid`,
        [listing.id, startDt.toISOString(), calendarEventId, nextStage],
      );

      await writeDatabaseAuditLog({
        actor: guard.session.role === 'admin' ? 'admin' : 'user',
        action: 'relocation.housing.visit_scheduled',
        target: `calendar_events:${calendarEventId}`,
        meta: { planId: d.planId, listingId: listing.id, startsAt: startDt.toISOString() },
        ip: guard.ip,
      });

      return NextResponse.json(
        {
          ok: true,
          calendarEventId,
          visit_scheduled_at: startDt.toISOString(),
          stage: nextStage,
        },
        { headers: NO_STORE },
      );
    }

    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', `Unsupported action: ${String(action)}`),
      { status: 400, headers: NO_STORE },
    );
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(
        buildApiError('DB_UNAVAILABLE', 'Database temporarily unavailable.'),
        { status: 503, headers: NO_STORE },
      );
    }
    console.error('[api/relocation/housing POST] error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Failed to save Relocation Housing update.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function PATCH(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    routeKey: 'relocation-housing-patch',
    maxPerMinute: 60,
    requireCsrf: true,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const raw = await request.json().catch(() => null);
    const parsed = PatchListingSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'Invalid listing patch payload.', formatZodIssues(parsed.error)),
        { status: 400, headers: NO_STORE },
      );
    }

    const d = parsed.data;
    const minWarn = checkMinimisationStrings([
      d.title,
      d.locality,
      d.tenant_restrictions,
      d.safety_notes,
      d.society_rules,
      d.notes,
    ]);
    if (minWarn) {
      return NextResponse.json(buildApiError('DATA_MINIMISATION_ERROR', minWarn), {
        status: 400,
        headers: NO_STORE,
      });
    }

    const existing = await queryRows<ListingRow>(
      `select id::text, plan_id::text, stage, title, source, rent, deposit_months, maintenance,
              brokerage, locality, size_type, floor, furnishing, parking, pet_policy,
              tenant_restrictions, commute_minutes, commute_mode, safety_notes,
              water_power_backup, internet_providers, nearby_essentials, society_rules,
              available_from, contact_vault_id::text, contact_name, photos, scores,
              visit_scheduled_at, visit_calendar_event_id::text, visit_checklist, notes
       from relocation_housing_listings
       where id = $1::uuid and archived_at is null
       limit 1`,
      [d.id],
    );
    const cur = existing[0];
    if (!cur) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Listing not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }

    const nextScores = d.scores
      ? normalizeListingScores(d.scores)
      : normalizeListingScores(cur.scores);
    const nextChecklist = d.visit_checklist
      ? normalizeVisitChecklist(d.visit_checklist)
      : normalizeVisitChecklist(cur.visit_checklist);

    const updated = await queryRows<ListingRow>(
      `update relocation_housing_listings
       set stage = $2,
           title = $3,
           source = $4,
           rent = $5,
           deposit_months = $6,
           maintenance = $7,
           brokerage = $8,
           locality = $9,
           size_type = $10,
           floor = $11,
           furnishing = $12,
           parking = $13,
           pet_policy = $14,
           tenant_restrictions = $15,
           commute_minutes = $16,
           commute_mode = $17,
           safety_notes = $18,
           water_power_backup = $19,
           internet_providers = $20,
           nearby_essentials = $21,
           society_rules = $22,
           available_from = $23::date,
           contact_vault_id = $24::uuid,
           contact_name = $25,
           photos = $26::jsonb,
           scores = $27::jsonb,
           visit_scheduled_at = $28::timestamptz,
           visit_checklist = $29::jsonb,
           notes = $30,
           updated_at = now()
       where id = $1::uuid
       returning id::text, plan_id::text, stage, title, source, rent, deposit_months, maintenance,
                 brokerage, locality, size_type, floor, furnishing, parking, pet_policy,
                 tenant_restrictions, commute_minutes, commute_mode, safety_notes,
                 water_power_backup, internet_providers, nearby_essentials, society_rules,
                 available_from, contact_vault_id::text, contact_name, photos, scores,
                 visit_scheduled_at, visit_calendar_event_id::text, visit_checklist, notes,
                 created_at, updated_at`,
      [
        d.id,
        d.stage ?? cur.stage,
        d.title ?? cur.title,
        d.source ?? cur.source,
        d.rent ?? Number(cur.rent),
        d.deposit_months ?? Number(cur.deposit_months),
        d.maintenance ?? Number(cur.maintenance),
        d.brokerage ?? Number(cur.brokerage),
        d.locality ?? cur.locality,
        d.size_type ?? cur.size_type,
        d.floor ?? cur.floor,
        d.furnishing ?? cur.furnishing,
        d.parking ?? cur.parking,
        d.pet_policy ?? cur.pet_policy,
        d.tenant_restrictions ?? cur.tenant_restrictions,
        d.commute_minutes ?? Number(cur.commute_minutes),
        d.commute_mode ?? cur.commute_mode,
        d.safety_notes ?? cur.safety_notes,
        d.water_power_backup ?? cur.water_power_backup,
        d.internet_providers ?? cur.internet_providers,
        d.nearby_essentials ?? cur.nearby_essentials,
        d.society_rules ?? cur.society_rules,
        d.available_from !== undefined ? d.available_from : toIsoDate(cur.available_from),
        d.contact_vault_id !== undefined ? d.contact_vault_id : cur.contact_vault_id,
        d.contact_name ?? cur.contact_name,
        JSON.stringify(d.photos ?? cur.photos ?? []),
        JSON.stringify(nextScores),
        d.visit_scheduled_at !== undefined
          ? d.visit_scheduled_at
          : toIsoTimestamp(cur.visit_scheduled_at),
        JSON.stringify(nextChecklist),
        d.notes ?? cur.notes,
      ],
    );

    await writeDatabaseAuditLog({
      actor: guard.session.role === 'admin' ? 'admin' : 'user',
      action: 'relocation.housing.listing_updated',
      target: `relocation_housing_listings:${d.id}`,
      meta: { planId: cur.plan_id, stage: d.stage ?? cur.stage },
      ip: guard.ip,
    });

    return NextResponse.json({ ok: true, listing: updated[0] }, { headers: NO_STORE });
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(
        buildApiError('DB_UNAVAILABLE', 'Database temporarily unavailable.'),
        { status: 503, headers: NO_STORE },
      );
    }
    console.error('[api/relocation/housing PATCH] error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Failed to update housing listing.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    sensitiveSlug: 'relocation',
    routeKey: 'relocation-housing-delete',
    maxPerMinute: 30,
    requireCsrf: true,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const id = request.nextUrl.searchParams.get('id')?.trim() || '';
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'Valid listing id UUID is required.'),
        { status: 400, headers: NO_STORE },
      );
    }

    const res = await executeSql<{ id: string }>(
      `update relocation_housing_listings
       set archived_at = now(), updated_at = now()
       where id = $1::uuid and archived_at is null
       returning id::text`,
      [id],
    );
    if (res.rowCount === 0) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Listing not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }

    await writeDatabaseAuditLog({
      actor: guard.session.role === 'admin' ? 'admin' : 'user',
      action: 'relocation.housing.listing_archived',
      target: `relocation_housing_listings:${id}`,
      meta: {},
      ip: guard.ip,
    });

    return NextResponse.json({ ok: true, id }, { headers: NO_STORE });
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(
        buildApiError('DB_UNAVAILABLE', 'Database temporarily unavailable.'),
        { status: 503, headers: NO_STORE },
      );
    }
    console.error('[api/relocation/housing DELETE] error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Failed to archive listing.'),
      { status: 500, headers: NO_STORE },
    );
  }
}
