import { NextRequest, NextResponse } from 'next/server';
import Decimal from 'decimal.js';
import { z } from 'zod';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { buildApiError } from '../../../../src/db/validation';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import { detectUnmaskedIndianId } from '../../../../src/lib/relocation-engine';
import {
  analyzeStayTimeline,
  computeMoveInventorySummary,
  computeMoverQuoteSummary,
  DEFAULT_INSURANCE_CLAIMS,
  DEFAULT_IT_NETWORK_PLAN,
  DEFAULT_MOVER_META,
  DEFAULT_PACKING_META,
  DEFAULT_TEMP_STAY_PLAN,
  DEFAULT_TRANSPORT_PLAN,
  evaluateMoveRecommendation,
  generateDonateListText,
  generateQuoteRequestText,
  generateSellListingText,
  normalizeInsuranceClaimsPlan,
  normalizeItNetworkPlan,
  normalizeMoverMeta,
  normalizePackingMeta,
  normalizeTempStayPlan,
  normalizeTransportPlan,
  type MoveItemDecision,
  type MoveItemInput,
  type MoveItemSourceModule,
  type MoveVolumeUnit,
} from '../../../../src/lib/relocation-move-engine';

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

function toIsoTimestamp(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val.toISOString();
  const s = String(val).trim();
  return s || null;
}

function checkFreeTextMinimisation(texts: Array<string | null | undefined>): string | null {
  for (const t of texts) {
    if (!t) continue;
    const hit = detectUnmaskedIndianId(t);
    if (hit) return hit;
  }
  return null;
}

function formatZodIssues(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>,
): Array<{ path: string; message: string }> {
  return issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

// =============================================================================
// ZOD SCHEMAS
// =============================================================================

const UpsertMovePlanSchema = z.object({
  action: z.literal('upsert_move_plan'),
  planId: z.string().uuid(),
  volume_unit: z.enum(['boxes', 'cft']).optional(),
  rate_per_volume: z.number().finite().min(0).max(1_000_000).optional(),
  recommendation_factor: z.number().finite().min(0.1).max(10).optional(),
  it_network_plan: z.unknown().optional(),
  packing_meta: z.unknown().optional(),
  mover_meta: z.unknown().optional(),
  transport_plan: z.unknown().optional(),
  temp_stay_plan: z.unknown().optional(),
  insurance_claims: z.unknown().optional(),
  notes: z.string().max(4000).optional(),
});

const PullInventorySchema = z.object({
  action: z.literal('pull_inventory'),
  planId: z.string().uuid(),
  sources: z.array(z.enum(['assets', 'wardrobe', 'kitchen'])).min(1).max(3),
  recordIds: z.array(z.string().uuid()).max(200).optional(),
});

const CreateItemSchema = z.object({
  action: z.literal('create_item'),
  planId: z.string().uuid(),
  source_module: z.enum(['assets', 'wardrobe', 'kitchen', 'manual']).optional().default('manual'),
  source_record_id: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1).max(200),
  category: z.string().trim().max(120).optional().default('General'),
  room: z.string().trim().max(120).optional().default(''),
  quantity: z.number().finite().min(0.01).max(10000).optional().default(1),
  decision: z
    .enum(['move', 'sell', 'donate', 'store', 'discard', 'buy_new'])
    .optional()
    .default('move'),
  decision_overridden: z.boolean().optional().default(false),
  volume: z.number().finite().min(0).max(100000).optional().default(1),
  fragile: z.boolean().optional().default(false),
  current_value: z.number().finite().min(0).max(100_000_000).optional().default(0),
  move_cost_override: z.number().finite().min(0).max(100_000_000).nullable().optional(),
  resale_estimate: z.number().finite().min(0).max(100_000_000).optional().default(0),
  replacement_cost: z.number().finite().min(0).max(100_000_000).optional().default(0),
  notes: z.string().max(1000).optional().default(''),
});

const MarkShoppingSentSchema = z.object({
  action: z.literal('mark_shopping_sent'),
  planId: z.string().uuid(),
  entries: z
    .array(
      z.object({
        moveItemId: z.string().uuid(),
        shoppingItemId: z.string().max(120).optional().default(''),
      }),
    )
    .min(1)
    .max(200),
});

const CreateBoxSchema = z.object({
  action: z.literal('create_box'),
  planId: z.string().uuid(),
  box_number: z.number().int().min(1).max(9999).optional(),
  room: z.string().trim().min(1).max(120).optional().default('Living Room'),
  label: z.string().trim().max(200).optional().default(''),
  contents: z.string().max(2000).optional().default(''),
  fragile: z.boolean().optional().default(false),
  priority: z.enum(['open_first', 'high', 'normal', 'low']).optional().default('normal'),
  is_open_first: z.boolean().optional().default(false),
  status: z.enum(['packed', 'loaded', 'delivered', 'unpacked']).optional().default('packed'),
  weight_kg: z.number().finite().min(0).max(1000).nullable().optional(),
  photo_vault_ref: z.string().max(200).optional().default(''),
  notes: z.string().max(1000).optional().default(''),
});

const CreateQuoteSchema = z.object({
  action: z.literal('create_quote'),
  planId: z.string().uuid(),
  company: z.string().trim().min(1).max(200),
  contact_name: z.string().trim().max(160).optional().default(''),
  contact_phone: z.string().trim().max(60).optional().default(''),
  base_price: z.number().finite().min(0).max(100_000_000).optional().default(0),
  taxes: z.number().finite().min(0).max(100_000_000).optional().default(0),
  insurance_included: z.boolean().optional().default(false),
  insurance_cost: z.number().finite().min(0).max(100_000_000).optional().default(0),
  transit_days: z.number().int().min(0).max(180).optional().default(4),
  advance_pct: z.number().finite().min(0).max(100).optional().default(20),
  cancellation_terms: z.string().max(500).optional().default(''),
  damage_policy: z.string().max(500).optional().default(''),
  vehicle_type: z.string().max(160).optional().default('Dedicated container'),
  packing_material: z
    .string()
    .max(300)
    .optional()
    .default('3-layer bubble, corrugated sheet & stretch wrap'),
  survey_done: z.boolean().optional().default(false),
  written_quote_vault_ref: z.string().max(200).optional().default(''),
  selected: z.boolean().optional().default(false),
  notes: z.string().max(1000).optional().default(''),
});

const SyncCostsSchema = z.object({
  action: z.literal('sync_costs_to_relocation_costs'),
  planId: z.string().uuid(),
  who_pays: z.enum(['self', 'employer', 'shared']).optional().default('self'),
  reimbursable: z.boolean().optional().default(true),
});

const PatchEntitySchema = z.discriminatedUnion('entity', [
  z.object({
    entity: z.literal('item'),
    id: z.string().uuid(),
    name: z.string().trim().min(1).max(200).optional(),
    category: z.string().trim().max(120).optional(),
    room: z.string().trim().max(120).optional(),
    quantity: z.number().finite().min(0.01).max(10000).optional(),
    decision: z.enum(['move', 'sell', 'donate', 'store', 'discard', 'buy_new']).optional(),
    decision_overridden: z.boolean().optional(),
    volume: z.number().finite().min(0).max(100000).optional(),
    fragile: z.boolean().optional(),
    current_value: z.number().finite().min(0).max(100_000_000).optional(),
    move_cost_override: z.number().finite().min(0).max(100_000_000).nullable().optional(),
    resale_estimate: z.number().finite().min(0).max(100_000_000).optional(),
    replacement_cost: z.number().finite().min(0).max(100_000_000).optional(),
    notes: z.string().max(1000).optional(),
  }),
  z.object({
    entity: z.literal('box'),
    id: z.string().uuid(),
    box_number: z.number().int().min(1).max(9999).optional(),
    room: z.string().trim().min(1).max(120).optional(),
    label: z.string().trim().max(200).optional(),
    contents: z.string().max(2000).optional(),
    fragile: z.boolean().optional(),
    priority: z.enum(['open_first', 'high', 'normal', 'low']).optional(),
    is_open_first: z.boolean().optional(),
    status: z.enum(['packed', 'loaded', 'delivered', 'unpacked']).optional(),
    weight_kg: z.number().finite().min(0).max(1000).nullable().optional(),
    photo_vault_ref: z.string().max(200).optional(),
    notes: z.string().max(1000).optional(),
  }),
  z.object({
    entity: z.literal('quote'),
    id: z.string().uuid(),
    company: z.string().trim().min(1).max(200).optional(),
    contact_name: z.string().trim().max(160).optional(),
    contact_phone: z.string().trim().max(60).optional(),
    base_price: z.number().finite().min(0).max(100_000_000).optional(),
    taxes: z.number().finite().min(0).max(100_000_000).optional(),
    insurance_included: z.boolean().optional(),
    insurance_cost: z.number().finite().min(0).max(100_000_000).optional(),
    transit_days: z.number().int().min(0).max(180).optional(),
    advance_pct: z.number().finite().min(0).max(100).optional(),
    cancellation_terms: z.string().max(500).optional(),
    damage_policy: z.string().max(500).optional(),
    vehicle_type: z.string().max(160).optional(),
    packing_material: z.string().max(300).optional(),
    survey_done: z.boolean().optional(),
    written_quote_vault_ref: z.string().max(200).optional(),
    selected: z.boolean().optional(),
    notes: z.string().max(1000).optional(),
  }),
]);

