import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { buildApiError } from '../../../../src/db/validation';
import { getResolvedSetting } from '../../../../src/lib/admin-settings';
import { DEFAULT_REFERENCE_DATA, type ReferenceDataConfig } from '../../../../src/lib/admin-types';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import { detectUnmaskedIndianId, minimiseIdToLast4 } from '../../../../src/lib/relocation-engine';
import {
  buildAutoKycTaskPreviews,
  DEFAULT_KYC_ENTITY_REGISTER,
  lookupStateLocalRules,
  normalizeHomeNetworkPlan,
  normalizeLocalLifePlan,
  normalizeUtilitiesServicesPlan,
  type ExistingRecordsForAutoTasks,
  type KycCategory,
  type KycStatus,
} from '../../../../src/lib/relocation-settle-in-engine';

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

async function loadReferenceData(): Promise<ReferenceDataConfig> {
  try {
    const setting = await getResolvedSetting('reference.data');
    if (setting?.value) {
      const parsed = JSON.parse(setting.value) as Partial<ReferenceDataConfig>;
      return { ...DEFAULT_REFERENCE_DATA, ...parsed };
    }
  } catch {
    // Fall back to versioned defaults
  }
  return DEFAULT_REFERENCE_DATA;
}

async function ensurePlanExists(planId: string) {
  const res = await executeSql<{
    id: string;
    title: string;
    origin_city: string;
    origin_state: string;
    dest_city: string;
    dest_state: string;
    move_in_date: string | null;
    joining_date: string | null;
  }>(
    `select id::text, title, origin_city, origin_state, dest_city, dest_state,
            move_in_date::text, joining_date::text
     from relocation_plans
     where id = $1::uuid and archived_at is null
     limit 1`,
    [planId],
  );
  return res.rows[0] ?? null;
}

async function ensureSettleInPlanRow(planId: string) {
  const existing = await executeSql<{
    id: string;
    plan_id: string;
    utilities_services: unknown;
    home_network_plan: unknown;
    local_life: unknown;
    notes: string;
    updated_at: string;
  }>(
    `select id::text, plan_id::text, utilities_services, home_network_plan, local_life, notes, updated_at::text
     from relocation_settle_in_plans
     where plan_id = $1::uuid and archived_at is null
     limit 1`,
    [planId],
  );
  if (existing.rows[0]) return existing.rows[0];

  const inserted = await executeSql<{
    id: string;
    plan_id: string;
    utilities_services: unknown;
    home_network_plan: unknown;
    local_life: unknown;
    notes: string;
    updated_at: string;
  }>(
    `insert into relocation_settle_in_plans (plan_id, utilities_services, home_network_plan, local_life, notes)
     values ($1::uuid, $2::jsonb, $3::jsonb, $4::jsonb, '')
     on conflict (plan_id) do update set updated_at = now()
     returning id::text, plan_id::text, utilities_services, home_network_plan, local_life, notes, updated_at::text`,
    [
      planId,
      JSON.stringify(normalizeUtilitiesServicesPlan({})),
      JSON.stringify(normalizeHomeNetworkPlan({})),
      JSON.stringify(normalizeLocalLifePlan({})),
    ],
  );
  return inserted.rows[0];
}

async function seedDefaultKycRegisterIfEmpty(planId: string): Promise<number> {
  const countRes = await executeSql<{ cnt: number }>(
    `select count(*)::int as cnt from relocation_kyc_entries where plan_id = $1::uuid and archived_at is null`,
    [planId],
  );
  if ((countRes.rows[0]?.cnt ?? 0) > 0) return 0;

  let inserted = 0;
  for (const seed of DEFAULT_KYC_ENTITY_REGISTER) {
    await executeSql(
      `insert into relocation_kyc_entries
        (plan_id, entity_key, entity_name, category, how_to_update, proof_needed, expected_time, status, linked_module, sort_order)
       values ($1::uuid, $2, $3, $4, $5, $6, $7, 'not_started', $8, $9)`,
      [
        planId,
        seed.entityKey,
        seed.entityName,
        seed.category,
        seed.howToUpdate,
        seed.proofNeeded,
        seed.expectedTime,
        seed.linkedModule,
        seed.sortOrder,
      ],
    );
    inserted += 1;
  }
  return inserted;
}

