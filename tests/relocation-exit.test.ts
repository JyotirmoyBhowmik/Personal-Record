import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_EXIT_SETTLEMENT_REFERENCE } from '../src/lib/admin-types';
import {
  addWorkingDaysIso,
  buildEscalationDrafts,
  calculateGratuity,
  calculateLeaveEncashment,
  calculateNoticeShortfall,
  calculateProRataSalary,
  calculateProRataVariable,
  calculateRelocationClawback,
  computeExitClocks,
  computeLastWorkingDay,
  reconcileFnfStatement,
  type FnfItemLike,
} from '../src/lib/relocation-exit-engine';
import { isSensitiveModuleSlug } from '../src/lib/sensitive-modules';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { clearAllCachedSessions, hashPassword } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME } from '../src/lib/auth-token';
import { aggregateReminders, applyReminderAction } from '../src/lib/reminder-sources';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as sensitivePost } from '../app/api/auth/sensitive/route';
import { POST as relocationPost } from '../app/api/relocation/route';
import {
  DELETE as exitDelete,
  GET as exitGet,
  PATCH as exitPatch,
  POST as exitPost,
} from '../app/api/relocation/exit/route';

const BASE = 'https://personal.jyotirmoyb.com';

describe('Exit & Settlement Pure Calculators (Decimal.js) & Edge Cases', () => {
  it('calculates Gratuity with 6-month rounding, 5-year threshold, fixed-term pro-rata, and ₹20L statutory cap', () => {
    // 1. Ineligible regular employee (< 5 years, 4y 5m does not round up)
    const inelig = calculateGratuity({
      lastDrawnBasic: 100000,
      lastDrawnDa: 0,
      completedYears: 4,
      extraMonths: 5,
      employmentType: 'regular',
      roundingRule: 'gt_6',
    });
    expect(inelig.eligible).toBe(false);
    expect(inelig.countedYears).toBe(4);
    expect(inelig.cappedAmount).toBe(0);

    // 2. Borderline 4y 7m (> 6 months rounds up to 5 years under gt_6)
    const borderline = calculateGratuity({
      lastDrawnBasic: 100000,
      lastDrawnDa: 4000,
      completedYears: 4,
      extraMonths: 7,
      employmentType: 'regular',
      roundingRule: 'gt_6',
    });
    // (104000 * 15 / 26) * 5 = 60000 * 5 = 300000 exact
    expect(borderline.eligible).toBe(true);
    expect(borderline.countedYears).toBe(5);
    expect(borderline.rawAmount).toBe(300000);
    expect(borderline.cappedAmount).toBe(300000);
    expect(borderline.capApplied).toBe(false);

    // 3. Exact 4y 6m: gt_6 -> 4 (ineligible), gte_6 -> 5 (eligible)
    const exact6Gt = calculateGratuity({
      lastDrawnBasic: 52000,
      lastDrawnDa: 0,
      completedYears: 4,
      extraMonths: 6,
      employmentType: 'regular',
      roundingRule: 'gt_6',
    });
    expect(exact6Gt.eligible).toBe(false);

    const exact6Gte = calculateGratuity({
      lastDrawnBasic: 52000,
      lastDrawnDa: 0,
      completedYears: 4,
      extraMonths: 6,
      employmentType: 'regular',
      roundingRule: 'gte_6',
    });
    expect(exact6Gte.eligible).toBe(true);
    // (52000 * 15 / 26) * 5 = 30000 * 5 = 150000
    expect(exact6Gte.cappedAmount).toBe(150000);

    // 4. Statutory cap of ₹20,00,000 applied on high tenure/salary, and bypassable when applyStatutoryCap=false
    const capped = calculateGratuity({
      lastDrawnBasic: 260000,
      lastDrawnDa: 0,
      completedYears: 20,
      extraMonths: 0,
      employmentType: 'regular',
      applyStatutoryCap: true,
    });
    // Raw: (260000 * 15 / 26) * 20 = 150000 * 20 = 3,000,000 -> capped to 2,000,000
    expect(capped.rawAmount).toBe(3000000);
    expect(capped.capApplied).toBe(true);
    expect(capped.cappedAmount).toBe(2000000);

    const uncapped = calculateGratuity({
      lastDrawnBasic: 260000,
      lastDrawnDa: 0,
      completedYears: 20,
      extraMonths: 0,
      employmentType: 'regular',
      applyStatutoryCap: false,
    });
    expect(uncapped.capApplied).toBe(false);
    expect(uncapped.cappedAmount).toBe(3000000);

    // 5. Fixed-term employee after 1.5 years gets pro-rata gratuity
    const fixedTerm = calculateGratuity({
      lastDrawnBasic: 52000,
      lastDrawnDa: 0,
      completedYears: 1,
      extraMonths: 6,
      employmentType: 'fixed_term',
    });
    // (52000 * 15 / 26) * 1.5 = 30000 * 1.5 = 45000
    expect(fixedTerm.eligible).toBe(true);
    expect(fixedTerm.countedYears).toBe(1.5);
    expect(fixedTerm.cappedAmount).toBe(45000);

    // 6. Fixed-term under 1 year is ineligible
    const fixedInelig = calculateGratuity({
      lastDrawnBasic: 52000,
      lastDrawnDa: 0,
      completedYears: 0,
      extraMonths: 11,
      employmentType: 'fixed_term',
    });
    expect(fixedInelig.eligible).toBe(false);
    expect(fixedInelig.cappedAmount).toBe(0);
  });

  it('calculates Leave Encashment across 26/30 divisors, policy cap, and zero-day edge cases', () => {
    const div26 = calculateLeaveEncashment({
      monthlyWageBase: 78000,
      leaveDays: 20,
      divisor: 26,
      policyCapDays: 30,
    });
    expect(div26.perDayRate).toBe(3000);
    expect(div26.eligibleDays).toBe(20);
    expect(div26.amount).toBe(60000);
    expect(div26.cappedByPolicy).toBe(false);

    const capped30 = calculateLeaveEncashment({
      monthlyWageBase: 90000,
      leaveDays: 45,
      divisor: 30,
      policyCapDays: 30,
    });
    expect(capped30.perDayRate).toBe(3000);
    expect(capped30.eligibleDays).toBe(30);
    expect(capped30.amount).toBe(90000);
    expect(capped30.cappedByPolicy).toBe(true);

    const zeroDays = calculateLeaveEncashment({
      monthlyWageBase: 90000,
      leaveDays: 0,
      divisor: 26,
    });
    expect(zeroDays.amount).toBe(0);
  });

  it('calculates Notice Shortfall, Pro-Rata Salary (incl. Feb 28/29 & clamping), Pro-Rata Variable, and Relocation Clawback', () => {
    const notice = calculateNoticeShortfall({
      monthlyBase: 90000,
      shortfallDays: 12,
      divisor: 30,
    });
    expect(notice.perDayRate).toBe(3000);
    expect(notice.recoveryAmount).toBe(36000);

    // Pro-rata salary in 28-day Feb + clamping above month length
    const feb = calculateProRataSalary({
      monthlyGross: 140000,
      workedDays: 14,
      totalDaysInMonth: 28,
    });
    expect(feb.perDayRate).toBe(5000);
    expect(feb.amount).toBe(70000);

    const clamped = calculateProRataSalary({
      monthlyGross: 150000,
      workedDays: 35,
      totalDaysInMonth: 30,
    });
    expect(clamped.clampedWorkedDays).toBe(30);
    expect(clamped.amount).toBe(150000);

    // Pro-rata variable with performance multiplier
    const variable = calculateProRataVariable({
      annualTargetVariable: 240000,
      eligibleMonths: 9,
      cycleMonths: 12,
      performanceFactorPct: 110,
    });
    // 240000 * 0.75 * 1.1 = 198000
    expect(variable.proRataFraction).toBe(0.75);
    expect(variable.amount).toBe(198000);

    // Relocation clawback: pro-rata, full-cliff, and commitment met
    const proRataClawback = calculateRelocationClawback({
      totalBonusOrRelocationPaid: 120000,
      monthsServed: 8,
      requiredMonths: 12,
      mode: 'pro_rata',
    });
    expect(proRataClawback.clawbackApplies).toBe(true);
    expect(proRataClawback.unservedMonths).toBe(4);
    expect(proRataClawback.clawbackAmount).toBe(40000);

    const fullCliff = calculateRelocationClawback({
      totalBonusOrRelocationPaid: 120000,
      monthsServed: 11,
      requiredMonths: 12,
      mode: 'full_cliff',
    });
    expect(fullCliff.clawbackApplies).toBe(true);
    expect(fullCliff.clawbackAmount).toBe(120000);

    const servedEnough = calculateRelocationClawback({
      totalBonusOrRelocationPaid: 120000,
      monthsServed: 12,
      requiredMonths: 12,
      mode: 'pro_rata',
    });
    expect(servedEnough.clawbackApplies).toBe(false);
    expect(servedEnough.clawbackAmount).toBe(0);
  });
});