const DeleteEntitySchema = z.object({
  entity: z.enum(['item', 'box', 'quote']),
  id: z.string().uuid(),
});

// =============================================================================
// HELPERS
// =============================================================================

async function ensureMovePlanRow(planId: string) {
  const existing = await executeSql<Record<string, unknown>>(
    `select * from relocation_move_plans where plan_id = $1::uuid and archived_at is null limit 1`,
    [planId],
  );
  if (existing.rows[0]) return existing.rows[0];

  const inserted = await executeSql<Record<string, unknown>>(
    `insert into relocation_move_plans (
       plan_id, volume_unit, rate_per_volume, recommendation_factor,
       it_network_plan, packing_meta, mover_meta, transport_plan, temp_stay_plan, insurance_claims, notes
     ) values (
       $1::uuid, 'boxes', 650, 1.25,
       $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, ''
     )
     on conflict (plan_id) do update set archived_at = null, updated_at = now()
     returning *`,
    [
      planId,
      JSON.stringify(DEFAULT_IT_NETWORK_PLAN),
      JSON.stringify(DEFAULT_PACKING_META),
      JSON.stringify(DEFAULT_MOVER_META),
      JSON.stringify(DEFAULT_TRANSPORT_PLAN),
      JSON.stringify(DEFAULT_TEMP_STAY_PLAN),
      JSON.stringify(DEFAULT_INSURANCE_CLAIMS),
    ],
  );
  return inserted.rows[0];
}

async function upsertRelocationCostBySourceKey(params: {
  planId: string;
  sourceKey: string;
  category: string;
  item: string;
  estimate: number;
  actual: number;
  whoPays: 'self' | 'employer' | 'shared';
  reimbursable: boolean;
  receiptRef?: string;
  notes?: string;
}): Promise<string> {
  const existing = await executeSql<{ id: string }>(
    `select id::text from relocation_costs
     where plan_id = $1::uuid and archived_at is null and meta->>'moveSourceKey' = $2
     limit 1`,
    [params.planId, params.sourceKey],
  );

  const meta = { moveSourceKey: params.sourceKey, sourceTab: 'move_transport' };

  if (existing.rows[0]) {
    await executeSql(
      `update relocation_costs
       set category = $2,
           item = $3,
           estimate = $4,
           actual = $5,
           who_pays = $6,
           reimbursable = $7,
           receipt_ref = coalesce(nullif($8, ''), receipt_ref),
           notes = $9,
           meta = coalesce(meta, '{}'::jsonb) || $10::jsonb,
           updated_at = now()
       where id = $1::uuid`,
      [
        existing.rows[0].id,
        params.category,
        params.item,
        params.estimate,
        params.actual,
        params.whoPays,
        params.reimbursable,
        params.receiptRef ?? '',
        params.notes ?? '',
        JSON.stringify(meta),
      ],
    );
    return existing.rows[0].id;
  }

  const inserted = await executeSql<{ id: string }>(
    `insert into relocation_costs (
       plan_id, category, item, estimate, actual, who_pays, reimbursable,
       claim_status, receipt_ref, notes, meta
     ) values (
       $1::uuid, $2, $3, $4, $5, $6, $7,
       $8, $9, $10, $11::jsonb
     )
     returning id::text`,
    [
      params.planId,
      params.category,
      params.item,
      params.estimate,
      params.actual,
      params.whoPays,
      params.reimbursable,
      params.reimbursable ? 'draft' : 'not_applicable',
      params.receiptRef ?? '',
      params.notes ?? '',
      JSON.stringify(meta),
    ],
  );
  return inserted.rows[0].id;
}