async function loadExistingRecordsForAutoTasks(planId: string) {
  const [insRes, cardRes, vehRes, invRes, subRes, existingTasksRes] = await Promise.all([
    executeSql<{ id: string; insurer: string; policy_type: string }>(
      `select id::text, insurer, policy_type from insurance_policies where archived_at is null and status <> 'cancelled' order by insurer asc`,
    ),
    executeSql<{ id: string; bank_name: string; card_name: string }>(
      `select id::text, bank_name, card_name from credit_cards where archived_at is null and status <> 'closed' order by bank_name asc, card_name asc`,
    ),
    executeSql<{ id: string; name: string; vehicle_type: string }>(
      `select id::text, name, vehicle_type from vehicles where archived_at is null and status <> 'sold' order by name asc`,
    ),
    executeSql<{ id: string; name: string; institution: string; kind: string }>(
      `select id::text, name, institution, kind from investment_accounts where archived_at is null and status <> 'closed' order by name asc`,
    ),
    executeSql<{ id: string; name: string; provider: string | null; category: string }>(
      `select id::text, name, provider, category from subscriptions where archived_at is null and status <> 'cancelled' order by name asc`,
    ),
    executeSql<{ meta: Record<string, unknown> | null }>(
      `select meta from relocation_tasks where plan_id = $1::uuid and archived_at is null`,
      [planId],
    ),
  ]);

  const existingAutoKeys = new Set<string>();
  for (const row of existingTasksRes.rows) {
    const key = row.meta && typeof row.meta === 'object' ? row.meta.autoSourceKey : null;
    if (typeof key === 'string' && key) existingAutoKeys.add(key);
  }

  const records: ExistingRecordsForAutoTasks = {
    insurancePolicies: insRes.rows.map((r) => ({ id: r.id, insurer: r.insurer, policyType: r.policy_type })),
    creditCards: cardRes.rows.map((r) => ({ id: r.id, bankName: r.bank_name, cardName: r.card_name })),
    vehicles: vehRes.rows.map((r) => ({ id: r.id, name: r.name, vehicleType: r.vehicle_type })),
    investmentAccounts: invRes.rows.map((r) => ({ id: r.id, name: r.name, institution: r.institution, kind: r.kind })),
    subscriptions: subRes.rows.map((r) => ({ id: r.id, name: r.name, provider: r.provider, category: r.category })),
  };

  return buildAutoKycTaskPreviews(records, existingAutoKeys);
}

// =============================================================================
// ZOD SCHEMAS
// =============================================================================

const KycCategoryEnum = z.enum([
  'identity',
  'banking_cards',
  'insurance',
  'investments_retirement',
  'vehicles_driving',
  'tax_employer',
  'utilities_telecom',
  'digital_delivery',
  'family_community',
  'tell_people',
]);

const KycStatusEnum = z.enum(['not_started', 'in_progress', 'submitted', 'verified', 'not_applicable']);

const UpsertSettleInPlanSchema = z.object({
  action: z.literal('upsert_settle_in_plan'),
  planId: z.string().uuid(),
  utilities_services: z.unknown().optional(),
  home_network_plan: z.unknown().optional(),
  local_life: z.unknown().optional(),
  notes: z.string().max(4000).optional(),
});

const CreateKycEntrySchema = z.object({
  action: z.literal('create_kyc_entry'),
  planId: z.string().uuid(),
  entity_name: z.string().trim().min(1).max(200),
  category: KycCategoryEnum.optional().default('identity'),
  how_to_update: z.string().max(1000).optional().default(''),
  proof_needed: z.string().max(500).optional().default(''),
  expected_time: z.string().max(120).optional().default(''),
  status: KycStatusEnum.optional().default('not_started'),
  due_date: z.string().nullable().optional(),
  linked_module: z.string().max(80).nullable().optional(),
  linked_record_id: z.string().max(120).optional().default(''),
  reference_last4: z.string().max(40).optional().default(''),
  notes: z.string().max(2000).optional().default(''),
});

const CommitAutoTasksSchema = z.object({
  action: z.literal('commit_auto_tasks'),
  planId: z.string().uuid(),
  autoSourceKeys: z.array(z.string().min(1).max(200)).min(1).max(200),
  due_date: z.string().nullable().optional(),
});

const CreateUtilityRecordsSchema = z.object({
  action: z.literal('create_utility_records'),
  planId: z.string().uuid(),
  serviceKeys: z.array(z.string().min(1).max(80)).max(20).optional().default([]),
  createLpgRecord: z.boolean().optional().default(false),
  createApplianceTasks: z.boolean().optional().default(false),
});