describe('Two Statutory Clocks, F&F Reconciliation & Escalation Drafts', () => {
  it('computes Last Working Day and Both Clocks (skipping weekends & holidays, selectable start modes, company policy comparison)', () => {
    // Notice on 2026-06-01 for 60 days inclusive -> 2026-07-30
    expect(computeLastWorkingDay('2026-06-01', 60)).toBe('2026-07-30');
    expect(computeLastWorkingDay('2026-06-01', 0)).toBe('2026-06-01');
    expect(computeLastWorkingDay(null, 60)).toBeNull();

    // Friday 2026-07-31 + 2 working days skips Sat Aug 1 & Sun Aug 2 -> Tuesday 2026-08-04
    expect(addWorkingDaysIso('2026-07-31', 2)).toBe('2026-08-04');
    // With Monday 2026-08-03 as holiday -> Wednesday 2026-08-05
    expect(addWorkingDaysIso('2026-07-31', 2, new Set(['2026-08-03']))).toBe('2026-08-05');

    // Mode 1: default last_working_day, evaluated on 2026-08-05 (Clock A overdue by 1d, Clock B on track)
    const clocksLwd = computeExitClocks(
      {
        lastWorkingDay: '2026-07-31',
        relievingDate: '2026-08-01',
        clockAStartMode: 'last_working_day',
        companyFnfPolicyDays: 45,
      },
      '2026-08-05',
      DEFAULT_EXIT_SETTLEMENT_REFERENCE,
    );
    expect(clocksLwd.clockA.startDate).toBe('2026-07-31');
    expect(clocksLwd.clockA.dueDate).toBe('2026-08-04');
    expect(clocksLwd.clockA.status).toBe('overdue');
    expect(clocksLwd.clockA.daysLeft).toBe(-1);
    expect(clocksLwd.clockA.companyPolicyDueDate).toBe('2026-09-14');
    expect(clocksLwd.clockA.verify).toBe(true);

    // Clock B defaults to relievingDate (2026-08-01) + 30 calendar days -> 2026-08-31
    expect(clocksLwd.clockB.startDate).toBe('2026-08-01');
    expect(clocksLwd.clockB.dueDate).toBe('2026-08-31');
    expect(clocksLwd.clockB.status).toBe('on_track');
    expect(clocksLwd.clockB.daysLeft).toBe(26);

    // Mode 2: custom start date on Clock A
    const clocksCustom = computeExitClocks(
      {
        lastWorkingDay: '2026-07-31',
        relievingDate: '2026-08-01',
        clockAStartMode: 'custom',
        clockACustomStart: '2026-08-03',
        companyFnfPolicyDays: 30,
      },
      '2026-08-05',
      DEFAULT_EXIT_SETTLEMENT_REFERENCE,
    );
    expect(clocksCustom.clockA.startDate).toBe('2026-08-03');
    expect(clocksCustom.clockA.dueDate).toBe('2026-08-05');
    expect(clocksCustom.clockA.status).toBe('due_today');
    expect(clocksCustom.clockA.daysLeft).toBe(0);
  });

  it('reconciles F&F statement lines, flags credit variances & unexplained employer deductions, and builds 5 escalation drafts', () => {
    const items: FnfItemLike[] = [
      {
        id: '1',
        component_type: 'final_salary',
        label: 'Final Salary',
        direction: 'credit',
        expected_amount: 100000,
        statement_amount: 100000,
        actual_amount: 100000,
        status: 'received',
      },
      {
        id: '2',
        component_type: 'leave_encashment',
        label: 'Leave Encashment',
        direction: 'credit',
        expected_amount: 60000,
        statement_amount: 45000, // ₹15,000 shortfall on statement
        actual_amount: 45000,
        status: 'statement_received',
      },
      {
        id: '3',
        component_type: 'notice_pay_recovery',
        label: 'Notice Recovery',
        direction: 'deduction',
        expected_amount: 10000,
        statement_amount: 10000,
        actual_amount: 10000,
        status: 'statement_received',
      },
      {
        id: '4',
        component_type: 'other',
        label: 'Mystery Asset Recovery',
        direction: 'deduction',
        expected_amount: 0,
        statement_amount: 8500, // Unexplained deduction!
        actual_amount: 8500,
        status: 'disputed',
      },
    ];

    const recon = reconcileFnfStatement(items);
    expect(recon.expectedCredits).toBe(160000);
    expect(recon.expectedDeductions).toBe(10000);
    expect(recon.expectedNet).toBe(150000);

    expect(recon.statementCredits).toBe(145000);
    expect(recon.statementDeductions).toBe(18500);
    expect(recon.statementNet).toBe(126500);
    expect(recon.netStatementVariance).toBe(-23500);

    expect(recon.discrepancyCount).toBe(2);
    expect(recon.unexplainedDeductionCount).toBe(1);
    expect(recon.lines.find((l) => l.id === '1')?.hasDiscrepancy).toBe(false);
    expect(recon.lines.find((l) => l.id === '2')?.hasDiscrepancy).toBe(true);
    expect(recon.lines.find((l) => l.id === '4')?.isUnexplainedDeduction).toBe(true);

    const clocks = computeExitClocks(
      { lastWorkingDay: '2026-07-31', relievingDate: '2026-07-31' },
      '2026-08-05',
    );
    const drafts = buildEscalationDrafts({
      planTitle: 'Bengaluru to Pune Move',
      lastWorkingDay: '2026-07-31',
      relievingDate: '2026-07-31',
      expectedNetInr: recon.expectedNet,
      clocks,
      discrepancySummary: 'Leave Encashment short by ₹15,000',
    });
    expect(drafts).toHaveLength(5);
    expect(drafts.map((d) => d.key)).toEqual([
      'day_of',
      'hr_polite',
      'payroll_followup',
      'grievance',
      'official_channels',
    ]);
    expect(drafts[1].body).toContain('Leave Encashment short by ₹15,000');
    expect(drafts[4].isNoteOnly).toBe(true);
    expect(drafts[4].body).toContain('EPFiGMS');
  });
});

