import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { buildApiError, formatZodIssues } from '../../../../src/db/validation';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import { getResolvedSetting } from '../../../../src/lib/admin-settings';
import type { ReferenceDataConfig } from '../../../../src/lib/admin-types';
import { addDaysIso } from '../../../../src/lib/relocation-engine';
import {
  DEFAULT_NEW_HOME_ESSENTIALS,
  buildVehicleRelocationPreviews,
  evaluateVaultDocumentChecklist,
  normalizeAutomationToggles,
  type AutomationActionPreview,
  type RelocationAutomationKey,
  type RelocationAutomationToggles,
} from '../../../../src/lib/relocation-integrations-engine';
import { computeRelocationBudgetAndCashFlow } from '../../../../src/lib/relocation-budget-engine';
import { normalizeAgreementMoveIn, normalizeOldHomeExit } from '../../../../src/lib/relocation-housing-engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' };

const ToggleSchema = z.object({
  action: z.literal('update_toggles'),
  planId: z.string().uuid(),
  toggles: z.record(z.string(), z.boolean()),
});

const ApplyAutomationSchema = z.object({
  action: z.literal('apply_actions'),
  planId: z.string().uuid(),
  actionKeys: z.array(z.string().min(1).max(160)).min(1).max(100),
});

const PostBodySchema = z.discriminatedUnion('action', [ToggleSchema, ApplyAutomationSchema]);

async function loadCustomStateLocalRules() {
  try {
    const raw = await getResolvedSetting('reference.data');
    if (raw?.value) {
      const parsed = JSON.parse(raw.value) as Partial<ReferenceDataConfig>;
      if (Array.isArray(parsed.stateLocalRules) && parsed.stateLocalRules.length > 0) {
        return parsed.stateLocalRules;
      }
    }
  } catch {
    // Fall back to built-in defaults
  }
  return undefined;
}

