import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LEGACY_ROUTE_REDIRECTS,
  REGISTRY_BY_ID,
  resolveCanonicalModuleId,
  resolveLegacyRedirect,
} from '../src/core/registry';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import {
  buildLadderGapView,
  calculateGoalSipRequirementDecimal,
  calculateSipXirrFromNavs,
  evaluatePortfolioDecimal,
} from '../src/lib/engines/moneyCalculators';
import { runDailyAlertScanAndDigest, type QueuedAlertItem } from '../src/lib/outbox-worker';

describe('Merge A — Investments (FDs & RDs, SIPs, Mutual Funds, Goals, Overview)', () => {
  it('migrates fd_sip_instruments, portfolio_holdings, and legacy module_states idempotently with exact row counts', async () => {
    const pg = new PGlite();
    const migrationsDir = path.join(process.cwd(), 'db', 'migrations');
    const files = (await fs.readdir(migrationsDir))
      .filter((f) => /^\d{4}_.+\.sql$/i.test(f))
      .sort((a, b) => a.localeCompare(b));

    const pre24 = files.filter((f) => f <= '0023_security_hardening.sql');
    for (const f of pre24) {
      const sql = (await fs.readFile(path.join(migrationsDir, f), 'utf8')).replace(
        /^\s*create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;\s*/gim,
        '',
      );
      await pg.exec(sql);
    }

    const fdId = crypto.randomUUID();
    const mfId = crypto.randomUUID();
    await pg.query(
      `insert into fd_sip_instruments (id, instrument_type, institution, name, principal_amount, interest_rate, maturity_amount)
       values ($1, 'fd', 'HDFC Bank', 'HDFC 3Y FD', 250000, 7.25, 310000)`,
      [fdId],
    );
    await pg.query(
      `insert into portfolio_holdings (id, symbol, name, asset_class, quantity, avg_buy_price, current_price, invested_amount, current_value)
       values ($1, '122639', 'PPFAS Flexi Cap', 'mutual_fund', 1000, 60, 78, 60000, 78000)`,
      [mfId],
    );
    await pg.query(
      `insert into module_states (module_id, data) values
       ('fd-sip-ladder', $1::jsonb),
       ('portfolio-tracker', $2::jsonb)`,
      [
        JSON.stringify([
          {
            id: 'legacy-sip-1',
            kind: 'SIP',
            institution: 'SBI Mutual Fund',
            name: 'SBI Nifty Index SIP',
            amount: 10000,
            ratePercent: 12,
            startDate: '2025-01-01',
            tenureMonths: 36,
            stepUpPercent: 10,
          },
        ]),
        JSON.stringify({
          holdings: [
            {
              id: 'legacy-mf-2',
              name: 'HDFC Gold Fund',
              assetClass: 'Gold',
              invested: 40000,
              currentValue: 49500,
              yearsHeld: 2,
            },
          ],
        }),
      ],
    );

    const m24 = await fs.readFile(path.join(migrationsDir, '0024_merge_personal_domain.sql'), 'utf8');
    const m28 = await fs.readFile(path.join(migrationsDir, '0028_merge_investments_unified.sql'), 'utf8');
    await pg.exec(m24);
    await pg.exec(m28);
    // Run 0028 a second time to verify strict idempotency
    await pg.exec(m28);

    const oldFdCount = Number((await pg.query<{ c: string }>('select count(*)::text as c from fd_sip_instruments')).rows[0].c);
    const oldPfCount = Number((await pg.query<{ c: string }>('select count(*)::text as c from portfolio_holdings')).rows[0].c);
    const newInvCount = Number((await pg.query<{ c: string }>('select count(*)::text as c from investment_accounts')).rows[0].c);

    expect(oldFdCount).toBe(1);
    expect(oldPfCount).toBe(1);
    expect(newInvCount).toBe(4); // 1 FD + 1 Portfolio MF + 1 module_states SIP + 1 module_states Gold MF

    await pg.close();
  }, 45_000);

  it('computes goal required monthly SIP, SIP XIRR, ladder gaps, and portfolio drift cleanly', () => {
    const sipXirr = calculateSipXirrFromNavs(10_000, [
      { date: '2025-01-01', nav: 100, investedAmount: 10_000 },
      { date: '2025-07-01', nav: 105, investedAmount: 10_000 },
      { date: '2026-01-01', nav: 118, investedAmount: 0 },
    ]);
    expect(sipXirr).not.toBeNull();
    expect(sipXirr!).toBeGreaterThan(10);

    const goal = calculateGoalSipRequirementDecimal({
      targetAmount: 1_000_000,
      currentFundedAmount: 200_000,
      targetDate: '2029-12-11',
      expectedAnnualReturnPct: 12,
      nowIso: '2026-12-11',
    });
    expect(goal.monthsRemaining).toBe(36);
    expect(goal.progressPct).toBe(20);
    expect(goal.requiredMonthlySip).toBeGreaterThan(10_000);

    const ladder = buildLadderGapView(
      [
        {
          id: 'fd1',
          kind: 'FD',
          institution: 'HDFC',
          amount: 100_000,
          ratePercent: 7,
          compounding: 'quarterly',
          startDate: '2026-01-01',
          tenureMonths: 12,
          endDate: '2027-01-15',
        },
      ],
      '2027-01',
      6,
    );
    expect(ladder).toHaveLength(6);
    expect(ladder[0].isGap).toBe(false);
    expect(ladder[1].isGap).toBe(true);

    const port = evaluatePortfolioDecimal(
      [
        { id: '1', name: 'Nifty 50', assetClass: 'Equity', invested: 80_000, currentValue: 90_000, yearsHeld: 1 },
        { id: '2', name: 'SGB', assetClass: 'Gold', invested: 10_000, currentValue: 10_000, yearsHeld: 1 },
      ],
      { Equity: 60, Debt: 20, Gold: 10, International: 10 },
      5,
    );
    expect(port.totalCurrent).toBe(100_000);
    expect(port.driftingClasses.some((c) => c.assetClass === 'Equity')).toBe(true);
  });

  it('exposes 5 tabs, alias IDs, and 1-hop redirects for investments', () => {
    const entry = REGISTRY_BY_ID['investments'];
    expect(entry).toBeDefined();
    expect(entry.subItems.map((s) => s.id)).toEqual([
      'fds-rds',
      'sips',
      'mutual-funds',
      'goals',
      'overview',
    ]);
    expect(resolveCanonicalModuleId('fd-sip-ladder')).toBe('investments');
    expect(resolveCanonicalModuleId('portfolio-tracker')).toBe('investments');
    expect(resolveLegacyRedirect('/personal/fd-sip-ladder')).toBe('/personal/money/investments?tab=fds-rds');
    expect(resolveLegacyRedirect('/personal/portfolio-tracker')).toBe('/personal/money/investments?tab=mutual-funds');
    expect(LEGACY_ROUTE_REDIRECTS['/personal/money/fd-sip-ladder']).toBe('/personal/money/investments?tab=fds-rds');
  });

  describe('Shared 30-day & 7-day maturity reminders via investment_accounts', () => {
    const origDb = process.env.DATABASE_URL;
    beforeAll(async () => {
      process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
      await ensureDatabaseMigrated();
    }, 45_000);
    afterAll(() => {
      if (origDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = origDb;
    });

    it('emits FD/RD maturity reminders at exactly 30 and 7 days before maturity', async () => {
      const nowMs = Date.UTC(2026, 11, 11, 12, 0, 0);
      const day30 = '2027-01-10';
      const day7 = '2026-12-18';
      const day45 = '2027-01-25';

      await executeSql('delete from investment_accounts');
      await executeSql(
        `insert into investment_accounts (kind, name, institution, principal_or_invested, maturity_amount, maturity_date, status)
         values
           ('fd', 'FD-30D', 'SBI', 100000, 107000, $1::date, 'active'),
           ('rd', 'RD-7D', 'HDFC', 60000, 64000, $2::date, 'active'),
           ('fd', 'FD-45D', 'ICICI', 50000, 53500, $3::date, 'active')`,
        [day30, day7, day45],
      );

      const { alerts } = await runDailyAlertScanAndDigest({ nowMs });
      const fdAlerts = alerts.filter((a: QueuedAlertItem) => a.category === 'FD / RD Maturity');
      expect(fdAlerts.map((a: QueuedAlertItem) => a.title)).toEqual(
        expect.arrayContaining(['SBI · FD-30D', 'HDFC · RD-7D']),
      );
      expect(fdAlerts.some((a: QueuedAlertItem) => a.title.includes('FD-45D'))).toBe(false);
    });
  });
});