const CreateLanguageDeckSchema = z.object({
  action: z.literal('create_language_deck'),
  planId: z.string().uuid(),
  targetLanguage: z.string().trim().min(1).max(80),
  deckTitle: z.string().trim().max(160).optional(),
});

const CreateHealthDoctorSchema = z.object({
  action: z.literal('create_health_doctor'),
  planId: z.string().uuid(),
  doctorName: z.string().trim().min(1).max(160),
  specialty: z.string().trim().max(120).optional().default('General Physician'),
  clinicOrHospital: z.string().trim().max(200).optional().default(''),
  phone: z.string().trim().max(40).optional().default(''),
  address: z.string().trim().max(400).optional().default(''),
  notes: z.string().trim().max(1000).optional().default(''),
});

const PostBodySchema = z.discriminatedUnion('action', [
  UpsertSettleInPlanSchema,
  CreateKycEntrySchema,
  CommitAutoTasksSchema,
  CreateUtilityRecordsSchema,
  CreateLanguageDeckSchema,
  CreateHealthDoctorSchema,
]);

const PatchKycEntrySchema = z.object({
  entity: z.literal('kyc_entry'),
  id: z.string().uuid(),
  entity_name: z.string().trim().min(1).max(200).optional(),
  category: KycCategoryEnum.optional(),
  how_to_update: z.string().max(1000).optional(),
  proof_needed: z.string().max(500).optional(),
  expected_time: z.string().max(120).optional(),
  status: KycStatusEnum.optional(),
  due_date: z.string().nullable().optional(),
  linked_module: z.string().max(80).nullable().optional(),
  linked_record_id: z.string().max(120).optional(),
  reference_last4: z.string().max(40).optional(),
  updated_on: z.string().nullable().optional(),
  notes: z.string().max(2000).optional(),
});

// =============================================================================
// GET /api/relocation/settle-in?planId=<uuid>
// =============================================================================

export async function GET(request: NextRequest) {
  await ensureDatabaseMigrated();

  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    routeKey: 'relocation-settle-in-get',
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

  const [planRow, , autoTaskPreviews, refData, assetDevicesRes, ipamSitesRes, ipamSubnetsRes, learnDecksRes, doctorsRes] =
    await Promise.all([
      ensureSettleInPlanRow(planId),
      seedDefaultKycRegisterIfEmpty(planId),
      loadExistingRecordsForAutoTasks(planId),
      loadReferenceData(),
      executeSql<{
        id: string;
        name: string;
        category: string;
        lan_ip: string | null;
        vlan: string | null;
        firmware: string | null;
        current_location: string | null;
      }>(
        `select id::text, name, category, lan_ip, vlan, firmware, current_location
         from asset_items
         where archived_at is null and is_device = true
         order by name asc
         limit 100`,
      ),
      executeSql<{ id: string; name: string; code: string; location: string | null }>(
        `select id::text, name, code, location from ipam_sites where archived_at is null order by name asc limit 50`,
      ),
      executeSql<{ id: string; subnet_name: string; cidr_block: string; gateway_ip: string | null }>(
        `select id::text, subnet_name, cidr_block, gateway_ip from ipam_subnets where archived_at is null order by subnet_name asc limit 50`,
      ),
      executeSql<{ id: string; title: string; language_code: string | null; card_count: number }>(
        `select id::text, title, language_code, card_count from learn_custom_decks where archived_at is null order by created_at desc limit 30`,
      ),
      executeSql<{
        id: string;
        doctor_name: string;
        specialty: string;
        clinic_or_hospital: string | null;
        phone: string | null;
      }>(
        `select id::text, doctor_name, specialty, clinic_or_hospital, phone from health_doctors where archived_at is null order by created_at desc limit 50`,
      ),
    ]);

  const kycRes = await executeSql<{
    id: string;
    plan_id: string;
    entity_key: string;
    entity_name: string;
    category: KycCategory;
    how_to_update: string;
    proof_needed: string;
    expected_time: string;
    status: KycStatus;
    due_date: string | null;
    linked_module: string | null;
    linked_record_id: string;
    reference_last4: string;
    updated_on: string | null;
    sort_order: number;
    notes: string;
  }>(
    `select id::text, plan_id::text, entity_key, entity_name, category, how_to_update,
            proof_needed, expected_time, status, due_date::text, linked_module,
            linked_record_id, reference_last4, updated_on::text, sort_order, notes
     from relocation_kyc_entries
     where plan_id = $1::uuid and archived_at is null
     order by sort_order asc, entity_name asc`,
    [planId],
  );

  const kycEntries = kycRes.rows.map((r) => ({
    ...r,
    due_date: toIsoDate(r.due_date),
    updated_on: toIsoDate(r.updated_on),
  }));

  const stateLocalRule = lookupStateLocalRules(plan.dest_state, refData);

  return NextResponse.json(
    {
      ok: true,
      plan,
      settleInPlan: {
        id: planRow.id,
        plan_id: planRow.plan_id,
        utilities_services: normalizeUtilitiesServicesPlan(planRow.utilities_services),
        home_network_plan: normalizeHomeNetworkPlan(planRow.home_network_plan),
        local_life: normalizeLocalLifePlan(planRow.local_life),
        notes: planRow.notes || '',
        updated_at: planRow.updated_at,
      },
      kycEntries,
      autoTaskPreviews,
      stateLocalRule,
      linkedData: {
        assetDevices: assetDevicesRes.rows,
        ipamSites: ipamSitesRes.rows,
        ipamSubnets: ipamSubnetsRes.rows,
        learnDecks: learnDecksRes.rows,
        healthDoctors: doctorsRes.rows,
      },
    },
    { status: 200, headers: NO_STORE },
  );
}

