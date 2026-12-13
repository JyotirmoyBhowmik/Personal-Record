import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BUDGET_CATEGORIES,
  buildBudgetCsv,
  computeRelocationBudgetAndCashFlow,
  escapeCsvCell,
  normalizeBudgetCategory,
} from '../src/lib/relocation-budget-engine';
import {
  buildVehicleRelocationPreviews,
  evaluateVaultDocumentChecklist,
} from '../src/lib/relocation-integrations-engine';
import { parseQuickCaptureInput } from '../src/lib/quick-capture';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { clearAllCachedSessions, hashPassword } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME } from '../src/lib/auth-token';
import { getRegisteredReminderSources } from '../src/core/engines';
import { aggregateReminders, ensureBuiltinReminderSourcesRegistered } from '../src/lib/reminder-sources';
import { buildNeedsAttentionV2 } from '../src/lib/needs-attention-v2';
import { buildDashboardWidgetsSummary } from '../src/lib/dashboard-widgets';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as sensitivePost } from '../app/api/auth/sensitive/route';
import { PATCH as relocationPatch, POST as relocationPost } from '../app/api/relocation/route';
import { POST as linksPost, GET as linksGet } from '../app/api/links/route';
import { POST as tagsPost } from '../app/api/tags/route';
import { POST as quickCapturePost } from '../app/api/relocation/quick-capture/route';
import {
  GET as integrationsGet,
  POST as integrationsPost,
} from '../app/api/relocation/integrations/route';
import { POST as binderPost } from '../app/api/relocation/binder/route';

const BASE = 'https://personal.jyotirmoyb.com';

// =============================================================================
// 1. PURE ENGINES: BUDGET/CASH-FLOW, CSV ESCAPING, QUICK CAPTURE, VAULT, VEHICLES
// =============================================================================

