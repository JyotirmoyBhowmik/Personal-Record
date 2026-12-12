import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { REGISTRY_BY_ID } from '../src/core/registry';
import {
  DEFAULT_HRA_CITY_CLASSIFICATION,
  DEFAULT_REFERENCE_DATA,
  DEFAULT_STATE_PAYROLL_DEDUCTIONS,
  DEFAULT_TAX_FRAMEWORK_REFERENCE,
} from '../src/lib/admin-types';
import {
  DEFAULT_COL_SIDE,
  DEFAULT_COMP_SIDE,
  DEFAULT_HRA_DETAILS,
  calculateColAndBreakEven,
  calculateOfferComparison,
  classifyHraCity,
  lookupStatePayrollDeductions,
} from '../src/lib/relocation-role-pay-engine';
import { isSensitiveModuleSlug } from '../src/lib/sensitive-modules';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { clearAllCachedSessions, hashPassword } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME } from '../src/lib/auth-token';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as sensitivePost } from '../app/api/auth/sensitive/route';
import { POST as relocationPost } from '../app/api/relocation/route';
import {
  DELETE as rolePayDelete,
  GET as rolePayGet,
  PATCH as rolePayPatch,
  POST as rolePayPost,
} from '../app/api/relocation/role-pay/route';

const BASE = 'https://personal.jyotirmoyb.com';