describe('Migration 0050 Idempotency & Rollback Verification', () => {
  it('runs 0050_relocation_exit_settlement.sql twice idempotently on fresh Postgres after 0049 and rolls back cleanly', async () => {
    const pg = new PGlite();
    const sql49 = await fs.readFile(
      path.join(process.cwd(), 'db', 'migrations', '0049_relocation_life_events.sql'),
      'utf8',
    );
    const sql50 = await fs.readFile(
      path.join(process.cwd(), 'db', 'migrations', '0050_relocation_exit_settlement.sql'),
      'utf8',
    );

    await pg.exec(sql49);
    // Run 0050 FIRST time
    await pg.exec(sql50);
    // Run 0050 SECOND time (must be 100% idempotent)
    await pg.exec(sql50);

    // Insert parent relocation plan + child exit records to confirm FK, CHECK & FTS tsvector
    const planRes = await pg.query<{ id: string }>(
      `insert into relocation_plans (title, origin_city, dest_city)
       values ('Migration 0050 Test', 'Bengaluru', 'Hyderabad')
       returning id::text`,
    );
    const planId = planRes.rows[0].id;

    await pg.query(
      `insert into relocation_exit_plans (plan_id, notice_period_days, notes)
       values ($1::uuid, 60, 'Gratuity continuity confirmed')`,
      [planId],
    );
    await pg.query(
      `insert into relocation_handover_items (plan_id, category, title, receiver_name)
       values ($1::uuid, 'credential', 'Rotate production API keys', 'Ananya')`,
      [planId],
    );
    await pg.query(
      `insert into relocation_fnf_items (plan_id, component_type, label, direction, expected_amount)
       values ($1::uuid, 'gratuity', 'Gratuity Payout', 'credit', 300000)`,
      [planId],
    );

    const ftsExit = await pg.query<{ id: string }>(
      `select id::text from relocation_exit_plans where search_vector @@ plainto_tsquery('english', 'gratuity')`,
    );
    const ftsHo = await pg.query<{ id: string }>(
      `select id::text from relocation_handover_items where search_vector @@ plainto_tsquery('english', 'Rotate API')`,
    );
    const ftsFnf = await pg.query<{ id: string }>(
      `select id::text from relocation_fnf_items where search_vector @@ plainto_tsquery('english', 'Gratuity')`,
    );
    expect(ftsExit.rows).toHaveLength(1);
    expect(ftsHo.rows).toHaveLength(1);
    expect(ftsFnf.rows).toHaveLength(1);

    // Verify documented ROLLBACK cleanly removes all 3 exit tables
    await pg.exec(`
      drop table if exists relocation_fnf_items cascade;
      drop table if exists relocation_handover_items cascade;
      drop table if exists relocation_exit_plans cascade;
    `);
    const remaining = await pg.query<{ tablename: string }>(
      `select tablename from pg_tables
       where schemaname = 'public'
         and tablename in ('relocation_exit_plans', 'relocation_handover_items', 'relocation_fnf_items')`,
    );
    expect(remaining.rows).toHaveLength(0);
    await pg.close();
  }, 30_000);
});