describe('Relocation Wiring — Pure Engines', () => {
  it('computes 9-category budget, contingency %, monthly cash flow, liquidity shortfall, and formula-safe CSV', () => {
    expect(BUDGET_CATEGORIES).toHaveLength(9);
    expect(normalizeBudgetCategory('Brokerage & Deposit')).toBe('deposits_brokerage');
    expect(normalizeBudgetCategory('Movers & Packers')).toBe('movers');
    expect(normalizeBudgetCategory('Documentation & RTO')).toBe('fees');

    const summary = computeRelocationBudgetAndCashFlow({
      budgetTotal: 150_000,
      contingencyPct: 10,
      moveOutDate: '2026-07-20',
      moveInDate: '2026-07-25',
      joiningDate: '2026-08-01',
      oldDepositExpectedRefund: 40_000,
      oldDepositExpectedDate: '2026-09-15', // after first salary cutoff (2026-08-31)
      liquidAssetsInr: 100_000,
      todayIso: '2026-07-10',
      costs: [
        {
          id: 'c1',
          category: 'deposits_brokerage',
          item: 'New Home Deposit',
          estimate: 120_000,
          actual: 120_000,
          paid_on: '2026-07-22',
          who_pays: 'self',
          reimbursable: false,
          claim_status: 'not_applicable',
          claim_deadline: null,
          reimbursed_on: null,
        },
        {
          id: 'c2',
          category: 'movers',
          item: '=CMD|Movers Invoice',
          estimate: 35_000,
          actual: 35_000,
          paid_on: '2026-07-20',
          who_pays: 'self',
          reimbursable: true,
          claim_status: 'submitted',
          claim_deadline: '2026-07-05', // overdue!
          reimbursed_on: null,
        },
      ],
    });

    expect(summary.totalEstimate).toBe(155_000);
    expect(summary.contingencyEstimate).toBe(15_500);
    expect(summary.projectedTotalWithContingency).toBe(170_500);
    expect(summary.totalActual).toBe(155_000);
    expect(summary.overdueClaimsCount).toBe(1);
    expect(summary.overdueClaimsAmount).toBe(35_000);
    // Out before first salary (2026-08-31): 120,000 + 35,000 = 155,000; reimb arrives 2026-07-20 (+15d after 07-05) = 35,000 -> net 120,000 > 100,000 liquid
    expect(summary.moneyNeededBeforeFirstSalary).toBe(120_000);
    expect(summary.exceedsLiquidAssets).toBe(true);
    expect(summary.liquidityShortfallInr).toBe(20_000);
    expect(summary.monthlyTimeline.length).toBeGreaterThanOrEqual(2);

    // Formula-injection neutralization in CSV
    expect(escapeCsvCell('=1+1')).toBe("'=1+1");
    expect(escapeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell('-2+3')).toBe("'-2+3");
    expect(escapeCsvCell('@evil')).toBe("'@evil");

    const csv = buildBudgetCsv('Pune to Bengaluru', [
      {
        id: 'c2',
        category: 'movers',
        item: '=CMD|Movers Invoice',
        estimate: 35_000,
        actual: 35_000,
        paid_on: '2026-07-20',
        who_pays: 'self',
        reimbursable: true,
        claim_status: 'submitted',
        claim_deadline: '2026-07-05',
        reimbursed_on: null,
      },
    ], summary);
    expect(csv).toContain("'=CMD|Movers Invoice");
    expect(csv).toContain('Money Needed Before First Salary');
  });

  it('parses all 4 Relocation Quick Capture rules deterministically', () => {
    const now = new Date('2026-01-10T00:00:00Z');
    const lwd = parseQuickCaptureInput('last day 31 Jan', now);
    expect(lwd.target).toBe('relocation');
    expect(lwd.relocationAction).toBe('set_anchor_lwd');
    expect(lwd.date).toBe('2026-01-31');

    const dep = parseQuickCaptureInput('deposit 60000', now);
    expect(dep.target).toBe('relocation');
    expect(dep.relocationAction).toBe('add_deposit_cost');
    expect(dep.amount).toBe(60_000);

    const mover = parseQuickCaptureInput('mover quote 28000 Acme', now);
    expect(mover.target).toBe('relocation');
    expect(mover.relocationAction).toBe('add_mover_quote');
    expect(mover.amount).toBe(28_000);
    expect(mover.relocationVendor).toBe('Acme');

    const join = parseQuickCaptureInput('joining 2 Mar', now);
    expect(join.target).toBe('relocation');
    expect(join.relocationAction).toBe('set_anchor_joining');
    expect(join.date).toBe('2026-03-02');
  });

  it('flags missing address proof in Vault checklist and builds inter-state RTO vehicle tasks', () => {
    const missingAudit = evaluateVaultDocumentChecklist(
      [{ id: 'd1', title: 'PAN Card', docCategory: 'identity', expiryDate: null, status: 'active' }],
      '2026-07-10',
    );
    expect(missingAudit.hasValidAddressProof).toBe(false);
    expect(missingAudit.addressProofWarning).toContain('No valid address proof');

    const okAudit = evaluateVaultDocumentChecklist(
      [
        {
          id: 'd2',
          title: 'Registered Rent Agreement Bengaluru',
          docCategory: 'housing',
          expiryDate: '2027-07-01',
          status: 'active',
        },
      ],
      '2026-07-10',
    );
    expect(okAudit.hasValidAddressProof).toBe(true);
    expect(okAudit.addressProofWarning).toBeNull();

    const veh = buildVehicleRelocationPreviews({
      originState: 'Maharashtra',
      destState: 'Karnataka',
      moveInDate: '2026-08-01',
      vehicles: [{ id: 'v1', name: 'Honda City', vehicleType: 'car' }],
      existingAutoKeys: new Set(),
    });
    expect(veh.interStateMove).toBe(true);
    expect(veh.rtoSource.length).toBeGreaterThan(3);
    expect(veh.actions.some((a) => a.actionKey === 'vehicle-rto-noc:v1')).toBe(true);
    expect(veh.actions.some((a) => a.actionKey === 'vehicle-ins-fastag-puc:v1')).toBe(true);
  });
});

