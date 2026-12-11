import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { GET as netWorthLiveGet, POST as netWorthLivePost } from '../app/api/net-worth/live/route';
import { POST as loansImportPost } from '../app/api/loans/import/route';
import { GET as moduleGet } from '../app/api/[module]/[[...rest]]/route';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as sensitivePost } from '../app/api/auth/sensitive/route';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { hashPassword, setSensitiveUnlockCode } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME } from '../src/lib/auth-token';
import { decryptString, encryptString } from '../src/lib/crypto';
import {
  annualizePremiumInr,
  calculatePrepaymentImpact,
  checkTravelVaultDocumentWarnings,
  computeInsuranceSummary,
  computePayslipYtdSummary,
  computeReducingBalanceEmi,
  computeUpcomingOccasions,
  computeVehicleAnalytics,
  deriveIndianFiscalYear,
  generateReducingBalanceSchedule,
  generateWeatherFreePackingFromWardrobe,
  maskSensitiveIdentifier,
  parseLoanImportData,
} from '../src/lib/engines/personalModulesEngine';
import { captureNetWorthSnapshot, computeLiveNetWorthBreakdown } from '../src/lib/net-worth-server';
import {
  aggregateReminders,
  ensureBuiltinReminderSourcesRegistered,
} from '../src/lib/reminder-sources';

