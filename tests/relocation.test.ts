import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_RELOCATION_SCENARIO,
  EMPTY_RELOCATION_ANCHORS,
  INDIAN_STATES_AND_UTS,
  RELOCATION_PHASES,
  RELOCATION_SCENARIO_PRESETS,
  RELOCATION_SEED_TEMPLATES,
  addDaysIso,
  checkCanStartTask,
  computeAnchorRecomputeDiff,
  computeDueDateFromAnchor,
  computePhaseReadiness,
  detectDependencyCycles,
  detectUnmaskedIndianId,
  matchesAppliesIf,
  minimiseIdToLast4,
  sanitizeEvidenceLinks,
  type RelocationScenario,
  type RelocationTaskLike,
} from '../src/lib/relocation-engine';
import { REGISTRY_BY_ID, TARGET_GROUPS_BY_ID, findRegistryEntryByRouteOrId } from '../src/core/registry';
import { resolveLegacyRedirect } from '../src/core/redirects';
import { isSensitiveModuleSlug, resolveCanonicalModuleId } from '../src/lib/sensitive-modules';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { clearAllCachedSessions, hashPassword } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME } from '../src/lib/auth-token';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as sensitivePost } from '../app/api/auth/sensitive/route';
import { POST as adminElevatePost } from '../app/api/admin/elevate/route';
import {
  DELETE as relocationDelete,
  GET as relocationGet,
  PATCH as relocationPatch,
  POST as relocationPost,
} from '../app/api/relocation/route';

const BASE = 'https://personal.jyotirmoyb.com';