// =============================================================================
// 2. MIGRATION 0055 IDEMPOTENCY & CLEAN ROLLBACK
// =============================================================================

describe('Migration 0055_relocation_platform_wiring.sql — Idempotency & Rollback', () => {
  it('applies twice idempotently on PGlite, allows in_transit/sold/donated on asset_items, and rolls back cleanly', async () => {
    const pg = new PGlite();
    // Bootstrap exact predecessor schema needed for 0055 (asset_items + relocation_plans from 0049)
    await pg.exec(`
      create table if not exists asset_items (
        id uuid primary key default gen_random_uuid(),
        name text not null,
        category text not null default 'General',
        status text not null default 'active' check (status in ('active', 'lent', 'borrowed', 'repair', 'lost', 'retired'))
      );
    `);
    const m0049 = await fs.readFile(path.join(process.cwd(), 'db/migrations/0049_relocation_life_events.sql'), 'utf8');
    const m0055 = await fs.readFile(path.join(process.cwd(), 'db/migrations/0055_relocation_platform_wiring.sql'), 'utf8');

    await pg.exec(m0049);
    await pg.exec(m0055);
    // Run 0055 a second time for full idempotency
    await pg.exec(m0055);

    // Insert asset with new statuses 'in_transit', 'sold', 'donated'
    const aRes = await pg.query<{ id: string; status: string }>(
      `insert into asset_items (name, category, status) values
        ('Test Desk', 'Furniture', 'in_transit'),
        ('Old Chair', 'Furniture', 'sold'),
        ('Spare Lamp', 'Home', 'donated')
       returning id::text, status`,
    );
    expect(aRes.rows.map((r) => r.status)).toEqual(['in_transit', 'sold', 'donated']);

    // Insert plan and verify default contingency_pct = 10 & automation_toggles jsonb
    const pRes = await pg.query<{ contingency_pct: string; automation_toggles: Record<string, unknown> }>(
      `insert into relocation_plans (title, origin_city, origin_state, dest_city, dest_state)
       values ('Migration 0055 Test', 'Pune', 'Maharashtra', 'Bengaluru', 'Karnataka')
       returning contingency_pct::text, automation_toggles`,
    );
    expect(Number(pRes.rows[0].contingency_pct)).toBe(10);
    expect(pRes.rows[0].automation_toggles).toBeTruthy();

    // Verify rollback block cleanly restores prior state
    await pg.exec(`
      update asset_items set status = 'active' where status in ('in_transit', 'sold', 'donated');
      alter table asset_items drop constraint if exists asset_items_status_check;
      alter table asset_items add constraint asset_items_status_check
        check (status in ('active', 'lent', 'borrowed', 'repair', 'lost', 'retired'));
      alter table relocation_plans drop column if exists automation_toggles;
      alter table relocation_plans drop column if exists contingency_pct;
    `);
    const cols = await pg.query<{ column_name: string }>(
      `select column_name from information_schema.columns
       where table_name = 'relocation_plans' and column_name in ('contingency_pct', 'automation_toggles')`,
    );
    expect(cols.rows).toHaveLength(0);
    await pg.close();
  }, 30_000);
});

// =============================================================================
// 3. END-TO-END PLATFORM WIRING TEST SUITE (DB + APIS + ENCRYPTED BINDER)
// =============================================================================