// =============================================================================
// POST /api/relocation/settle-in
// =============================================================================

export async function POST(request: NextRequest) {
  await ensureDatabaseMigrated();

  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-settle-in-post',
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
      buildApiError('VALIDATION_ERROR', 'Invalid settle-in request.', formatZodIssues(parsed.error.issues)),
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

  if (body.action === 'upsert_settle_in_plan') {
    const existing = await ensureSettleInPlanRow(body.planId);
    const nextUtilities =
      body.utilities_services !== undefined
        ? normalizeUtilitiesServicesPlan(body.utilities_services)
        : normalizeUtilitiesServicesPlan(existing.utilities_services);
    const nextNetwork =
      body.home_network_plan !== undefined
        ? normalizeHomeNetworkPlan(body.home_network_plan)
        : normalizeHomeNetworkPlan(existing.home_network_plan);
    const nextLocal =
      body.local_life !== undefined
        ? normalizeLocalLifePlan(body.local_life)
        : normalizeLocalLifePlan(existing.local_life);
    const nextNotes = body.notes !== undefined ? body.notes : existing.notes || '';

    const piiHit = checkFreeTextMinimisation([
      nextNotes,
      nextNetwork.notes,
      nextLocal.health.notes,
      ...nextUtilities.services.map((s) => s.notes),
    ]);
    if (piiHit) {
      return NextResponse.json(
        buildApiError('DATA_MINIMISATION', `${piiHit} Store only the last 4 digits of ID numbers and keep full documents in Vault.`),
        { status: 400, headers: NO_STORE },
      );
    }

    const updated = await executeSql<{
      id: string;
      plan_id: string;
      utilities_services: unknown;
      home_network_plan: unknown;
      local_life: unknown;
      notes: string;
      updated_at: string;
    }>(
      `update relocation_settle_in_plans
       set utilities_services = $2::jsonb,
           home_network_plan = $3::jsonb,
           local_life = $4::jsonb,
           notes = $5,
           updated_at = now()
       where plan_id = $1::uuid and archived_at is null
       returning id::text, plan_id::text, utilities_services, home_network_plan, local_life, notes, updated_at::text`,
      [
        body.planId,
        JSON.stringify(nextUtilities),
        JSON.stringify(nextNetwork),
        JSON.stringify(nextLocal),
        nextNotes,
      ],
    );

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.settle_in.plan.upsert',
      target: updated.rows[0]?.id ?? existing.id,
      meta: { planId: body.planId },
      ip: guard.ip,
    });

    return NextResponse.json(
      {
        ok: true,
        settleInPlan: {
          ...updated.rows[0],
          utilities_services: nextUtilities,
          home_network_plan: nextNetwork,
          local_life: nextLocal,
        },
      },
      { status: 200, headers: NO_STORE },
    );
  }

  if (body.action === 'create_kyc_entry') {
    const piiHit = checkFreeTextMinimisation([body.entity_name, body.how_to_update, body.notes]);
    if (piiHit) {
      return NextResponse.json(
        buildApiError('DATA_MINIMISATION', `${piiHit} Use the last-4 reference field instead of full ID numbers.`),
        { status: 400, headers: NO_STORE },
      );
    }

    const maskedRef = body.reference_last4 ? minimiseIdToLast4(body.reference_last4) : '';
    const dueDate = toIsoDate(body.due_date);

    const ins = await executeSql<{ id: string }>(
      `insert into relocation_kyc_entries
        (plan_id, entity_key, entity_name, category, how_to_update, proof_needed, expected_time,
         status, due_date, linked_module, linked_record_id, reference_last4, sort_order, notes)
       values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::date, $10, $11, $12, 999, $13)
       returning id::text`,
      [
        body.planId,
        `custom_${Date.now()}`,
        body.entity_name,
        body.category,
        body.how_to_update,
        body.proof_needed,
        body.expected_time,
        body.status,
        dueDate,
        body.linked_module ?? null,
        body.linked_record_id,
        maskedRef,
        body.notes,
      ],
    );

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.settle_in.kyc.create',
      target: ins.rows[0]?.id,
      meta: { planId: body.planId, category: body.category },
      ip: guard.ip,
    });

    return NextResponse.json({ ok: true, id: ins.rows[0]?.id, reference_last4: maskedRef }, { status: 201, headers: NO_STORE });
  }

  if (body.action === 'commit_auto_tasks') {
    const previews = await loadExistingRecordsForAutoTasks(body.planId);
    const byKey = new Map(previews.map((p) => [p.autoSourceKey, p]));
    const requestedKeys = Array.from(new Set(body.autoSourceKeys));
    const dueDate = toIsoDate(body.due_date);

    const createdIds: string[] = [];
    const skippedKeys: string[] = [];

    for (const key of requestedKeys) {
      const candidate = byKey.get(key);
      if (!candidate || candidate.alreadyExists) {
        skippedKeys.push(key);
        continue;
      }
      const ins = await executeSql<{ id: string }>(
        `insert into relocation_tasks
          (plan_id, phase, sort_order, title, why, owner, due_date, risk_level, linked_module, status, meta, tags)
         values ($1::uuid, $2, 500, $3, $4, 'me', $5::date, 'medium', $6, 'todo', $7::jsonb, $8::text[])
         returning id::text`,
        [
          body.planId,
          candidate.phase,
          candidate.suggestedTitle,
          candidate.suggestedWhy,
          dueDate,
          candidate.linkedModule,
          JSON.stringify({
            autoSourceKey: candidate.autoSourceKey,
            sourceTable: candidate.sourceTable,
            sourceRecordId: candidate.recordId,
          }),
          ['relocation', 'kyc-auto', candidate.sourceTable],
        ],
      );
      if (ins.rows[0]?.id) createdIds.push(ins.rows[0].id);
    }

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.settle_in.kyc.auto_tasks',
      target: body.planId,
      meta: { createdCount: createdIds.length, skippedCount: skippedKeys.length },
      ip: guard.ip,
    });

    return NextResponse.json(
      { ok: true, createdCount: createdIds.length, skippedCount: skippedKeys.length, createdIds },
      { status: 201, headers: NO_STORE },
    );
  }

  if (body.action === 'create_utility_records') {
    const planRow = await ensureSettleInPlanRow(body.planId);
    const utilities = normalizeUtilitiesServicesPlan(planRow.utilities_services);
    const selectedSet = new Set(body.serviceKeys);
    const todayIso = new Date().toISOString().slice(0, 10);

    let createdSubscriptions = 0;
    let createdUtilityMeters = 0;
    let createdLpgLogs = 0;
    let createdInstallTasks = 0;

    for (const svc of utilities.services) {
      if (!selectedSet.has(svc.key)) continue;

      // Create recurring Bills & Subscriptions entry idempotently
      if (!svc.linkedSubscriptionId) {
        const billName = `${svc.label}${plan.dest_city ? ` (${plan.dest_city})` : ''}`;
        const subCategory =
          svc.category === 'utility'
            ? 'utilities'
            : svc.category === 'telecom'
              ? 'telecom'
              : svc.category === 'society'
                ? 'housing'
                : 'household';
        const subRes = await executeSql<{ id: string }>(
          `insert into subscriptions (name, provider, category, amount, currency, billing_cycle, next_due_date, auto_pay, status, meta, tags)
           values ($1, $2, $3, $4::numeric, 'INR', 'monthly', $5::date, false, 'active', $6::jsonb, $7::text[])
           returning id::text`,
          [
            billName,
            svc.provider || null,
            subCategory,
            String(Math.max(0, svc.monthlyCost || 0)),
            toIsoDate(svc.startDate) || todayIso,
            JSON.stringify({ relocationPlanId: body.planId, utilityServiceKey: svc.key }),
            ['relocation', 'settle-in', subCategory],
          ],
        );
        if (subRes.rows[0]?.id) {
          svc.linkedSubscriptionId = subRes.rows[0].id;
          createdSubscriptions += 1;
        }
      }

      // Also create an initial Utility Meter record for metered utilities (electricity / water / piped gas)
      if (
        !svc.linkedUtilityMeterId &&
        (svc.key === 'electricity' || svc.key === 'water' || (svc.key === 'gas' && utilities.gasMode !== 'lpg'))
      ) {
        const meterType = svc.key === 'gas' ? 'gas' : svc.key;
        const meterRes = await executeSql<{ id: string }>(
          `insert into utility_meter_readings (utility_type, meter_identifier, reading_date, previous_reading, current_reading, units_consumed, tariff_rate, bill_amount, status, meta, tags)
           values ($1, $2, $3::date, 0, 0, 0, 0, $4::numeric, 'unpaid', $5::jsonb, $6::text[])
           returning id::text`,
          [
            meterType,
            `${(plan.dest_city || 'NEW-HOME').toUpperCase().slice(0, 12)}-${meterType.toUpperCase()}`,
            toIsoDate(svc.startDate) || todayIso,
            String(Math.max(0, svc.monthlyCost || 0)),
            JSON.stringify({ relocationPlanId: body.planId, provider: svc.provider }),
            ['relocation', 'settle-in'],
          ],
        );
        if (meterRes.rows[0]?.id) {
          svc.linkedUtilityMeterId = meterRes.rows[0].id;
          createdUtilityMeters += 1;
        }
      }
    }

    // Create a new LPG cylinder record in Kitchen (kitchen_lpg_logs) idempotently
    if (body.createLpgRecord) {
      const gasSvc = utilities.services.find((s) => s.key === 'gas');
      if (gasSvc && !gasSvc.linkedLpgLogId) {
        const lpgRes = await executeSql<{ id: string }>(
          `insert into kitchen_lpg_logs (cylinder_label, connected_date, weight_kg, refill_cost, status, provider, meta, tags)
           values ($1, $2::date, $3::numeric, $4::numeric, 'active', $5, $6::jsonb, $7::text[])
           returning id::text`,
          [
            `New Home Cylinder-1${plan.dest_city ? ` (${plan.dest_city})` : ''}`,
            toIsoDate(gasSvc.startDate) || todayIso,
            String(utilities.lpgCylinderWeightKg || 14.2),
            String(utilities.lpgRefillCost || 903),
            utilities.lpgProvider || gasSvc.provider || 'Indane',
            JSON.stringify({ relocationPlanId: body.planId }),
            ['relocation', 'settle-in', 'lpg'],
          ],
        );
        if (lpgRes.rows[0]?.id) {
          gasSvc.linkedLpgLogId = lpgRes.rows[0].id;
          createdLpgLogs += 1;
        }
      }
    }

    // Create appliance installation tasks in relocation_tasks idempotently
    if (body.createApplianceTasks) {
      for (const app of utilities.appliances) {
        if (app.linkedTaskId || app.status === 'done') continue;
        const taskRes = await executeSql<{ id: string }>(
          `insert into relocation_tasks
            (plan_id, phase, sort_order, title, why, owner, due_date, risk_level, linked_module, status, meta, tags)
           values ($1::uuid, 7, 520, $2, 'Appliance installation & commissioning at new home', 'me', $3::date, 'low', 'assets-items', 'todo', $4::jsonb, $5::text[])
           returning id::text`,
          [
            body.planId,
            app.appliance,
            toIsoDate(app.scheduledDate),
            JSON.stringify({ relocationApplianceId: app.id }),
            ['relocation', 'settle-in', 'appliance-install'],
          ],
        );
        if (taskRes.rows[0]?.id) {
          app.linkedTaskId = taskRes.rows[0].id;
          createdInstallTasks += 1;
        }
      }
    }

    await executeSql(
      `update relocation_settle_in_plans set utilities_services = $2::jsonb, updated_at = now() where plan_id = $1::uuid`,
      [body.planId, JSON.stringify(utilities)],
    );

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.settle_in.utilities.sync',
      target: body.planId,
      meta: { createdSubscriptions, createdUtilityMeters, createdLpgLogs, createdInstallTasks },
      ip: guard.ip,
    });

    return NextResponse.json(
      {
        ok: true,
        createdSubscriptions,
        createdUtilityMeters,
        createdLpgLogs,
        createdInstallTasks,
        utilities_services: utilities,
      },
      { status: 201, headers: NO_STORE },
    );
  }

  if (body.action === 'create_language_deck') {
    const planRow = await ensureSettleInPlanRow(body.planId);
    const localLife = normalizeLocalLifePlan(planRow.local_life);
    const deckTitle =
      body.deckTitle?.trim() ||
      `${body.targetLanguage} Survival Phrases — ${plan.dest_city || plan.dest_state || 'New City'}`;

    const phrases = localLife.language.phrases.filter((p) => p.english.trim().length > 0);
    const deckRes = await executeSql<{ id: string; title: string }>(
      `insert into learn_custom_decks (deck_type, language_code, title, topic, description, card_count, meta, tags)
       values ('language', $1, $2, 'Relocation Survival Phrases', $3, $4, $5::jsonb, $6::text[])
       returning id::text, title`,
      [
        body.targetLanguage.toLowerCase().slice(0, 24),
        deckTitle,
        `Local-language survival phrases for relocating to ${plan.dest_city || plan.dest_state || 'destination city'}.`,
        phrases.length,
        JSON.stringify({ relocationPlanId: body.planId, targetLanguage: body.targetLanguage }),
        ['relocation', 'language', 'survival-phrases'],
      ],
    );

    const deckId = deckRes.rows[0]?.id ?? '';
    for (const phrase of phrases) {
      await executeSql(
        `insert into learn_custom_cards (deck_id, deck_type, language_code, domain_or_topic, front_text, back_text, phonetic, hint, meta, tags)
         values ($1::uuid, 'language', $2, $3, $4, $5, $6, $7, $8::jsonb, $9::text[])`,
        [
          deckId,
          body.targetLanguage.toLowerCase().slice(0, 24),
          phrase.context || 'Everyday',
          phrase.english,
          phrase.localPhrase || `(Add ${body.targetLanguage} phrase)`,
          phrase.phonetic || null,
          phrase.context || null,
          JSON.stringify({ relocationPlanId: body.planId }),
          ['relocation', 'survival-phrases'],
        ],
      );
    }

    localLife.language.targetLanguage = body.targetLanguage;
    localLife.language.learnDeckId = deckId;
    localLife.language.learnDeckTitle = deckTitle;

    await executeSql(
      `update relocation_settle_in_plans set local_life = $2::jsonb, updated_at = now() where plan_id = $1::uuid`,
      [body.planId, JSON.stringify(localLife)],
    );

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.settle_in.language_deck.create',
      target: deckId,
      meta: { planId: body.planId, cardCount: phrases.length },
      ip: guard.ip,
    });

    return NextResponse.json(
      { ok: true, deckId, deckTitle, cardCount: phrases.length, local_life: localLife },
      { status: 201, headers: NO_STORE },
    );
  }

  if (body.action === 'create_health_doctor') {
    const piiHit = checkFreeTextMinimisation([body.doctorName, body.clinicOrHospital, body.address, body.notes]);
    if (piiHit) {
      return NextResponse.json(
        buildApiError('DATA_MINIMISATION', `${piiHit} Keep ID numbers out of doctor notes.`),
        { status: 400, headers: NO_STORE },
      );
    }

    const docRes = await executeSql<{ id: string }>(
      `insert into health_doctors (doctor_name, specialty, clinic_or_hospital, phone, address, notes, meta, tags)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::text[])
       returning id::text`,
      [
        body.doctorName,
        body.specialty,
        body.clinicOrHospital || null,
        body.phone || null,
        body.address || null,
        body.notes || null,
        JSON.stringify({ relocationPlanId: body.planId, city: plan.dest_city }),
        ['relocation', 'settle-in', 'health'],
      ],
    );

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.settle_in.health_doctor.create',
      target: docRes.rows[0]?.id,
      meta: { planId: body.planId, specialty: body.specialty },
      ip: guard.ip,
    });

    return NextResponse.json({ ok: true, id: docRes.rows[0]?.id }, { status: 201, headers: NO_STORE });
  }

  return NextResponse.json(buildApiError('UNSUPPORTED_ACTION', 'Unsupported action.'), {
    status: 400,
    headers: NO_STORE,
  });
}

