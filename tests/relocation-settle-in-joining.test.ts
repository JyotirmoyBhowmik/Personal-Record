import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { clearAllCachedSessions, hashPassword } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME } from '../src/lib/auth-token';
import { aggregateReminders } from '../src/lib/reminder-sources';
import { isSensitiveModuleSlug } from '../src/lib/sensitive-modules';
import {
  buildAutoKycTaskPreviews,
  DEFAULT_KYC_ENTITY_REGISTER,
  lookupStateLocalRules,
} from '../src/lib/relocation-settle-in-engine';
import { computeAccessRequestSla } from '../src/lib/relocation-joining-engine';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as sensitivePost } from '../app/api/auth/sensitive/route';
import { POST as relocationPost } from '../app/api/relocation/route';
import {
  DELETE as settleDelete,
  GET as settleGet,
  PATCH as settlePatch,
  POST as settlePost,
} from '../app/api/relocation/settle-in/route';
import {
  DELETE as joiningDelete,
  GET as joiningGet,
  PATCH as joiningPatch,
  POST as joiningPost,
} from '../app/api/relocation/joining/route';

const BASE = 'https://personal.jyotirmoyb.com';

// =============================================================================
// 1. PURE ENGINES — KYC REGISTER, AUTO-TASK PREVIEW, ACCESS SLA & STATE RULES
// =============================================================================