describe('Relocation Platform Wiring — Full End-to-End Flow', () => {
  const origEnv = {
    SITE_PASSWORD_HASH: process.env.SITE_PASSWORD_HASH,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
    SESSION_SECRET: process.env.SESSION_SECRET,
    CONFIG_ENCRYPTION_KEY: process.env.CONFIG_ENCRYPTION_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    LOGIN_FIXED_DELAY_MS: process.env.LOGIN_FIXED_DELAY_MS,
  };

  const sitePass = 'WiringSitePass!2026';
  const adminPass = 'WiringAdminPass!2026';
  const level2Code = '9088-Wiring-L2';

  let cookieHeader = '';
  let csrfToken = '';

  function mutatingHeaders(includeCsrf = true): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      origin: BASE,
      cookie: cookieHeader,
      ...(includeCsrf ? { 'x-csrf-token': csrfToken } : {}),
    };
  }

  async function loginAndUnlock(unlockLevel2 = true) {
    clearAllCachedSessions();
    await executeSql('delete from ip_failures');
    await executeSql('delete from ip_blocks');
    const ip = `198.51.100.${crypto.randomInt(10, 240)}`;
    const loginRes = await loginPost(
      new NextRequest(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          origin: BASE,
          'x-vercel-forwarded-for': ip,
        },
        body: JSON.stringify({ password: sitePass }),
      }),
    );
    expect(loginRes.status).toBe(200);
    const rawCookie = loginRes.headers.get('set-cookie') || '';
    const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(rawCookie);
    expect(match).toBeTruthy();
    const token = match![1];
    const loginJson = (await loginRes.json()) as { csrfToken?: string };
    csrfToken = loginJson.csrfToken || '';
    cookieHeader = `${SESSION_COOKIE_NAME}=${token}`;

    if (unlockLevel2) {
      const unlockRes = await sensitivePost(
        new NextRequest(`${BASE}/api/auth/sensitive`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            origin: BASE,
            cookie: cookieHeader,
            'x-csrf-token': csrfToken,
            'x-vercel-forwarded-for': ip,
          },
          body: JSON.stringify({ code: level2Code }),
        }),
      );
      expect(unlockRes.status).toBe(200);
      const setCookie = unlockRes.headers.get('set-cookie') || '';
      const updatedSession = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie)?.[1];
      if (updatedSession) {
        cookieHeader = `${SESSION_COOKIE_NAME}=${updatedSession}`;
      }
    }
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.CONFIG_ENCRYPTION_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
    process.env.LOGIN_FIXED_DELAY_MS = '0';
    process.env.SITE_PASSWORD_HASH = await hashPassword(sitePass);
    process.env.ADMIN_PASSWORD_HASH = await hashPassword(adminPass);

    await ensureDatabaseMigrated();
    const l2Hash = await hashPassword(level2Code);
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('security.sensitive_unlock_hash', $1, false, 'test', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [l2Hash],
    );
  }, 45_000);

  afterAll(() => {
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('enforces auth (401), Level 2 lock (403), and CSRF (403) on new wiring endpoints', async () => {
    // 1. Unauthenticated -> 401
    const unauth = await integrationsGet(
      new NextRequest(`${BASE}/api/relocation/integrations?planId=${crypto.randomUUID()}`),
    );
    expect(unauth.status).toBe(401);

    // 2. Authenticated Level 1 ONLY (Level 2 locked) -> 403
    await loginAndUnlock(false);
    const lockedRes = await binderPost(
      new NextRequest(`${BASE}/api/relocation/binder`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({ planId: crypto.randomUUID(), format: 'print_snapshot' }),
      }),
    );
    expect(lockedRes.status).toBe(403);

    // 3. Level 2 unlocked but missing CSRF -> 403
    await loginAndUnlock(true);
    const noCsrf = await quickCapturePost(
      new NextRequest(`${BASE}/api/relocation/quick-capture`, {
        method: 'POST',
        headers: mutatingHeaders(false),
        body: JSON.stringify({
          mode: 'preview',
          rawInput: 'deposit 60000',
          relocationAction: 'add_deposit_cost',
          title: 'Housing Security Deposit',
          amount: 60_000,
        }),
      }),
    );
    expect(noCsrf.status).toBe(403);
  });

  it('executes full E2E flow: plan -> tasks -> Vault link -> reminders -> Needs Attention -> dashboard -> Quick Capture -> Assets & Shopping automations -> Budget liquidity -> Encrypted ZIP binder & audit log', async () => {
    await loginAndUnlock(true);

    // 1. Create plan -> tasks generate
    const today = new Date();
    const isoOffset = (days: number) => {
      const d = new Date(today.getTime() + days * 86_400_000);
      return d.toISOString().slice(0, 10);
    };

    const genRes = await relocationPost(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          action: 'generate_plan',
          title: 'E2E Wiring Move: Pune to Bengaluru',
          status: 'in_progress',
          origin_city: 'Pune',
          origin_state: 'Maharashtra',
          dest_city: 'Bengaluru',
          dest_state: 'Karnataka',
          budget_total: 100_000,
          scenario: {
            moveType: 'new_employer',
            entityChange: true,
            householdSize: 'solo',
            housingCurrent: 'rented',
            housingDest: 'rented',
            hasVehicle: true,
            hasPets: false,
            hasSchoolChildren: false,
            noticePeriodDays: 30,
            employerRelocationSupport: true,
          },
          anchors: {
            decision_on: isoOffset(-10),
            notice_given_on: isoOffset(-5),
            last_working_day: isoOffset(15),
            relieving_date: isoOffset(15),
            move_out_date: isoOffset(18),
            move_in_date: isoOffset(22), // 4-day housing gap!
            joining_date: isoOffset(25),
          },
          notes: 'E2E wiring verification plan',
        }),
      }),
    );
    expect(genRes.status).toBe(201);
    const genJson = (await genRes.json()) as {
      ok: boolean;
      plan: { id: string; title: string };
      tasks: Array<{ id: string; title: string }>;
    };
    const planId = genJson.plan.id;
    expect(genJson.tasks.length).toBeGreaterThan(5);
    const firstTaskId = genJson.tasks[0].id;

    // Block one task so Needs Attention catches it
    const blockRes = await relocationPatch(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'PATCH',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          entity: 'task',
          id: firstTaskId,
          status: 'blocked',
          blocked_reason: 'Waiting on landlord NOC letter',
          due_date: isoOffset(2),
        }),
      }),
    );
    expect(blockRes.status).toBe(200);

    // 2. Seed a Vault document, link it via record_links (/api/links) + tag it (/api/tags)
    const docInsert = await executeSql<{ id: string }>(
      `insert into vault_documents (title, doc_category, expiry_date, status, encrypted_payload, iv, salt)
       values ('Registered Rent Agreement E2E', 'property', $1::date, 'active', 'enc', 'iv', 'salt')
       returning id::text`,
      [isoOffset(365)],
    );
    const vaultDocId = docInsert.rows[0].id;

    const linkRes = await linksPost(
      new NextRequest(`${BASE}/api/links`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          fromModule: 'relocation',
          fromId: firstTaskId,
          toModule: 'vault',
          toId: vaultDocId,
          kind: 'relocation_task',
          note: 'Registered Rent Agreement E2E',
        }),
      }),
    );
    expect(linkRes.status).toBe(201);

    const linksListRes = await linksGet(
      new NextRequest(`${BASE}/api/links?module=relocation&recordId=${firstTaskId}`, {
        headers: { cookie: cookieHeader },
      }),
    );
    const linksListJson = (await linksListRes.json()) as { links: Array<{ toId: string }> };
    expect(linksListJson.links.some((l) => l.toId === vaultDocId)).toBe(true);

    const tagRes = await tagsPost(
      new NextRequest(`${BASE}/api/tags`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          action: 'assign',
          name: 'relocation-e2e',
          moduleId: 'relocation',
          recordId: firstTaskId,
          recordTitle: genJson.tasks[0].title,
        }),
      }),
    );
    expect(tagRes.status).toBe(201);

    // 3. Seed overdue reimbursement claim, missed F&F statutory clock, liquid assets (lower than cash needed), and Asset + Move item
    await executeSql(
      `insert into relocation_costs (plan_id, category, item, estimate, actual, paid_on, who_pays, reimbursable, claim_status, claim_deadline)
       values ($1::uuid, 'movers', 'Packers Invoice Overdue', 95000, 95000, $2::date, 'self', true, 'submitted', $3::date)`,
      [planId, isoOffset(5), isoOffset(-3)],
    );
    await executeSql(
      `insert into relocation_exit_plans (plan_id, last_working_day, clock_a_start_mode)
       values ($1::uuid, $2::date, 'last_working_day')`,
      [planId, isoOffset(-45)],
    );
    await executeSql(
      `insert into net_worth_manual_accounts (account_name, bucket, category, balance_inr)
       values ('E2E Savings Liquid', 'asset', 'savings', 40000)`,
    );
    const assetIns = await executeSql<{ id: string }>(
      `insert into asset_items (name, category, status, current_location)
       values ('E2E Studio Monitor', 'Electronics', 'active', 'Pune Study')
       returning id::text`,
    );
    const assetId = assetIns.rows[0].id;
    await executeSql(
      `insert into relocation_move_items (plan_id, source_module, source_record_id, name, category, room, decision, volume)
       values ($1::uuid, 'assets', $2, 'E2E Studio Monitor', 'Electronics', 'Study', 'move', 2)`,
      [planId, assetId],
    );

    // 4. Verify ReminderSource "relocation" registered, populated unlocked, and redacted locked
    ensureBuiltinReminderSourcesRegistered();
    const registered = getRegisteredReminderSources();
    expect(registered.some((s) => s.id === 'relocation')).toBe(true);

    const remUnlocked = await aggregateReminders({
      from: isoOffset(-10),
      to: isoOffset(40),
      pageSize: 200,
      level2Unlocked: true,
    });
    expect(remUnlocked.items.some((r) => r.sourceModule === 'relocation')).toBe(true);
    expect(remUnlocked.items.some((r) => r.title.includes('Packers Invoice Overdue'))).toBe(true);

    const remLocked = await aggregateReminders({
      from: isoOffset(-10),
      to: isoOffset(40),
      pageSize: 200,
      level2Unlocked: false,
    });
    const relocLockedItems = remLocked.items.filter((r) => r.sourceId === 'relocation');
    expect(relocLockedItems.length).toBeGreaterThan(0);
    expect(relocLockedItems.every((r) => r.locked && r.title === 'Relocation reminder (Level 2 locked)')).toBe(true);

    // 5. Verify Needs Attention v2 surfaces blocked task, overdue claim, missed F&F clock, and housing timeline gap
    const naUnlocked = await buildNeedsAttentionV2({ level2Unlocked: true });
    const allNaItems = [
      ...naUnlocked.groups.critical,
      ...naUnlocked.groups.soon,
      ...naUnlocked.groups.attention,
    ];
    expect(allNaItems.some((i) => i.id === `reloc:blocked:${firstTaskId}`)).toBe(true);
    expect(allNaItems.some((i) => i.title.includes('Overdue claim: Packers Invoice Overdue') || i.title.includes('Packers Invoice Overdue'))).toBe(true);
    expect(allNaItems.some((i) => i.id.startsWith('reloc:fnf-clock-a:') || i.id.startsWith('reloc:fnf-clock-b:'))).toBe(true);
    expect(allNaItems.some((i) => i.id === `reloc:housing-gap:${planId}`)).toBe(true);

    const naLocked = await buildNeedsAttentionV2({ level2Unlocked: false });
    const allNaLocked = [
      ...naLocked.groups.critical,
      ...naLocked.groups.soon,
      ...naLocked.groups.attention,
    ].filter((i) => i.category === 'relocation');
    expect(allNaLocked.length).toBeGreaterThan(0);
    expect(allNaLocked.every((i) => i.title.includes('locked'))).toBe(true);

    // 6. Verify Dashboard widget "relocation_countdown"
    const dashUnlocked = await buildDashboardWidgetsSummary({ level2Unlocked: true });
    expect(dashUnlocked.relocationCountdown.locked).toBe(false);
    expect(dashUnlocked.relocationCountdown.hasActivePlan).toBe(true);
    expect(dashUnlocked.relocationCountdown.planId).toBe(planId);
    expect(dashUnlocked.relocationCountdown.nextTasks.length).toBeGreaterThan(0);
    expect(dashUnlocked.relocationCountdown.totalActual).toBeGreaterThanOrEqual(95_000);

    const dashLocked = await buildDashboardWidgetsSummary({ level2Unlocked: false });
    expect(dashLocked.relocationCountdown.locked).toBe(true);
    expect(dashLocked.relocationCountdown.nextTasks).toHaveLength(0);

    // 7. Quick Capture preview -> commit ("deposit 60000" and "mover quote 28000 Acme")
    const qcPrev = await quickCapturePost(
      new NextRequest(`${BASE}/api/relocation/quick-capture`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          mode: 'preview',
          planId,
          rawInput: 'deposit 60000',
          relocationAction: 'add_deposit_cost',
          title: 'Housing Security Deposit',
          amount: 60_000,
        }),
      }),
    );
    expect(qcPrev.status).toBe(200);
    const qcPrevJson = (await qcPrev.json()) as { preview: { summary: string } };
    expect(qcPrevJson.preview.summary).toContain('60,000');

    const qcCommit = await quickCapturePost(
      new NextRequest(`${BASE}/api/relocation/quick-capture`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          mode: 'commit',
          planId,
          rawInput: 'deposit 60000',
          relocationAction: 'add_deposit_cost',
          title: 'Housing Security Deposit',
          amount: 60_000,
        }),
      }),
    );
    expect(qcCommit.status).toBe(201);

    const qcMover = await quickCapturePost(
      new NextRequest(`${BASE}/api/relocation/quick-capture`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          mode: 'commit',
          planId,
          rawInput: 'mover quote 28000 Acme',
          relocationAction: 'add_mover_quote',
          title: 'Mover Quote: Acme',
          amount: 28_000,
          vendor: 'Acme',
        }),
      }),
    );
    expect(qcMover.status).toBe(201);

    // 8. Integrations preview: check Budget liquidity shortfall warning + Assets status change + Shopping hand-off + Toggle safety
    const intGet = await integrationsGet(
      new NextRequest(`${BASE}/api/relocation/integrations?planId=${planId}`, {
        headers: { cookie: cookieHeader },
      }),
    );
    expect(intGet.status).toBe(200);
    const intJson = (await intGet.json()) as {
      ok: boolean;
      actions: Array<{ actionKey: string; alreadyExists: boolean }>;
      budgetCashFlow: { moneyNeededBeforeFirstSalary: number; exceedsLiquidAssets: boolean };
    };
    expect(intJson.budgetCashFlow.exceedsLiquidAssets).toBe(true);
    expect(intJson.budgetCashFlow.moneyNeededBeforeFirstSalary).toBeGreaterThan(40_000);

    const transitActionKey = `asset-transit:${assetId}`;
    const shoppingAction = intJson.actions.find((a) => a.actionKey.startsWith('shopping-essential:'));
    expect(intJson.actions.some((a) => a.actionKey === transitActionKey)).toBe(true);
    expect(shoppingAction).toBeTruthy();

    // Toggle OFF assets_transit_sync and verify action is skipped
    const toggleOff = await integrationsPost(
      new NextRequest(`${BASE}/api/relocation/integrations`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          action: 'update_toggles',
          planId,
          toggles: { assets_transit_sync: false },
        }),
      }),
    );
    expect(toggleOff.status).toBe(200);

    const applyWhileOff = await integrationsPost(
      new NextRequest(`${BASE}/api/relocation/integrations`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          action: 'apply_actions',
          planId,
          actionKeys: [transitActionKey],
        }),
      }),
    );
    const offJson = (await applyWhileOff.json()) as { applied: unknown[]; skipped: Array<{ reason: string }> };
    expect(offJson.applied).toHaveLength(0);
    expect(offJson.skipped[0].reason).toContain('toggled OFF');

    // Toggle back ON and apply both Asset in_transit and Shopping essential
    await integrationsPost(
      new NextRequest(`${BASE}/api/relocation/integrations`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          action: 'update_toggles',
          planId,
          toggles: { assets_transit_sync: true },
        }),
      }),
    );

    const applyRes = await integrationsPost(
      new NextRequest(`${BASE}/api/relocation/integrations`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          action: 'apply_actions',
          planId,
          actionKeys: [transitActionKey, shoppingAction!.actionKey],
        }),
      }),
    );
    expect(applyRes.status).toBe(200);
    const applyJson = (await applyRes.json()) as { applied: Array<{ actionKey: string }> };
    expect(applyJson.applied).toHaveLength(2);

    const assetCheck = await executeSql<{ status: string }>(
      `select status from asset_items where id = $1::uuid`,
      [assetId],
    );
    expect(assetCheck.rows[0].status).toBe('in_transit');

    // Re-apply same shopping action -> must skip existing (never overwrite/duplicate)
    const reapplyRes = await integrationsPost(
      new NextRequest(`${BASE}/api/relocation/integrations`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          action: 'apply_actions',
          planId,
          actionKeys: [shoppingAction!.actionKey],
        }),
      }),
    );
    const reapplyJson = (await reapplyRes.json()) as { applied: unknown[]; skipped: Array<{ actionKey: string }> };
    expect(reapplyJson.applied).toHaveLength(0);
    expect(reapplyJson.skipped).toHaveLength(1);

    // 9. Export Passphrase-Encrypted Relocation Binder ZIP, decrypt it, and verify audit log
    const exportPassphrase = 'Strong-Binder-Pass-2026!';
    const zipRes = await binderPost(
      new NextRequest(`${BASE}/api/relocation/binder`, {
        method: 'POST',
        headers: mutatingHeaders(true),
        body: JSON.stringify({
          planId,
          format: 'encrypted_zip',
          passphrase: exportPassphrase,
        }),
      }),
    );
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get('content-type')).toBe('application/zip');

    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    const zip = await JSZip.loadAsync(zipBuf);
    const encText = await zip.file('relocation-binder.enc.json')!.async('string');
    const envelope = JSON.parse(encText) as {
      cipher: string;
      kdf: string;
      iterations: number;
      salt: string;
      iv: string;
      ciphertext: string;
    };
    expect(envelope.cipher).toBe('AES-256-GCM');
    expect(envelope.iterations).toBe(310_000);

    // Decrypt using PBKDF2-SHA256 + AES-256-GCM
    const key = crypto.pbkdf2Sync(
      exportPassphrase,
      Buffer.from(envelope.salt, 'base64'),
      envelope.iterations,
      32,
      'sha256',
    );
    const combined = Buffer.from(envelope.ciphertext, 'base64');
    const authTag = combined.subarray(combined.length - 16);
    const encryptedData = combined.subarray(0, combined.length - 16);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encryptedData), decipher.final()]).toString('utf8');
    const binderObj = JSON.parse(decrypted) as Record<string, unknown>;

    expect(binderObj.timeline).toBeTruthy();
    expect(binderObj.contacts).toBeTruthy();
    expect(binderObj.checklists).toBeTruthy();
    expect(binderObj.fnfStatement).toBeTruthy();
    expect(binderObj.agreements).toBeTruthy();
    expect(binderObj.addressUpdateStatus).toBeTruthy();
    expect(binderObj.budgetSummary).toBeTruthy();

    // Verify audit log recorded export and NEVER stored passphrase
    const auditRes = await executeSql<{ action: string; target: string; meta: Record<string, unknown> }>(
      `select action, target, meta from audit_log where action = 'level2.relocation.binder.export' and target = $1 order by created_at desc limit 1`,
      [planId],
    );
    expect(auditRes.rows).toHaveLength(1);
    expect(JSON.stringify(auditRes.rows[0].meta)).not.toContain(exportPassphrase);
  }, 45_000);
});