// =============================================================================
// PATCH /api/relocation/settle-in
// =============================================================================

export async function PATCH(request: NextRequest) {
  await ensureDatabaseMigrated();

  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-settle-in-patch',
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

  const parsed = PatchKycEntrySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'Invalid KYC entry update.', formatZodIssues(parsed.error.issues)),
      { status: 400, headers: NO_STORE },
    );
  }

  const body = parsed.data;
  const piiHit = checkFreeTextMinimisation([body.entity_name, body.how_to_update, body.notes]);
  if (piiHit) {
    return NextResponse.json(
      buildApiError('DATA_MINIMISATION', `${piiHit} Store only the last 4 digits in the Reference field.`),
      { status: 400, headers: NO_STORE },
    );
  }

  const sets: string[] = [];
  const params: unknown[] = [body.id];
  const push = (col: string, val: unknown, cast = '') => {
    params.push(val);
    sets.push(`${col} = $${params.length}${cast}`);
  };

  if (body.entity_name !== undefined) push('entity_name', body.entity_name);
  if (body.category !== undefined) push('category', body.category);
  if (body.how_to_update !== undefined) push('how_to_update', body.how_to_update);
  if (body.proof_needed !== undefined) push('proof_needed', body.proof_needed);
  if (body.expected_time !== undefined) push('expected_time', body.expected_time);
  if (body.status !== undefined) {
    push('status', body.status);
    if (body.status === 'verified' && body.updated_on === undefined) {
      push('updated_on', new Date().toISOString().slice(0, 10), '::date');
    }
  }
  if (body.due_date !== undefined) push('due_date', toIsoDate(body.due_date), '::date');
  if (body.linked_module !== undefined) push('linked_module', body.linked_module);
  if (body.linked_record_id !== undefined) push('linked_record_id', body.linked_record_id);
  if (body.reference_last4 !== undefined) {
    push('reference_last4', body.reference_last4 ? minimiseIdToLast4(body.reference_last4) : '');
  }
  if (body.updated_on !== undefined) push('updated_on', toIsoDate(body.updated_on), '::date');
  if (body.notes !== undefined) push('notes', body.notes);

  if (sets.length === 0) {
    return NextResponse.json({ ok: true, id: body.id }, { status: 200, headers: NO_STORE });
  }

  const upd = await executeSql<{ id: string }>(
    `update relocation_kyc_entries
     set ${sets.join(', ')}, updated_at = now()
     where id = $1::uuid and archived_at is null
     returning id::text`,
    params,
  );
  if (!upd.rows[0]) {
    return NextResponse.json(buildApiError('NOT_FOUND', 'KYC entry not found.'), {
      status: 404,
      headers: NO_STORE,
    });
  }

  await writeDatabaseAuditLog({
    actor: guard.session.role,
    action: 'level2.relocation.settle_in.kyc.update',
    target: body.id,
    meta: { status: body.status },
    ip: guard.ip,
  });

  return NextResponse.json({ ok: true, id: body.id }, { status: 200, headers: NO_STORE });
}

// =============================================================================
// DELETE /api/relocation/settle-in
// =============================================================================

export async function DELETE(request: NextRequest) {
  await ensureDatabaseMigrated();

  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-settle-in-delete',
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
    .object({ entity: z.literal('kyc_entry'), id: z.string().uuid() })
    .safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'Valid entity and id are required.'),
      { status: 400, headers: NO_STORE },
    );
  }

  const del = await executeSql<{ id: string }>(
    `update relocation_kyc_entries
     set archived_at = now(), updated_at = now()
     where id = $1::uuid and archived_at is null
     returning id::text`,
    [parsed.data.id],
  );

  if (!del.rows[0]) {
    return NextResponse.json(buildApiError('NOT_FOUND', 'KYC entry not found.'), {
      status: 404,
      headers: NO_STORE,
    });
  }

  await writeDatabaseAuditLog({
    actor: guard.session.role,
    action: 'level2.relocation.settle_in.kyc.archive',
    target: parsed.data.id,
    ip: guard.ip,
  });

  return NextResponse.json({ ok: true, id: parsed.data.id }, { status: 200, headers: NO_STORE });
}