describe('Settle-in & Joining Pure Engines', () => {
  it('seeds a complete ~45-entry India Address & KYC register covering all required categories', () => {
    expect(DEFAULT_KYC_ENTITY_REGISTER.length).toBe(45);
    const categories = new Set(DEFAULT_KYC_ENTITY_REGISTER.map((e) => e.category));
    expect(categories).toContain('identity');
    expect(categories).toContain('banking_cards');
    expect(categories).toContain('insurance');
    expect(categories).toContain('investments_retirement');
    expect(categories).toContain('vehicles_driving');
    expect(categories).toContain('tax_employer');
    expect(categories).toContain('utilities_telecom');
    expect(categories).toContain('digital_delivery');
    expect(categories).toContain('family_community');
    expect(categories).toContain('tell_people');

    const keys = new Set(DEFAULT_KYC_ENTITY_REGISTER.map((e) => e.entityKey));
    expect(keys.size).toBe(45);
    expect(keys.has('aadhaar_uidai')).toBe(true);
    expect(keys.has('pan_nsdl_uti')).toBe(true);
    expect(keys.has('epf_uan_profile')).toBe(true);
    expect(keys.has('vehicle_fastag')).toBe(true);
    expect(keys.has('india_post_redirection')).toBe(true);
  });

  it('builds deduplicated auto-task previews across insurance, cards, vehicles, investments & subscriptions', () => {
    const previews = buildAutoKycTaskPreviews(
      {
        insurancePolicies: [{ id: 'ins-1', insurer: 'HDFC Ergo', policyType: 'health' }],
        creditCards: [{ id: 'cc-1', bankName: 'ICICI', cardName: 'Amazon Pay' }],
        vehicles: [{ id: 'veh-1', name: 'Honda City', vehicleType: 'car' }],
        investmentAccounts: [{ id: 'inv-1', name: 'Nifty 50 Index', institution: 'Zerodha', kind: 'mf' }],
        subscriptions: [{ id: 'sub-1', name: 'Airtel Fiber', provider: 'Airtel', category: 'telecom' }],
      },
      new Set(['kyc-auto:credit_cards:cc-1']),
    );

    expect(previews).toHaveLength(5);
    const cc = previews.find((p) => p.recordId === 'cc-1');
    expect(cc?.alreadyExists).toBe(true);
    const ins = previews.find((p) => p.recordId === 'ins-1');
    expect(ins?.alreadyExists).toBe(false);
    expect(ins?.linkedModule).toBe('insurance');
  });

  it('computes Access Request SLA states and automatic overdue escalation correctly', () => {
    const onTrack = computeAccessRequestSla({
      requestedOn: '2026-06-01',
      slaDays: 5,
      status: 'requested',
      todayIso: '2026-06-03',
    });
    expect(onTrack.effectiveDueDate).toBe('2026-06-06');
    expect(onTrack.daysRemaining).toBe(3);
    expect(onTrack.isOverdue).toBe(false);
    expect(onTrack.needsEscalation).toBe(false);
    expect(onTrack.slaState).toBe('on_track');

    const dueSoon = computeAccessRequestSla({
      requestedOn: '2026-06-01',
      slaDays: 3,
      status: 'approved',
      todayIso: '2026-06-03',
    });
    expect(dueSoon.effectiveDueDate).toBe('2026-06-04');
    expect(dueSoon.slaState).toBe('due_soon');
    expect(dueSoon.isOverdue).toBe(false);

    const overdue = computeAccessRequestSla({
      requestedOn: '2026-06-01',
      slaDays: 2,
      status: 'requested',
      todayIso: '2026-06-06',
    });
    expect(overdue.effectiveDueDate).toBe('2026-06-03');
    expect(overdue.isOverdue).toBe(true);
    expect(overdue.overdueDays).toBe(3);
    expect(overdue.needsEscalation).toBe(true);
    expect(overdue.slaState).toBe('overdue');

    const escalated = computeAccessRequestSla({
      requestedOn: '2026-06-01',
      slaDays: 2,
      status: 'blocked',
      escalatedOn: '2026-06-05',
      todayIso: '2026-06-06',
    });
    expect(escalated.isOverdue).toBe(true);
    expect(escalated.needsEscalation).toBe(false);

    const provisioned = computeAccessRequestSla({
      requestedOn: '2026-06-01',
      slaDays: 2,
      status: 'provisioned',
      todayIso: '2026-06-10',
    });
    expect(provisioned.isOverdue).toBe(false);
    expect(provisioned.needsEscalation).toBe(false);
    expect(provisioned.slaState).toBe('completed');

    const rejected = computeAccessRequestSla({
      requestedOn: '2026-06-01',
      slaDays: 2,
      status: 'rejected',
      todayIso: '2026-06-10',
    });
    expect(rejected.isOverdue).toBe(false);
    expect(rejected.slaState).toBe('rejected');
  });

  it('loads State Local Rules from reference data with Verify flag and marks new slugs Level-2 sensitive', () => {
    const mh = lookupStateLocalRules('Maharashtra');
    expect(mh.state).toBe('Maharashtra');
    expect(mh.policeVerificationMandatory).toBe(true);
    expect(mh.verify).toBe(true);
    expect(mh.lastVerified).toBeTruthy();

    const fallback = lookupStateLocalRules('Goa');
    expect(fallback.verify).toBe(true);

    expect(isSensitiveModuleSlug('relocation-settle-in-plans')).toBe(true);
    expect(isSensitiveModuleSlug('relocation-kyc-entries')).toBe(true);
    expect(isSensitiveModuleSlug('relocation-joining-plans')).toBe(true);
    expect(isSensitiveModuleSlug('relocation-access-requests')).toBe(true);
  });
});

// =============================================================================
// 2. MIGRATION 0054 IDEMPOTENCY, FTS & ROLLBACK
// =============================================================================