describe('Life Events -> Relocation Pure Engine & Registry', () => {
  it('registers Life Events group, Relocation module (Level 2), aliases, and 1-hop redirect', () => {
    expect(TARGET_GROUPS_BY_ID['life-events']).toBeDefined();
    expect(TARGET_GROUPS_BY_ID['life-events'].section).toBe('personal');
    expect(TARGET_GROUPS_BY_ID['life-events'].route).toBe('/personal/life-events');

    const entry = REGISTRY_BY_ID['relocation'];
    expect(entry).toBeDefined();
    expect(entry.group).toBe('life-events');
    expect(entry.route).toBe('/personal/life-events/relocation');
    expect(entry.sensitive).toBe(true);

    expect(isSensitiveModuleSlug('relocation')).toBe(true);
    expect(isSensitiveModuleSlug('relocation-tasks')).toBe(true);
    expect(resolveCanonicalModuleId('relocation-planner')).toBe('relocation');
    expect(resolveCanonicalModuleId('move-planner')).toBe('relocation');
    expect(findRegistryEntryByRouteOrId('/personal/life-events/relocation')?.id).toBe('relocation');
    expect(resolveLegacyRedirect('/personal/relocation')).toBe('/personal/life-events/relocation');

    // India-only, location-neutral states/UTs list (28 states + 8 UTs = 36)
    expect(INDIAN_STATES_AND_UTS).toHaveLength(36);
    // 9 canonical phases in exact order 0..8
    expect(RELOCATION_PHASES.map((p) => p.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(RELOCATION_PHASES[0].title).toBe('Decide and negotiate');
    expect(RELOCATION_PHASES[8].title).toBe('Settle in (30, 60, 90 days)');
    expect(RELOCATION_SCENARIO_PRESETS).toHaveLength(6);
    expect(RELOCATION_SEED_TEMPLATES.length).toBeGreaterThanOrEqual(150);
  });

  it('computes due dates from anchor dates with positive/negative offsets and null unknowns', () => {
    const anchors = {
      ...EMPTY_RELOCATION_ANCHORS,
      decision_on: '2026-06-01',
      last_working_day: '2026-07-31',
      move_out_date: '2026-08-05',
      joining_date: null,
    };

    expect(addDaysIso('2026-06-01', 5)).toBe('2026-06-06');
    expect(addDaysIso('2026-07-31', -10)).toBe('2026-07-21');
    expect(addDaysIso('invalid-date', 5)).toBeNull();

    expect(computeDueDateFromAnchor(anchors, 'decision_on', 2)).toBe('2026-06-03');
    expect(computeDueDateFromAnchor(anchors, 'last_working_day', -14)).toBe('2026-07-17');
    expect(computeDueDateFromAnchor(anchors, 'move_out_date', 0)).toBe('2026-08-05');
    // Unknown anchor stays null
    expect(computeDueDateFromAnchor(anchors, 'joining_date', 7)).toBeNull();
    expect(computeDueDateFromAnchor(anchors, null, 7)).toBeNull();
  });

  it('produces deterministic before-and-after recompute diff for todo tasks only', () => {
    const tasks: RelocationTaskLike[] = [
      {
        id: 't1',
        phase: 1,
        title: 'Submit notice',
        due_anchor: 'notice_given_on',
        due_offset_days: 0,
        due_date: '2026-06-10',
        status: 'done', // started/finished -> must NOT change
      },
      {
        id: 't2',
        phase: 1,
        title: 'Complete handover',
        due_anchor: 'last_working_day',
        due_offset_days: -7,
        due_date: '2026-07-24',
        status: 'doing', // in progress -> must NOT change
      },
      {
        id: 't3',
        phase: 3,
        title: 'Track F&F settlement',
        due_anchor: 'last_working_day',
        due_offset_days: 30,
        due_date: '2026-08-30',
        status: 'todo', // todo -> MUST change
      },
      {
        id: 't4',
        phase: 7,
        title: 'Day-1 joining formalities',
        due_anchor: 'joining_date',
        due_offset_days: 0,
        due_date: null,
        status: 'todo', // was undated, now gets date
      },
    ];

    const diff = computeAnchorRecomputeDiff(tasks, {
      ...EMPTY_RELOCATION_ANCHORS,
      notice_given_on: '2026-06-15',
      last_working_day: '2026-08-15',
      joining_date: '2026-08-20',
    });

    expect(diff.skippedStartedCount).toBe(2);
    expect(diff.changes).toHaveLength(2);
    expect(diff.changes[0]).toMatchObject({
      taskId: 't3',
      previousDueDate: '2026-08-30',
      nextDueDate: '2026-09-14',
    });
    expect(diff.changes[1]).toMatchObject({
      taskId: 't4',
      previousDueDate: null,
      nextDueDate: '2026-08-20',
    });
  });

  it('detects dependency cycles and enforces written override reason when starting with open dependencies', () => {
    expect(
      detectDependencyCycles([
        { id: 'a', dependsOn: [] },
        { id: 'b', dependsOn: ['a'] },
        { id: 'c', dependsOn: ['b'] },
      ]).hasCycle,
    ).toBe(false);

    // Self-loop
    expect(detectDependencyCycles([{ id: 'a', dependsOn: ['a'] }]).hasCycle).toBe(true);

    // 2-node cycle
    const twoCycle = detectDependencyCycles([
      { id: 'a', dependsOn: ['b'] },
      { id: 'b', dependsOn: ['a'] },
    ]);
    expect(twoCycle.hasCycle).toBe(true);
    expect(twoCycle.cyclePath.length).toBeGreaterThanOrEqual(2);

    // 3-node cycle
    const threeCycle = detectDependencyCycles([
      { id: 'a', dependsOn: ['c'] },
      { id: 'b', dependsOn: ['a'] },
      { id: 'c', dependsOn: ['b'] },
    ]);
    expect(threeCycle.hasCycle).toBe(true);

    // Seed template graph itself must be acyclic
    const seedGraph = RELOCATION_SEED_TEMPLATES.map((t) => ({
      id: t.key,
      dependsOn: t.depends_on_keys,
    }));
    expect(detectDependencyCycles(seedGraph).hasCycle).toBe(false);

    // Open dependency start guard
    const allTasks: RelocationTaskLike[] = [
      { id: 'u1', phase: 0, title: 'Policy check', status: 'todo', depends_on: [] },
      { id: 'u2', phase: 0, title: 'Budget', status: 'done', depends_on: [] },
      { id: 't1', phase: 1, title: 'Book movers', status: 'todo', depends_on: ['u1', 'u2'] },
    ];
    const blocked = checkCanStartTask(allTasks[2], allTasks, '');
    expect(blocked.allowed).toBe(false);
    expect(blocked.requiresOverrideReason).toBe(true);
    expect(blocked.openDependencies).toHaveLength(1);
    expect(blocked.openDependencies[0].id).toBe('u1');

    const overridden = checkCanStartTask(allTasks[2], allTasks, 'HR approved verbally');
    expect(overridden.allowed).toBe(true);
    expect(overridden.requiresOverrideReason).toBe(false);
  });

  it('evaluates applies_if predicates accurately across operators and presets', () => {
    const soloScenario: RelocationScenario = {
      ...DEFAULT_RELOCATION_SCENARIO,
      ...RELOCATION_SCENARIO_PRESETS.find((p) => p.id === 'solo')!.scenario,
    };
    const familySwitchScenario: RelocationScenario = {
      ...DEFAULT_RELOCATION_SCENARIO,
      employer_change: true,
      legal_entity_change: true,
      household_size: 4,
      has_children_school: true,
      has_elders: true,
      owns_vehicle: true,
      owns_or_rents_old_home: 'rent',
      destination_mode: 'temporary_first',
      household_goods: 'full',
      company_relocation_policy: 'actuals',
    };

    expect(matchesAppliesIf({}, soloScenario)).toBe(true);
    expect(matchesAppliesIf({ employer_change: true }, soloScenario)).toBe(false);
    expect(matchesAppliesIf({ employer_change: true }, familySwitchScenario)).toBe(true);
    expect(
      matchesAppliesIf({ household_goods: { in: ['full', 'partial'] } }, soloScenario),
    ).toBe(false);
    expect(
      matchesAppliesIf({ household_goods: { in: ['full', 'partial'] } }, familySwitchScenario),
    ).toBe(true);
    expect(
      matchesAppliesIf({ company_relocation_policy: { not: 'none' } }, familySwitchScenario),
    ).toBe(true);
    expect(
      matchesAppliesIf({ any: [{ has_children_school: true }, { has_elders: true }] }, soloScenario),
    ).toBe(false);
    expect(
      matchesAppliesIf(
        { all: [{ has_children_school: true }, { household_size: { gte: 3 } }] },
        familySwitchScenario,
      ),
    ).toBe(true);

    const soloTemplates = RELOCATION_SEED_TEMPLATES.filter((t) =>
      matchesAppliesIf(t.applies_if, soloScenario),
    );
    const familyTemplates = RELOCATION_SEED_TEMPLATES.filter((t) =>
      matchesAppliesIf(t.applies_if, familySwitchScenario),
    );
    expect(soloTemplates.length).toBeGreaterThan(5);
    expect(familyTemplates.length).toBeGreaterThan(soloTemplates.length);
  });

  it('enforces data minimisation (last-4-digit IDs) and computes phase readiness explanations', () => {
    expect(minimiseIdToLast4('ABCDE1234F')).toBe('XXXX-234F');
    expect(minimiseIdToLast4('1234 5678 9012')).toBe('XXXX-9012');
    expect(detectUnmaskedIndianId('My PAN is ABCDE1234F')).toContain('PAN');
    expect(detectUnmaskedIndianId('Aadhaar 1234 5678 9012')).toContain('12-digit');
    expect(detectUnmaskedIndianId('Masked ref XXXX-9012 is safe')).toBeNull();

    const sanitized = sanitizeEvidenceLinks([
      { label: 'Lease PDF', moduleId: 'vault', refLast4: '998877665544' },
    ]);
    expect(sanitized).toHaveLength(1);
    expect(sanitized[0].refLast4).toBe('XXXX-5544');

    const readiness = computePhaseReadiness(
      [
        { id: '1', phase: 0, title: 'A', status: 'done', risk_level: 'high' },
        { id: '2', phase: 0, title: 'B', status: 'skipped', risk_level: 'low' },
        { id: '3', phase: 0, title: 'C', status: 'todo', risk_level: 'high', due_date: '2026-01-01' },
      ],
      '2026-06-01',
    );
    expect(readiness).toHaveLength(9);
    expect(readiness[0].scorePct).toBe(67);
    expect(readiness[0].overdueHighRisk).toBe(1);
    expect(readiness[0].explanation).toContain('2 of 3 tasks completed');
    expect(readiness[0].explanation).toContain('1 done, 1 skipped');
  });
});

describe('Migration 0049 Idempotency, Seed Templates, FTS & Rollback', () => {
  it('runs 0049_relocation_life_events.sql twice idempotently, populates 25 templates across 9 phases, and rolls back cleanly', async () => {
    const pg = new PGlite();
    const sqlPath = path.join(process.cwd(), 'db', 'migrations', '0049_relocation_life_events.sql');
    const sql = await fs.readFile(sqlPath, 'utf8');

    // Run migration FIRST time
    await pg.exec(sql);
    // Run migration SECOND time (must be 100% idempotent)
    await pg.exec(sql);

    const tmplCount = await pg.query<{ cnt: string }>(`select count(*)::text as cnt from relocation_templates`);
    expect(Number(tmplCount.rows[0].cnt)).toBe(25);

    const phasesRes = await pg.query<{ phase: number }>(
      `select distinct phase from relocation_templates order by phase asc`,
    );
    expect(phasesRes.rows.map((r) => Number(r.phase))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);

    // Verify tsvector FTS works on seeded templates
    const ftsRes = await pg.query<{ key: string }>(
      `select key from relocation_templates where search_vector @@ plainto_tsquery('english', 'EPF UAN')`,
    );
    expect(ftsRes.rows.length).toBeGreaterThanOrEqual(1);

    // Verify documented ROLLBACK cleanly removes all 4 tables
    await pg.exec(`
      drop table if exists relocation_costs cascade;
      drop table if exists relocation_tasks cascade;
      drop table if exists relocation_templates cascade;
      drop table if exists relocation_plans cascade;
    `);
    const remaining = await pg.query<{ tablename: string }>(
      `select tablename from pg_tables where schemaname = 'public' and tablename like 'relocation_%'`,
    );
    expect(remaining.rows).toHaveLength(0);
    await pg.close();
  }, 30_000);
});

describe('Relocation API (/api/relocation) Access Control, Workflow, Dependencies & Export/Import', () => {
  const origEnv = {
    SITE_PASSWORD_HASH: process.env.SITE_PASSWORD_HASH,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
    SESSION_SECRET: process.env.SESSION_SECRET,
    CONFIG_ENCRYPTION_KEY: process.env.CONFIG_ENCRYPTION_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    LOGIN_FIXED_DELAY_MS: process.env.LOGIN_FIXED_DELAY_MS,
  };
  const sitePass = 'RelocSitePass!2026';
  const adminPass = 'RelocAdminPass!2026';
  const level2Code = '7731-Reloc-L2';
  let siteHash = '';
  let adminHash = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.CONFIG_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    process.env.SESSION_SECRET = 'relocation_api_test_session_secret_32_bytes';
    await ensureDatabaseMigrated();
    siteHash = await hashPassword(sitePass);
    adminHash = await hashPassword(adminPass);
  }, 45_000);

  beforeEach(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.SITE_PASSWORD_HASH = siteHash;
    process.env.ADMIN_PASSWORD_HASH = adminHash;
    process.env.SESSION_SECRET = 'relocation_api_test_session_secret_32_bytes';
    process.env.LOGIN_FIXED_DELAY_MS = '1';
    await executeSql('delete from ip_failures');
    await executeSql('delete from ip_blocks');
    await executeSql('delete from auth_attempts');
    await executeSql('delete from audit_log');
    await executeSql('delete from sessions');
    await executeSql('delete from relocation_costs');
    await executeSql('delete from relocation_tasks');
    await executeSql('delete from relocation_plans');
    clearAllCachedSessions();

    const l2Hash = await hashPassword(level2Code);
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('security.sensitive_unlock_hash', $1, false, 'test', now())
       on conflict (key) do update set value = excluded.value`,
      [l2Hash],
    );
  });

  afterAll(() => {
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  async function loginAndGetHeaders(ip = '198.51.100.88') {
    const loginRes = await loginPost(
      new NextRequest(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          'x-vercel-forwarded-for': ip,
        },
        body: JSON.stringify({ password: sitePass }),
      }),
    );
    expect(loginRes.status).toBe(200);
    const setCookie = loginRes.headers.get('set-cookie')!;
    const cookieVal = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))![1];
    const { csrfToken } = (await loginRes.json()) as { csrfToken: string };
    return {
      cookie: `${SESSION_COOKIE_NAME}=${cookieVal}`,
      origin: BASE,
      'x-csrf-token': csrfToken,
      'content-type': 'application/json',
      'x-vercel-forwarded-for': ip,
    };
  }

  it('enforces Level 1 -> Level 2 -> CSRF -> Level 3 export, anchor recompute, dependency override, cycle guard, and export/import round-trip', async () => {
    // 1. Unauthenticated -> 401
    const unauth = await relocationGet(new NextRequest(`${BASE}/api/relocation`, { method: 'GET' }));
    expect(unauth.status).toBe(401);

    // 2. Level 1 session without Level 2 -> 403
    const headers = await loginAndGetHeaders();
    const l1Blocked = await relocationGet(
      new NextRequest(`${BASE}/api/relocation`, { method: 'GET', headers }),
    );
    expect(l1Blocked.status).toBe(403);

    // 3. Unlock Level 2
    const unlockRes = await sensitivePost(
      new NextRequest(`${BASE}/api/auth/sensitive`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ code: level2Code }),
      }),
    );
    expect(unlockRes.status).toBe(200);

    // 4. Missing CSRF on POST -> 403
    const noCsrfHeaders = {
      cookie: headers.cookie,
      origin: BASE,
      'content-type': 'application/json',
      'x-vercel-forwarded-for': headers['x-vercel-forwarded-for'],
    };
    const noCsrf = await relocationPost(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'POST',
        headers: noCsrfHeaders,
        body: JSON.stringify({ action: 'generate_plan', title: 'Blocked No CSRF' }),
      }),
    );
    expect(noCsrf.status).toBe(403);

    // 5. Generate plan with scenario + anchor dates
    const genRes = await relocationPost(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'generate_plan',
          title: 'Kolkata to Bengaluru Switch',
          origin_city: 'Kolkata',
          origin_state: 'West Bengal',
          dest_city: 'Bengaluru',
          dest_state: 'Karnataka',
          budget_total: 250000,
          scenario: {
            ...DEFAULT_RELOCATION_SCENARIO,
            employer_change: true,
            legal_entity_change: true,
            household_size: 3,
            has_children_school: true,
            owns_vehicle: true,
            owns_or_rents_old_home: 'rent',
            destination_mode: 'temporary_first',
            household_goods: 'full',
            company_relocation_policy: 'actuals',
          },
          anchors: {
            decision_on: '2026-06-01',
            notice_given_on: '2026-06-05',
            last_working_day: '2026-08-04',
            relieving_date: '2026-08-04',
            move_out_date: '2026-08-08',
            move_in_date: '2026-08-14',
            joining_date: '2026-08-17',
          },
        }),
      }),
    );
    expect(genRes.status).toBe(201);
    const genJson = (await genRes.json()) as {
      ok: boolean;
      plan: { id: string; title: string };
      tasks: Array<{
        id: string;
        template_key: string;
        due_date: string | null;
        depends_on: string[];
        status: string;
      }>;
    };
    expect(genJson.ok).toBe(true);
    expect(genJson.tasks.length).toBeGreaterThanOrEqual(20);

    const planId = genJson.plan.id;

    // 6. Pick a task with an open upstream dependency -> PATCH to 'doing' must fail with 409 DEPENDENCY_OPEN
    const taskWithDep = genJson.tasks.find((t) => t.depends_on.length > 0)!;
    expect(taskWithDep).toBeDefined();

    const blockedStart = await relocationPatch(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          entity: 'task',
          id: taskWithDep.id,
          status: 'doing',
        }),
      }),
    );
    expect(blockedStart.status).toBe(409);
    const blockedBody = (await blockedStart.json()) as { error: { code: string } };
    expect(blockedBody.error.code).toBe('DEPENDENCY_OPEN');

    // Supply written override_reason -> succeeds 200
    const allowedStart = await relocationPatch(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          entity: 'task',
          id: taskWithDep.id,
          status: 'doing',
          override_reason: 'Starting early after HR verbal go-ahead',
        }),
      }),
    );
    expect(allowedStart.status).toBe(200);

    // 7. Attempt circular dependency -> rejected with 400 DEPENDENCY_CYCLE
    const upstreamId = taskWithDep.depends_on[0];
    const cycleRes = await relocationPatch(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          entity: 'task',
          id: upstreamId,
          depends_on: [taskWithDep.id],
        }),
      }),
    );
    expect(cycleRes.status).toBe(400);
    const cycleJson = (await cycleRes.json()) as { error: { code: string } };
    expect(cycleJson.error.code).toBe('DEPENDENCY_CYCLE');

    // 8. Recompute preview + apply: started task (taskWithDep) stays untouched, todo tasks shift
    const previewRes = await relocationPost(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'recompute_preview',
          planId,
          anchors: {
            decision_on: '2026-06-01',
            notice_given_on: '2026-06-05',
            last_working_day: '2026-08-18',
            relieving_date: '2026-08-18',
            move_out_date: '2026-08-22',
            move_in_date: '2026-08-28',
            joining_date: '2026-09-01',
          },
        }),
      }),
    );
    expect(previewRes.status).toBe(200);
    const previewJson = (await previewRes.json()) as {
      diff: { changes: Array<{ taskId: string }>; skippedStartedCount: number };
    };
    expect(previewJson.diff.skippedStartedCount).toBe(1);
    expect(previewJson.diff.changes.length).toBeGreaterThan(5);
    expect(previewJson.diff.changes.some((c) => c.taskId === taskWithDep.id)).toBe(false);

    const applyRes = await relocationPost(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'recompute_apply',
          planId,
          anchors: {
            decision_on: '2026-06-01',
            notice_given_on: '2026-06-05',
            last_working_day: '2026-08-18',
            relieving_date: '2026-08-18',
            move_out_date: '2026-08-22',
            move_in_date: '2026-08-28',
            joining_date: '2026-09-01',
          },
        }),
      }),
    );
    expect(applyRes.status).toBe(200);

    // 9. Data minimisation rejects raw PAN on cost creation, accepts clean cost
    const badCost = await relocationPost(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'create_cost',
          planId,
          category: 'Movers & Packers',
          item: 'Full truckload',
          estimate: 65000,
          actual: 62000,
          notes: 'Landlord PAN ABCDE1234F',
        }),
      }),
    );
    expect(badCost.status).toBe(400);

    const goodCost = await relocationPost(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'create_cost',
          planId,
          category: 'Movers & Packers',
          item: 'Intercity household shifting + transit insurance',
          estimate: 65000,
          actual: 62000,
          who_pays: 'employer',
          reimbursable: true,
          claim_status: 'submitted',
          receipt_ref: 'Vault: Movers GST Invoice',
        }),
      }),
    );
    expect(goodCost.status).toBe(201);

    // 10. Export requires Level 3 Admin elevation (blocked with 403 at Level 2 only)
    const exportBlocked = await relocationGet(
      new NextRequest(`${BASE}/api/relocation?action=export&planId=${planId}`, {
        method: 'GET',
        headers,
      }),
    );
    expect(exportBlocked.status).toBe(403);

    // Elevate to Level 3 Admin -> Export succeeds 200
    const elevateRes = await adminElevatePost(
      new NextRequest(`${BASE}/api/admin/elevate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ password: adminPass }),
      }),
    );
    expect(elevateRes.status).toBe(200);

    const exportOk = await relocationGet(
      new NextRequest(`${BASE}/api/relocation?action=export&planId=${planId}`, {
        method: 'GET',
        headers,
      }),
    );
    expect(exportOk.status).toBe(200);
    const exportedBundle = (await exportOk.json()) as {
      ok: boolean;
      plan: Record<string, unknown>;
      tasks: Array<Record<string, unknown>>;
      costs: Array<Record<string, unknown>>;
    };
    expect(exportedBundle.ok).toBe(true);
    expect(exportedBundle.tasks.length).toBe(genJson.tasks.length);
    expect(exportedBundle.costs).toHaveLength(1);

    // 11. Import exported bundle -> creates a new plan with remapped dependency UUIDs and costs
    const importRes = await relocationPost(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'import_bundle',
          plan: { ...exportedBundle.plan, title: 'Imported Kolkata to Bengaluru Copy' },
          tasks: exportedBundle.tasks,
          costs: exportedBundle.costs,
        }),
      }),
    );
    expect(importRes.status).toBe(201);
    const importJson = (await importRes.json()) as {
      ok: boolean;
      plan: { id: string; title: string };
      importedTasksCount: number;
      importedCostsCount: number;
    };
    expect(importJson.plan.id).not.toBe(planId);
    expect(importJson.importedTasksCount).toBe(exportedBundle.tasks.length);
    expect(importJson.importedCostsCount).toBe(1);

    // Verify imported plan bundle reads cleanly with remapped dependencies
    const readImported = await relocationGet(
      new NextRequest(`${BASE}/api/relocation?planId=${importJson.plan.id}`, {
        method: 'GET',
        headers,
      }),
    );
    expect(readImported.status).toBe(200);
    const importedData = (await readImported.json()) as {
      tasks: Array<{ id: string; depends_on: string[] }>;
      costs: Array<{ item: string }>;
    };
    const importedIds = new Set(importedData.tasks.map((t) => t.id));
    const tasksWithDeps = importedData.tasks.filter((t) => t.depends_on.length > 0);
    expect(tasksWithDeps.length).toBeGreaterThan(0);
    for (const t of tasksWithDeps) {
      for (const depId of t.depends_on) {
        expect(importedIds.has(depId)).toBe(true);
      }
    }
    expect(importedData.costs[0].item).toContain('Intercity household shifting');

    // Clean delete test
    const delRes = await relocationDelete(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ entity: 'plan', id: importJson.plan.id }),
      }),
    );
    expect(delRes.status).toBe(200);
  }, 45_000);
});
