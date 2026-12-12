import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_REFERENCE_DATA,
  DEFAULT_STATE_STAMP_DUTY_REFERENCE,
} from '../src/lib/admin-types';
import {
  DEFAULT_DECISION_AID,
  DEFAULT_OLD_HOME_EXIT,
  computeDecisionAid,
  computeDepositSummary,
  computeHousingBudgetMeter,
  computeNoticeDueDate,
  lookupStateStampDuty,
  scoreListing,
} from '../src/lib/relocation-housing-engine';
import { isSensitiveModuleSlug } from '../src/lib/sensitive-modules';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { clearAllCachedSessions, hashPassword } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME } from '../src/lib/auth-token';
import { computeLiveNetWorthBreakdown } from '../src/lib/net-worth-server';
import { aggregateReminders } from '../src/lib/reminder-sources';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as sensitivePost } from '../app/api/auth/sensitive/route';
import { POST as relocationPost } from '../app/api/relocation/route';
import { POST as rolePayPost } from '../app/api/relocation/role-pay/route';
import {
  DELETE as housingDelete,
  GET as housingGet,
  PATCH as housingPatch,
  POST as housingPost,
} from '../app/api/relocation/housing/route';

const BASE = 'https://personal.jyotirmoyb.com';

describe('Relocation Housing — Pure Engine (Scoring, Budget Meter, Deposit, Notice Date, Decision Aid, Reference Data)', () => {
  it('computes weighted listing score accurately with user-defined weights', () => {
    const res = scoreListing(
      { cost: 4, commute: 5, safety: 4, amenities: 3, space: 4, society: 5 },
      { cost: 30, commute: 30, safety: 20, amenities: 10, space: 5, society: 5 },
    );
    // (4/5*30 + 5/5*30 + 4/5*20 + 3/5*10 + 4/5*5 + 5/5*5) = 24 + 30 + 16 + 6 + 4 + 5 = 85
    expect(res.weightedScore).toBe(85);
    expect(res.totalWeight).toBe(100);
    expect(res.breakdown).toHaveLength(6);

    // Non-100 weights normalize cleanly
    const res2 = scoreListing(
      { cost: 5, commute: 0, safety: 0, amenities: 0, space: 0, society: 0 },
      { cost: 1, commute: 1, safety: 0, amenities: 0, space: 0, society: 0 },
    );
    expect(res2.weightedScore).toBe(50);
  });

  it('computes Housing Budget Meter with and without Role & Pay HRA tax effect', () => {
    const withoutHra = computeHousingBudgetMeter({
      monthlyRentInr: 45_000,
      monthlyMaintenanceInr: 5_000,
      monthlyUtilitiesInr: 5_000,
      monthlyInHandIncomeInr: 150_000,
      monthlyHraTaxSavingInr: 10_000,
      useHraEffect: false,
    });
    expect(withoutHra.totalMonthlyHousingCostInr).toBe(55_000);
    expect(withoutHra.hraTaxOffsetMonthlyInr).toBe(0);
    expect(withoutHra.effectiveMonthlyHousingCostInr).toBe(55_000);
    expect(withoutHra.effectiveHousingPctOfIncome).toBe(36.67);
    expect(withoutHra.status).toBe('stretch');

    const withHra = computeHousingBudgetMeter({
      monthlyRentInr: 45_000,
      monthlyMaintenanceInr: 5_000,
      monthlyUtilitiesInr: 5_000,
      monthlyInHandIncomeInr: 150_000,
      monthlyHraTaxSavingInr: 10_000,
      useHraEffect: true,
    });
    expect(withHra.hraTaxOffsetMonthlyInr).toBe(10_000);
    expect(withHra.effectiveMonthlyHousingCostInr).toBe(45_000);
    expect(withHra.effectiveHousingPctOfIncome).toBe(30);
    expect(withHra.remainingMonthlyIncomeInr).toBe(105_000);
    expect(withHra.status).toBe('comfortable');

    const overBudget = computeHousingBudgetMeter({
      monthlyRentInr: 65_000,
      monthlyMaintenanceInr: 5_000,
      monthlyUtilitiesInr: 5_000,
      monthlyInHandIncomeInr: 150_000,
      useHraEffect: false,
    });
    expect(overBudget.effectiveHousingPctOfIncome).toBe(50);
    expect(overBudget.status).toBe('over_budget');
  });

  it('computes landlord notice due date from move_out_date and lease notice period', () => {
    const onTrack = computeNoticeDueDate({
      moveOutDate: '2026-08-31',
      leaseNoticePeriodDays: 30,
      todayIso: '2026-07-15',
    });
    expect(onTrack.computedDueDate).toBe('2026-08-01');
    expect(onTrack.effectiveDueDate).toBe('2026-08-01');
    expect(onTrack.daysUntilDue).toBe(17);
    expect(onTrack.status).toBe('on_track');

    const dueSoon = computeNoticeDueDate({
      moveOutDate: '2026-08-31',
      leaseNoticePeriodDays: 30,
      todayIso: '2026-07-28',
    });
    expect(dueSoon.status).toBe('due_soon');

    const overdue = computeNoticeDueDate({
      moveOutDate: '2026-08-31',
      leaseNoticePeriodDays: 30,
      todayIso: '2026-08-05',
    });
    expect(overdue.daysUntilDue).toBe(-4);
    expect(overdue.status).toBe('overdue');

    const acked = computeNoticeDueDate({
      moveOutDate: '2026-08-31',
      leaseNoticePeriodDays: 30,
      noticeSentDate: '2026-07-29',
      noticeAcknowledged: true,
      todayIso: '2026-08-05',
    });
    expect(acked.status).toBe('acknowledged');
  });

  it('tracks deposit deductions, partial refunds, and zeroes receivable once received', () => {
    const partial = computeDepositSummary({
      ...DEFAULT_OLD_HOME_EXIT.deposit,
      amountInr: 180_000,
      deductions: [
        { id: 'd1', label: 'Painting', amountInr: 15_000, disputed: false, notes: '' },
        { id: 'd2', label: 'Deep clean', amountInr: 5_000, disputed: true, notes: '' },
      ],
      status: 'partial_received',
      receivedAmountInr: 100_000,
    });
    expect(partial.grossDepositInr).toBe(180_000);
    expect(partial.totalDeductionsInr).toBe(20_000);
    expect(partial.disputedDeductionsInr).toBe(5_000);
    expect(partial.netExpectedRefundInr).toBe(160_000);
    expect(partial.outstandingReceivableInr).toBe(60_000);

    const closed = computeDepositSummary({
      ...DEFAULT_OLD_HOME_EXIT.deposit,
      amountInr: 180_000,
      deductions: [{ id: 'd1', label: 'Painting', amountInr: 15_000, disputed: false, notes: '' }],
      status: 'received',
      receivedAmountInr: 165_000,
    });
    expect(closed.outstandingReceivableInr).toBe(0);
  });

  it('computes Decision Aid cost of capital on blocked deposit explicitly', () => {
    const summary = computeDecisionAid({
      annualCostOfCapitalPct: 8,
      options: [
        {
          ...DEFAULT_DECISION_AID.options[0],
          key: 'company_housing',
          monthlyRentInr: 15_000,
          monthlyMaintenanceInr: 0,
          monthlyUtilitiesInr: 3_000,
          depositBlockedInr: 0,
          brokerageOrSetupInr: 0,
          movingCostInr: 10_000,
          flexibilityScore: 4,
        },
        {
          ...DEFAULT_DECISION_AID.options[1],
          key: 'rent_now',
          monthlyRentInr: 40_000,
          monthlyMaintenanceInr: 4_000,
          monthlyUtilitiesInr: 5_000,
          depositBlockedInr: 300_000,
          brokerageOrSetupInr: 40_000,
          movingCostInr: 30_000,
          flexibilityScore: 3,
        },
      ],
    });
    const rentRow = summary.rows.find((r) => r.key === 'rent_now')!;
    // 300,000 * 8% = 24,000/yr = 2,000/mo cost of capital
    expect(rentRow.annualCostOfCapitalInr).toBe(24_000);
    expect(rentRow.monthlyCostOfCapitalInr).toBe(2_000);
    expect(rentRow.monthlyDirectCostInr).toBe(49_000);
    expect(rentRow.allInMonthlyCostInr).toBe(51_000);
    // Upfront cash = 300k deposit + 40k brokerage + 30k moving + 40k rent + 4k maint = 414,000
    expect(rentRow.upfrontCashNeededInr).toBe(414_000);
    expect(summary.lowestAllInMonthlyKey).toBe('company_housing');
    expect(summary.lowestUpfrontCashKey).toBe('company_housing');
  });

  it('loads state stamp duty & registration reference data with Verify flag and lastVerified date', () => {
    expect(DEFAULT_STATE_STAMP_DUTY_REFERENCE.length).toBeGreaterThanOrEqual(15);
    expect(DEFAULT_REFERENCE_DATA.stateStampDutyRegistration?.length).toBeGreaterThanOrEqual(15);

    const mh = lookupStateStampDuty('Maharashtra');
    expect(mh.state).toBe('Maharashtra');
    expect(mh.verify).toBe(true);
    expect(mh.policeVerificationRequired).toBe(true);
    expect(mh.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(mh.eStampPortal).toContain('IGR Maharashtra');

    const ka = lookupStateStampDuty('Karnataka');
    expect(ka.state).toBe('Karnataka');
    expect(ka.verify).toBe(true);

    const fallback = lookupStateStampDuty('Sikkim');
    expect(fallback.verify).toBe(true);
    expect(fallback.source).toContain('Registration Act');

    // Sensitive module registry enforces Level 2 for housing sub-slugs
    expect(isSensitiveModuleSlug('relocation-housing-plans')).toBe(true);
    expect(isSensitiveModuleSlug('relocation-housing-listings')).toBe(true);
  });
});

describe('Migration 0052 Idempotency & Rollback Verification', () => {
  it('runs 0052_relocation_housing.sql twice idempotently and rolls back cleanly', async () => {
    const pg = new PGlite();
    // Minimal parent tables referenced by 0052 foreign keys
    await pg.exec(`
      create table if not exists vault_contacts (id uuid primary key default gen_random_uuid());
      create table if not exists calendar_events (id uuid primary key default gen_random_uuid());
    `);
    const sql49 = await fs.readFile(
      path.join(process.cwd(), 'db', 'migrations', '0049_relocation_life_events.sql'),
      'utf8',
    );
    const sql52 = await fs.readFile(
      path.join(process.cwd(), 'db', 'migrations', '0052_relocation_housing.sql'),
      'utf8',
    );

    await pg.exec(sql49);
    // Run 0052 FIRST time
    await pg.exec(sql52);
    // Run 0052 SECOND time (idempotent)
    await pg.exec(sql52);

    const planRes = await pg.query<{ id: string }>(
      `insert into relocation_plans (title, origin_city, dest_city)
       values ('Migration 0052 Housing Test', 'Mumbai', 'Bengaluru')
       returning id::text`,
    );
    const planId = planRes.rows[0].id;

    await pg.query(
      `insert into relocation_housing_plans (plan_id, old_home_exit, notes)
       values ($1::uuid, '{"landlordName":"Suresh Kulkarni"}'::jsonb, 'Deposit receipt stored in vault')`,
      [planId],
    );
    await pg.query(
      `insert into relocation_housing_listings (plan_id, stage, title, locality, rent)
       values ($1::uuid, 'shortlist', 'Prestige Shantiniketan 2BHK', 'Whitefield', 42000)`,
      [planId],
    );

    const ftsPlan = await pg.query<{ id: string }>(
      `select id::text from relocation_housing_plans where search_vector @@ plainto_tsquery('english', 'Kulkarni')`,
    );
    const ftsListing = await pg.query<{ id: string }>(
      `select id::text from relocation_housing_listings where search_vector @@ plainto_tsquery('english', 'Whitefield')`,
    );
    expect(ftsPlan.rows).toHaveLength(1);
    expect(ftsListing.rows).toHaveLength(1);

    // Clean rollback
    await pg.exec(`
      drop trigger if exists trg_relocation_housing_listings_tsv on relocation_housing_listings;
      drop function if exists trg_relocation_housing_listings_search_vector();
      drop trigger if exists trg_relocation_housing_plans_tsv on relocation_housing_plans;
      drop function if exists trg_relocation_housing_plans_search_vector();
      drop table if exists relocation_housing_listings;
      drop table if exists relocation_housing_plans;
    `);
    const remaining = await pg.query<{ tablename: string }>(
      `select tablename from pg_tables
       where schemaname = 'public'
         and tablename in ('relocation_housing_plans', 'relocation_housing_listings')`,
    );
    expect(remaining.rows).toHaveLength(0);
    await pg.close();
  }, 30_000);
});

describe('Housing Level 2 API (/api/relocation/housing), Net Worth Receivable Feed, Calendar Sync & Redacted Reminders', () => {
  const origEnv = {
    SITE_PASSWORD_HASH: process.env.SITE_PASSWORD_HASH,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
    SESSION_SECRET: process.env.SESSION_SECRET,
    CONFIG_ENCRYPTION_KEY: process.env.CONFIG_ENCRYPTION_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    LOGIN_FIXED_DELAY_MS: process.env.LOGIN_FIXED_DELAY_MS,
  };
  const sitePass = 'HousingSitePass!2026';
  const adminPass = 'HousingAdminPass!2026';
  const level2Code = '8842-Housing-L2';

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

  beforeEach(async () => {
    await executeSql('delete from ip_failures');
    await executeSql('delete from ip_blocks');
    clearAllCachedSessions();
  });

  afterAll(() => {
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  async function loginLevel1(): Promise<{ cookieHeader: string; csrfToken: string }> {
    const ip = `198.51.100.${crypto.randomInt(10, 240)}`;
    const req = new NextRequest(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE,
        'x-vercel-forwarded-for': ip,
      },
      body: JSON.stringify({ password: sitePass }),
    });
    const res = await loginPost(req);
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie')!;
    const sessionVal = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))?.[1];
    const { csrfToken } = (await res.json()) as { csrfToken: string };
    return { cookieHeader: `${SESSION_COOKIE_NAME}=${sessionVal}`, csrfToken };
  }

  async function loginLevel2(): Promise<{ cookieHeader: string; csrfToken: string }> {
    const l1 = await loginLevel1();
    const ip = `198.51.100.${crypto.randomInt(10, 240)}`;
    const req = new NextRequest(`${BASE}/api/auth/sensitive`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE,
        cookie: l1.cookieHeader,
        'x-csrf-token': l1.csrfToken,
        'x-vercel-forwarded-for': ip,
      },
      body: JSON.stringify({ code: level2Code }),
    });
    const res = await sensitivePost(req);
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') || '';
    const updatedSession = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))?.[1];
    return {
      cookieHeader: updatedSession ? `${SESSION_COOKIE_NAME}=${updatedSession}` : l1.cookieHeader,
      csrfToken: l1.csrfToken,
    };
  }

  it('enforces Level 2 access, CSRF, data minimisation, Net Worth deposit feed, Role & Pay HRA budget meter, Calendar visit scheduling, and Level-2 redacted reminders', async () => {
    const fakePlanId = '00000000-0000-4000-8000-000000000099';

    // 1. Unauthenticated -> 401
    const unauthRes = await housingGet(
      new NextRequest(`${BASE}/api/relocation/housing?planId=${fakePlanId}`, { method: 'GET' }),
    );
    expect(unauthRes.status).toBe(401);

    // 2. Level 1 only -> 403
    const l1 = await loginLevel1();
    const l1Res = await housingGet(
      new NextRequest(`${BASE}/api/relocation/housing?planId=${fakePlanId}`, {
        method: 'GET',
        headers: { cookie: l1.cookieHeader, origin: BASE },
      }),
    );
    expect(l1Res.status).toBe(403);

    // 3. Level 2 unlocked
    const l2 = await loginLevel2();
    const headersL2 = {
      'content-type': 'application/json',
      cookie: l2.cookieHeader,
      'x-csrf-token': l2.csrfToken,
      origin: BASE,
    };

    // Missing CSRF on write -> 403
    const noCsrfRes = await housingPost(
      new NextRequest(`${BASE}/api/relocation/housing`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: l2.cookieHeader, origin: BASE },
        body: JSON.stringify({ action: 'upsert_housing_plan', planId: fakePlanId }),
      }),
    );
    expect(noCsrfRes.status).toBe(403);

    // Create Relocation Plan with move_out_date = 2026-06-30
    const createPlanRes = await relocationPost(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'generate_plan',
          title: 'Pune to Bengaluru Housing Test',
          origin_city: 'Pune',
          origin_state: 'Maharashtra',
          dest_city: 'Bengaluru',
          dest_state: 'Karnataka',
          anchors: {
            move_out_date: '2026-06-30',
            move_in_date: '2026-07-01',
          },
          scenario: { employer_change: true },
        }),
      }),
    );
    expect(createPlanRes.status).toBe(201);
    const { plan } = (await createPlanRes.json()) as { plan: { id: string } };
    const planId = plan.id;

    // Seed Role & Pay data so Budget Meter gets live monthly in-hand & HRA tax savings
    const rpRes = await rolePayPost(
      new NextRequest(`${BASE}/api/relocation/role-pay`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'upsert_role_pay',
          planId,
          fy: '2026-27',
          new_comp: {
            basic: 1_200_000,
            da: 0,
            hra: 600_000,
            special_allowance: 600_000,
            lta: 0,
            bonus_variable: 0,
            employer_pf: 144_000,
            gratuity: 0,
            insurance: 0,
            nps: 0,
            relocation_allowance: 0,
            joining_bonus: 0,
            shift_city_allowance: 0,
            share_plans: 0,
            other: 0,
            employee_pf_annual: 144_000,
            city: 'Bengaluru',
            state: 'Karnataka',
          },
          hra_details: {
            current: {
              city: 'Pune',
              monthly_rent_paid: 25_000,
              landlord_name: 'Anil Deshmukh',
              landlord_relationship: 'unrelated',
              landlord_pan_last4: 'XXXX-1122',
              rent_agreement_vault_ref: '',
            },
            new_city: {
              city: 'Bengaluru',
              monthly_rent_paid: 45_000,
              landlord_name: 'Ramesh Rao',
              landlord_relationship: 'unrelated',
              landlord_pan_last4: 'XXXX-9876',
              rent_agreement_vault_ref: '',
            },
          },
        }),
      }),
    );
    expect(rpRes.status).toBe(200);

    // 4. Data Minimisation: Reject raw PAN inside free-text notes
    const rawPanRes = await housingPost(
      new NextRequest(`${BASE}/api/relocation/housing`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'upsert_housing_plan',
          planId,
          notes: 'Landlord PAN is ABCDE1234F in plain text',
        }),
      }),
    );
    expect(rawPanRes.status).toBe(400);
    const rawPanBody = (await rawPanRes.json()) as { error: { code: string } };
    expect(rawPanBody.error.code).toBe('DATA_MINIMISATION_ERROR');

    // 5. Save Housing Plan (Old Home Exit + Agreement with landlord PAN masked to last 4)
    const savePlanRes = await housingPost(
      new NextRequest(`${BASE}/api/relocation/housing`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'upsert_housing_plan',
          planId,
          old_home_exit: {
            ...DEFAULT_OLD_HOME_EXIT,
            landlordName: 'Anil Deshmukh',
            leaseNoticePeriodDays: 30,
            deposit: {
              ...DEFAULT_OLD_HOME_EXIT.deposit,
              amountInr: 150_000,
              expectedRefundDate: '2026-07-15',
              deductions: [
                { id: 'd1', label: 'Painting', amountInr: 10_000, disputed: false, notes: '' },
              ],
              status: 'pending',
              receivedAmountInr: 0,
            },
          },
          agreement_move_in: {
            ownerName: 'Meera Nair',
            landlordRelationship: 'unrelated',
            landlordPanLast4: 'ABCDE9876F',
            agreementState: 'Karnataka',
            monthlyRentInr: 45_000,
            depositAmountInr: 200_000,
            policeVerificationDueDate: '2026-07-10',
            policeVerificationDone: false,
            lockInEndDate: '2027-01-01',
          },
        }),
      }),
    );
    expect(savePlanRes.status).toBe(200);
    const savePlanJson = (await savePlanRes.json()) as {
      housingPlan: { agreement_move_in: { landlordPanLast4: string } };
      depositSummary: { outstandingReceivableInr: number };
    };
    expect(savePlanJson.housingPlan.agreement_move_in.landlordPanLast4).toBe('XXXX-876F');
    expect(savePlanJson.depositSummary.outstandingReceivableInr).toBe(140_000);

    // 6. Sync Old Home Deposit Receivable to Net Worth & verify live Net Worth breakdown includes ₹1,40,000
    const beforeNw = await computeLiveNetWorthBreakdown();
    const syncNwRes = await housingPost(
      new NextRequest(`${BASE}/api/relocation/housing`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({ action: 'sync_deposit_to_net_worth', planId }),
      }),
    );
    expect(syncNwRes.status).toBe(200);
    const syncNwJson = (await syncNwRes.json()) as {
      accountId: string;
      outstandingReceivableInr: number;
    };
    expect(syncNwJson.accountId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(syncNwJson.outstandingReceivableInr).toBe(140_000);

    const afterNw = await computeLiveNetWorthBreakdown();
    expect(afterNw.assets.otherAssets - beforeNw.assets.otherAssets).toBe(140_000);

    // 7. Create Listing & Schedule Visit on Calendar
    const createLstRes = await housingPost(
      new NextRequest(`${BASE}/api/relocation/housing`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'create_listing',
          planId,
          title: 'Indiranagar 2BHK Corner Flat',
          source: 'portal',
          rent: 45_000,
          deposit_months: 4,
          maintenance: 4_500,
          brokerage: 45_000,
          locality: 'Indiranagar',
          size_type: '2 BHK · 1200 sq ft',
          commute_minutes: 20,
          commute_mode: 'metro',
          scores: { cost: 4, commute: 5, safety: 4, amenities: 4, space: 4, society: 4 },
        }),
      }),
    );
    expect(createLstRes.status).toBe(201);
    const { listing } = (await createLstRes.json()) as { listing: { id: string } };

    const schedRes = await housingPost(
      new NextRequest(`${BASE}/api/relocation/housing`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'schedule_visit_calendar',
          planId,
          listingId: listing.id,
          visit_scheduled_at: '2026-06-20T10:30:00.000Z',
          duration_minutes: 60,
          location: 'Indiranagar 100ft Road',
        }),
      }),
    );
    expect(schedRes.status).toBe(200);
    const schedJson = (await schedRes.json()) as { calendarEventId: string; stage: string };
    expect(schedJson.calendarEventId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(schedJson.stage).toBe('visit_scheduled');

    // Verify GET returns Role & Pay context, Budget Meter with HRA saving, weighted score, and stamp duty ref
    const getRes = await housingGet(
      new NextRequest(`${BASE}/api/relocation/housing?planId=${planId}`, {
        method: 'GET',
        headers: { cookie: l2.cookieHeader, origin: BASE },
      }),
    );
    expect(getRes.status).toBe(200);
    const getData = (await getRes.json()) as {
      rolePayContext: { hasRolePayData: boolean; monthlyInHandNewInr: number; monthlyHraTaxSavingInr: number };
      stampDutyRef: { state: string; verify: boolean };
      noticeSummary: { computedDueDate: string };
      listings: Array<{
        id: string;
        weightedScore: number;
        budgetMeter: { hraTaxOffsetMonthlyInr: number; totalMonthlyHousingCostInr: number };
        visit_calendar_event_id: string | null;
      }>;
    };
    expect(getData.rolePayContext.hasRolePayData).toBe(true);
    expect(getData.rolePayContext.monthlyInHandNewInr).toBeGreaterThan(100_000);
    expect(getData.rolePayContext.monthlyHraTaxSavingInr).toBeGreaterThan(0);
    expect(getData.stampDutyRef.state).toBe('Karnataka');
    expect(getData.stampDutyRef.verify).toBe(true);
    expect(getData.noticeSummary.computedDueDate).toBe('2026-05-31');
    expect(getData.listings).toHaveLength(1);
    expect(getData.listings[0].weightedScore).toBeGreaterThan(80);
    expect(getData.listings[0].budgetMeter.hraTaxOffsetMonthlyInr).toBeGreaterThan(0);
    expect(getData.listings[0].visit_calendar_event_id).toBe(schedJson.calendarEventId);

    // 8. Verify Relocation Housing Reminders (Unlocked vs Level 2 Locked Redaction)
    const unlockedRem = await aggregateReminders({
      from: '2026-05-01',
      to: '2026-07-31',
      includeOverdue: true,
      moduleFilter: 'relocation-housing',
      level2Unlocked: true,
      now: new Date('2026-05-25T00:00:00Z'),
    });
    const titlesUnlocked = unlockedRem.items.map((i) => i.title);
    expect(titlesUnlocked.some((t) => t.includes('Landlord Notice Deadline'))).toBe(true);
    expect(titlesUnlocked.some((t) => t.includes('Security Deposit Refund Expected'))).toBe(true);
    expect(titlesUnlocked.some((t) => t.includes('Home Visit'))).toBe(true);
    expect(titlesUnlocked.some((t) => t.includes('Tenant Police Verification Due'))).toBe(true);
    const depositRemUnlocked = unlockedRem.items.find((i) =>
      i.title.includes('Security Deposit Refund Expected'),
    );
    expect(depositRemUnlocked?.amountOptional).toBe(140_000);

    // Level 2 LOCKED -> titles redacted & amounts stripped
    const lockedRem = await aggregateReminders({
      from: '2026-05-01',
      to: '2026-07-31',
      includeOverdue: true,
      moduleFilter: 'relocation-housing',
      level2Unlocked: false,
      now: new Date('2026-05-25T00:00:00Z'),
    });
    expect(lockedRem.items.length).toBeGreaterThanOrEqual(4);
    for (const item of lockedRem.items) {
      expect(item.locked).toBe(true);
      expect(item.title).toBe('Relocation Housing reminder (Level 2 locked)');
      expect(item.amountOptional).toBeUndefined();
    }

    // 9. PATCH listing stage & DELETE (archive) listing
    const patchRes = await housingPatch(
      new NextRequest(`${BASE}/api/relocation/housing`, {
        method: 'PATCH',
        headers: headersL2,
        body: JSON.stringify({ id: listing.id, stage: 'chosen' }),
      }),
    );
    expect(patchRes.status).toBe(200);

    const delRes = await housingDelete(
      new NextRequest(`${BASE}/api/relocation/housing?id=${listing.id}`, {
        method: 'DELETE',
        headers: headersL2,
      }),
    );
    expect(delRes.status).toBe(200);
  }, 45_000);
});