describe('8 India-Only Personal Modules: Schema, Calculators, Encryption, Importers, Net Worth Cron & Access Control', () => {
  let sessionCookie = '';
  let csrfToken = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    process.env.SESSION_SECRET = 'personal_modules_test_secret_32_characters_ok';
    process.env.LOGIN_FIXED_DELAY_MS = '5';
    process.env.SITE_PASSWORD_HASH = await hashPassword('PersonalSitePass!2026');
    process.env.ADMIN_PASSWORD_HASH = await hashPassword('PersonalAdminPass!2026');

    await ensureDatabaseMigrated();
    await executeSql('delete from ip_failures');
    await executeSql('delete from ip_blocks');
    await executeSql('delete from auth_attempts');

    // Configure Level 2 sensitive unlock code via official server helper
    const codeRes = await setSensitiveUnlockCode({ newCode: 'SensCode!2026' });
    expect(codeRes.ok).toBe(true);

    // Login at Level 1
    const loginRes = await loginPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/auth/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://personal.jyotirmoyb.com',
          'x-requested-with': 'fetch',
          'x-vercel-forwarded-for': '203.0.113.42',
        },
        body: JSON.stringify({ password: 'PersonalSitePass!2026' }),
      }),
    );
    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as { csrfToken?: string };
    csrfToken = loginJson.csrfToken || '';
    const setCookie = loginRes.headers.get('set-cookie') || '';
    const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
    expect(match).not.toBeNull();
    sessionCookie = `${SESSION_COOKIE_NAME}=${match![1]}`;

    // Unlock Level 2
    const unlockRes = await sensitivePost(
      new NextRequest('https://personal.jyotirmoyb.com/api/auth/sensitive', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: sessionCookie,
          origin: 'https://personal.jyotirmoyb.com',
          'x-csrf-token': csrfToken,
          'x-requested-with': 'fetch',
        },
        body: JSON.stringify({ code: 'SensCode!2026' }),
      }),
    );
    expect(unlockRes.status).toBe(200);
  }, 45_000);

  it('1. Migration 0040 is applied, idempotent, and documents a clean ROLLBACK block', async () => {
    const sqlPath = path.join(process.cwd(), 'db', 'migrations', '0040_personal_modules_full.sql');
    const sqlContent = fs.readFileSync(sqlPath, 'utf8');
    expect(sqlContent).toContain('-- ROLLBACK');
    expect(sqlContent).toContain('vehicle_fastag_logs');
    expect(sqlContent).toContain('health_vaccinations');
    expect(sqlContent).toContain('health_doctors');

    const tablesRes = await executeSql<{ tablename: string }>(
      `select tablename from pg_tables
       where schemaname = 'public'
         and tablename in ('vehicle_fastag_logs', 'health_vaccinations', 'health_doctors')`,
    );
    expect(tablesRes.rows.map((r) => r.tablename).sort()).toEqual([
      'health_doctors',
      'health_vaccinations',
      'vehicle_fastag_logs',
    ]);
  });

  it('2. Insurance: annualises premiums, flags 60/30/7d renewals & cover gaps, and AES-GCM encrypts policy numbers', async () => {
    expect(annualizePremiumInr(2000, 'monthly')).toBe(24000);
    expect(annualizePremiumInr(6000, 'quarterly')).toBe(24000);
    expect(annualizePremiumInr(18500, 'annual')).toBe(18500);

    const refNow = new Date('2026-06-01T00:00:00Z');
    const summary = computeInsuranceSummary(
      [
        {
          id: 'p1',
          policyType: 'term',
          insurer: 'HDFC Life',
          sumAssured: 20000000,
          premiumAmount: 24000,
          premiumFrequency: 'annual',
          renewalDate: '2026-06-06', // 5d -> 7d tier
          status: 'active',
        },
        {
          id: 'p2',
          policyType: 'health',
          insurer: 'Niva Bupa',
          sumAssured: 1500000,
          premiumAmount: 3000,
          premiumFrequency: 'monthly',
          renewalDate: '2026-07-15', // 44d -> 60d tier
          status: 'active',
        },
      ],
      refNow,
    );

    expect(summary.annualPremiumTotalInr).toBe(60000);
    expect(summary.activeCoverTotalInr).toBe(21500000);
    expect(summary.renewalAlerts).toHaveLength(2);
    expect(summary.renewalAlerts[0].tier).toBe('7d');
    expect(summary.renewalAlerts[1].tier).toBe('60d');
    expect(summary.checklist.find((c) => c.key === 'term_life')?.covered).toBe(true);
    expect(summary.checklist.find((c) => c.key === 'health')?.covered).toBe(true);
    expect(summary.checklist.find((c) => c.key === 'motor')?.covered).toBe(false);

    const policyNo = 'HDFC-TERM-99887766';
    const envelope = await encryptString(policyNo, 'MyVaultSecret99', 100_000);
    expect(envelope.ciphertext).not.toContain('99887766');
    expect(await decryptString(envelope, 'MyVaultSecret99')).toBe(policyNo);
    expect(maskSensitiveIdentifier(policyNo, 4)).toBe('••••••••7766');
  });

  it('3. Loans & Lending: reducing-balance EMI, prepayment interest saved, and LoanJB/Udhaar CSV/JSON import with dedupe', async () => {
    const emi = computeReducingBalanceEmi(1_000_000, 12, 12);
    expect(emi).toBeCloseTo(88848.79, 1);

    const schedule = generateReducingBalanceSchedule({
      principal: 1_000_000,
      annualRatePct: 12,
      tenureMonths: 12,
      startDate: '2026-01-01',
    });
    expect(schedule.monthsToPayoff).toBe(12);
    expect(schedule.rows[schedule.rows.length - 1].closingBalance).toBe(0);

    const impactTenure = calculatePrepaymentImpact({
      outstandingBalance: 1_000_000,
      annualRatePct: 10,
      remainingMonths: 120,
      prepaymentAmount: 200_000,
      mode: 'reduce_tenure',
    });
    expect(impactTenure.interestSaved).toBeGreaterThan(200_000);
    expect(impactTenure.monthsSaved).toBeGreaterThan(20);

    const impactEmi = calculatePrepaymentImpact({
      outstandingBalance: 1_000_000,
      annualRatePct: 10,
      remainingMonths: 120,
      prepaymentAmount: 200_000,
      mode: 'reduce_emi',
    });
    expect(impactEmi.newEmi).toBeLessThan(impactEmi.baselineEmi);
    expect(impactEmi.interestSaved).toBeGreaterThan(100_000);

    // Udhaar CSV parsing + /api/loans/import preview & idempotent commit
    const udhaarCsv = [
      'Person,Type,Amount,Balance,Due Date',
      'Rohan Sharma,Given,25000,15000,15/08/2026',
      'Vikram Patel,Taken,10000,10000,20/09/2026',
    ].join('\n');
    const localParsed = parseLoanImportData({
      sourceApp: 'udhaar',
      format: 'csv',
      rawContent: udhaarCsv,
    });
    expect(localParsed.mappedRows).toHaveLength(2);
    expect(localParsed.mappedRows[0].direction).toBe('lent');
    expect(localParsed.mappedRows[0].nextDueDate).toBe('2026-08-15');
    expect(localParsed.mappedRows[1].direction).toBe('borrowed');

    const previewRes = await loansImportPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/loans/import', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: sessionCookie,
          origin: 'https://personal.jyotirmoyb.com',
          'x-csrf-token': csrfToken,
          'x-requested-with': 'fetch',
        },
        body: JSON.stringify({
          sourceApp: 'udhaar',
          format: 'csv',
          rawContent: udhaarCsv,
          mode: 'preview',
        }),
      }),
    );
    expect(previewRes.status).toBe(200);
    const previewJson = await previewRes.json();
    expect(previewJson.rows).toHaveLength(2);

    const commitRes = await loansImportPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/loans/import', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: sessionCookie,
          origin: 'https://personal.jyotirmoyb.com',
          'x-csrf-token': csrfToken,
          'x-requested-with': 'fetch',
        },
        body: JSON.stringify({
          sourceApp: 'udhaar',
          format: 'csv',
          rawContent: udhaarCsv,
          mode: 'commit',
        }),
      }),
    );
    expect(commitRes.status).toBe(200);
    const commitJson = await commitRes.json();
    expect(commitJson.created).toBe(2);

    // Re-importing the exact same CSV updates rather than duplicating
    const commitAgainRes = await loansImportPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/loans/import', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: sessionCookie,
          origin: 'https://personal.jyotirmoyb.com',
          'x-csrf-token': csrfToken,
          'x-requested-with': 'fetch',
        },
        body: JSON.stringify({
          sourceApp: 'udhaar',
          format: 'csv',
          rawContent: udhaarCsv,
          mode: 'commit',
        }),
      }),
    );
    const commitAgainJson = await commitAgainRes.json();
    expect(commitAgainJson.created).toBe(0);
    expect(commitAgainJson.updated).toBe(2);
  });

  it('4. Net Worth: aggregates live investments, assets, manual bank/gold/property minus loans & card dues, and captures idempotent cron snapshots', async () => {
    await executeSql(
      `insert into investment_accounts (kind, name, institution, principal_or_invested, current_value)
       values ('mutual_fund', 'Nifty 50 Index', 'Zerodha', 400000, 500000)`,
    );
    await executeSql(
      `insert into net_worth_manual_accounts (account_name, bucket, category, balance_inr)
       values ('HDFC Savings', 'asset', 'bank', 200000), ('Gold Coins', 'asset', 'gold', 150000)`,
    );
    await executeSql(
      `insert into credit_cards (bank_name, card_name, current_spend, status)
       values ('HDFC', 'HDFC Infinia', 45000, 'active')`,
    );

    const live = await computeLiveNetWorthBreakdown();
    expect(live.assets.investments).toBeGreaterThanOrEqual(500000);
    expect(live.assets.bankBalances).toBeGreaterThanOrEqual(200000);
    expect(live.assets.gold).toBeGreaterThanOrEqual(150000);
    expect(live.liabilities.creditCardDues).toBeGreaterThanOrEqual(45000);
    expect(live.netWorth).toBeCloseTo(live.assets.total - live.liabilities.total, 2);

    const snap1 = await captureNetWorthSnapshot({ source: 'cron', now: new Date('2026-07-01T00:00:00Z') });
    const snap2 = await captureNetWorthSnapshot({ source: 'cron', now: new Date('2026-07-02T00:00:00Z') });
    expect(snap1.snapshotMonth).toBe('2026-07');
    expect(snap2.id).toBe(snap1.id); // idempotent monthly upsert

    const liveRes = await netWorthLiveGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/net-worth/live', {
        headers: { cookie: sessionCookie },
      }),
    );
    expect(liveRes.status).toBe(200);
    const liveJson = await liveRes.json();
    expect(liveJson.live.assets.total).toBeGreaterThan(0);
    expect(liveJson.snapshots.length).toBeGreaterThanOrEqual(1);
  });

  it('5. Income & Payslips: computes Indian FY YTD totals and Tax & TDS monthly TDS mapping', () => {
    expect(deriveIndianFiscalYear('2026-04')).toBe('2026-27');
    expect(deriveIndianFiscalYear('2027-02')).toBe('2026-27');

    const ytd = computePayslipYtdSummary(
      [
        {
          id: 'ps1',
          employer: 'Acme India',
          payPeriod: '2026-04',
          basicPay: 100000,
          hra: 50000,
          allowances: 30000,
          components: { bonus: 20000, lta: 0 },
          epfDeduction: 12000,
          tdsDeduction: 25000,
          otherDeductions: 200,
          netPay: 162800,
        },
        {
          id: 'ps2',
          employer: 'Acme India',
          payPeriod: '2026-05',
          basicPay: 100000,
          hra: 50000,
          allowances: 30000,
          components: { bonus: 0, lta: 10000 },
          epfDeduction: 12000,
          tdsDeduction: 22000,
          otherDeductions: 200,
          netPay: 155800,
        },
      ],
      '2026-27',
    );

    expect(ytd.monthsCount).toBe(2);
    expect(ytd.ytdGross).toBe(390000);
    expect(ytd.ytdTds).toBe(47000);
    expect(ytd.taxAutofill.monthlyBasic).toBe(100000);
    expect(ytd.taxAutofill.annualBonus).toBe(20000);
    expect(ytd.taxAutofill.annualLta).toBe(10000);
    expect(ytd.taxAutofill.monthlyTdsAprToMar[0]).toBe(25000); // Apr
    expect(ytd.taxAutofill.monthlyTdsAprToMar[1]).toBe(22000); // May
  });

  it('6. Vehicles: computes fuel economy, FASTag tolls, and all-in cost per km', () => {
    const stats = computeVehicleAnalytics({
      currentOdometerKm: 12000,
      fuelLogs: [
        { odometerKm: 10000, litersOrKwh: 40, totalCost: 4200 },
        { odometerKm: 11000, litersOrKwh: 40, totalCost: 4200 },
        { odometerKm: 12000, litersOrKwh: 20, totalCost: 2100 },
      ],
      serviceLogs: [{ odometerKm: 10500, costInr: 4500 }],
      fastagLogs: [
        { txnType: 'toll', amountInr: 500 },
        { txnType: 'recharge', amountInr: 2000 },
      ],
    });
    expect(stats.distanceTrackedKm).toBe(2000);
    expect(stats.totalFuelSpendInr).toBe(10500);
    expect(stats.totalFastagTollSpendInr).toBe(500);
    expect(stats.totalFastagRechargeInr).toBe(2000);
    expect(stats.fuelEconomyKmPerUnit).toBe(20);
    expect(stats.fuelCostPerKmInr).toBe(5.25);
    expect(stats.allInCostPerKmInr).toBe(7.75);
  });

  it('7. Travel: warns when linked Vault document expires before return date and generates weather-free packing list from Wardrobe', () => {
    const warnings = checkTravelVaultDocumentWarnings('2026-10-20', [
      { id: 'd1', title: 'Schengen Visa', docCategory: 'visa', expiryDate: '2026-10-15' },
      { id: 'd2', title: 'Indian Passport', docCategory: 'passport', expiryDate: '2027-01-10' },
      { id: 'd3', title: 'Aadhaar Card', docCategory: 'id', expiryDate: '2035-01-01' },
    ]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0].severity).toBe('critical');
    expect(warnings[1].severity).toBe('warning');

    const packing = generateWeatherFreePackingFromWardrobe(
      [
        { id: 'w1', name: 'White Oxford Shirt', category: 'Shirt', colorName: 'White', status: 'In use', occasions: ['Office'] },
        { id: 'w2', name: 'Navy Chinos', category: 'Trousers', colorName: 'Navy', status: 'In use', occasions: ['Office'] },
        { id: 'w3', name: 'Blue Kurta', category: 'Kurta', colorName: 'Blue', status: 'In use', occasions: ['Festive'] },
      ],
      { days: 3, occasions: ['Office', 'Festive'] },
    );
    expect(packing.some((p) => p.wardrobeItemId === 'w1' && p.source === 'wardrobe')).toBe(true);
    expect(packing.some((p) => p.wardrobeItemId === 'w3' && p.source === 'wardrobe')).toBe(true);
    expect(packing.some((p) => p.category === 'Documents')).toBe(true);
  });

  it('8. People & Occasions + Health & Travel ReminderSources work end-to-end', async () => {
    const now = new Date('2026-06-10T00:00:00Z');
    const upcoming = computeUpcomingOccasions(
      [
        { id: 'per1', fullName: 'Ananya', birthday: '1994-06-11', giftIdeas: 'Pour-over kettle' },
        { id: 'per2', fullName: 'Parents', anniversary: '1988-06-17', giftIdeas: 'Dinner voucher' },
      ],
      [],
      now,
    );
    expect(upcoming[0].daysUntil).toBe(1);
    expect(upcoming[0].reminderBadge).toBe('1d_ahead');
    expect(upcoming[1].daysUntil).toBe(7);
    expect(upcoming[1].reminderBadge).toBe('7d_ahead');

    // Insert a vaccination & travel trip to verify registered ReminderSources aggregate them
    await executeSql(
      `insert into health_vaccinations (vaccine_name, administered_date, next_due_date)
       values ('Annual Flu Shot', '2025-06-15', '2026-06-15')`,
    );
    await executeSql(
      `insert into travel_trips (trip_name, destination, start_date, end_date, status)
       values ('Coorg Weekend', 'Coorg', '2026-06-20', '2026-06-22', 'planned')`,
    );
    ensureBuiltinReminderSourcesRegistered();
    const agg = await aggregateReminders({
      from: '2026-06-01',
      to: '2026-06-30',
      level2Unlocked: true,
      pageSize: 200,
    });
    expect(agg.items.some((i) => i.sourceModule === 'health' && i.title.includes('Annual Flu Shot'))).toBe(true);
    expect(agg.items.some((i) => i.sourceModule === 'travel' && i.title.includes('Coorg Weekend'))).toBe(true);
  });

  it('9. Access control: unauthenticated requests to all new Personal module API routes return 401', async () => {
    const r1 = await netWorthLiveGet(new NextRequest('https://personal.jyotirmoyb.com/api/net-worth/live'));
    expect(r1.status).toBe(401);

    const r2 = await netWorthLivePost(
      new NextRequest('https://personal.jyotirmoyb.com/api/net-worth/live', { method: 'POST' }),
    );
    expect(r2.status).toBe(401);

    const r3 = await loansImportPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/loans/import', { method: 'POST' }),
    );
    expect(r3.status).toBe(401);

    for (const slug of ['vehicle-fastag-logs', 'health-vaccinations', 'health-doctors']) {
      const res = await moduleGet(
        new NextRequest(`https://personal.jyotirmoyb.com/api/${slug}`),
        { params: Promise.resolve({ module: slug }) },
      );
      expect(res.status).toBe(401);
    }
  });
});