describe('Exit & Settlement Level 2 API (/api/relocation/exit) & ReminderSource', () => {
  const origEnv = {
    SITE_PASSWORD_HASH: process.env.SITE_PASSWORD_HASH,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
    SESSION_SECRET: process.env.SESSION_SECRET,
    CONFIG_ENCRYPTION_KEY: process.env.CONFIG_ENCRYPTION_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    LOGIN_FIXED_DELAY_MS: process.env.LOGIN_FIXED_DELAY_MS,
  };
  const sitePass = 'ExitSitePass!2026';
  const adminPass = 'ExitAdminPass!2026';
  const level2Code = '9842-Exit-L2';
  let siteHash = '';
  let adminHash = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.CONFIG_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    process.env.SESSION_SECRET = 'relocation_exit_test_session_secret_32_bytes';
    await ensureDatabaseMigrated();
    siteHash = await hashPassword(sitePass);
    adminHash = await hashPassword(adminPass);
  }, 45_000);

  beforeEach(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.SITE_PASSWORD_HASH = siteHash;
    process.env.ADMIN_PASSWORD_HASH = adminHash;
    process.env.SESSION_SECRET = 'relocation_exit_test_session_secret_32_bytes';
    process.env.LOGIN_FIXED_DELAY_MS = '1';
    await executeSql('delete from ip_failures');
    await executeSql('delete from ip_blocks');
    await executeSql('delete from auth_attempts');
    await executeSql('delete from audit_log');
    await executeSql('delete from sessions');
    await executeSql('delete from relocation_fnf_items');
    await executeSql('delete from relocation_handover_items');
    await executeSql('delete from relocation_exit_plans');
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

  async function loginHeaders(ip = '198.51.100.91') {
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

  it('enforces Level 2 sensitivity slugs, 401/403/CSRF gates, data minimisation, CRUD, calculator apply, and reminders (unlocked vs redacted)', async () => {
    // Verify sensitive registry mapping for all 3 exit sub-slugs
    expect(isSensitiveModuleSlug('relocation-exit-plans')).toBe(true);
    expect(isSensitiveModuleSlug('relocation-handover-items')).toBe(true);
    expect(isSensitiveModuleSlug('relocation-fnf-items')).toBe(true);

    const fakePlanId = crypto.randomUUID();

    // 1. Unauthenticated -> 401
    const unauth = await exitGet(
      new NextRequest(`${BASE}/api/relocation/exit?planId=${fakePlanId}`, { method: 'GET' }),
    );
    expect(unauth.status).toBe(401);

    // 2. Level 1 without Level 2 -> 403
    const headers = await loginHeaders();
    const l1Denied = await exitGet(
      new NextRequest(`${BASE}/api/relocation/exit?planId=${fakePlanId}`, {
        method: 'GET',
        headers,
      }),
    );
    expect(l1Denied.status).toBe(403);

    // 3. Unlock Level 2
    const unlockRes = await sensitivePost(
      new NextRequest(`${BASE}/api/auth/sensitive`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'unlock', code: level2Code }),
      }),
    );
    expect(unlockRes.status).toBe(200);

    // 4. Create parent Relocation Plan with legal_entity_change = true
    const createPlanRes = await relocationPost(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'generate_plan',
          title: 'Bengaluru to Mumbai Exit Test',
          origin_city: 'Bengaluru',
          origin_state: 'Karnataka',
          dest_city: 'Mumbai',
          dest_state: 'Maharashtra',
          scenario: { employer_change: true, legal_entity_change: true },
        }),
      }),
    );
    expect(createPlanRes.status).toBe(201);
    const { plan } = (await createPlanRes.json()) as { plan: { id: string } };
    const planId = plan.id;

    // 5. Missing CSRF on POST -> 403
    const noCsrfHeaders = { ...headers } as Record<string, string>;
    delete noCsrfHeaders['x-csrf-token'];
    const csrfBlocked = await exitPost(
      new NextRequest(`${BASE}/api/relocation/exit`, {
        method: 'POST',
        headers: noCsrfHeaders,
        body: JSON.stringify({ action: 'seed_default_fnf', planId }),
      }),
    );
    expect(csrfBlocked.status).toBe(403);

    // 6. Data minimisation rejects raw PAN in exit notes
    const panRejected = await exitPost(
      new NextRequest(`${BASE}/api/relocation/exit`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'upsert_exit_plan',
          planId,
          notes: 'My PAN is ABCDE1234F',
        }),
      }),
    );
    expect(panRejected.status).toBe(400);
    const panErr = await panRejected.json();
    expect(panErr.error?.code).toBe('DATA_MINIMISATION');

    // 7. Upsert Exit Plan with dates + auto-masked UAN/Claim/PRAN + insurance gap + missing tax docs
    const upsertRes = await exitPost(
      new NextRequest(`${BASE}/api/relocation/exit`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'upsert_exit_plan',
          planId,
          resignation_letter_date: '2026-06-01',
          notice_period_days: 60,
          buyout_option: 'partial_buyout',
          buyout_cost: 25000,
          last_working_day: '2026-07-31',
          leave_balance_days: 18,
          early_release_status: 'requested',
          relieving_date: '2026-07-31',
          company_fnf_policy_days: 45,
          clock_a_start_mode: 'last_working_day',
          pf_uan_checklist: {
            uanLast4: '100987654321',
            claimIdLast4: 'CLM99887766',
            uanActive: true,
            kycSeeded: true,
            employerExitDateFiled: false,
          },
          insurance_benefits: {
            groupHealthEndDate: '2026-07-31',
            newEmployerEnrolmentDeadline: '2026-08-15',
            gapCoverSecured: false,
            npsPranLast4: '110022334455',
          },
          syncAnchors: true,
        }),
      }),
    );
    expect(upsertRes.status).toBe(200);

    // 8. Create handover item
    const hoRes = await exitPost(
      new NextRequest(`${BASE}/api/relocation/exit`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'create_handover',
          planId,
          category: 'project',
          title: 'Hand over payment reconciliation service',
          receiver_name: 'Karthik',
          due_date: '2026-07-28',
          linked_module: 'operations',
        }),
      }),
    );
    expect(hoRes.status).toBe(201);
    const { handoverItem } = (await hoRes.json()) as { handoverItem: { id: string } };

    // 9. Seed 10 default F&F components + apply calculator output + enter discrepant employer statement
    const seedRes = await exitPost(
      new NextRequest(`${BASE}/api/relocation/exit`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'seed_default_fnf', planId }),
      }),
    );
    expect(seedRes.status).toBe(201);
    const seedJson = await seedRes.json();
    expect(seedJson.created).toBe(10);

    const applyCalcRes = await exitPost(
      new NextRequest(`${BASE}/api/relocation/exit`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'apply_calculator_to_fnf',
          planId,
          component_type: 'gratuity',
          label: 'Gratuity',
          direction: 'credit',
          expected_amount: 300000,
          notes: 'Decimal.js calculated gratuity',
        }),
      }),
    );
    expect(applyCalcRes.status).toBe(200);
    const { fnfItem: gratuityFnf } = (await applyCalcRes.json()) as {
      fnfItem: { id: string; expected_amount: number };
    };
    expect(gratuityFnf.expected_amount).toBe(300000);

    const patchFnfRes = await exitPatch(
      new NextRequest(`${BASE}/api/relocation/exit`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          entity: 'fnf',
          id: gratuityFnf.id,
          statement_amount: 250000,
          status: 'statement_received',
        }),
      }),
    );
    expect(patchFnfRes.status).toBe(200);

    // 10. GET bundle verifies masked IDs, legalEntityChange, live clocks & reconciliation
    const getRes = await exitGet(
      new NextRequest(`${BASE}/api/relocation/exit?planId=${planId}`, {
        method: 'GET',
        headers,
      }),
    );
    expect(getRes.status).toBe(200);
    const bundle = await getRes.json();
    expect(bundle.legalEntityChange).toBe(true);
    expect(bundle.exitPlan.pf_uan_checklist.uanLast4).toBe('XXXX-4321');
    expect(bundle.exitPlan.pf_uan_checklist.claimIdLast4).toBe('XXXX-7766');
    expect(bundle.exitPlan.insurance_benefits.npsPranLast4).toBe('XXXX-4455');
    expect(bundle.clocks.clockA.dueDate).toBe('2026-08-04');
    expect(bundle.clocks.clockB.dueDate).toBe('2026-08-30');
    expect(bundle.reconciliation.discrepancyCount).toBeGreaterThanOrEqual(1);
    expect(bundle.reconciliation.netStatementVariance).toBe(-50000);

    // 11. ReminderSource emits Exit & Settlement reminders when Level 2 unlocked & redacts when locked
    const unlockedRem = await aggregateReminders({
      level2Unlocked: true,
      moduleFilter: 'relocation-exit-settlement',
      from: '2026-07-01',
      to: '2026-09-30',
      now: new Date('2026-07-26T06:00:00Z'),
    });
    const titles = unlockedRem.items.map((i) => i.title);
    expect(titles.some((t) => t.includes('Last Working Day'))).toBe(true);
    expect(titles.some((t) => t.includes('Clock A'))).toBe(true);
    expect(titles.some((t) => t.includes('Clock B'))).toBe(true);
    expect(titles.some((t) => t.toLowerCase().includes('group health cover ends'))).toBe(true);
    expect(titles.some((t) => t.toLowerCase().includes('enrolment deadline'))).toBe(true);
    expect(titles.some((t) => t.includes('payment reconciliation service'))).toBe(true);
    expect(unlockedRem.items.every((i) => i.deepLink === '/personal/life-events/relocation?tab=exit')).toBe(true);

    const lockedRem = await aggregateReminders({
      level2Unlocked: false,
      moduleFilter: 'relocation-exit-settlement',
      from: '2026-07-01',
      to: '2026-09-30',
      now: new Date('2026-07-26T06:00:00Z'),
    });
    expect(lockedRem.items.length).toBe(unlockedRem.items.length);
    expect(lockedRem.items.every((i) => i.sensitive === true && i.locked === true)).toBe(true);
    expect(lockedRem.items.every((i) => !i.title.includes('payment reconciliation'))).toBe(true);

    // 12. Reminder action marks handover verified/done & DELETE archives F&F line
    const actionRes = await applyReminderAction({
      actionTarget: 'relocation_handover_items',
      recordId: handoverItem.id,
      action: 'done',
    });
    expect(actionRes.ok).toBe(true);

    const delRes = await exitDelete(
      new NextRequest(`${BASE}/api/relocation/exit`, {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ entity: 'fnf', id: gratuityFnf.id }),
      }),
    );
    expect(delRes.status).toBe(200);
  }, 45_000);
});
