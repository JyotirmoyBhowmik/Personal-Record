import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import { round2 } from './engines/personalModulesEngine';

/**
 * Server-side Net Worth aggregator & snapshot writer.
 * Aggregates live Postgres balances across:
 *   Assets: Investments + Assets & Items values + Manual Bank/Gold/Property/Other accounts
 *   Liabilities: Borrowed Loans + Active Credit Card Dues + Manual Liability accounts
 */

export interface NetWorthBreakdown {
  asOfDate: string;
  assets: {
    investments: number;
    assetsItems: number;
    bankBalances: number;
    gold: number;
    property: number;
    otherAssets: number;
    total: number;
  };
  liabilities: {
    loans: number;
    creditCardDues: number;
    otherLiabilities: number;
    total: number;
  };
  netWorth: number;
  allocation: Array<{ name: string; value: number; category: string }>;
}

export async function computeLiveNetWorthBreakdown(now: Date = new Date()): Promise<NetWorthBreakdown> {
  await ensureDatabaseMigrated();
  const asOfDate = now.toISOString().slice(0, 10);

  const [invRes, assetRes, manualRes, loansRes, cardsRes] = await Promise.all([
    executeSql<{ total: string | null }>(
      `select coalesce(sum(coalesce(nullif(current_value, 0), principal_or_invested, 0)), 0)::text as total
       from investment_accounts
       where archived_at is null and status <> 'closed'`,
    ).catch(() => ({ rows: [{ total: '0' }] })),
    executeSql<{ total: string | null }>(
      `select coalesce(sum(coalesce(nullif(current_value, 0), purchase_price, 0)), 0)::text as total
       from asset_items
       where archived_at is null and is_wishlist = false`,
    ).catch(() => ({ rows: [{ total: '0' }] })),
    executeSql<{ bucket: string; category: string; balance_inr: string }>(
      `select bucket, lower(coalesce(category, 'other')) as category, balance_inr::text
       from net_worth_manual_accounts
       where archived_at is null`,
    ).catch(() => ({ rows: [] })),
    executeSql<{ total: string | null }>(
      `select coalesce(sum(outstanding_balance), 0)::text as total
       from loan_accounts
       where archived_at is null and direction = 'borrowed' and status not in ('closed', 'written_off')`,
    ).catch(() => ({ rows: [{ total: '0' }] })),
    executeSql<{ total: string | null }>(
      `select coalesce(sum(current_spend), 0)::text as total
       from credit_cards
       where archived_at is null and status = 'active'`,
    ).catch(() => ({ rows: [{ total: '0' }] })),
  ]);

  const investments = round2(Number(invRes.rows[0]?.total ?? 0));
  const assetsItems = round2(Number(assetRes.rows[0]?.total ?? 0));
  const loans = round2(Number(loansRes.rows[0]?.total ?? 0));
  const creditCardDues = round2(Number(cardsRes.rows[0]?.total ?? 0));

  let bankBalances = 0;
  let gold = 0;
  let property = 0;
  let otherAssets = 0;
  let otherLiabilities = 0;

  for (const row of manualRes.rows) {
    const val = Math.max(0, Number(row.balance_inr) || 0);
    if (row.bucket === 'liability') {
      otherLiabilities += val;
      continue;
    }
    const cat = row.category.toLowerCase();
    if (cat.includes('bank') || cat.includes('cash') || cat.includes('saving') || cat.includes('epf') || cat.includes('ppf')) {
      bankBalances += val;
    } else if (cat.includes('gold') || cat.includes('silver') || cat.includes('sgb') || cat.includes('bullion')) {
      gold += val;
    } else if (cat.includes('prop') || cat.includes('real') || cat.includes('house') || cat.includes('flat') || cat.includes('land')) {
      property += val;
    } else {
      otherAssets += val;
    }
  }

  bankBalances = round2(bankBalances);
  gold = round2(gold);
  property = round2(property);
  otherAssets = round2(otherAssets);
  otherLiabilities = round2(otherLiabilities);

  const totalAssets = round2(investments + assetsItems + bankBalances + gold + property + otherAssets);
  const totalLiabilities = round2(loans + creditCardDues + otherLiabilities);
  const netWorth = round2(totalAssets - totalLiabilities);

  const allocation = [
    { name: 'Investments', value: investments, category: 'investments' },
    { name: 'Bank & Cash', value: bankBalances, category: 'bank' },
    { name: 'Gold & SGB', value: gold, category: 'gold' },
    { name: 'Property', value: property, category: 'property' },
    { name: 'Assets & Items', value: assetsItems, category: 'assets_items' },
    { name: 'Other Assets', value: otherAssets, category: 'other' },
  ].filter((a) => a.value > 0);

  return {
    asOfDate,
    assets: {
      investments,
      assetsItems,
      bankBalances,
      gold,
      property,
      otherAssets,
      total: totalAssets,
    },
    liabilities: {
      loans,
      creditCardDues,
      otherLiabilities,
      total: totalLiabilities,
    },
    netWorth,
    allocation,
  };
}