// =============================================================================
// GET — Load Move & Transport workspace bundle
// =============================================================================

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    routeKey: 'relocation-move-get',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const planId = request.nextUrl.searchParams.get('planId') ?? '';
    if (!isUuid(planId)) {
      return NextResponse.json(
        buildApiError('INVALID_PLAN_ID', 'A valid relocation planId UUID is required.'),
        { status: 400, headers: NO_STORE },
      );
    }

    const planRes = await executeSql<{
      id: string;
      title: string;
      origin_city: string;
      origin_state: string;
      dest_city: string;
      dest_state: string;
      move_out_date: unknown;
      move_in_date: unknown;
      joining_date: unknown;
      scenario: Record<string, unknown>;
    }>(
      `select id::text, title, origin_city, origin_state, dest_city, dest_state,
              move_out_date, move_in_date, joining_date, scenario
       from relocation_plans
       where id = $1::uuid and archived_at is null
       limit 1`,
      [planId],
    );
    const plan = planRes.rows[0];
    if (!plan) {
      return NextResponse.json(
        buildApiError('NOT_FOUND', 'Relocation plan not found.'),
        { status: 404, headers: NO_STORE },
      );
    }

    const moveRow = await ensureMovePlanRow(planId);

    const [
      itemsRes,
      boxesRes,
      quotesRes,
      assetsCatalogRes,
      wardrobeCatalogRes,
      kitchenCatalogRes,
      vehiclesRes,
      travelTripsRes,
      homelabRes,
      ipamRes,
      syncedCostsRes,
      benefitsRes,
    ] = await Promise.all([
      executeSql<Record<string, unknown>>(
        `select * from relocation_move_items
         where plan_id = $1::uuid and archived_at is null
         order by created_at desc`,
        [planId],
      ),
      executeSql<Record<string, unknown>>(
        `select * from relocation_packing_boxes
         where plan_id = $1::uuid and archived_at is null
         order by box_number asc, created_at asc`,
        [planId],
      ),
      executeSql<Record<string, unknown>>(
        `select * from relocation_mover_quotes
         where plan_id = $1::uuid and archived_at is null
         order by selected desc, base_price asc, created_at asc`,
        [planId],
      ),
      executeSql<{
        id: string;
        name: string;
        category: string;
        room_name: string | null;
        quantity: number;
        purchase_price: string;
        current_value: string;
        is_device: boolean;
      }>(
        `select a.id::text, a.name, a.category, r.name as room_name,
                a.quantity, a.purchase_price::text, a.current_value::text, a.is_device
         from asset_items a
         left join home_rooms r on r.id = a.room_id
         where a.archived_at is null and a.is_wishlist = false and a.status <> 'disposed'
         order by a.updated_at desc
         limit 120`,
      ).catch(() => ({ rows: [] })),
      executeSql<{
        id: string;
        name: string;
        category: string;
        purchase_price: string;
      }>(
        `select id::text, name, category, purchase_price::text
         from wardrobe_items
         where archived_at is null
         order by updated_at desc
         limit 120`,
      ).catch(() => ({ rows: [] })),
      executeSql<{
        id: string;
        name: string;
        category: string;
        storage_zone: string;
        quantity: string;
        unit_price: string;
      }>(
        `select id::text, name, category, storage_zone, quantity::text, unit_price::text
         from kitchen_items
         where archived_at is null
         order by updated_at desc
         limit 120`,
      ).catch(() => ({ rows: [] })),
      executeSql<{
        id: string;
        name: string;
        vehicle_type: string;
        registration_number: string | null;
      }>(
        `select id::text, name, vehicle_type, registration_number
         from vehicles
         where archived_at is null
         order by name asc
         limit 30`,
      ).catch(() => ({ rows: [] })),
      executeSql<{
        id: string;
        title: string;
        destination: string;
        start_date: unknown;
        end_date: unknown;
      }>(
        `select id::text, trip_name as title, destination, start_date, end_date
         from travel_trips
         where archived_at is null
         order by start_date desc nulls last
         limit 30`,
      ).catch(() => ({ rows: [] })),
      executeSql<{ id: string; name: string; role: string; lan_ip: string | null }>(
        `select id::text, node_name as name, node_role as role, ip_address::text as lan_ip
         from homelab_nodes where archived_at is null order by node_name asc limit 30`,
      ).catch(() => ({ rows: [] })),
      executeSql<{ id: string; name: string; site_code: string | null }>(
        `select id::text, name, code as site_code from ipam_sites where archived_at is null order by name asc limit 20`,
      ).catch(() => ({ rows: [] })),
      executeSql<{
        id: string;
        category: string;
        item: string;
        estimate: string;
        actual: string;
        who_pays: string;
        reimbursable: boolean;
        claim_status: string;
        meta: Record<string, unknown>;
      }>(
        `select id::text, category, item, estimate::text, actual::text, who_pays, reimbursable, claim_status, meta
         from relocation_costs
         where plan_id = $1::uuid and archived_at is null
         order by created_at desc`,
        [planId],
      ),
      executeSql<{
        id: string;
        benefit_type: string;
        label: string;
        limit_amount: string;
        status: string;
      }>(
        `select id::text, benefit_type, label, limit_amount::text, status
         from relocation_benefits
         where plan_id = $1::uuid and archived_at is null
         order by created_at asc`,
        [planId],
      ).catch(() => ({ rows: [] })),
    ]);

    const volumeUnit: MoveVolumeUnit = moveRow.volume_unit === 'cft' ? 'cft' : 'boxes';
    const ratePerVolume = Number(moveRow.rate_per_volume) || 650;
    const recommendationFactor = Number(moveRow.recommendation_factor) || 1.25;

    const itNetworkPlan = normalizeItNetworkPlan(moveRow.it_network_plan);
    const packingMeta = normalizePackingMeta(moveRow.packing_meta);
    const moverMeta = normalizeMoverMeta(moveRow.mover_meta);
    const transportPlan = normalizeTransportPlan(moveRow.transport_plan);
    const tempStayPlan = normalizeTempStayPlan(moveRow.temp_stay_plan);
    const insuranceClaims = normalizeInsuranceClaimsPlan(moveRow.insurance_claims);

    const items = itemsRes.rows.map((r) => {
      const volume = Number(r.volume) || 0;
      const moveCostOverride =
        r.move_cost_override !== null && r.move_cost_override !== undefined
          ? Number(r.move_cost_override)
          : null;
      const resaleEstimate = Number(r.resale_estimate) || 0;
      const replacementCost = Number(r.replacement_cost) || 0;
      const currentValue = Number(r.current_value) || 0;
      const decision = String(r.decision || 'move') as MoveItemDecision;
      const fragile = Boolean(r.fragile);

      const recommendation = evaluateMoveRecommendation({
        volume,
        ratePerVolume,
        moveCostOverride,
        resaleEstimate,
        replacementCost,
        recommendationFactor,
        volumeUnit,
        fragile,
      });

      return {
        id: String(r.id),
        plan_id: String(r.plan_id),
        source_module: String(r.source_module || 'manual') as MoveItemSourceModule,
        source_record_id: r.source_record_id ? String(r.source_record_id) : null,
        name: String(r.name),
        category: String(r.category || 'General'),
        room: String(r.room || ''),
        quantity: Number(r.quantity) || 1,
        decision,
        decision_overridden: Boolean(r.decision_overridden),
        volume,
        fragile,
        current_value: currentValue,
        move_cost_override: moveCostOverride,
        resale_estimate: resaleEstimate,
        replacement_cost: replacementCost,
        shopping_sent_at: toIsoTimestamp(r.shopping_sent_at),
        shopping_item_id: String(r.shopping_item_id || ''),
        notes: String(r.notes || ''),
        recommendation,
        created_at: toIsoTimestamp(r.created_at),
        updated_at: toIsoTimestamp(r.updated_at),
      };
    });

    const itemInputs: MoveItemInput[] = items.map((i) => ({
      id: i.id,
      name: i.name,
      sourceModule: i.source_module,
      category: i.category,
      room: i.room,
      quantity: i.quantity,
      decision: i.decision,
      decisionOverridden: i.decision_overridden,
      volume: i.volume,
      fragile: i.fragile,
      currentValue: i.current_value,
      moveCostOverride: i.move_cost_override,
      resaleEstimate: i.resale_estimate,
      replacementCost: i.replacement_cost,
      notes: i.notes,
    }));

    const inventorySummary = computeMoveInventorySummary(
      itemInputs,
      ratePerVolume,
      recommendationFactor,
      volumeUnit,
    );
    const moveOutDate = toIsoDate(plan.move_out_date);
    const moveInDate = toIsoDate(plan.move_in_date);

    const sellListingText = generateSellListingText(itemInputs, plan.origin_city, moveOutDate);
    const donateListText = generateDonateListText(itemInputs);
    const quoteRequestText = generateQuoteRequestText({
      planTitle: plan.title,
      originCity: plan.origin_city,
      originState: plan.origin_state,
      destCity: plan.dest_city,
      destState: plan.dest_state,
      volumeUnit,
      movedItems: itemInputs,
      moverMeta,
    });

    const boxes = boxesRes.rows.map((b) => ({
      id: String(b.id),
      plan_id: String(b.plan_id),
      box_number: Number(b.box_number) || 1,
      room: String(b.room || 'Living Room'),
      label: String(b.label || ''),
      contents: String(b.contents || ''),
      fragile: Boolean(b.fragile),
      priority: String(b.priority || 'normal') as 'open_first' | 'high' | 'normal' | 'low',
      is_open_first: Boolean(b.is_open_first),
      status: String(b.status || 'packed') as 'packed' | 'loaded' | 'delivered' | 'unpacked',
      weight_kg: b.weight_kg !== null && b.weight_kg !== undefined ? Number(b.weight_kg) : null,
      photo_vault_ref: String(b.photo_vault_ref || ''),
      notes: String(b.notes || ''),
      created_at: toIsoTimestamp(b.created_at),
      updated_at: toIsoTimestamp(b.updated_at),
    }));

    const quotes = quotesRes.rows.map((q) => {
      const basePrice = Number(q.base_price) || 0;
      const taxes = Number(q.taxes) || 0;
      const insuranceIncluded = Boolean(q.insurance_included);
      const insuranceCost = Number(q.insurance_cost) || 0;
      const advancePct = Number(q.advance_pct) || 0;
      const computed = computeMoverQuoteSummary({
        basePrice,
        taxes,
        insuranceIncluded,
        insuranceCost,
        advancePct,
      });
      return {
        id: String(q.id),
        plan_id: String(q.plan_id),
        company: String(q.company),
        contact_name: String(q.contact_name || ''),
        contact_phone: String(q.contact_phone || ''),
        base_price: basePrice,
        taxes,
        insurance_included: insuranceIncluded,
        insurance_cost: insuranceCost,
        transit_days: Number(q.transit_days) || 0,
        advance_pct: advancePct,
        cancellation_terms: String(q.cancellation_terms || ''),
        damage_policy: String(q.damage_policy || ''),
        vehicle_type: String(q.vehicle_type || ''),
        packing_material: String(q.packing_material || ''),
        survey_done: Boolean(q.survey_done),
        written_quote_vault_ref: String(q.written_quote_vault_ref || ''),
        selected: Boolean(q.selected),
        notes: String(q.notes || ''),
        computed,
        created_at: toIsoTimestamp(q.created_at),
        updated_at: toIsoTimestamp(q.updated_at),
      };
    });

    const stayTimeline = analyzeStayTimeline({
      moveOutDate,
      moveInDate,
      tempStayPlan,
    });

    const importedSourceKeys = new Set(
      items
        .filter((i) => i.source_record_id)
        .map((i) => `${i.source_module}:${i.source_record_id}`),
    );

    return NextResponse.json(
      {
        ok: true,
        plan: {
          id: plan.id,
          title: plan.title,
          origin_city: plan.origin_city,
          origin_state: plan.origin_state,
          dest_city: plan.dest_city,
          dest_state: plan.dest_state,
          move_out_date: moveOutDate,
          move_in_date: moveInDate,
          joining_date: toIsoDate(plan.joining_date),
          scenario: plan.scenario,
        },
        movePlan: {
          id: String(moveRow.id),
          plan_id: String(moveRow.plan_id),
          volume_unit: volumeUnit,
          rate_per_volume: ratePerVolume,
          recommendation_factor: recommendationFactor,
          it_network_plan: itNetworkPlan,
          packing_meta: packingMeta,
          mover_meta: moverMeta,
          transport_plan: transportPlan,
          temp_stay_plan: tempStayPlan,
          insurance_claims: insuranceClaims,
          notes: String(moveRow.notes || ''),
        },
        items,
        inventorySummary,
        sellListingText,
        donateListText,
        quoteRequestText,
        boxes,
        quotes,
        stayTimeline,
        sourceCatalogs: {
          assets: assetsCatalogRes.rows.map((a) => ({
            id: a.id,
            name: a.name,
            category: a.category,
            room: a.room_name || '',
            quantity: Number(a.quantity) || 1,
            value: Number(a.current_value) || Number(a.purchase_price) || 0,
            isDevice: Boolean(a.is_device),
            alreadyImported: importedSourceKeys.has(`assets:${a.id}`),
          })),
          wardrobe: wardrobeCatalogRes.rows.map((w) => ({
            id: w.id,
            name: w.name,
            category: w.category,
            value: Number(w.purchase_price) || 0,
            alreadyImported: importedSourceKeys.has(`wardrobe:${w.id}`),
          })),
          kitchen: kitchenCatalogRes.rows.map((k) => ({
            id: k.id,
            name: k.name,
            category: k.category,
            zone: k.storage_zone,
            quantity: Number(k.quantity) || 1,
            value: new Decimal(Number(k.unit_price) || 0)
              .times(Number(k.quantity) || 1)
              .toDecimalPlaces(2)
              .toNumber(),
            alreadyImported: importedSourceKeys.has(`kitchen:${k.id}`),
          })),
        },
        linkedModules: {
          vehicles: vehiclesRes.rows.map((v) => ({
            id: v.id,
            name: v.name,
            vehicleType: v.vehicle_type,
            registrationLast4: v.registration_number
              ? v.registration_number.slice(-4)
              : '',
          })),
          travelTrips: travelTripsRes.rows.map((t) => ({
            id: t.id,
            title: t.title,
            destination: t.destination,
            startDate: toIsoDate(t.start_date),
            endDate: toIsoDate(t.end_date),
          })),
          homelabNodes: homelabRes.rows,
          ipamSites: ipamRes.rows,
          benefits: benefitsRes.rows.map((b) => ({
            id: b.id,
            benefitType: b.benefit_type,
            label: b.label,
            limitAmount: Number(b.limit_amount) || 0,
            status: b.status,
          })),
          syncedCosts: syncedCostsRes.rows
            .filter((c) => c.meta && typeof c.meta === 'object' && 'moveSourceKey' in c.meta)
            .map((c) => ({
              id: c.id,
              sourceKey: String((c.meta as Record<string, unknown>).moveSourceKey ?? ''),
              category: c.category,
              item: c.item,
              estimate: Number(c.estimate) || 0,
              actual: Number(c.actual) || 0,
              whoPays: c.who_pays,
              reimbursable: c.reimbursable,
              claimStatus: c.claim_status,
            })),
        },
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    console.error('[api/relocation/move-transport GET] error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to load relocation Move & Transport data.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

// =============================================================================
// POST — Upsert move plan, pull inventory, create item/box/quote, sync costs
// =============================================================================

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-move-write',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        buildApiError('BAD_REQUEST', 'Request body must be valid JSON.'),
        { status: 400, headers: NO_STORE },
      );
    }

    const action = String(body.action || '');

    // 1. Upsert Move & Transport Plan Settings / Sub-sections
    if (action === 'upsert_move_plan') {
      const parsed = UpsertMovePlanSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid Move & Transport plan payload.', formatZodIssues(parsed.error.issues)),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const existing = await ensureMovePlanRow(d.planId);

      const itNetworkPlan =
        d.it_network_plan !== undefined
          ? normalizeItNetworkPlan(d.it_network_plan)
          : normalizeItNetworkPlan(existing.it_network_plan);
      const packingMeta =
        d.packing_meta !== undefined
          ? normalizePackingMeta(d.packing_meta)
          : normalizePackingMeta(existing.packing_meta);
      const moverMeta =
        d.mover_meta !== undefined
          ? normalizeMoverMeta(d.mover_meta)
          : normalizeMoverMeta(existing.mover_meta);
      const transportPlan =
        d.transport_plan !== undefined
          ? normalizeTransportPlan(d.transport_plan)
          : normalizeTransportPlan(existing.transport_plan);
      const tempStayPlan =
        d.temp_stay_plan !== undefined
          ? normalizeTempStayPlan(d.temp_stay_plan)
          : normalizeTempStayPlan(existing.temp_stay_plan);
      const insuranceClaims =
        d.insurance_claims !== undefined
          ? normalizeInsuranceClaimsPlan(d.insurance_claims)
          : normalizeInsuranceClaimsPlan(existing.insurance_claims);

      // Data minimisation guard: reject raw Indian IDs in free-text fields
      const piiErr = checkFreeTextMinimisation([
        d.notes,
        itNetworkPlan.homelabPlanNotes,
        itNetworkPlan.ipamNewSubnetNotes,
        packingMeta.notes,
        moverMeta.originAddress,
        moverMeta.destAddress,
        transportPlan.ownVehicle.notes,
        transportPlan.pets.notes,
        tempStayPlan.notes,
        insuranceClaims.notes,
        ...insuranceClaims.damageLog.map((x) => `${x.description} ${x.notes}`),
      ]);
      if (piiErr) {
        return NextResponse.json(
          buildApiError('DATA_MINIMISATION_ERROR', piiErr),
          { status: 400, headers: NO_STORE },
        );
      }

      const nextUnit = d.volume_unit ?? (existing.volume_unit === 'cft' ? 'cft' : 'boxes');
      const nextRate =
        d.rate_per_volume !== undefined ? d.rate_per_volume : Number(existing.rate_per_volume) || 650;
      const nextFactor =
        d.recommendation_factor !== undefined
          ? d.recommendation_factor
          : Number(existing.recommendation_factor) || 1.25;
      const nextNotes = d.notes !== undefined ? d.notes : String(existing.notes || '');

      await executeSql(
        `update relocation_move_plans
         set volume_unit = $2,
             rate_per_volume = $3,
             recommendation_factor = $4,
             it_network_plan = $5::jsonb,
             packing_meta = $6::jsonb,
             mover_meta = $7::jsonb,
             transport_plan = $8::jsonb,
             temp_stay_plan = $9::jsonb,
             insurance_claims = $10::jsonb,
             notes = $11,
             updated_at = now()
         where plan_id = $1::uuid`,
        [
          d.planId,
          nextUnit,
          nextRate,
          nextFactor,
          JSON.stringify(itNetworkPlan),
          JSON.stringify(packingMeta),
          JSON.stringify(moverMeta),
          JSON.stringify(transportPlan),
          JSON.stringify(tempStayPlan),
          JSON.stringify(insuranceClaims),
          nextNotes,
        ],
      );

      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: 'level2.relocation.move.plan.update',
        target: d.planId,
        meta: { volumeUnit: nextUnit, ratePerVolume: nextRate, recommendationFactor: nextFactor },
        ip: guard.ip,
      });

      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }

    // 2. Pull inventory items from Assets & Items, Wardrobe, and/or Kitchen
    if (action === 'pull_inventory') {
      const parsed = PullInventorySchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid pull_inventory request.', formatZodIssues(parsed.error.issues)),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const moveRow = await ensureMovePlanRow(d.planId);
      const volumeUnit: MoveVolumeUnit = moveRow.volume_unit === 'cft' ? 'cft' : 'boxes';
      const ratePerVolume = Number(moveRow.rate_per_volume) || 650;
      const recommendationFactor = Number(moveRow.recommendation_factor) || 1.25;

      const existingRes = await executeSql<{ source_module: string; source_record_id: string }>(
        `select source_module, source_record_id::text
         from relocation_move_items
         where plan_id = $1::uuid and archived_at is null and source_record_id is not null`,
        [d.planId],
      );
      const already = new Set(existingRes.rows.map((r) => `${r.source_module}:${r.source_record_id}`));
      const allowIds = d.recordIds && d.recordIds.length > 0 ? new Set(d.recordIds) : null;

      interface CandidateRow {
        sourceModule: MoveItemSourceModule;
        sourceRecordId: string;
        name: string;
        category: string;
        room: string;
        quantity: number;
        volume: number;
        fragile: boolean;
        currentValue: number;
        resaleEstimate: number;
        replacementCost: number;
      }
      const candidates: CandidateRow[] = [];

      if (d.sources.includes('assets')) {
        const res = await executeSql<{
          id: string;
          name: string;
          category: string;
          room_name: string | null;
          quantity: number;
          purchase_price: string;
          current_value: string;
          is_device: boolean;
        }>(
          `select a.id::text, a.name, a.category, r.name as room_name,
                  a.quantity, a.purchase_price::text, a.current_value::text, a.is_device
           from asset_items a
           left join home_rooms r on r.id = a.room_id
           where a.archived_at is null and a.is_wishlist = false and a.status <> 'disposed'
           limit 120`,
        );
        for (const a of res.rows) {
          if (already.has(`assets:${a.id}`)) continue;
          if (allowIds && !allowIds.has(a.id)) continue;
          const val = Number(a.current_value) || Number(a.purchase_price) || 0;
          const repl = Number(a.purchase_price) || val;
          const resale = new Decimal(val).times(0.5).toDecimalPlaces(0).toNumber();
          const defaultVol = volumeUnit === 'cft' ? 12 : 2;
          const fragile =
            Boolean(a.is_device) ||
            /glass|tv|monitor|laptop|ceramic|mirror|camera|electronic/i.test(`${a.name} ${a.category}`);
          candidates.push({
            sourceModule: 'assets',
            sourceRecordId: a.id,
            name: a.name,
            category: a.category || 'Asset',
            room: a.room_name || '',
            quantity: Number(a.quantity) || 1,
            volume: defaultVol,
            fragile,
            currentValue: val,
            resaleEstimate: resale,
            replacementCost: repl,
          });
        }
      }

      if (d.sources.includes('wardrobe')) {
        const res = await executeSql<{
          id: string;
          name: string;
          category: string;
          purchase_price: string;
        }>(
          `select id::text, name, category, purchase_price::text
           from wardrobe_items
           where archived_at is null
           limit 120`,
        );
        for (const w of res.rows) {
          if (already.has(`wardrobe:${w.id}`)) continue;
          if (allowIds && !allowIds.has(w.id)) continue;
          const val = Number(w.purchase_price) || 0;
          const resale = new Decimal(val).times(0.25).toDecimalPlaces(0).toNumber();
          const defaultVol = volumeUnit === 'cft' ? 2 : 0.25;
          candidates.push({
            sourceModule: 'wardrobe',
            sourceRecordId: w.id,
            name: w.name,
            category: w.category || 'Clothing',
            room: 'Bedroom / Wardrobe',
            quantity: 1,
            volume: defaultVol,
            fragile: false,
            currentValue: val,
            resaleEstimate: resale,
            replacementCost: val,
          });
        }
      }

      if (d.sources.includes('kitchen')) {
        const res = await executeSql<{
          id: string;
          name: string;
          category: string;
          storage_zone: string;
          quantity: string;
          unit_price: string;
        }>(
          `select id::text, name, category, storage_zone, quantity::text, unit_price::text
           from kitchen_items
           where archived_at is null
           limit 120`,
        );
        for (const k of res.rows) {
          if (already.has(`kitchen:${k.id}`)) continue;
          if (allowIds && !allowIds.has(k.id)) continue;
          const qty = Number(k.quantity) || 1;
          const val = new Decimal(Number(k.unit_price) || 0).times(qty).toDecimalPlaces(2).toNumber();
          const defaultVol = volumeUnit === 'cft' ? 3 : 0.5;
          const fragile = /glass|ceramic|jar|bottle|crockery|appliance/i.test(`${k.name} ${k.category}`);
          candidates.push({
            sourceModule: 'kitchen',
            sourceRecordId: k.id,
            name: k.name,
            category: k.category || 'Kitchen',
            room: `Kitchen (${k.storage_zone || 'pantry'})`,
            quantity: qty,
            volume: defaultVol,
            fragile,
            currentValue: val,
            resaleEstimate: 0,
            replacementCost: val,
          });
        }
      }

      let importedCount = 0;
      for (const c of candidates) {
        const rec = evaluateMoveRecommendation({
          volume: c.volume,
          ratePerVolume,
          resaleEstimate: c.resaleEstimate,
          replacementCost: c.replacementCost,
          recommendationFactor,
          volumeUnit,
          fragile: c.fragile,
        });
        const initialDecision: MoveItemDecision =
          c.replacementCost === 0 && c.resaleEstimate === 0 ? 'move' : rec.suggestedDecision;

        await executeSql(
          `insert into relocation_move_items (
             plan_id, source_module, source_record_id, name, category, room, quantity,
             decision, decision_overridden, volume, fragile, current_value,
             resale_estimate, replacement_cost, notes
           ) values (
             $1::uuid, $2, $3::uuid, $4, $5, $6, $7,
             $8, false, $9, $10, $11,
             $12, $13, ''
           )`,
          [
            d.planId,
            c.sourceModule,
            c.sourceRecordId,
            c.name,
            c.category,
            c.room,
            c.quantity,
            initialDecision,
            c.volume,
            c.fragile,
            c.currentValue,
            c.resaleEstimate,
            c.replacementCost,
          ],
        );
        importedCount += 1;
      }

      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: 'level2.relocation.move.inventory.pull',
        target: d.planId,
        meta: { sources: d.sources, importedCount },
        ip: guard.ip,
      });

      return NextResponse.json({ ok: true, importedCount }, { headers: NO_STORE });
    }

    // 3. Create manual move item
    if (action === 'create_item') {
      const parsed = CreateItemSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid move inventory item.', formatZodIssues(parsed.error.issues)),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const piiErr = checkFreeTextMinimisation([d.name, d.notes]);
      if (piiErr) {
        return NextResponse.json(
          buildApiError('DATA_MINIMISATION_ERROR', piiErr),
          { status: 400, headers: NO_STORE },
        );
      }
      await ensureMovePlanRow(d.planId);
      const inserted = await executeSql<{ id: string }>(
        `insert into relocation_move_items (
           plan_id, source_module, source_record_id, name, category, room, quantity,
           decision, decision_overridden, volume, fragile, current_value,
           move_cost_override, resale_estimate, replacement_cost, notes
         ) values (
           $1::uuid, $2, $3::uuid, $4, $5, $6, $7,
           $8, $9, $10, $11, $12,
           $13, $14, $15, $16
         )
         returning id::text`,
        [
          d.planId,
          d.source_module,
          d.source_record_id ?? null,
          d.name,
          d.category,
          d.room,
          d.quantity,
          d.decision,
          d.decision_overridden,
          d.volume,
          d.fragile,
          d.current_value,
          d.move_cost_override ?? null,
          d.resale_estimate,
          d.replacement_cost,
          d.notes,
        ],
      );

      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: 'level2.relocation.move.item.create',
        target: inserted.rows[0].id,
        meta: { planId: d.planId, decision: d.decision },
        ip: guard.ip,
      });

      return NextResponse.json({ ok: true, id: inserted.rows[0].id }, { status: 201, headers: NO_STORE });
    }

    // 4. Mark buy_new items as sent to Shopping
    if (action === 'mark_shopping_sent') {
      const parsed = MarkShoppingSentSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid shopping hand-off payload.', formatZodIssues(parsed.error.issues)),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      let updatedCount = 0;
      for (const entry of d.entries) {
        const res = await executeSql(
          `update relocation_move_items
           set shopping_sent_at = now(),
               shopping_item_id = $3,
               updated_at = now()
           where id = $1::uuid and plan_id = $2::uuid and archived_at is null`,
          [entry.moveItemId, d.planId, entry.shoppingItemId],
        );
        if (res.rowCount > 0) updatedCount += 1;
      }
      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: 'level2.relocation.move.shopping.handoff',
        target: d.planId,
        meta: { updatedCount },
        ip: guard.ip,
      });
      return NextResponse.json({ ok: true, updatedCount }, { headers: NO_STORE });
    }

    // 5. Create packing box
    if (action === 'create_box') {
      const parsed = CreateBoxSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid packing box payload.', formatZodIssues(parsed.error.issues)),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const piiErr = checkFreeTextMinimisation([d.label, d.contents, d.notes]);
      if (piiErr) {
        return NextResponse.json(
          buildApiError('DATA_MINIMISATION_ERROR', piiErr),
          { status: 400, headers: NO_STORE },
        );
      }
      await ensureMovePlanRow(d.planId);

      let boxNum = d.box_number;
      if (!boxNum) {
        const maxRes = await executeSql<{ max_num: number | null }>(
          `select max(box_number) as max_num from relocation_packing_boxes
           where plan_id = $1::uuid and archived_at is null`,
          [d.planId],
        );
        boxNum = (Number(maxRes.rows[0]?.max_num) || 0) + 1;
      }

      const isOpenFirst = d.is_open_first || d.priority === 'open_first';
      const priority = isOpenFirst ? 'open_first' : d.priority;

      const inserted = await executeSql<{ id: string }>(
        `insert into relocation_packing_boxes (
           plan_id, box_number, room, label, contents, fragile, priority,
           is_open_first, status, weight_kg, photo_vault_ref, notes
         ) values (
           $1::uuid, $2, $3, $4, $5, $6, $7,
           $8, $9, $10, $11, $12
         )
         returning id::text`,
        [
          d.planId,
          boxNum,
          d.room,
          d.label || `Box #${boxNum} — ${d.room}`,
          d.contents,
          d.fragile,
          priority,
          isOpenFirst,
          d.status,
          d.weight_kg ?? null,
          d.photo_vault_ref,
          d.notes,
        ],
      );

      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: 'level2.relocation.move.box.create',
        target: inserted.rows[0].id,
        meta: { planId: d.planId, boxNumber: boxNum, room: d.room },
        ip: guard.ip,
      });

      return NextResponse.json(
        { ok: true, id: inserted.rows[0].id, box_number: boxNum },
        { status: 201, headers: NO_STORE },
      );
    }

    // 6. Create mover quote
    if (action === 'create_quote') {
      const parsed = CreateQuoteSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid mover quote payload.', formatZodIssues(parsed.error.issues)),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const piiErr = checkFreeTextMinimisation([
        d.company,
        d.cancellation_terms,
        d.damage_policy,
        d.notes,
      ]);
      if (piiErr) {
        return NextResponse.json(
          buildApiError('DATA_MINIMISATION_ERROR', piiErr),
          { status: 400, headers: NO_STORE },
        );
      }
      await ensureMovePlanRow(d.planId);

      if (d.selected) {
        await executeSql(
          `update relocation_mover_quotes set selected = false, updated_at = now()
           where plan_id = $1::uuid and archived_at is null`,
          [d.planId],
        );
      }

      const inserted = await executeSql<{ id: string }>(
        `insert into relocation_mover_quotes (
           plan_id, company, contact_name, contact_phone, base_price, taxes,
           insurance_included, insurance_cost, transit_days, advance_pct,
           cancellation_terms, damage_policy, vehicle_type, packing_material,
           survey_done, written_quote_vault_ref, selected, notes
         ) values (
           $1::uuid, $2, $3, $4, $5, $6,
           $7, $8, $9, $10,
           $11, $12, $13, $14,
           $15, $16, $17, $18
         )
         returning id::text`,
        [
          d.planId,
          d.company,
          d.contact_name,
          d.contact_phone,
          d.base_price,
          d.taxes,
          d.insurance_included,
          d.insurance_cost,
          d.transit_days,
          d.advance_pct,
          d.cancellation_terms,
          d.damage_policy,
          d.vehicle_type,
          d.packing_material,
          d.survey_done,
          d.written_quote_vault_ref,
          d.selected,
          d.notes,
        ],
      );

      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: 'level2.relocation.move.quote.create',
        target: inserted.rows[0].id,
        meta: { planId: d.planId, company: d.company, selected: d.selected },
        ip: guard.ip,
      });

      return NextResponse.json({ ok: true, id: inserted.rows[0].id }, { status: 201, headers: NO_STORE });
    }

    // 7. Feed all Move & Transport costs into relocation_costs idempotently
    if (action === 'sync_costs_to_relocation_costs') {
      const parsed = SyncCostsSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          buildApiError('VALIDATION_ERROR', 'Invalid sync_costs payload.', formatZodIssues(parsed.error.issues)),
          { status: 400, headers: NO_STORE },
        );
      }
      const d = parsed.data;
      const moveRow = await ensureMovePlanRow(d.planId);

      const [planRes, itemsRes, quotesRes] = await Promise.all([
        executeSql<{ move_out_date: unknown; move_in_date: unknown }>(
          `select move_out_date, move_in_date from relocation_plans where id = $1::uuid limit 1`,
          [d.planId],
        ),
        executeSql<Record<string, unknown>>(
          `select * from relocation_move_items where plan_id = $1::uuid and archived_at is null`,
          [d.planId],
        ),
        executeSql<Record<string, unknown>>(
          `select * from relocation_mover_quotes where plan_id = $1::uuid and archived_at is null`,
          [d.planId],
        ),
      ]);

      const volumeUnit: MoveVolumeUnit = moveRow.volume_unit === 'cft' ? 'cft' : 'boxes';
      const ratePerVolume = Number(moveRow.rate_per_volume) || 650;
      const recommendationFactor = Number(moveRow.recommendation_factor) || 1.25;
      const moverMeta = normalizeMoverMeta(moveRow.mover_meta);
      const transportPlan = normalizeTransportPlan(moveRow.transport_plan);
      const tempStayPlan = normalizeTempStayPlan(moveRow.temp_stay_plan);
      const insuranceClaims = normalizeInsuranceClaimsPlan(moveRow.insurance_claims);

      const itemInputs: MoveItemInput[] = itemsRes.rows.map((r) => ({
        name: String(r.name),
        decision: String(r.decision || 'move') as MoveItemDecision,
        volume: Number(r.volume) || 0,
        fragile: Boolean(r.fragile),
        currentValue: Number(r.current_value) || 0,
        moveCostOverride:
          r.move_cost_override !== null && r.move_cost_override !== undefined
            ? Number(r.move_cost_override)
            : null,
        resaleEstimate: Number(r.resale_estimate) || 0,
        replacementCost: Number(r.replacement_cost) || 0,
      }));

      const invSummary = computeMoveInventorySummary(
        itemInputs,
        ratePerVolume,
        recommendationFactor,
        volumeUnit,
      );

      const selectedQuote = quotesRes.rows.find((q) => Boolean(q.selected)) ?? null;
      const moverPaidActual = moverMeta.payments
        .filter((p) => p.status === 'paid')
        .reduce((acc, p) => acc.plus(p.amount), new Decimal(0))
        .toDecimalPlaces(2)
        .toNumber();

      const synced: Array<{ sourceKey: string; costId: string; item: string; estimate: number; actual: number }> = [];

      // A. Packers & Movers
      const moverEstimate = selectedQuote
        ? computeMoverQuoteSummary({
            basePrice: Number(selectedQuote.base_price) || 0,
            taxes: Number(selectedQuote.taxes) || 0,
            insuranceIncluded: Boolean(selectedQuote.insurance_included),
            insuranceCost: Number(selectedQuote.insurance_cost) || 0,
            advancePct: Number(selectedQuote.advance_pct) || 0,
          }).totalAllInInr
        : invSummary.estimatedMoveCostInr;

      if (moverEstimate > 0 || moverPaidActual > 0) {
        const label = selectedQuote
          ? `Packers & Movers — ${String(selectedQuote.company)}`
          : `Household Shifting Estimate (${invSummary.movedVolume} ${volumeUnit})`;
        const costId = await upsertRelocationCostBySourceKey({
          planId: d.planId,
          sourceKey: 'move:packers_movers',
          category: 'movers',
          item: label,
          estimate: moverEstimate,
          actual: moverPaidActual,
          whoPays: d.who_pays,
          reimbursable: d.reimbursable,
          receiptRef: moverMeta.agreementVaultRef,
          notes: `Synced from Move & Transport (${selectedQuote ? 'selected mover quote' : 'inventory volume estimate'}).`,
        });
        synced.push({ sourceKey: 'move:packers_movers', costId, item: label, estimate: moverEstimate, actual: moverPaidActual });
      }

      // B. People Travel Tickets
      const peopleEstimate = transportPlan.peopleTickets
        .reduce((acc, t) => acc.plus(t.costInr), new Decimal(0))
        .toDecimalPlaces(2)
        .toNumber();
      const peopleActual = transportPlan.peopleTickets
        .filter((t) => t.booked)
        .reduce((acc, t) => acc.plus(t.costInr), new Decimal(0))
        .toDecimalPlaces(2)
        .toNumber();
      if (peopleEstimate > 0) {
        const label = `Relocation Travel Tickets (${transportPlan.peopleTickets.length} traveller${transportPlan.peopleTickets.length === 1 ? '' : 's'})`;
        const costId = await upsertRelocationCostBySourceKey({
          planId: d.planId,
          sourceKey: 'move:people_travel',
          category: 'travel',
          item: label,
          estimate: peopleEstimate,
          actual: peopleActual,
          whoPays: d.who_pays,
          reimbursable: d.reimbursable,
          notes: 'Synced from Move & Transport -> People tickets.',
        });
        synced.push({ sourceKey: 'move:people_travel', costId, item: label, estimate: peopleEstimate, actual: peopleActual });
      }

      // C. Own Vehicle Transport
      if (
        transportPlan.ownVehicle.mode !== 'none' &&
        (transportPlan.ownVehicle.estimatedCostInr > 0 || transportPlan.ownVehicle.actualCostInr > 0)
      ) {
        const label = `Vehicle Transport (${transportPlan.ownVehicle.mode}${transportPlan.ownVehicle.vehicleLabel ? ` · ${transportPlan.ownVehicle.vehicleLabel}` : ''})`;
        const costId = await upsertRelocationCostBySourceKey({
          planId: d.planId,
          sourceKey: 'move:own_vehicle',
          category: 'vehicle',
          item: label,
          estimate: transportPlan.ownVehicle.estimatedCostInr,
          actual: transportPlan.ownVehicle.actualCostInr,
          whoPays: d.who_pays,
          reimbursable: d.reimbursable,
          notes: 'Synced from Move & Transport -> Own Vehicle.',
        });
        synced.push({
          sourceKey: 'move:own_vehicle',
          costId,
          item: label,
          estimate: transportPlan.ownVehicle.estimatedCostInr,
          actual: transportPlan.ownVehicle.actualCostInr,
        });
      }

      // D. Pet Transport
      if (
        transportPlan.pets.hasPets &&
        (transportPlan.pets.estimatedCostInr > 0 || transportPlan.pets.actualCostInr > 0)
      ) {
        const label = `Pet Relocation (${transportPlan.pets.petNamesAndType || transportPlan.pets.travelMode})`;
        const costId = await upsertRelocationCostBySourceKey({
          planId: d.planId,
          sourceKey: 'move:pet_transport',
          category: 'travel',
          item: label,
          estimate: transportPlan.pets.estimatedCostInr,
          actual: transportPlan.pets.actualCostInr,
          whoPays: d.who_pays,
          reimbursable: d.reimbursable,
          receiptRef: transportPlan.pets.vetVaultRef,
          notes: 'Synced from Move & Transport -> Pet transport.',
        });
        synced.push({
          sourceKey: 'move:pet_transport',
          costId,
          item: label,
          estimate: transportPlan.pets.estimatedCostInr,
          actual: transportPlan.pets.actualCostInr,
        });
      }

      // E. Temporary Stay
      const timeline = analyzeStayTimeline({
        moveOutDate: toIsoDate(planRes.rows[0]?.move_out_date),
        moveInDate: toIsoDate(planRes.rows[0]?.move_in_date),
        tempStayPlan,
      });
      if (timeline.tempStayTotalCostInr > 0 || timeline.totalExtraTimelineCostInr > 0) {
        const totalEst = new Decimal(timeline.tempStayTotalCostInr)
          .plus(timeline.totalExtraGapCostInr)
          .toDecimalPlaces(2)
          .toNumber();
        const label = timeline.chosenOptionName
          ? `Temporary Stay — ${timeline.chosenOptionName} (${timeline.tempStayNights} nights)`
          : `Temporary Stay / Housing Gap Buffer (${timeline.totalGapDays} nights)`;
        const costId = await upsertRelocationCostBySourceKey({
          planId: d.planId,
          sourceKey: 'move:temporary_stay',
          category: 'temporary_stay',
          item: label,
          estimate: totalEst,
          actual: timeline.chosenOptionId ? timeline.tempStayTotalCostInr : 0,
          whoPays: d.who_pays,
          reimbursable: d.reimbursable,
          notes:
            timeline.warnings.length > 0
              ? `Includes ${timeline.totalGapDays}d gap & ${timeline.totalOverlapDays}d overlap alerts.`
              : 'Synced from Move & Transport -> Temporary Stay.',
        });
        synced.push({
          sourceKey: 'move:temporary_stay',
          costId,
          item: label,
          estimate: totalEst,
          actual: timeline.chosenOptionId ? timeline.tempStayTotalCostInr : 0,
        });
      }

      // F. Transit Insurance Premium
      if (insuranceClaims.premiumInr > 0) {
        const label = `Transit Insurance — ${insuranceClaims.insurerName || 'Household Goods Policy'}`;
        const costId = await upsertRelocationCostBySourceKey({
          planId: d.planId,
          sourceKey: 'move:transit_insurance',
          category: 'insurance',
          item: label,
          estimate: insuranceClaims.premiumInr,
          actual: insuranceClaims.premiumInr,
          whoPays: d.who_pays,
          reimbursable: insuranceClaims.employerReimbursable,
          receiptRef: insuranceClaims.policyVaultRef,
          notes: `Policy ending ${insuranceClaims.policyLast4 || 'N/A'} · Coverage ₹${Math.round(insuranceClaims.coverageAmountInr).toLocaleString('en-IN')}.`,
        });
        synced.push({
          sourceKey: 'move:transit_insurance',
          costId,
          item: label,
          estimate: insuranceClaims.premiumInr,
          actual: insuranceClaims.premiumInr,
        });
      }

      // G. Buy-New Replacement Spend (self-paid unless reimbursable)
      if (invSummary.expectedReplacementSpendInr > 0) {
        const label = `Buy-New Destination Replacements (${invSummary.countsByDecision.buy_new} items)`;
        const costId = await upsertRelocationCostBySourceKey({
          planId: d.planId,
          sourceKey: 'move:buy_new_replacements',
          category: 'setup',
          item: label,
          estimate: invSummary.expectedReplacementSpendInr,
          actual: 0,
          whoPays: 'self',
          reimbursable: false,
          notes: `Expected sale proceeds offset: ₹${Math.round(invSummary.expectedSaleProceedsInr).toLocaleString('en-IN')}.`,
        });
        synced.push({
          sourceKey: 'move:buy_new_replacements',
          costId,
          item: label,
          estimate: invSummary.expectedReplacementSpendInr,
          actual: 0,
        });
      }

      await writeDatabaseAuditLog({
        actor: guard.session.role,
        action: 'level2.relocation.move.costs.sync',
        target: d.planId,
        meta: { syncedCount: synced.length },
        ip: guard.ip,
      });

      return NextResponse.json(
        { ok: true, syncedCount: synced.length, syncedCosts: synced },
        { headers: NO_STORE },
      );
    }

    return NextResponse.json(
      buildApiError('UNKNOWN_ACTION', `Unsupported Move & Transport action: ${action}`),
      { status: 400, headers: NO_STORE },
    );
  } catch (err) {
    console.error('[api/relocation/move-transport POST] error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to save Move & Transport changes.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

// =============================================================================
// PATCH — Update move item, packing box, or mover quote
// =============================================================================

export async function PATCH(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-move-write',
    maxPerMinute: 90,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const raw = await request.json().catch(() => null);
    const parsed = PatchEntitySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'Invalid Move & Transport update payload.', formatZodIssues(parsed.error.issues)),
        { status: 400, headers: NO_STORE },
      );
    }
    const d = parsed.data;

    if (d.entity === 'item') {
      const piiErr = checkFreeTextMinimisation([d.name, d.notes]);
      if (piiErr) {
        return NextResponse.json(
          buildApiError('DATA_MINIMISATION_ERROR', piiErr),
          { status: 400, headers: NO_STORE },
        );
      }
      const sets: string[] = [];
      const vals: unknown[] = [d.id];
      const push = (col: string, val: unknown) => {
        vals.push(val);
        sets.push(`${col} = $${vals.length}`);
      };
      if (d.name !== undefined) push('name', d.name);
      if (d.category !== undefined) push('category', d.category);
      if (d.room !== undefined) push('room', d.room);
      if (d.quantity !== undefined) push('quantity', d.quantity);
      if (d.decision !== undefined) push('decision', d.decision);
      if (d.decision_overridden !== undefined) push('decision_overridden', d.decision_overridden);
      if (d.volume !== undefined) push('volume', d.volume);
      if (d.fragile !== undefined) push('fragile', d.fragile);
      if (d.current_value !== undefined) push('current_value', d.current_value);
      if (d.move_cost_override !== undefined) push('move_cost_override', d.move_cost_override);
      if (d.resale_estimate !== undefined) push('resale_estimate', d.resale_estimate);
      if (d.replacement_cost !== undefined) push('replacement_cost', d.replacement_cost);
      if (d.notes !== undefined) push('notes', d.notes);

      if (sets.length === 0) {
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }
      sets.push('updated_at = now()');
      await executeSql(
        `update relocation_move_items set ${sets.join(', ')} where id = $1::uuid and archived_at is null`,
        vals,
      );
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }

    if (d.entity === 'box') {
      const piiErr = checkFreeTextMinimisation([d.label, d.contents, d.notes]);
      if (piiErr) {
        return NextResponse.json(
          buildApiError('DATA_MINIMISATION_ERROR', piiErr),
          { status: 400, headers: NO_STORE },
        );
      }
      const sets: string[] = [];
      const vals: unknown[] = [d.id];
      const push = (col: string, val: unknown) => {
        vals.push(val);
        sets.push(`${col} = $${vals.length}`);
      };
      if (d.box_number !== undefined) push('box_number', d.box_number);
      if (d.room !== undefined) push('room', d.room);
      if (d.label !== undefined) push('label', d.label);
      if (d.contents !== undefined) push('contents', d.contents);
      if (d.fragile !== undefined) push('fragile', d.fragile);
      if (d.priority !== undefined) push('priority', d.priority);
      if (d.is_open_first !== undefined) push('is_open_first', d.is_open_first);
      if (d.status !== undefined) push('status', d.status);
      if (d.weight_kg !== undefined) push('weight_kg', d.weight_kg);
      if (d.photo_vault_ref !== undefined) push('photo_vault_ref', d.photo_vault_ref);
      if (d.notes !== undefined) push('notes', d.notes);

      if (sets.length === 0) {
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }
      sets.push('updated_at = now()');
      await executeSql(
        `update relocation_packing_boxes set ${sets.join(', ')} where id = $1::uuid and archived_at is null`,
        vals,
      );
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }

    // Quote update
    const piiErr = checkFreeTextMinimisation([
      d.company,
      d.cancellation_terms,
      d.damage_policy,
      d.notes,
    ]);
    if (piiErr) {
      return NextResponse.json(
        buildApiError('DATA_MINIMISATION_ERROR', piiErr),
        { status: 400, headers: NO_STORE },
      );
    }

    if (d.selected === true) {
      const qRow = await executeSql<{ plan_id: string }>(
        `select plan_id::text from relocation_mover_quotes where id = $1::uuid limit 1`,
        [d.id],
      );
      if (qRow.rows[0]) {
        await executeSql(
          `update relocation_mover_quotes set selected = false, updated_at = now()
           where plan_id = $1::uuid and id <> $2::uuid and archived_at is null`,
          [qRow.rows[0].plan_id, d.id],
        );
      }
    }

    const sets: string[] = [];
    const vals: unknown[] = [d.id];
    const push = (col: string, val: unknown) => {
      vals.push(val);
      sets.push(`${col} = $${vals.length}`);
    };
    if (d.company !== undefined) push('company', d.company);
    if (d.contact_name !== undefined) push('contact_name', d.contact_name);
    if (d.contact_phone !== undefined) push('contact_phone', d.contact_phone);
    if (d.base_price !== undefined) push('base_price', d.base_price);
    if (d.taxes !== undefined) push('taxes', d.taxes);
    if (d.insurance_included !== undefined) push('insurance_included', d.insurance_included);
    if (d.insurance_cost !== undefined) push('insurance_cost', d.insurance_cost);
    if (d.transit_days !== undefined) push('transit_days', d.transit_days);
    if (d.advance_pct !== undefined) push('advance_pct', d.advance_pct);
    if (d.cancellation_terms !== undefined) push('cancellation_terms', d.cancellation_terms);
    if (d.damage_policy !== undefined) push('damage_policy', d.damage_policy);
    if (d.vehicle_type !== undefined) push('vehicle_type', d.vehicle_type);
    if (d.packing_material !== undefined) push('packing_material', d.packing_material);
    if (d.survey_done !== undefined) push('survey_done', d.survey_done);
    if (d.written_quote_vault_ref !== undefined) push('written_quote_vault_ref', d.written_quote_vault_ref);
    if (d.selected !== undefined) push('selected', d.selected);
    if (d.notes !== undefined) push('notes', d.notes);

    if (sets.length > 0) {
      sets.push('updated_at = now()');
      await executeSql(
        `update relocation_mover_quotes set ${sets.join(', ')} where id = $1::uuid and archived_at is null`,
        vals,
      );
    }

    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    console.error('[api/relocation/move-transport PATCH] error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to update Move & Transport record.'),
      { status: 500, headers: NO_STORE },
    );
  }
}

// =============================================================================
// DELETE — Soft-archive move item, packing box, or mover quote
// =============================================================================

export async function DELETE(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-move-write',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const raw = await request.json().catch(() => null);
    const parsed = DeleteEntitySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'Invalid archive request.', formatZodIssues(parsed.error.issues)),
        { status: 400, headers: NO_STORE },
      );
    }
    const { entity, id } = parsed.data;
    const table =
      entity === 'item'
        ? 'relocation_move_items'
        : entity === 'box'
          ? 'relocation_packing_boxes'
          : 'relocation_mover_quotes';

    await executeSql(`update ${table} set archived_at = now(), updated_at = now() where id = $1::uuid`, [id]);

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: `level2.relocation.move.${entity}.archive`,
      target: id,
      meta: { entity },
      ip: guard.ip,
    });

    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    console.error('[api/relocation/move-transport DELETE] error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to archive Move & Transport record.'),
      { status: 500, headers: NO_STORE },
    );
  }
}
