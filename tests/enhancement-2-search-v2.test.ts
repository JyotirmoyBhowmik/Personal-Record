import { beforeAll, describe, expect, it } from 'vitest';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { executeSql } from '../src/db/index';
import {
  COMMAND_PALETTE_ACTIONS,
  computeFuzzyMatchScore,
  executeServerSearchV2,
  parseNaturalSearchQuery,
} from '../src/lib/search-v2';

describe('Enhancement 2 — Search v2 (Natural Queries, Typo Tolerance, Filters & Level 2 Placeholders)', () => {
  beforeAll(async () => {
    await ensureDatabaseMigrated();
  });

  it('parses rule-based natural queries and inline filters accurately', () => {
    const now = new Date('2026-12-11T10:00:00Z');
    const q1 = parseNaturalSearchQuery('warranties expiring this month', { now });
    expect(q1.intent).toBe('warranties_expiring');
    expect(q1.moduleFilter).toBe('assets-items');
    expect(q1.dateFrom).toBe('2026-12-01');
    expect(q1.dateTo).toBe('2026-12-31');

    const q2 = parseNaturalSearchQuery('unpaid invoices', { now });
    expect(q2.intent).toBe('unpaid_invoices');
    expect(q2.moduleFilter).toBe('gst-invoice');

    const q3 = parseNaturalSearchQuery('module:bills tag:tax after:2026-06-01 fiber', { now });
    expect(q3.moduleFilter).toBe('bills');
    expect(q3.tagFilter).toBe('tax');
    expect(q3.dateFrom).toBe('2026-06-01');
    expect(q3.cleanQuery).toBe('fiber');
  });

  it('supports typo-tolerant fuzzy matching and command palette actions', () => {
    expect(computeFuzzyMatchScore('invoce', 'Acme GST Invoice')).toBeGreaterThanOrEqual(55);
    expect(computeFuzzyMatchScore('calender', 'Open calendar')).toBeGreaterThanOrEqual(55);
    expect(COMMAND_PALETTE_ACTIONS.some((a) => a.title === 'Add expense')).toBe(true);
    expect(COMMAND_PALETTE_ACTIONS.some((a) => a.title === 'Open calendar')).toBe(true);
  });

  it('executes natural queries against Postgres and enforces Level 2 locked placeholders', async () => {
    await executeSql(
      `insert into asset_items (name, brand, warranty_expiry_date, tags)
       values ('ThinkPad X1 Carbon', 'Lenovo', '2026-12-22', array['laptop','warranty'])`,
    );
    await executeSql(
      `insert into gst_invoices (invoice_number, buyer_name, seller_name, total_amount, status, due_date, tags)
       values ('INV-S2-101', 'Northwind Corp', 'Personal Record', 45000, 'sent', '2026-12-20', array['consulting'])`,
    );
    await executeSql(
      `insert into risk_register_items (title, category, likelihood, impact, risk_score, status, tags)
       values ('Unpatched Core Firewall Secret Risk', 'Security', 4, 5, 20, 'open', array['secops'])`,
    );

    const warranties = await executeServerSearchV2({
      rawQuery: 'warranties expiring this month',
      level2Unlocked: false,
      now: new Date('2026-12-11T10:00:00Z'),
    });
    expect(warranties.hits.some((h) => h.title.includes('ThinkPad X1 Carbon'))).toBe(true);

    const unpaid = await executeServerSearchV2({
      rawQuery: 'unpaid invoices',
      level2Unlocked: false,
    });
    expect(unpaid.hits.some((h) => h.title.includes('INV-S2-101'))).toBe(true);

    // Typo-tolerant query against sensitive module when Level 2 is LOCKED must return placeholder only
    const lockedRisk = await executeServerSearchV2({
      rawQuery: 'Firewal',
      level2Unlocked: false,
    });
    expect(lockedRisk.lockedPlaceholderCount).toBeGreaterThan(0);
    const placeholder = lockedRisk.hits.find((h) => h.moduleId === 'risk-compliance');
    expect(placeholder?.locked).toBe(true);
    expect(placeholder?.title).toContain('Level 2 locked');
    expect(placeholder?.title).not.toContain('Unpatched Core Firewall Secret Risk');

    // Same query when Level 2 is UNLOCKED reveals the actual title and preview
    const unlockedRisk = await executeServerSearchV2({
      rawQuery: 'Firewal',
      level2Unlocked: true,
    });
    const revealed = unlockedRisk.hits.find((h) => h.moduleId === 'risk-compliance');
    expect(revealed?.locked).toBeFalsy();
    expect(revealed?.title).toContain('Unpatched Core Firewall Secret Risk');

    // Command palette actions match cleanly
    const actionRes = await executeServerSearchV2({
      rawQuery: 'open calender',
      type: 'action',
      level2Unlocked: false,
    });
    expect(actionRes.actions.some((a) => a.title === 'Open calendar')).toBe(true);
  });
});