export async function captureNetWorthSnapshot(options: {
  source: 'manual' | 'cron';
  snapshotDate?: string;
  notes?: string;
  now?: Date;
}): Promise<{
  id: string;
  snapshotDate: string;
  snapshotMonth: string;
  breakdown: NetWorthBreakdown;
  updatedExisting: boolean;
}> {
  const now = options.now ?? new Date();
  const breakdown = await computeLiveNetWorthBreakdown(now);
  const snapshotDate = options.snapshotDate || breakdown.asOfDate;
  const snapshotMonth = snapshotDate.slice(0, 7);

  // For daily cron snapshots, upsert a single monthly row for the current month so trends stay clean.
  const existing = await executeSql<{ id: string }>(
    `select id::text from net_worth_snapshots
     where archived_at is null
       and (snapshot_month = $1 or to_char(snapshot_date, 'YYYY-MM') = $1)
       and source = $2
     order by snapshot_date desc
     limit 1`,
    [snapshotMonth, options.source],
  );

  if (existing.rows[0]?.id) {
    const id = existing.rows[0].id;
    await executeSql(
      `update net_worth_snapshots
       set snapshot_date = $2::date,
           snapshot_month = $3,
           total_assets = $4,
           total_liabilities = $5,
           net_worth = $6,
           breakdown = $7::jsonb,
           notes = coalesce($8, notes),
           updated_at = now()
       where id = $1::uuid`,
      [
        id,
        snapshotDate,
        snapshotMonth,
        breakdown.assets.total,
        breakdown.liabilities.total,
        breakdown.netWorth,
        JSON.stringify(breakdown),
        options.notes ?? (options.source === 'cron' ? `Auto monthly snapshot (${snapshotMonth})` : null),
      ],
    );
    return { id, snapshotDate, snapshotMonth, breakdown, updatedExisting: true };
  }

  const inserted = await executeSql<{ id: string }>(
    `insert into net_worth_snapshots (
       snapshot_date, snapshot_month, source, total_assets, total_liabilities, net_worth, breakdown, notes
     ) values ($1::date, $2, $3, $4, $5, $6, $7::jsonb, $8)
     returning id::text`,
    [
      snapshotDate,
      snapshotMonth,
      options.source,
      breakdown.assets.total,
      breakdown.liabilities.total,
      breakdown.netWorth,
      JSON.stringify(breakdown),
      options.notes ?? (options.source === 'cron' ? `Auto monthly snapshot (${snapshotMonth})` : `Manual snapshot (${snapshotDate})`),
    ],
  );

  return {
    id: inserted.rows[0].id,
    snapshotDate,
    snapshotMonth,
    breakdown,
    updatedExisting: false,
  };
}