describe('Migration 0054_relocation_settle_in_joining.sql — Idempotency, FTS & Rollback', () => {
  it('runs twice idempotently, populates search_vector triggers, and rolls back cleanly', async () => {
    const pg = new PGlite();
    await pg.exec(`
      CREATE TABLE relocation_plans (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        title text NOT NULL
      );
    `);

    const sqlPath = path.join(process.cwd(), 'db/migrations/0054_relocation_settle_in_joining.sql');
    const rawSql = await fs.readFile(sqlPath, 'utf8');
    const [upPart, rollbackRaw] = rawSql.split('-- ROLLBACK');
    expect(upPart).toBeTruthy();
    expect(rollbackRaw).toBeTruthy();

    // Run up migration twice
    await pg.exec(upPart);
    await pg.exec(upPart);

    const planRes = await pg.query<{ id: string }>(
      `INSERT INTO relocation_plans (title) VALUES ('Pune to Bengaluru') RETURNING id::text`,
    );
    const planId = planRes.rows[0].id;

    await pg.query(
      `INSERT INTO relocation_kyc_entries (plan_id, entity_name, category, how_to_update)
       VALUES ($1::uuid, 'Aadhaar UIDAI', 'identity', 'myAadhaar portal address update')`,
      [planId],
    );
    const ftsKyc = await pg.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM relocation_kyc_entries WHERE search_vector @@ plainto_tsquery('english', 'aadhaar portal')`,
    );
    expect(ftsKyc.rows[0].cnt).toBe(1);

    await pg.query(
      `INSERT INTO relocation_access_requests (plan_id, system_name, ticket_id, approver)
       VALUES ($1::uuid, 'Prod AWS Bastion', 'RITM-9001', 'Security Lead')`,
      [planId],
    );
    const ftsAcc = await pg.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM relocation_access_requests WHERE search_vector @@ plainto_tsquery('english', 'bastion ritm')`,
    );
    expect(ftsAcc.rows[0].cnt).toBe(1);

    // Execute rollback
    const rollbackSql = rollbackRaw
      .split('\n')
      .map((line) => line.replace(/^--\s?/, ''))
      .join('\n');
    await pg.exec(rollbackSql);

    const remaining = await pg.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE tablename IN (
        'relocation_settle_in_plans', 'relocation_kyc_entries', 'relocation_joining_plans', 'relocation_access_requests'
      )`,
    );
    expect(remaining.rows).toHaveLength(0);
    await pg.close();
  });
});

// =============================================================================
// 3. API ROUTES — LEVEL 2 ACCESS, CSRF, AUTO-TASKS, CROSS-MODULE SYNC, SLA & REMINDERS
// =============================================================================

describe('Relocation Settle-in & Joining APIs (Level 2, Auto-Tasks, Sync, SLA & Redacted Reminders)', () => {
  const sitePass = 'TestSitePass!2026';
  const sensPass = 'TestSensPass!2026';
  let l1Cookie = '';
  let l2Cookie = '';
  let csrfToken = '';
  let planId = '';

  function buildReq(
    url: string,
    opts: { method?: string; cookie?: string; csrf?: string; body?: unknown } = {},
  ): NextRequest {
    const headers: Record<string, string> = {
      origin: BASE,
      referer: `${BASE}/personal/life-events/relocation`,
    };
    const cookies: string[] = [];
    if (opts.cookie) cookies.push(opts.cookie);
    if (opts.csrf) {
      cookies.push(`personal_hub_csrf=${opts.csrf}`);
      headers['x-csrf-token'] = opts.csrf;
    }
    if (cookies.length > 0) headers.cookie = cookies.join('; ');
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    return new NextRequest(url, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.CONFIG_ENCRYPTION_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
    process.env.LOGIN_FIXED_DELAY_MS = '0';
    process.env.SITE_PASSWORD_HASH = await hashPassword(sitePass);
    process.env.ADMIN_PASSWORD_HASH = await hashPassword('AdminPass!2026');

    await ensureDatabaseMigrated();
    clearAllCachedSessions();

    const sensHash = await hashPassword(sensPass);
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('security.sensitive_unlock_hash', $1, false, 'test', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [sensHash],
    );

    // Login Level 1
    const loginRes = await loginPost(
      new NextRequest(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          'x-vercel-forwarded-for': `198.51.100.${crypto.randomInt(10, 240)}`,
        },
        body: JSON.stringify({ password: sitePass }),
      }),
    );
    expect(loginRes.status).toBe(200);
    const setCookieL1 = loginRes.headers.get('set-cookie') ?? '';
    const matchL1 = setCookieL1.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
    expect(matchL1).toBeTruthy();
    l1Cookie = `${SESSION_COOKIE_NAME}=${matchL1![1]}`;

    // Separate session for Level 2 unlock
    const loginRes2 = await loginPost(
      new NextRequest(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          'x-vercel-forwarded-for': `198.51.100.${crypto.randomInt(10, 240)}`,
        },
        body: JSON.stringify({ password: sitePass }),
      }),
    );
    expect(loginRes2.status).toBe(200);
    const setCookieL2 = loginRes2.headers.get('set-cookie') ?? '';
    const matchL2 = setCookieL2.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
    l2Cookie = `${SESSION_COOKIE_NAME}=${matchL2![1]}`;
    const login2Body = (await loginRes2.json()) as { csrfToken: string };
    csrfToken = login2Body.csrfToken;

    const unlockRes = await sensitivePost(
      buildReq(`${BASE}/api/auth/sensitive`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: { code: sensPass },
      }),
    );
    expect(unlockRes.status).toBe(200);
    const updatedSetCookie = unlockRes.headers.get('set-cookie') ?? '';
    const updatedMatch = updatedSetCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
    if (updatedMatch) {
      l2Cookie = `${SESSION_COOKIE_NAME}=${updatedMatch[1]}`;
    }

    // Create a Relocation Plan
    const planRes = await relocationPost(
      buildReq(`${BASE}/api/relocation`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'generate_plan',
          title: 'Hyderabad to Bengaluru Move',
          origin_city: 'Hyderabad',
          origin_state: 'Telangana',
          dest_city: 'Bengaluru',
          dest_state: 'Karnataka',
          scenario: { employer_change: true },
          anchors: {
            joining_date: '2026-07-01',
            move_in_date: '2026-06-25',
          },
        },
      }),
    );
    expect(planRes.status).toBe(201);
    const planData = await planRes.json();
    planId = planData.plan.id;
    expect(planId).toBeTruthy();
  }, 45_000);

  it('enforces 401 unauthenticated, 403 Level-1 without Level-2 unlock, and 403 missing CSRF', async () => {
    const r401a = await settleGet(buildReq(`${BASE}/api/relocation/settle-in?planId=${planId}`));
    expect(r401a.status).toBe(401);

    const r401b = await joiningGet(buildReq(`${BASE}/api/relocation/joining?planId=${planId}`));
    expect(r401b.status).toBe(401);

    const r403L1a = await settleGet(
      buildReq(`${BASE}/api/relocation/settle-in?planId=${planId}`, { cookie: l1Cookie }),
    );
    expect(r403L1a.status).toBe(403);

    const r403L1b = await joiningGet(
      buildReq(`${BASE}/api/relocation/joining?planId=${planId}`, { cookie: l1Cookie }),
    );
    expect(r403L1b.status).toBe(403);

    const r403Csrf = await settlePost(
      buildReq(`${BASE}/api/relocation/settle-in`, {
        method: 'POST',
        cookie: l2Cookie,
        body: { action: 'upsert_settle_in_plan', planId, notes: 'no csrf' },
      }),
    );
    expect(r403Csrf.status).toBe(403);
  });

  it('auto-seeds 45 KYC entries, previews & idempotently creates tasks from existing records, and masks references to last 4', async () => {
    // Seed 1 record in each of the 5 scanned modules
    const [ins, cc, veh, inv, sub] = await Promise.all([
      executeSql<{ id: string }>(
        `insert into insurance_policies (policy_type, insurer, status) values ('health', 'Niva Bupa', 'active') returning id::text`,
      ),
      executeSql<{ id: string }>(
        `insert into credit_cards (bank_name, card_name, status) values ('HDFC', 'Infinia', 'active') returning id::text`,
      ),
      executeSql<{ id: string }>(
        `insert into vehicles (name, vehicle_type, status) values ('Creta SX', 'car', 'active') returning id::text`,
      ),
      executeSql<{ id: string }>(
        `insert into investment_accounts (kind, name, institution, status) values ('mutual_fund', 'Parag Parikh Flexi Cap', 'PPFAS', 'active') returning id::text`,
      ),
      executeSql<{ id: string }>(
        `insert into subscriptions (name, provider, category, status) values ('JioFiber 300Mbps', 'Jio', 'telecom', 'active') returning id::text`,
      ),
    ]);

    // First GET auto-seeds 45 KYC entries + returns autoTaskPreviews
    const getRes = await settleGet(
      buildReq(`${BASE}/api/relocation/settle-in?planId=${planId}`, { cookie: l2Cookie }),
    );
    expect(getRes.status).toBe(200);
    const getData = await getRes.json();
    expect(getData.kycEntries.length).toBe(45);
    expect(getData.stateLocalRule.state).toBe('Karnataka');
    expect(getData.stateLocalRule.verify).toBe(true);

    const targetKeys = [
      `kyc-auto:insurance_policies:${ins.rows[0].id}`,
      `kyc-auto:credit_cards:${cc.rows[0].id}`,
      `kyc-auto:vehicles:${veh.rows[0].id}`,
      `kyc-auto:investment_accounts:${inv.rows[0].id}`,
      `kyc-auto:subscriptions:${sub.rows[0].id}`,
    ];
    for (const k of targetKeys) {
      const found = getData.autoTaskPreviews.find((p: { autoSourceKey: string }) => p.autoSourceKey === k);
      expect(found).toBeTruthy();
      expect(found.alreadyExists).toBe(false);
    }

    // Commit auto-tasks once
    const commit1 = await settlePost(
      buildReq(`${BASE}/api/relocation/settle-in`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'commit_auto_tasks',
          planId,
          autoSourceKeys: targetKeys,
          due_date: '2026-07-15',
        },
      }),
    );
    expect(commit1.status).toBe(201);
    const commit1Data = await commit1.json();
    expect(commit1Data.createdCount).toBe(5);
    expect(commit1Data.skippedCount).toBe(0);

    // Re-running commit_auto_tasks is idempotent
    const commit2 = await settlePost(
      buildReq(`${BASE}/api/relocation/settle-in`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'commit_auto_tasks',
          planId,
          autoSourceKeys: targetKeys,
        },
      }),
    );
    expect(commit2.status).toBe(201);
    const commit2Data = await commit2.json();
    expect(commit2Data.createdCount).toBe(0);
    expect(commit2Data.skippedCount).toBe(5);

    // Reject unmasked raw PAN in KYC notes
    const badPii = await settlePost(
      buildReq(`${BASE}/api/relocation/settle-in`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'create_kyc_entry',
          planId,
          entity_name: 'Custom Broker',
          notes: 'My PAN is ABCDE1234F',
        },
      }),
    );
    expect(badPii.status).toBe(400);

    // Valid custom KYC entry masks reference_last4 to last 4 digits
    const goodKyc = await settlePost(
      buildReq(`${BASE}/api/relocation/settle-in`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'create_kyc_entry',
          planId,
          entity_name: 'PPF SBI Account',
          category: 'investments_retirement',
          reference_last4: '123456789042',
          due_date: '2026-07-05',
        },
      }),
    );
    expect(goodKyc.status).toBe(201);
    const goodKycData = await goodKyc.json();
    expect(goodKycData.reference_last4).toBe('XXXX-9042');

    // Patch & Delete KYC entry
    const patchRes = await settlePatch(
      buildReq(`${BASE}/api/relocation/settle-in`, {
        method: 'PATCH',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: { entity: 'kyc_entry', id: goodKycData.id, status: 'submitted' },
      }),
    );
    expect(patchRes.status).toBe(200);

    const delRes = await settleDelete(
      buildReq(`${BASE}/api/relocation/settle-in`, {
        method: 'DELETE',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: { entity: 'kyc_entry', id: goodKycData.id },
      }),
    );
    expect(delRes.status).toBe(200);
  });

  it('syncs utilities to Bills/Subscriptions, Kitchen LPG, Appliance Tasks, Learn Language Deck, and Health Doctor', async () => {
    const sync1 = await settlePost(
      buildReq(`${BASE}/api/relocation/settle-in`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'create_utility_records',
          planId,
          serviceKeys: ['electricity', 'internet'],
          createLpgRecord: true,
          createApplianceTasks: true,
        },
      }),
    );
    expect(sync1.status).toBe(201);
    const sync1Data = await sync1.json();
    expect(sync1Data.createdSubscriptions).toBe(2);
    expect(sync1Data.createdUtilityMeters).toBe(1);
    expect(sync1Data.createdLpgLogs).toBe(1);
    expect(sync1Data.createdInstallTasks).toBeGreaterThanOrEqual(4);

    // Idempotent re-sync creates 0 duplicates
    const sync2 = await settlePost(
      buildReq(`${BASE}/api/relocation/settle-in`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'create_utility_records',
          planId,
          serviceKeys: ['electricity', 'internet'],
          createLpgRecord: true,
          createApplianceTasks: true,
        },
      }),
    );
    const sync2Data = await sync2.json();
    expect(sync2Data.createdSubscriptions).toBe(0);
    expect(sync2Data.createdLpgLogs).toBe(0);
    expect(sync2Data.createdInstallTasks).toBe(0);

    // Create Kannada survival phrase deck in Learn
    const deckRes = await settlePost(
      buildReq(`${BASE}/api/relocation/settle-in`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'create_language_deck',
          planId,
          targetLanguage: 'Kannada',
        },
      }),
    );
    expect(deckRes.status).toBe(201);
    const deckData = await deckRes.json();
    expect(deckData.cardCount).toBe(12);
    expect(deckData.deckId).toBeTruthy();

    // Add new city doctor to Health
    const docRes = await settlePost(
      buildReq(`${BASE}/api/relocation/settle-in`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'create_health_doctor',
          planId,
          doctorName: 'Dr. Kavita Rao',
          specialty: 'General Physician',
          clinicOrHospital: 'Manipal Hospital',
        },
      }),
    );
    expect(docRes.status).toBe(201);
  });

  it('tracks Joining plan with last-4 minimisation, overdue Access SLA escalation, Work Journal check-in, and Level-2 redacted reminders', async () => {
    const today = new Date();
    const tenDaysAgo = new Date(today.getTime() - 10 * 86_400_000).toISOString().slice(0, 10);
    const inFiveDays = new Date(today.getTime() + 5 * 86_400_000).toISOString().slice(0, 10);

    // Save Joining plan with UAN & bank account numbers -> masked to last 4
    const upsertRes = await joiningPost(
      buildReq(`${BASE}/api/relocation/joining`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'upsert_joining_plan',
          planId,
          before_joining_docs: {
            uanLast4: '100912348765',
            salaryBankLast4: '50100234569871',
          },
          bgv_tracker: {
            vendorName: 'First Advantage',
            caseRefLast4: 'BGV-99887766',
            targetCompletionDate: inFiveDays,
            status: 'in_progress',
          },
          insurance_enrolment_deadline: inFiveDays,
          it_role_mode: true,
          plan_30_60_90: {
            day30: {
              checkinDate: inFiveDays,
              goals: 'Complete architecture onboarding & shadow on-call',
              stakeholders: 'EM, Staff Engineer, SRE Lead',
              quickWins: 'Ship first runbook update',
              learning: 'Production VPC topology',
            },
          },
        },
      }),
    );
    expect(upsertRes.status).toBe(200);
    const upsertData = await upsertRes.json();
    expect(upsertData.joiningPlan.before_joining_docs.uanLast4).toBe('XXXX-8765');
    expect(upsertData.joiningPlan.before_joining_docs.salaryBankLast4).toBe('XXXX-9871');
    expect(upsertData.joiningPlan.bgv_tracker.caseRefLast4).toBe('XXXX-7766');

    // Create an overdue Access Request (requested 10 days ago with 2-day SLA)
    const accRes = await joiningPost(
      buildReq(`${BASE}/api/relocation/joining`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'create_access_request',
          planId,
          system_name: 'Production AWS PAM Role',
          category: 'privileged_it',
          ticket_id: 'RITM-4421',
          requested_on: tenDaysAgo,
          approver: 'Cloud Security Lead',
          sla_days: 2,
          privileged: true,
        },
      }),
    );
    expect(accRes.status).toBe(201);
    const accData = await accRes.json();
    expect(accData.sla.isOverdue).toBe(true);
    expect(accData.sla.needsEscalation).toBe(true);

    // Check reminders UNLOCKED vs LOCKED (Level-2 redaction)
    const inFourDays = new Date(today.getTime() + 4 * 86_400_000).toISOString().slice(0, 10);
    await settlePost(
      buildReq(`${BASE}/api/relocation/settle-in`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'create_kyc_entry',
          planId,
          entity_name: 'HDFC Salary Account Address',
          category: 'banking_cards',
          due_date: inFourDays,
        },
      }),
    );

    const remUnlocked = await aggregateReminders({
      from: tenDaysAgo,
      to: new Date(today.getTime() + 30 * 86_400_000).toISOString().slice(0, 10),
      includeOverdue: true,
      level2Unlocked: true,
      pageSize: 200,
    });
    const settleRemUnlocked = remUnlocked.items.filter((i) => i.sourceId === 'relocation-settle-in');
    const joinRemUnlocked = remUnlocked.items.filter((i) => i.sourceId === 'relocation-joining');
    expect(settleRemUnlocked.some((i) => i.title.includes('HDFC Salary Account Address'))).toBe(true);
    expect(joinRemUnlocked.some((i) => i.title.includes('OVERDUE ESCALATE'))).toBe(true);
    expect(joinRemUnlocked.some((i) => i.title.includes('Insurance Enrolment Cut-Off'))).toBe(true);

    const remLocked = await aggregateReminders({
      from: tenDaysAgo,
      to: new Date(today.getTime() + 30 * 86_400_000).toISOString().slice(0, 10),
      includeOverdue: true,
      level2Unlocked: false,
      pageSize: 200,
    });
    const settleRemLocked = remLocked.items.filter((i) => i.sourceId === 'relocation-settle-in');
    const joinRemLocked = remLocked.items.filter((i) => i.sourceId === 'relocation-joining');
    expect(settleRemLocked.length).toBeGreaterThan(0);
    expect(settleRemLocked.every((i) => i.title === 'Relocation Settle-in reminder (Level 2 locked)')).toBe(true);
    expect(joinRemLocked.length).toBeGreaterThan(0);
    expect(joinRemLocked.every((i) => i.title === 'Relocation Joining & Access reminder (Level 2 locked)')).toBe(true);

    // Escalate overdue access request
    const escRes = await joiningPost(
      buildReq(`${BASE}/api/relocation/joining`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'escalate_access_request',
          planId,
          id: accData.id,
          escalation_notes: 'Escalated to InfoSec Manager on Slack & ticket comment.',
        },
      }),
    );
    expect(escRes.status).toBe(200);

    // Provisioning clears overdue state
    const provRes = await joiningPatch(
      buildReq(`${BASE}/api/relocation/joining`, {
        method: 'PATCH',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: { entity: 'access_request', id: accData.id, status: 'provisioned' },
      }),
    );
    expect(provRes.status).toBe(200);
    const provData = await provRes.json();
    expect(provData.sla.isOverdue).toBe(false);
    expect(provData.sla.slaState).toBe('completed');

    // Archive access request
    const delAcc = await joiningDelete(
      buildReq(`${BASE}/api/relocation/joining`, {
        method: 'DELETE',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: { entity: 'access_request', id: accData.id },
      }),
    );
    expect(delAcc.status).toBe(200);

    // Log Day 30 check-in to Work Journal
    const wjRes = await joiningPost(
      buildReq(`${BASE}/api/relocation/joining`, {
        method: 'POST',
        cookie: l2Cookie,
        csrf: csrfToken,
        body: {
          action: 'log_checkin_to_work_journal',
          planId,
          milestone: 'day30',
        },
      }),
    );
    expect(wjRes.status).toBe(201);
    const wjData = await wjRes.json();
    expect(wjData.workJournalEntryId).toBeTruthy();
  });
});