describe('Tax & TDS FY 2026-27 Reference Data & Registry Labels', () => {
  it('defines FY 2026-27 / Income-tax Act, 2025 metadata, slabs, rebate, standard deduction, and form names', () => {
    expect(DEFAULT_TAX_FRAMEWORK_REFERENCE.currentFy).toBe('2026-27');
    expect(DEFAULT_TAX_FRAMEWORK_REFERENCE.taxYearLabel).toContain('2026-27');
    expect(DEFAULT_TAX_FRAMEWORK_REFERENCE.actFramework).toContain('Income-tax Act, 2025');
    expect(DEFAULT_TAX_FRAMEWORK_REFERENCE.defaultRegime).toBe('new');
    expect(DEFAULT_TAX_FRAMEWORK_REFERENCE.source.length).toBeGreaterThan(10);
    expect(DEFAULT_TAX_FRAMEWORK_REFERENCE.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(DEFAULT_TAX_FRAMEWORK_REFERENCE.verify).toBe(true);
    expect(Object.keys(DEFAULT_TAX_FRAMEWORK_REFERENCE.formNames).length).toBeGreaterThanOrEqual(3);

    expect(DEFAULT_REFERENCE_DATA.cessAndRebate.fy).toBe('2026-27');
    expect(DEFAULT_REFERENCE_DATA.cessAndRebate.standardDeductionNew).toBe(75_000);
    expect(DEFAULT_REFERENCE_DATA.cessAndRebate.standardDeductionOld).toBe(50_000);
    expect(DEFAULT_REFERENCE_DATA.cessAndRebate.newRegime87ALimit).toBe(1_200_000);

    const newSlabs2627 = DEFAULT_REFERENCE_DATA.taxSlabs.filter(
      (s) => s.fy === '2026-27' && s.regime === 'new',
    );
    const oldSlabs2627 = DEFAULT_REFERENCE_DATA.taxSlabs.filter(
      (s) => s.fy === '2026-27' && s.regime === 'old',
    );
    expect(newSlabs2627.length).toBeGreaterThanOrEqual(6);
    expect(oldSlabs2627.length).toBeGreaterThanOrEqual(4);

    // Registry Tax & TDS description reflects FY 2026-27 & Income-tax Act, 2025
    const taxModule = REGISTRY_BY_ID['tax-tds'];
    expect(taxModule).toBeDefined();
    expect(taxModule.description).toContain('2026-27');
    expect(taxModule.description).toContain('Income-tax Act, 2025');
  });
});

describe('HRA 8-City Classification & State Professional Tax Reference Tables', () => {
  it('classifies all eight 50% cities effective 1 April 2026 (+ aliases) as 50% and other cities as 40%', () => {
    expect(DEFAULT_HRA_CITY_CLASSIFICATION.effectiveFrom).toBe('2026-04-01');
    expect(DEFAULT_HRA_CITY_CLASSIFICATION.metroCities).toHaveLength(8);
    expect(DEFAULT_HRA_CITY_CLASSIFICATION.verify).toBe(true);

    const eightCities = [
      'Delhi',
      'Mumbai',
      'Kolkata',
      'Chennai',
      'Bengaluru',
      'Hyderabad',
      'Pune',
      'Ahmedabad',
    ];
    for (const city of eightCities) {
      const res = classifyHraCity(city);
      expect(res.isMetro).toBe(true);
      expect(res.ratePct).toBe(50);
      expect(res.matchedCity).toBe(city);
      expect(res.verify).toBe(true);
    }

    // Aliases work cleanly
    expect(classifyHraCity('Bangalore').ratePct).toBe(50);
    expect(classifyHraCity('New Delhi').ratePct).toBe(50);
    expect(classifyHraCity('Bombay').ratePct).toBe(50);
    expect(classifyHraCity('Madras').ratePct).toBe(50);
    expect(classifyHraCity('Calcutta').ratePct).toBe(50);

    // Non-metro cities get 40%
    for (const nonMetro of ['Jaipur', 'Kochi', 'Chandigarh', 'Indore']) {
      const res = classifyHraCity(nonMetro);
      expect(res.isMetro).toBe(false);
      expect(res.ratePct).toBe(40);
      expect(res.matchedCity).toBeNull();
    }
  });

  it('looks up state Professional Tax and LWF from reference data with verify flag', () => {
    expect(DEFAULT_STATE_PAYROLL_DEDUCTIONS.length).toBeGreaterThanOrEqual(15);

    const mh = lookupStatePayrollDeductions('Maharashtra');
    expect(mh.matched).toBe(true);
    expect(mh.ptApplicable).toBe(true);
    expect(mh.ptAnnualMax).toBe(2500);
    expect(mh.ptFebExtra).toBe(100);
    expect(mh.verify).toBe(true);

    const ka = lookupStatePayrollDeductions('Karnataka');
    expect(ka.matched).toBe(true);
    expect(ka.ptAnnualMax).toBe(2400);

    const dl = lookupStatePayrollDeductions('Delhi (NCT)');
    expect(dl.matched).toBe(true);
    expect(dl.ptApplicable).toBe(false);
    expect(dl.ptAnnualMax).toBe(0);

    const hr = lookupStatePayrollDeductions('Haryana');
    expect(hr.matched).toBe(true);
    expect(hr.ptApplicable).toBe(false);
    expect(hr.lwfEmployeeAnnual).toBeGreaterThan(0);

    const unknown = lookupStatePayrollDeductions('Sikkim');
    expect(unknown.verify).toBe(true);
  });
});

describe('Offer & Transfer Comparison, HRA Before/After, COL Delta & Break-Even (Decimal.js)', () => {
  it('computes Old vs New regime in-hand, HRA before/after exemption, and leaves relocation allowance untaxed', () => {
    const currentComp = {
      ...DEFAULT_COMP_SIDE,
      basic: 1_000_000,
      da: 0,
      hra: 500_000,
      special_allowance: 500_000,
      bonus_variable: 200_000,
      employer_pf: 120_000,
      employee_pf_annual: 120_000,
      section_80c: 150_000,
      section_80d: 25_000,
      city: 'Jaipur', // 40% non-metro
      state: 'Rajasthan', // PT = 0
    };

    const newComp = {
      ...DEFAULT_COMP_SIDE,
      basic: 1_200_000,
      da: 0,
      hra: 600_000,
      special_allowance: 800_000,
      bonus_variable: 300_000,
      employer_pf: 144_000,
      employee_pf_annual: 144_000,
      relocation_allowance: 250_000,
      section_80c: 150_000,
      section_80d: 50_000,
      city: 'Bengaluru', // 50% metro effective 1 Apr 2026
      state: 'Karnataka', // PT = 2400/yr
    };

    const hraDetails = {
      current: {
        ...DEFAULT_HRA_DETAILS.current,
        city: 'Jaipur',
        monthly_rent_paid: 45_000, // 540,000/yr -> min(500k HRA, 540k-100k=440k, 40% of 1M = 400k) = 400k
        landlord_relationship: 'unrelated' as const,
      },
      new_city: {
        ...DEFAULT_HRA_DETAILS.new_city,
        city: 'Bengaluru',
        monthly_rent_paid: 60_000, // 720,000/yr -> min(600k HRA, 720k-120k=600k, 50% of 1.2M = 600k) = 600k
        landlord_relationship: 'unrelated' as const,
      },
    };

    const res = calculateOfferComparison(currentComp, newComp, hraDetails, DEFAULT_REFERENCE_DATA, '2026-27');

    // HRA exemption exact checks (40% Jaipur vs 50% Bengaluru)
    expect(res.current.hraClassification.ratePct).toBe(40);
    expect(res.current.hraExemptionAnnual).toBe(400_000);
    expect(res.newOffer.hraClassification.ratePct).toBe(50);
    expect(res.newOffer.hraExemptionAnnual).toBe(600_000);
    expect(res.deltas.hraExemptionAnnualDelta).toBe(200_000);

    // Landlord PAN required because annual rent > ₹1,00,000
    expect(res.current.landlordPanRequired).toBe(true);
    expect(res.newOffer.landlordPanRequired).toBe(true);

    // State PT applied correctly
    expect(res.current.annualProfessionalTax).toBe(0);
    expect(res.newOffer.annualProfessionalTax).toBe(2400);
    expect(res.deltas.annualPtDelta).toBe(2400);

    // New offer in-hand > current offer in-hand in both regimes
    expect(res.newOffer.newRegimeInHandMonthly).toBeGreaterThan(res.current.newRegimeInHandMonthly);
    expect(res.newOffer.oldRegimeInHandMonthly).toBeGreaterThan(res.current.oldRegimeInHandMonthly);

    // Relocation allowance is counted in CTC, NOT added to income tax calculation ("Ask payroll" rule)
    const withoutReloc = calculateOfferComparison(
      currentComp,
      { ...newComp, relocation_allowance: 0 },
      hraDetails,
      DEFAULT_REFERENCE_DATA,
      '2026-27',
    );
    expect(res.newOffer.annualTotalCtc - withoutReloc.newOffer.annualTotalCtc).toBe(250_000);
    expect(res.newOffer.newRegimeTaxAnnual).toBe(withoutReloc.newOffer.newRegimeTaxAnnual);
    expect(res.newOffer.oldRegimeTaxAnnual).toBe(withoutReloc.newOffer.oldRegimeTaxAnnual);
  });

  it('computes Cost-of-Living delta, real take-home change, out-of-pocket break-even, and lump-sum runway', () => {
    const colCurrent = {
      ...DEFAULT_COL_SIDE,
      rent: 25_000,
      maintenance: 3_000,
      utilities: 4_000,
      groceries: 12_000,
      transport: 6_000,
    }; // total = 50,000

    const colNew = {
      ...DEFAULT_COL_SIDE,
      rent: 45_000,
      maintenance: 5_000,
      utilities: 5_000,
      groceries: 15_000,
      transport: 10_000,
    }; // total = 80,000 (delta = +30,000)

    // Case 1: Positive real take-home gain (+10,000/mo), move cost ₹2,00,000, lump sum ₹1,20,000 -> net ₹80,000 -> 8 months break-even
    const positive = calculateColAndBreakEven({
      colCurrent,
      colNew,
      currentMonthlyInHand: 150_000, // real = 100,000
      newMonthlyInHand: 190_000, // real = 110,000 (delta = +10,000)
      relocationLumpSumInr: 120_000,
      estimatedMoveCostInr: 200_000,
    });
    expect(positive.currentMonthlyLivingCost).toBe(50_000);
    expect(positive.newMonthlyLivingCost).toBe(80_000);
    expect(positive.monthlyLivingCostDelta).toBe(30_000);
    expect(positive.monthlyRealTakeHomeDelta).toBe(10_000);
    expect(positive.netOutOfPocketMoveCostInr).toBe(80_000);
    expect(positive.outOfPocketBreakEvenMonths).toBe(8);
    expect(positive.lumpSumCoversMoveCost).toBe(false);

    // Case 2: Lump sum fully covers move cost -> 0 months break-even
    const covered = calculateColAndBreakEven({
      colCurrent,
      colNew,
      currentMonthlyInHand: 150_000,
      newMonthlyInHand: 190_000,
      relocationLumpSumInr: 250_000,
      estimatedMoveCostInr: 200_000,
    });
    expect(covered.netOutOfPocketMoveCostInr).toBe(0);
    expect(covered.outOfPocketBreakEvenMonths).toBe(0);
    expect(covered.lumpSumCoversMoveCost).toBe(true);

    // Case 3: Negative real take-home (-15,000/mo) cushioned by ₹1,50,000 lump sum -> 10 months runway
    const negative = calculateColAndBreakEven({
      colCurrent,
      colNew,
      currentMonthlyInHand: 150_000, // real = 100,000
      newMonthlyInHand: 165_000, // real = 85,000 (delta = -15,000)
      relocationLumpSumInr: 150_000,
      estimatedMoveCostInr: 100_000,
    });
    expect(negative.monthlyRealTakeHomeDelta).toBe(-15_000);
    expect(negative.lumpSumRunwayMonths).toBe(10);
  });
});

describe('Migration 0051 Idempotency & Rollback Verification', () => {
  it('runs 0051_relocation_role_pay.sql twice idempotently on fresh Postgres after 0049 & 0050 and rolls back cleanly', async () => {
    const pg = new PGlite();
    const sql49 = await fs.readFile(
      path.join(process.cwd(), 'db', 'migrations', '0049_relocation_life_events.sql'),
      'utf8',
    );
    const sql50 = await fs.readFile(
      path.join(process.cwd(), 'db', 'migrations', '0050_relocation_exit_settlement.sql'),
      'utf8',
    );
    const sql51 = await fs.readFile(
      path.join(process.cwd(), 'db', 'migrations', '0051_relocation_role_pay.sql'),
      'utf8',
    );

    await pg.exec(sql49);
    await pg.exec(sql50);
    // Run 0051 FIRST time
    await pg.exec(sql51);
    // Run 0051 SECOND time (must be 100% idempotent)
    await pg.exec(sql51);

    const planRes = await pg.query<{ id: string }>(
      `insert into relocation_plans (title, origin_city, dest_city)
       values ('Migration 0051 Test', 'Pune', 'Bengaluru')
       returning id::text`,
    );
    const planId = planRes.rows[0].id;

    await pg.query(
      `insert into relocation_role_pay_plans (plan_id, fy, role_change, notes)
       values ($1::uuid, '2026-27', '{"designation":"Staff Architect","team":"Core Cloud"}'::jsonb, 'Offer verified')`,
      [planId],
    );
    await pg.query(
      `insert into relocation_benefits (plan_id, benefit_type, label, mode, limit_amount, status)
       values ($1::uuid, 'household_shipment', 'Household Goods Relocation', 'actuals', 90000, 'not_claimed')`,
      [planId],
    );

    const ftsPlan = await pg.query<{ id: string }>(
      `select id::text from relocation_role_pay_plans where search_vector @@ plainto_tsquery('english', 'Architect')`,
    );
    const ftsBen = await pg.query<{ id: string }>(
      `select id::text from relocation_benefits where search_vector @@ plainto_tsquery('english', 'Household')`,
    );
    expect(ftsPlan.rows).toHaveLength(1);
    expect(ftsBen.rows).toHaveLength(1);

    // Documented ROLLBACK cleanly drops both tables
    await pg.exec(`
      drop table if exists relocation_benefits cascade;
      drop table if exists relocation_role_pay_plans cascade;
    `);
    const remaining = await pg.query<{ tablename: string }>(
      `select tablename from pg_tables
       where schemaname = 'public'
         and tablename in ('relocation_role_pay_plans', 'relocation_benefits')`,
    );
    expect(remaining.rows).toHaveLength(0);
    await pg.close();
  }, 30_000);
});

describe('Role & Pay Level 2 API (/api/relocation/role-pay), Data Minimisation, Payslip Import & Benefit Sync', () => {
  const origEnv = {
    SITE_PASSWORD_HASH: process.env.SITE_PASSWORD_HASH,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
    SESSION_SECRET: process.env.SESSION_SECRET,
    CONFIG_ENCRYPTION_KEY: process.env.CONFIG_ENCRYPTION_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    LOGIN_FIXED_DELAY_MS: process.env.LOGIN_FIXED_DELAY_MS,
  };
  const sitePass = 'RolePaySitePass!2026';
  const adminPass = 'RolePayAdminPass!2026';
  const level2Code = '7731-RolePay-L2';
  let siteHash = '';
  let adminHash = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.CONFIG_ENCRYPTION_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
    process.env.LOGIN_FIXED_DELAY_MS = '0';
    siteHash = await hashPassword(sitePass);
    adminHash = await hashPassword(adminPass);
    process.env.SITE_PASSWORD_HASH = siteHash;
    process.env.ADMIN_PASSWORD_HASH = adminHash;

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
    expect(sessionVal).toBeTruthy();
    return {
      cookieHeader: `${SESSION_COOKIE_NAME}=${sessionVal}`,
      csrfToken,
    };
  }

  async function unlockLevel2(cookieHeader: string, csrfToken: string) {
    const req = new NextRequest(`${BASE}/api/auth/sensitive`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE,
        cookie: cookieHeader,
        'x-csrf-token': csrfToken,
      },
      body: JSON.stringify({ action: 'unlock', code: level2Code }),
    });
    const res = await sensitivePost(req);
    expect(res.status).toBe(200);
  }

  it('registers relocation-role-pay-plans and relocation-benefits as Level 2 sensitive slugs', () => {
    expect(isSensitiveModuleSlug('relocation-role-pay-plans')).toBe(true);
    expect(isSensitiveModuleSlug('relocation-benefits')).toBe(true);
  });

  it('enforces Level 1 + Level 2 + CSRF, minimises IDs, imports payslips, and syncs benefits to relocation_costs', async () => {
    // 1. Unauthenticated GET -> 401
    const unauthRes = await rolePayGet(
      new NextRequest(`${BASE}/api/relocation/role-pay?planId=00000000-0000-4000-8000-000000000001`),
    );
    expect(unauthRes.status).toBe(401);

    // 2. Level 1 without Level 2 unlock -> 403
    const { cookieHeader, csrfToken } = await loginLevel1();
    const l1Res = await rolePayGet(
      new NextRequest(`${BASE}/api/relocation/role-pay?planId=00000000-0000-4000-8000-000000000001`, {
        headers: { cookie: cookieHeader },
      }),
    );
    expect(l1Res.status).toBe(403);

    // 3. Unlock Level 2 and create a relocation plan
    await unlockLevel2(cookieHeader, csrfToken);
    const createPlanRes = await relocationPost(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          cookie: cookieHeader,
          'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({
          action: 'generate_plan',
          title: 'Pune to Bengaluru Role & Pay Test',
          origin_city: 'Pune',
          origin_state: 'Maharashtra',
          dest_city: 'Bengaluru',
          dest_state: 'Karnataka',
          budget_total: 180_000,
          scenario: { employer_change: true, legal_entity_change: true },
        }),
      }),
    );
    expect(createPlanRes.status).toBe(201);
    const planJson = await createPlanRes.json();
    const planId = planJson.plan.id as string;

    // 4. POST without CSRF -> 403
    const noCsrfRes = await rolePayPost(
      new NextRequest(`${BASE}/api/relocation/role-pay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cookieHeader },
        body: JSON.stringify({ action: 'seed_default_benefits', planId }),
      }),
    );
    expect(noCsrfRes.status).toBe(403);

    // 5. Reject unmasked PAN in notes (data minimisation)
    const badMinRes = await rolePayPost(
      new NextRequest(`${BASE}/api/relocation/role-pay`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          cookie: cookieHeader,
          'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({
          action: 'upsert_role_pay',
          planId,
          notes: 'Landlord PAN is ABCDE1234F',
        }),
      }),
    );
    const badMinJson = await badMinRes.json();
    expect({ status: badMinRes.status, code: badMinJson?.error?.code, msg: badMinJson?.error?.message }).toEqual({
      status: 400,
      code: 'DATA_MINIMISATION_VIOLATION',
      msg: expect.any(String),
    });

    // 6. Upsert Role & Pay with full landlord PAN & bank account -> auto-masked to last 4 digits
    const upsertRes = await rolePayPost(
      new NextRequest(`${BASE}/api/relocation/role-pay`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          cookie: cookieHeader,
          'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({
          action: 'upsert_role_pay',
          planId,
          fy: '2026-27',
          current_comp: {
            ...DEFAULT_COMP_SIDE,
            basic: 1_000_000,
            hra: 500_000,
            special_allowance: 500_000,
            employer_pf: 120_000,
            city: 'Pune',
            state: 'Maharashtra',
          },
          new_comp: {
            ...DEFAULT_COMP_SIDE,
            basic: 1_300_000,
            hra: 650_000,
            special_allowance: 750_000,
            employer_pf: 156_000,
            relocation_allowance: 200_000,
            city: 'Bengaluru',
            state: 'Karnataka',
          },
          hra_details: {
            current: {
              city: 'Pune',
              monthly_rent_paid: 35_000,
              landlord_name: 'Ramesh Kulkarni',
              landlord_pan_last4: 'ABCDE1234F',
              landlord_relationship: 'unrelated',
            },
            new_city: {
              city: 'Bengaluru',
              monthly_rent_paid: 55_000,
              landlord_name: 'Suresh Rao',
              landlord_pan_last4: 'PQRST5678K',
              landlord_relationship: 'parent',
            },
          },
          salary_transition: {
            new_salary_bank_name: 'HDFC Bank',
            new_bank_account_last4: '50100234567890',
            first_salary_month_new: '2026-07',
          },
        }),
      }),
    );
    expect(upsertRes.status).toBe(200);
    const upJson = await upsertRes.json();
    expect(upJson.rolePayPlan.hra_details.current.landlord_pan_last4).toBe('XXXX-234F');
    expect(upJson.rolePayPlan.hra_details.new_city.landlord_pan_last4).toBe('XXXX-678K');
    expect(upJson.rolePayPlan.hra_details.new_city.landlord_relationship).toBe('parent');
    expect(upJson.rolePayPlan.salary_transition.new_bank_account_last4).toBe('XXXX-7890');
    expect(upJson.comparison.current.hraClassification.ratePct).toBe(50);
    expect(upJson.comparison.newOffer.hraClassification.ratePct).toBe(50);

    // 7. Import Current Figures from payslip_entries
    await executeSql(
      `insert into payslip_entries (employer, pay_period, fiscal_year, pay_date, gross_pay, basic_pay, hra, allowances, epf_deduction, net_pay)
       values ('Acme India Pvt Ltd', '2026-04', '2026-27', '2026-04-30', 180000, 90000, 45000, 45000, 10800, 145000)`,
      [],
    );
    const importRes = await rolePayPost(
      new NextRequest(`${BASE}/api/relocation/role-pay`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          cookie: cookieHeader,
          'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({
          action: 'import_from_payslips',
          planId,
          applyToPlan: true,
        }),
      }),
    );
    expect(importRes.status).toBe(200);
    const impJson = await importRes.json();
    expect(impJson.importedComp.basic).toBe(1_080_000);
    expect(impJson.importedComp.hra).toBe(540_000);
    expect(impJson.importedComp.special_allowance).toBe(540_000);
    expect(impJson.rolePayPlan.current_comp.basic).toBe(1_080_000);

    // 8. Seed 9 standard benefits -> sync household_shipment to relocation_costs -> patch -> delete
    const seedRes = await rolePayPost(
      new NextRequest(`${BASE}/api/relocation/role-pay`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          cookie: cookieHeader,
          'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({ action: 'seed_default_benefits', planId }),
      }),
    );
    expect(seedRes.status).toBe(200);
    const seedJson = await seedRes.json();
    expect(seedJson.createdCount).toBe(9);
    expect(seedJson.benefits).toHaveLength(9);
    expect(seedJson.benefits.every((b: { taxability_note: string }) => b.taxability_note.toLowerCase().includes('ask payroll'))).toBe(true);

    const shipmentBenefit = seedJson.benefits.find(
      (b: { benefit_type: string }) => b.benefit_type === 'household_shipment',
    );
    expect(shipmentBenefit).toBeDefined();

    // Patch benefit limit & status
    const patchRes = await rolePayPatch(
      new NextRequest(`${BASE}/api/relocation/role-pay`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          cookie: cookieHeader,
          'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({
          id: shipmentBenefit.id,
          limit_amount: 85_000,
          claimed_amount: 72_000,
          status: 'submitted',
          claim_deadline: '2026-09-30',
        }),
      }),
    );
    expect(patchRes.status).toBe(200);

    // Sync benefit to relocation_costs
    const syncRes = await rolePayPost(
      new NextRequest(`${BASE}/api/relocation/role-pay`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          cookie: cookieHeader,
          'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({
          action: 'sync_benefit_to_cost',
          planId,
          benefitId: shipmentBenefit.id,
          who_pays: 'self',
          reimbursable: true,
        }),
      }),
    );
    expect(syncRes.status).toBe(200);
    const syncJson = await syncRes.json();
    expect(syncJson.linkedCostId).toBeTruthy();

    // Verify row in relocation_costs has who_pays='self', reimbursable=true, claim_status='submitted'
    const costRes = await executeSql<Record<string, unknown>>(
      `select item, estimate::float8 as estimate, actual::float8 as actual, who_pays, reimbursable, claim_status
       from relocation_costs where id = $1::uuid`,
      [syncJson.linkedCostId],
    );
    const costRows = costRes.rows;
    expect(costRows).toHaveLength(1);
    expect(costRows[0].who_pays).toBe('self');
    expect(costRows[0].reimbursable).toBe(true);
    expect(costRows[0].claim_status).toBe('submitted');
    expect(costRows[0].estimate).toBe(85_000);
    expect(costRows[0].actual).toBe(72_000);

    // Delete (soft-archive) a benefit
    const delRes = await rolePayDelete(
      new NextRequest(`${BASE}/api/relocation/role-pay?id=${encodeURIComponent(shipmentBenefit.id)}`, {
        method: 'DELETE',
        headers: { origin: BASE, cookie: cookieHeader, 'x-csrf-token': csrfToken },
      }),
    );
    expect(delRes.status).toBe(200);
  }, 45_000);
});
