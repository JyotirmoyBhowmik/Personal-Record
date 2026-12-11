import { NextRequest, NextResponse } from 'next/server';
import { requireApiAccess } from '@/src/lib/api-guard';
import { executeSql } from '@/src/db/index';
import { ensureDatabaseMigrated } from '@/src/db/migrate';
import { buildApiError } from '@/src/db/validation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/compliance/reference-controls
 * Returns selectable ISO 27001:2022 Annex A and CIS Controls v8 reference catalog
 * stored in Postgres (`compliance_reference_controls`). Gated at Level 2 (`risk-compliance`).
 */
export async function GET(req: NextRequest) {
  const guard = await requireApiAccess(req, {
    level: 2,
    sensitiveSlug: 'risk-compliance',
    routeKey: 'compliance:ref-controls',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const framework = req.nextUrl.searchParams.get('framework')?.trim() || '';
    const domain = req.nextUrl.searchParams.get('domain')?.trim() || '';
    const q = req.nextUrl.searchParams.get('q')?.trim() || '';

    const params: unknown[] = [];
    const where: string[] = ['archived_at is null'];

    if (framework) {
      params.push(framework);
      where.push(`framework = $${params.length}`);
    }
    if (domain) {
      params.push(domain);
      where.push(`domain = $${params.length}`);
    }
    if (q) {
      params.push(`%${q}%`);
      const idx = params.length;
      where.push(`(control_code ilike $${idx} or title ilike $${idx} or description ilike $${idx})`);
    }

    const res = await executeSql<{
      id: string;
      framework: string;
      control_code: string;
      domain: string;
      title: string;
      description: string;
    }>(
      `select id::text, framework, control_code, domain, title, description
       from compliance_reference_controls
       where ${where.join(' and ')}
       order by framework asc, control_code asc`,
      params,
    );

    const items = res.rows.map((r) => ({
      id: r.id,
      framework: r.framework,
      controlCode: r.control_code,
      domain: r.domain,
      title: r.title,
      description: r.description,
    }));

    return NextResponse.json({ ok: true, items, total: items.length });
  } catch (err) {
    console.error('[api/compliance/reference-controls] GET error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to load reference compliance controls.'),
      { status: 500 },
    );
  }
}