async function computeIntegrationSnapshot(planId: string) {
  const planRes = await executeSql<{
    id: string;
    title: string;
    origin_city: string;
    origin_state: string;
    dest_city: string;
    dest_state: string;
    move_out_date: string | null;
    move_in_date: string | null;
    joining_date: string | null;
    last_working_day: string | null;
    budget_total: string;
    contingency_pct: string | null;
    automation_toggles: unknown;
    scenario: Record<string, unknown>;
  }>(
    `select id::text, title, origin_city, origin_state, dest_city, dest_state,
            move_out_date::text, move_in_date::text, joining_date::text, last_working_day::text,
            budget_total::text, coalesce(contingency_pct, 10)::text as contingency_pct,
            automation_toggles, scenario
     from relocation_plans
     where id = $1::uuid and archived_at is null
     limit 1`,
    [planId],
  );
  const plan = planRes.rows[0];
  if (!plan) return null;

  const toggles: RelocationAutomationToggles = normalizeAutomationToggles(plan.automation_toggles);
  const todayIso = new Date().toISOString().slice(0, 10);

  const [
    vaultDocsRes,
    assetsRes,
    moveItemsRes,
    maintRes,
    kitchenRes,
    lpgRes,
    wardrobeRes,
    shoppingRes,
    subsRes,
    loansRes,
    insRes,
    cardsRes,
    invRes,
    vehiclesRes,
    tripsRes,
    contactsRes,
    occasionsRes,
    certsRes,
    costsRes,
    existingTasksRes,
    housingRes,
    moversRes,
    expensesRes,
    nwAccountsRes,
    nwSnapshotsRes,
    doctorsRes,
    customStateRules,
  ] = await Promise.all([
    executeSql<{ id: string; title: string; doc_category: string; expiry_date: string | null; status: string }>(
      `select id::text, title, doc_category, expiry_date::text, status
       from vault_documents where archived_at is null order by updated_at desc limit 60`,
    ).catch(() => ({ rows: [] })),
    executeSql<{
      id: string;
      name: string;
      status: string;
      current_location: string | null;
      warranty_expiry_date: string | null;
    }>(
      `select id::text, name, status, current_location, warranty_expiry_date::text
       from asset_items where archived_at is null order by updated_at desc limit 100`,
    ).catch(() => ({ rows: [] })),
    executeSql<{
      id: string;
      source_module: string;
      source_record_id: string | null;
      name: string;
      decision: string;
      room: string;
    }>(
      `select id::text, source_module, source_record_id, name, decision, room
       from relocation_move_items where plan_id = $1::uuid and archived_at is null`,
      [planId],
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; title: string; next_due_date: string; status: string; meta: Record<string, unknown> }>(
      `select id::text, title, next_due_date::text, status, meta
       from asset_maintenance_tasks where archived_at is null and status in ('scheduled', 'due') limit 40`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; name: string; quantity: string; unit: string; expiry_date: string | null; category: string }>(
      `select id::text, name, quantity::text, unit, expiry_date::text, category
       from kitchen_items where archived_at is null and quantity > 0 order by expiry_date asc nulls last limit 40`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; cylinder_label: string; status: string; provider: string | null }>(
      `select id::text, cylinder_label, status, provider from kitchen_lpg_logs where archived_at is null order by created_at desc limit 5`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; name: string; category: string }>(
      `select id::text, name, category from wardrobe_items where archived_at is null limit 40`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; name: string; meta: Record<string, unknown> }>(
      `select id::text, name, meta from shopping_items where archived_at is null limit 150`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; name: string; category: string; amount: string; status: string; meta: Record<string, unknown> }>(
      `select id::text, name, category, amount::text, status, meta from subscriptions where archived_at is null limit 80`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; counterparty: string; loan_type: string; emi_amount: string; status: string }>(
      `select id::text, counterparty, loan_type, emi_amount::text, status from loan_accounts where archived_at is null and status = 'active' limit 30`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; insurer: string; policy_type: string }>(
      `select id::text, insurer, policy_type from insurance_policies where archived_at is null and status = 'active' limit 40`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; bank_name: string; card_name: string }>(
      `select id::text, bank_name, card_name from credit_cards where archived_at is null and status = 'active' limit 40`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; name: string; kind: string; current_value: string }>(
      `select id::text, name, kind, current_value::text from investment_accounts where archived_at is null and status = 'active' limit 60`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; name: string; vehicle_type: string }>(
      `select id::text, name, vehicle_type from vehicles where archived_at is null and status = 'active' limit 20`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; trip_name: string; destination: string; start_date: string | null; meta: Record<string, unknown> }>(
      `select id::text, trip_name, destination, start_date::text, meta from travel_trips where archived_at is null limit 40`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; name: string; relationship: string | null; notes: string | null }>(
      `select id::text, name, relationship, notes from vault_contacts where archived_at is null limit 80`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; title: string; occasion_type: string; meta: Record<string, unknown> }>(
      `select id::text, title, occasion_type, meta from occasion_reminders where archived_at is null limit 40`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; name: string; issuer: string; status: string }>(
      `select id::text, name, issuer, status from certifications_held where archived_at is null limit 30`,
    ).catch(() => ({ rows: [] })),
    executeSql<{
      id: string;
      category: string;
      item: string;
      estimate: string;
      actual: string;
      paid_on: string | null;
      who_pays: 'self' | 'employer' | 'shared';
      reimbursable: boolean;
      claim_status: 'not_applicable' | 'draft' | 'submitted' | 'approved' | 'reimbursed' | 'rejected';
      claim_deadline: string | null;
      reimbursed_on: string | null;
      receipt_ref: string;
      notes: string;
    }>(
      `select id::text, category, item, estimate::text, actual::text, paid_on::text,
              who_pays, reimbursable, claim_status, claim_deadline::text, reimbursed_on::text, receipt_ref, notes
       from relocation_costs where plan_id = $1::uuid and archived_at is null`,
      [planId],
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; title: string; meta: Record<string, unknown> }>(
      `select id::text, title, meta from relocation_tasks where plan_id = $1::uuid and archived_at is null`,
      [planId],
    ).catch(() => ({ rows: [] })),
    executeSql<{ old_home_exit: unknown; agreement_move_in: unknown }>(
      `select old_home_exit, agreement_move_in from relocation_housing_plans where plan_id = $1::uuid and archived_at is null limit 1`,
      [planId],
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; company: string; contact_name: string; contact_phone: string; selected: boolean }>(
      `select id::text, company, contact_name, contact_phone, selected from relocation_mover_quotes where plan_id = $1::uuid and archived_at is null`,
      [planId],
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; title: string; tags: string[] }>(
      `select id::text, title, tags from expense_entries where archived_at is null limit 100`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ bucket: string; category: string; balance_inr: string }>(
      `select bucket, category, balance_inr::text from net_worth_manual_accounts where archived_at is null`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ total_assets: string }>(
      `select total_assets::text from net_worth_snapshots where archived_at is null order by snapshot_date desc limit 1`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ id: string; doctor_name: string; specialty: string }>(
      `select id::text, doctor_name, specialty from health_doctors where archived_at is null limit 30`,
    ).catch(() => ({ rows: [] })),
    loadCustomStateLocalRules(),
  ]);

  const existingAutoKeys = new Set<string>();
  for (const t of existingTasksRes.rows) {
    const key = t.meta && typeof t.meta === 'object' ? String((t.meta as Record<string, unknown>).autoSourceKey ?? '') : '';
    if (key) existingAutoKeys.add(key);
  }

  // 1. Vault Document Checklist & Address Proof Audit
  const vaultChecklist = evaluateVaultDocumentChecklist(
    vaultDocsRes.rows.map((d) => ({
      id: d.id,
      title: d.title,
      docCategory: d.doc_category,
      expiryDate: d.expiry_date ? d.expiry_date.slice(0, 10) : null,
      status: d.status,
    })),
    todayIso,
  );

  // 2. Build preview actions across all 8 cross-module groups
  const actions: AutomationActionPreview[] = [];

  // 2a. Assets & Items: status in_transit, delivery location update, sold/donated marks, warranty/AMC tasks, maintenance re-anchoring
  const assetById = new Map(assetsRes.rows.map((a) => [a.id, a]));
  for (const mi of moveItemsRes.rows) {
    if (mi.source_module !== 'assets' || !mi.source_record_id) continue;
    const asset = assetById.get(mi.source_record_id);
    if (!asset) continue;

    if (mi.decision === 'move') {
      const transitExists = asset.status === 'in_transit';
      actions.push({
        actionKey: `asset-transit:${asset.id}`,
        group: 'assets_transit_sync',
        targetModule: 'assets-items',
        operation: transitExists ? 'skip_existing' : 'update_status',
        title: `Mark asset "in transit": ${asset.name}`,
        detail: `Current status: ${asset.status} → in_transit (room: ${mi.room || 'General'})`,
        alreadyExists: transitExists,
        skipReason: transitExists ? 'Asset is already marked in transit' : undefined,
        payload: { assetId: asset.id, nextStatus: 'in_transit' },
      });

      const targetLoc = `${plan.dest_city || 'New Home'}${mi.room ? ` — ${mi.room}` : ''}`;
      const locMatches = (asset.current_location || '').toLowerCase() === targetLoc.toLowerCase();
      actions.push({
        actionKey: `asset-deliver:${asset.id}`,
        group: 'assets_transit_sync',
        targetModule: 'assets-items',
        operation: locMatches && asset.status === 'active' ? 'skip_existing' : 'update_status',
        title: `Mark delivered & update location: ${asset.name}`,
        detail: `Location: ${asset.current_location || 'Unset'} → ${targetLoc} (status → active)`,
        alreadyExists: locMatches && asset.status === 'active',
        skipReason: locMatches && asset.status === 'active' ? 'Asset already at destination location' : undefined,
        payload: { assetId: asset.id, nextStatus: 'active', nextLocation: targetLoc },
      });
    } else if (mi.decision === 'sell' || mi.decision === 'donate') {
      const targetStatus = mi.decision === 'sell' ? 'sold' : 'donated';
      const alreadyDone = asset.status === targetStatus;
      actions.push({
        actionKey: `asset-dispose:${asset.id}:${targetStatus}`,
        group: 'assets_transit_sync',
        targetModule: 'assets-items',
        operation: alreadyDone ? 'skip_existing' : 'update_status',
        title: `Mark asset "${targetStatus}": ${asset.name}`,
        detail: `Current status: ${asset.status} → ${targetStatus} per Move inventory decision`,
        alreadyExists: alreadyDone,
        skipReason: alreadyDone ? `Asset already marked ${targetStatus}` : undefined,
        payload: { assetId: asset.id, nextStatus: targetStatus },
      });
    }
  }

  // Warranty / AMC transfer tasks for assets with active warranty
  for (const a of assetsRes.rows) {
    if (a.warranty_expiry_date && a.warranty_expiry_date.slice(0, 10) >= todayIso) {
      const key = `asset-warranty-amc:${a.id}`;
      const exists = existingAutoKeys.has(key);
      actions.push({
        actionKey: key,
        group: 'assets_transit_sync',
        targetModule: 'assets-items',
        operation: exists ? 'skip_existing' : 'create',
        title: `Transfer Warranty / AMC to ${plan.dest_city || 'new city'}: ${a.name}`,
        detail: `Warranty valid until ${a.warranty_expiry_date.slice(0, 10)} — confirm destination service centre coverage`,
        alreadyExists: exists,
        skipReason: exists ? 'Warranty/AMC task already exists' : undefined,
        payload: { assetId: a.id, phase: 6, dueDate: plan.move_in_date ? addDaysIso(plan.move_in_date, 14) : null },
      });
    }
  }

  // Maintenance re-anchoring after move_in_date
  if (plan.move_in_date) {
    for (const m of maintRes.rows.slice(0, 8)) {
      const alreadyReanchored = Boolean(
        m.meta && typeof m.meta === 'object' && (m.meta as Record<string, unknown>).reanchoredForPlanId === planId,
      );
      const nextDue = addDaysIso(plan.move_in_date, 30);
      actions.push({
        actionKey: `asset-maint-reanchor:${m.id}`,
        group: 'assets_transit_sync',
        targetModule: 'assets-items',
        operation: alreadyReanchored ? 'skip_existing' : 'update_status',
        title: `Re-anchor maintenance: ${m.title}`,
        detail: `Next due ${m.next_due_date.slice(0, 10)} → ${nextDue} (30 days after move-in)`,
        alreadyExists: alreadyReanchored,
        skipReason: alreadyReanchored ? 'Already re-anchored for this relocation plan' : undefined,
        payload: { maintenanceId: m.id, nextDueDate: nextDue },
      });
    }
  }

  // 2b. Wardrobe & Kitchen -> New-home essentials to Shopping (never duplicates existing shopping item)
  const existingShoppingNames = new Set(shoppingRes.rows.map((s) => s.name.trim().toLowerCase()));
  for (const ess of DEFAULT_NEW_HOME_ESSENTIALS) {
    const exists = existingShoppingNames.has(ess.name.toLowerCase());
    actions.push({
      actionKey: `shopping-essential:${ess.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}`,
      group: 'wardrobe_kitchen_shopping',
      targetModule: 'shopping',
      operation: exists ? 'skip_existing' : 'create',
      title: `Add to Shopping: ${ess.name}`,
      detail: `${ess.category} · Qty ${ess.qty} · Est. ₹${ess.estPrice.toLocaleString('en-IN')}`,
      alreadyExists: exists,
      skipReason: exists ? 'Already on your Shopping list' : undefined,
      payload: { name: ess.name, category: ess.category, quantity: ess.qty, estimatedPrice: ess.estPrice },
    });
  }

  // Pantry use-up plan summary
  const moveOutCutoff = plan.move_out_date ? addDaysIso(plan.move_out_date, 30) : null;
  const pantryUseUpItems = kitchenRes.rows
    .filter((k) => !moveOutCutoff || !k.expiry_date || k.expiry_date.slice(0, 10) <= moveOutCutoff)
    .slice(0, 12)
    .map((k) => ({
      id: k.id,
      name: k.name,
      quantity: Number(k.quantity || 0),
      unit: k.unit,
      expiryDate: k.expiry_date ? k.expiry_date.slice(0, 10) : null,
      category: k.category,
    }));

  // 2c. Bills & Tax: Rent schedule on Dues Calendar / Subscriptions + HRA proof task
  const housingRow = housingRes.rows[0] ?? null;
  const oldExit = normalizeOldHomeExit(housingRow?.old_home_exit);
  const newAgreement = normalizeAgreementMoveIn(housingRow?.agreement_move_in);

  if (newAgreement.monthlyRentInr > 0) {
    const rentSubExists = subsRes.rows.some(
      (s) =>
        (s.meta && typeof s.meta === 'object' && (s.meta as Record<string, unknown>).relocationRentPlanId === planId) ||
        s.name.toLowerCase().includes(`rent (${(plan.dest_city || '').toLowerCase()})`),
    );
    actions.push({
      actionKey: `bills-rent-schedule:${planId}`,
      group: 'bills_tax_sync',
      targetModule: 'bills',
      operation: rentSubExists ? 'skip_existing' : 'create',
      title: `Add Monthly Rent Schedule to Bills (${plan.dest_city || 'New Home'})`,
      detail: `₹${newAgreement.monthlyRentInr.toLocaleString('en-IN')}/mo · Starts ${plan.move_in_date || todayIso} (shows on Dues Calendar)`,
      alreadyExists: rentSubExists,
      skipReason: rentSubExists ? 'Monthly rent schedule already exists in Bills' : undefined,
      payload: {
        name: `Monthly Rent (${plan.dest_city || 'New Home'})`,
        amount: newAgreement.monthlyRentInr,
        provider: newAgreement.ownerName || 'Landlord',
        nextDueDate: plan.move_in_date || todayIso,
      },
    });
  }

  const hraTaskKey = `tax-hra-proof:${planId}`;
  const hraTaskExists = existingAutoKeys.has(hraTaskKey);
  actions.push({
    actionKey: hraTaskKey,
    group: 'bills_tax_sync',
    targetModule: 'tax-tds',
    operation: hraTaskExists ? 'skip_existing' : 'create',
    title: 'Submit New City Rent Receipts & Landlord Declaration for HRA',
    detail: newAgreement.ownerName
      ? `Landlord: ${newAgreement.ownerName}${newAgreement.landlordPanLast4 ? ` (PAN ${newAgreement.landlordPanLast4})` : ''} · Relationship: ${newAgreement.landlordRelationship || 'Disclose to payroll'}`
      : 'Link registered rent agreement in Vault and submit landlord relationship + PAN (if rent > ₹1L/yr) to Tax & TDS.',
    alreadyExists: hraTaskExists,
    skipReason: hraTaskExists ? 'HRA proof task already created' : undefined,
    payload: { phase: 7, dueDate: plan.joining_date ? addDaysIso(plan.joining_date, 25) : null },
  });

  // 2d. Money: Expense Splitter sync for shared moving costs
  const existingSplitCostIds = new Set(
    expensesRes.rows
      .flatMap((e) => (Array.isArray(e.tags) ? e.tags : []))
      .filter((t) => t.startsWith('relocation-cost:'))
      .map((t) => t.slice('relocation-cost:'.length)),
  );
  for (const c of costsRes.rows.filter((x) => x.who_pays === 'shared')) {
    const amt = Number(c.actual || 0) || Number(c.estimate || 0);
    if (amt <= 0) continue;
    const exists = existingSplitCostIds.has(c.id);
    actions.push({
      actionKey: `split-shared-cost:${c.id}`,
      group: 'money_networth_splits',
      targetModule: 'expense-splitter',
      operation: exists ? 'skip_existing' : 'create',
      title: `Send Shared Moving Cost to Expense Splitter: ${c.item}`,
      detail: `₹${amt.toLocaleString('en-IN')} (${c.category}) · Split with household/flatmate`,
      alreadyExists: exists,
      skipReason: exists ? 'Already sent to Expense Splitter' : undefined,
      payload: { costId: c.id, title: `Relocation: ${c.item}`, amount: amt, paidOn: c.paid_on || todayIso },
    });
  }

  // 2e. Vehicles: Inter-state RTO re-registration, Form 28 NOC, motor insurance & FASTag, PUC (from reference data)
  const vehiclePlan = buildVehicleRelocationPreviews({
    originState: plan.origin_state,
    destState: plan.dest_state,
    moveInDate: plan.move_in_date ? plan.move_in_date.slice(0, 10) : null,
    vehicles: vehiclesRes.rows.map((v) => ({ id: v.id, name: v.name, vehicleType: v.vehicle_type })),
    existingAutoKeys,
    customStateRules,
  });
  actions.push(...vehiclePlan.actions);

  // 2f. Travel, People & Occasions, Contacts
  const moveTripExists = tripsRes.rows.some(
    (tr) => tr.meta && typeof tr.meta === 'object' && (tr.meta as Record<string, unknown>).relocationTripKind === `move:${planId}`,
  );
  actions.push({
    actionKey: `travel-move-trip:${planId}`,
    group: 'health_travel_contacts',
    targetModule: 'travel',
    operation: moveTripExists ? 'skip_existing' : 'create',
    title: `Create Move-Day Trip in Travel: ${plan.origin_city || 'Origin'} → ${plan.dest_city || 'Destination'}`,
    detail: `Starts ${plan.move_out_date ? plan.move_out_date.slice(0, 10) : todayIso}`,
    alreadyExists: moveTripExists,
    skipReason: moveTripExists ? 'Move-day trip already exists in Travel' : undefined,
    payload: {
      title: `Relocation Move: ${plan.origin_city || 'Origin'} to ${plan.dest_city || 'Destination'}`,
      destination: `${plan.dest_city || 'Destination'}, ${plan.dest_state || ''}`.trim(),
      startDate: plan.move_out_date ? plan.move_out_date.slice(0, 10) : todayIso,
      endDate: plan.move_in_date ? plan.move_in_date.slice(0, 10) : plan.move_out_date ? plan.move_out_date.slice(0, 10) : todayIso,
    },
  });

  const existingContactNames = new Set(contactsRes.rows.map((c) => c.name.trim().toLowerCase()));
  for (const m of moversRes.rows) {
    const contactLabel = m.contact_name ? `${m.contact_name} (${m.company})` : m.company;
    const exists = existingContactNames.has(contactLabel.toLowerCase()) || existingContactNames.has(m.company.toLowerCase());
    actions.push({
      actionKey: `contact-mover:${m.id}`,
      group: 'health_travel_contacts',
      targetModule: 'vault',
      operation: exists ? 'skip_existing' : 'create',
      title: `Save Mover Contact in Vault Contacts: ${contactLabel}`,
      detail: `Company: ${m.company}${m.contact_phone ? ` · Phone: ${m.contact_phone}` : ''}`,
      alreadyExists: exists,
      skipReason: exists ? 'Contact already exists in Vault Contacts' : undefined,
      payload: { fullName: contactLabel, company: m.company, phone: m.contact_phone || null, relationship: 'Relocation Mover' },
    });
  }
  if (newAgreement.ownerName) {
    const exists = existingContactNames.has(newAgreement.ownerName.trim().toLowerCase());
    actions.push({
      actionKey: `contact-new-landlord:${planId}`,
      group: 'health_travel_contacts',
      targetModule: 'vault',
      operation: exists ? 'skip_existing' : 'create',
      title: `Save New Landlord in Vault Contacts: ${newAgreement.ownerName}`,
      detail: `Destination: ${plan.dest_city || 'New Home'}`,
      alreadyExists: exists,
      skipReason: exists ? 'Landlord already exists in Vault Contacts' : undefined,
      payload: { fullName: newAgreement.ownerName.trim(), company: plan.dest_city || 'New Home', relationship: 'New Landlord' },
    });
  }

  const farewellExists = occasionsRes.rows.some(
    (o) => o.meta && typeof o.meta === 'object' && (o.meta as Record<string, unknown>).relocationFarewellPlanId === planId,
  );
  actions.push({
    actionKey: `people-farewell:${planId}`,
    group: 'health_travel_contacts',
    targetModule: 'people-occasions',
    operation: farewellExists ? 'skip_existing' : 'create',
    title: `Add Farewell & Notify List to People & Occasions (${plan.origin_city || 'Origin'})`,
    detail: `Target date: ${plan.last_working_day ? plan.last_working_day.slice(0, 10) : plan.move_out_date ? plan.move_out_date.slice(0, 10) : todayIso}`,
    alreadyExists: farewellExists,
    skipReason: farewellExists ? 'Farewell occasion already created' : undefined,
    payload: {
      personName: `Farewell & New Address Notify (${plan.origin_city || 'Origin'})`,
      occasionDate: plan.last_working_day ? plan.last_working_day.slice(0, 10) : plan.move_out_date ? plan.move_out_date.slice(0, 10) : todayIso,
    },
  });

  // 3. Liquid Assets from Net Worth + Budget & Cash-Flow Summary
  let liquidAssetsInr: number | null = null;
  const liquidCategories = new Set(['cash', 'savings', 'bank', 'liquid', 'fd', 'emergency', 'deposit']);
  let sumLiquid = 0;
  let foundLiquidSource = false;

  for (const acc of nwAccountsRes.rows) {
    if (acc.bucket === 'asset' && liquidCategories.has((acc.category || '').toLowerCase())) {
      sumLiquid += Number(acc.balance_inr || 0);
      foundLiquidSource = true;
    }
  }
  for (const inv of invRes.rows) {
    if (inv.kind === 'cash' || inv.kind === 'fd' || inv.kind === 'rd') {
      sumLiquid += Number(inv.current_value || 0);
      foundLiquidSource = true;
    }
  }
  if (foundLiquidSource) {
    liquidAssetsInr = Math.round(sumLiquid * 100) / 100;
  } else if (nwSnapshotsRes.rows[0]) {
    liquidAssetsInr = Math.round(Number(nwSnapshotsRes.rows[0].total_assets || 0) * 100) / 100;
  }

  const oldDeductionsSum = oldExit.deposit.deductions.reduce((sum, d) => sum + Number(d.amountInr || 0), 0);
  const budgetCashFlow = computeRelocationBudgetAndCashFlow({
    costs: costsRes.rows.map((c) => ({
      id: c.id,
      category: c.category,
      item: c.item,
      estimate: Number(c.estimate || 0),
      actual: Number(c.actual || 0),
      paid_on: c.paid_on ? c.paid_on.slice(0, 10) : null,
      who_pays: c.who_pays,
      reimbursable: c.reimbursable,
      claim_status: c.claim_status,
      claim_deadline: c.claim_deadline ? c.claim_deadline.slice(0, 10) : null,
      reimbursed_on: c.reimbursed_on ? c.reimbursed_on.slice(0, 10) : null,
      receipt_ref: c.receipt_ref,
      notes: c.notes,
    })),
    budgetTotal: Number(plan.budget_total || 0),
    contingencyPct: Number(plan.contingency_pct || 10),
    moveOutDate: plan.move_out_date ? plan.move_out_date.slice(0, 10) : null,
    moveInDate: plan.move_in_date ? plan.move_in_date.slice(0, 10) : null,
    joiningDate: plan.joining_date ? plan.joining_date.slice(0, 10) : null,
    oldDepositExpectedRefund:
      oldExit.deposit.status === 'received' ? 0 : Math.max(0, (oldExit.deposit.amountInr || 0) - oldDeductionsSum),
    oldDepositExpectedDate: oldExit.deposit.expectedRefundDate || null,
    oldDepositReceived: oldExit.deposit.status === 'received',
    newHomeDeposit: newAgreement.depositAmountInr || 0,
    newHomeMonthlyRent: newAgreement.monthlyRentInr || 0,
    liquidAssetsInr,
    todayIso,
  });

  // 4. Linkable records picker (for record_links in Task Detail Drawer)
  const linkableRecords = {
    vault: vaultDocsRes.rows.slice(0, 25).map((r) => ({ id: r.id, label: r.title, sub: r.doc_category })),
    contacts: contactsRes.rows.slice(0, 25).map((r) => ({ id: r.id, label: r.name, sub: r.relationship || 'Contact' })),
    'assets-items': assetsRes.rows.slice(0, 25).map((r) => ({ id: r.id, label: r.name, sub: r.status })),
    insurance: insRes.rows.slice(0, 25).map((r) => ({ id: r.id, label: `${r.insurer} (${r.policy_type})`, sub: r.policy_type })),
    vehicles: vehiclesRes.rows.slice(0, 20).map((r) => ({ id: r.id, label: r.name, sub: r.vehicle_type })),
    bills: subsRes.rows.slice(0, 25).map((r) => ({ id: r.id, label: r.name, sub: `₹${r.amount}` })),
    travel: tripsRes.rows.slice(0, 20).map((r) => ({ id: r.id, label: r.trip_name, sub: r.destination })),
    loans: loansRes.rows.slice(0, 20).map((r) => ({ id: r.id, label: `${r.counterparty} (${r.loan_type})`, sub: `EMI ₹${r.emi_amount}` })),
    subscriptions: subsRes.rows.slice(0, 25).map((r) => ({ id: r.id, label: r.name, sub: r.category })),
  };

  return {
    plan: {
      id: plan.id,
      title: plan.title,
      origin_city: plan.origin_city,
      origin_state: plan.origin_state,
      dest_city: plan.dest_city,
      dest_state: plan.dest_state,
      last_working_day: plan.last_working_day ? plan.last_working_day.slice(0, 10) : null,
      move_out_date: plan.move_out_date ? plan.move_out_date.slice(0, 10) : null,
      move_in_date: plan.move_in_date ? plan.move_in_date.slice(0, 10) : null,
      joining_date: plan.joining_date ? plan.joining_date.slice(0, 10) : null,
    },
    toggles,
    vaultChecklist,
    pantryUseUpItems,
    vehiclePlan: {
      interStateMove: vehiclePlan.interStateMove,
      rtoRuleNote: vehiclePlan.rtoRuleNote,
      rtoSource: vehiclePlan.rtoSource,
      rtoLastVerified: vehiclePlan.rtoLastVerified,
      rtoVerifyFlag: vehiclePlan.rtoVerifyFlag,
      vehicleCount: vehiclesRes.rows.length,
    },
    moduleCounts: {
      assets: assetsRes.rows.length,
      wardrobe: wardrobeRes.rows.length,
      kitchen: kitchenRes.rows.length,
      lpg: lpgRes.rows.length,
      bills: subsRes.rows.length,
      loans: loansRes.rows.length,
      insurance: insRes.rows.length,
      cards: cardsRes.rows.length,
      investments: invRes.rows.length,
      vehicles: vehiclesRes.rows.length,
      doctors: doctorsRes.rows.length,
      trips: tripsRes.rows.length,
      contacts: contactsRes.rows.length,
      certifications: certsRes.rows.length,
    },
    actions,
    budgetCashFlow,
    linkableRecords,
  };
}

