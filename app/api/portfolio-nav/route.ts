import { NextResponse, type NextRequest } from 'next/server';
import { executeSql } from '../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../src/db/migrate';
import { getNextClientIp } from '../../../src/lib/api-guard';
import { verifyDatabaseSession, verifySameOriginRequest } from '../../../src/lib/auth-server';
import { parseAmfiNavText } from '../../../src/lib/engines/moneyCalculators';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const AMFI_NAV_URL = 'https://www.amfiindia.com/spages/NAVAll.txt';

/**
 * Fetches latest Indian Mutual Fund NAVs from AMFI NAVAll.txt for requested scheme codes.
 * Falls back gracefully if AMFI is unreachable (never blocks manual NAV entry).
 */
export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request.headers)) {
    return NextResponse.json(
      { ok: false, error: 'Cross-origin request blocked.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = getNextClientIp(request);
  const session = await verifyDatabaseSession(request.headers, ip);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: 'Valid active session required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let schemeCodes: string[] = [];
  try {
    const body = (await request.json().catch(() => ({}))) as { schemeCodes?: unknown };
    if (Array.isArray(body.schemeCodes)) {
      schemeCodes = body.schemeCodes
        .map((s) => String(s).trim())
        .filter((s) => /^\d{4,8}$/.test(s))
        .slice(0, 100);
    }
  } catch {
    schemeCodes = [];
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    const res = await fetch(AMFI_NAV_URL, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Personal-Record/1.0 (+https://personal.jyotirmoyb.com)' },
    });
    clearTimeout(timeout);

    if (!res.ok) {
      return NextResponse.json(
        {
          ok: false,
          fallbackToManual: true,
          error: `AMFI feed returned HTTP ${res.status}. Continue using manual NAV updates.`,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const rawText = await res.text();
    const parsed = parseAmfiNavText(rawText);

    const matched: Record<string, { schemeName: string; nav: number; date: string }> = {};
    for (const code of schemeCodes) {
      const hit = parsed.get(code);
      if (hit) {
        matched[code] = {
          schemeName: hit.schemeName,
          nav: hit.nav,
          date: hit.date,
        };
      }
    }

    // Also update matching rows in Postgres portfolio_holdings if present
    try {
      await ensureDatabaseMigrated();
      for (const [code, info] of Object.entries(matched)) {
        await executeSql(
          `update portfolio_holdings
           set current_price = $2,
               current_value = case when quantity > 0 then round(quantity * $2::numeric, 2) else current_value end,
               updated_at = now()
           where archived_at is null and symbol = $1`,
          [code, info.nav],
        );
      }
    } catch {
      // Non-fatal if holdings are only synced locally
    }

    return NextResponse.json(
      {
        ok: true,
        fetchedAt: new Date().toISOString(),
        totalSchemesIndexed: parsed.size,
        matched,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      {
        ok: false,
        fallbackToManual: true,
        error: 'AMFI NAV feed is temporarily unreachable. You can continue updating NAVs manually.',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