export async function GET(request: NextRequest) {
  await ensureDatabaseMigrated();
  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: false,
    routeKey: 'relocation-integrations-get',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  const planId = new URL(request.url).searchParams.get('planId');
  if (!planId || !/^[0-9a-f-]{36}$/i.test(planId)) {
    return NextResponse.json(buildApiError('VALIDATION_ERROR', 'Valid planId UUID is required.'), {
      status: 400,
      headers: NO_STORE,
    });
  }

  const snapshot = await computeIntegrationSnapshot(planId);
  if (!snapshot) {
    return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation plan not found.'), {
      status: 404,
      headers: NO_STORE,
    });
  }

  return NextResponse.json({ ok: true, ...snapshot }, { status: 200, headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  await ensureDatabaseMigrated();
  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-integrations-post',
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

  const parsed = PostBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'Invalid automation request.', formatZodIssues(parsed.error.issues)),
      { status: 400, headers: NO_STORE },
    );
  }

  const body = parsed.data;

  if (body.action === 'update_toggles') {
    const existing = await executeSql<{ automation_toggles: unknown }>(
      `select automation_toggles from relocation_plans where id = $1::uuid and archived_at is null limit 1`,
      [body.planId],
    );
    if (!existing.rows[0]) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation plan not found.'), {
        status: 404,
        headers: NO_STORE,
      });
    }
    const merged = normalizeAutomationToggles({
      ...normalizeAutomationToggles(existing.rows[0].automation_toggles),
      ...body.toggles,
    });
    await executeSql(
      `update relocation_plans set automation_toggles = $2::jsonb, updated_at = now() where id = $1::uuid`,
      [body.planId, JSON.stringify(merged)],
    );
    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.automations.toggles',
      target: body.planId,
      meta: { toggles: merged },
      ip: guard.ip,
    });
    return NextResponse.json({ ok: true, toggles: merged }, { status: 200, headers: NO_STORE });
  }

  // Apply selected previewed actions (respecting toggles AND never overwriting existing records!)
  const snapshot = await computeIntegrationSnapshot(body.planId);
  if (!snapshot) {
    return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation plan not found.'), {
      status: 404,
      headers: NO_STORE,
    });
  }

  const actionMap = new Map(snapshot.actions.map((a) => [a.actionKey, a]));
  const applied: Array<{ actionKey: string; recordId?: string; title: string }> = [];
  const skipped: Array<{ actionKey: string; reason: string }> = [];

  for (const key of Array.from(new Set(body.actionKeys))) {
    const act = actionMap.get(key);
    if (!act) {
      skipped.push({ actionKey: key, reason: 'Action not found in current preview' });
      continue;
    }
    if (!snapshot.toggles[act.group as RelocationAutomationKey]) {
      skipped.push({ actionKey: key, reason: `Automation group "${act.group}" is toggled OFF` });
      continue;
    }
    if (act.alreadyExists || act.operation === 'skip_existing') {
      skipped.push({ actionKey: key, reason: act.skipReason || 'Already exists — never overwrites' });
      continue;
    }

    if (key.startsWith('asset-transit:') || key.startsWith('asset-dispose:')) {
      const assetId = String(act.payload.assetId);
      const nextStatus = String(act.payload.nextStatus);
      await executeSql(
        `update asset_items set status = $2, updated_at = now() where id = $1::uuid and archived_at is null`,
        [assetId, nextStatus],
      );
      applied.push({ actionKey: key, recordId: assetId, title: act.title });
    } else if (key.startsWith('asset-deliver:')) {
      const assetId = String(act.payload.assetId);
      const nextLocation = String(act.payload.nextLocation);
      await executeSql(
        `update asset_items set status = 'active', current_location = $2, updated_at = now() where id = $1::uuid and archived_at is null`,
        [assetId, nextLocation],
      );
      applied.push({ actionKey: key, recordId: assetId, title: act.title });
    } else if (key.startsWith('asset-maint-reanchor:')) {
      const maintId = String(act.payload.maintenanceId);
      const nextDueDate = String(act.payload.nextDueDate);
      await executeSql(
        `update asset_maintenance_tasks
         set next_due_date = $2::date,
             meta = coalesce(meta, '{}'::jsonb) || $3::jsonb,
             updated_at = now()
         where id = $1::uuid and archived_at is null`,
        [maintId, nextDueDate, JSON.stringify({ reanchoredForPlanId: body.planId })],
      );
      applied.push({ actionKey: key, recordId: maintId, title: act.title });
    } else if (
      key.startsWith('asset-warranty-amc:') ||
      key.startsWith('tax-hra-proof:') ||
      key.startsWith('vehicle-rto-noc:') ||
      key.startsWith('vehicle-ins-fastag-puc:')
    ) {
      const dueDate = act.payload.dueDate ? String(act.payload.dueDate) : null;
      const phase = Number(act.payload.phase ?? 7);
      const why = String(act.payload.why ?? act.detail);
      const ins = await executeSql<{ id: string }>(
        `insert into relocation_tasks
          (plan_id, phase, sort_order, title, why, owner, due_date, risk_level, linked_module, source, status, meta, tags)
         values ($1::uuid, $2, 600, $3, $4, 'me', $5::date, 'medium', $6, $7, 'todo', $8::jsonb, $9::text[])
         returning id::text`,
        [
          body.planId,
          phase,
          act.title,
          why,
          dueDate,
          act.targetModule,
          String(act.payload.source ?? 'Relocation Automation'),
          JSON.stringify({ autoSourceKey: key, ...act.payload }),
          ['relocation', 'automation', act.targetModule],
        ],
      );
      applied.push({ actionKey: key, recordId: ins.rows[0]?.id, title: act.title });
    } else if (key.startsWith('shopping-essential:')) {
      const ins = await executeSql<{ id: string }>(
        `insert into shopping_items (name, category, quantity, unit, estimated_price, status, source_module, meta)
         values ($1, $2, $3, 'pcs', $4::numeric, 'pending', 'relocation-move', $5::jsonb)
         returning id::text`,
        [
          String(act.payload.name),
          String(act.payload.category),
          Number(act.payload.quantity ?? 1),
          String(act.payload.estimatedPrice ?? 0),
          JSON.stringify({ relocationPlanId: body.planId, autoSourceKey: key }),
        ],
      );
      applied.push({ actionKey: key, recordId: ins.rows[0]?.id, title: act.title });
    } else if (key.startsWith('bills-rent-schedule:')) {
      const ins = await executeSql<{ id: string }>(
        `insert into subscriptions (name, provider, category, amount, currency, billing_cycle, next_due_date, auto_pay, status, meta, tags)
         values ($1, $2, 'housing', $3::numeric, 'INR', 'monthly', $4::date, false, 'active', $5::jsonb, $6::text[])
         returning id::text`,
        [
          String(act.payload.name),
          String(act.payload.provider),
          String(act.payload.amount),
          String(act.payload.nextDueDate),
          JSON.stringify({ relocationRentPlanId: body.planId }),
          ['relocation', 'rent'],
        ],
      );
      applied.push({ actionKey: key, recordId: ins.rows[0]?.id, title: act.title });
    } else if (key.startsWith('split-shared-cost:')) {
      const ins = await executeSql<{ id: string }>(
        `insert into expense_entries (title, paid_by, amount, expense_date, split_mode, status, tags)
         values ($1, 'Me', $2::numeric, $3::date, 'equal', 'open', $4::text[])
         returning id::text`,
        [
          String(act.payload.title),
          String(act.payload.amount),
          String(act.payload.paidOn),
          ['relocation', `relocation-plan:${body.planId}`, `relocation-cost:${String(act.payload.costId)}`],
        ],
      );
      applied.push({ actionKey: key, recordId: ins.rows[0]?.id, title: act.title });
    } else if (key.startsWith('travel-move-trip:')) {
      const ins = await executeSql<{ id: string }>(
        `insert into travel_trips (trip_name, destination, start_date, end_date, status, notes, meta, tags)
         values ($1, $2, $3::date, $4::date, 'planned', 'Created from Relocation automation', $5::jsonb, $6::text[])
         returning id::text`,
        [
          String(act.payload.title),
          String(act.payload.destination),
          String(act.payload.startDate),
          String(act.payload.endDate),
          JSON.stringify({ relocationTripKind: `move:${body.planId}` }),
          ['relocation', 'move-day'],
        ],
      );
      applied.push({ actionKey: key, recordId: ins.rows[0]?.id, title: act.title });
    } else if (key.startsWith('contact-mover:') || key.startsWith('contact-new-landlord:')) {
      const ins = await executeSql<{ id: string }>(
        `insert into vault_contacts (name, relationship, phone, notes, meta, tags)
         values ($1, $2, $3, $4, $5::jsonb, $6::text[])
         returning id::text`,
        [
          String(act.payload.fullName),
          String(act.payload.relationship),
          act.payload.phone ? String(act.payload.phone) : null,
          `Added via Relocation automation (${String(act.payload.company)})`,
          JSON.stringify({ relocationPlanId: body.planId, company: String(act.payload.company) }),
          ['relocation'],
        ],
      );
      applied.push({ actionKey: key, recordId: ins.rows[0]?.id, title: act.title });
    } else if (key.startsWith('people-farewell:')) {
      const ins = await executeSql<{ id: string }>(
        `insert into occasion_reminders (title, occasion_type, occasion_date, meta, tags)
         values ($1, 'milestone', $2::date, $3::jsonb, $4::text[])
         returning id::text`,
        [
          String(act.payload.personName),
          String(act.payload.occasionDate),
          JSON.stringify({ relocationFarewellPlanId: body.planId, notes: 'Farewell gathering & new address notify list' }),
          ['relocation', 'farewell'],
        ],
      );
      applied.push({ actionKey: key, recordId: ins.rows[0]?.id, title: act.title });
    }
  }

  await writeDatabaseAuditLog({
    actor: guard.session.role,
    action: 'level2.relocation.automations.apply',
    target: body.planId,
    meta: { appliedCount: applied.length, skippedCount: skipped.length, appliedKeys: applied.map((a) => a.actionKey) },
    ip: guard.ip,
  });

  const refreshed = await computeIntegrationSnapshot(body.planId);
  return NextResponse.json(
    { ok: true, applied, skipped, snapshot: refreshed },
    { status: 200, headers: NO_STORE },
  );
}
