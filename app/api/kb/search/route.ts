import { NextRequest, NextResponse } from 'next/server';
import { requireApiAccess } from '@/src/lib/api-guard';
import { executeSql } from '@/src/db/index';
import { ensureDatabaseMigrated } from '@/src/db/migrate';
import { buildApiError, KbSearchQuerySchema } from '@/src/db/validation';
import { writeDatabaseAuditLog } from '@/src/lib/auth-server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/kb/search
 * Full-text search on `kb_articles` powered by Postgres `tsvector` + GIN index
 * (`websearch_to_tsquery('english', $1)` + `ts_rank` + `ts_headline`).
 */
export async function GET(req: NextRequest) {
  const guard = await requireApiAccess(req, {
    level: 1,
    routeKey: 'kb:search',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const url = req.nextUrl;
    const parsed = KbSearchQuerySchema.safeParse({
      q: url.searchParams.get('q') ?? '',
      category: url.searchParams.get('category') ?? undefined,
      tag: url.searchParams.get('tag') ?? undefined,
      templateKind: url.searchParams.get('templateKind') ?? undefined,
      limit: url.searchParams.get('limit') ?? 30,
    });

    if (!parsed.success) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'Invalid knowledge base search parameters.'),
        { status: 400 },
      );
    }

    const { q, category, tag, templateKind, limit } = parsed.data;
    const params: unknown[] = [];
    const where: string[] = ['archived_at is null'];

    let rankExpr = '0::real';
    let snippetExpr = "left(body_markdown, 220)";

    if (q) {
      params.push(q);
      const idx = params.length;
      where.push(
        `(search_vector @@ websearch_to_tsquery('english', $${idx}) OR title ilike '%' || $${idx} || '%' OR array_to_string(tags, ' ') ilike '%' || $${idx} || '%')`,
      );
      rankExpr = `ts_rank(search_vector, websearch_to_tsquery('english', $${idx}))`;
      snippetExpr = `ts_headline('english', body_markdown, websearch_to_tsquery('english', $${idx}), 'StartSel=**, StopSel=**, MaxWords=28, MinWords=10')`;
    }

    if (category) {
      params.push(category);
      where.push(`category = $${params.length}`);
    }
    if (tag) {
      params.push(tag);
      where.push(`$${params.length} = any(tags)`);
    }
    if (templateKind) {
      params.push(templateKind);
      where.push(`template_kind = $${params.length}`);
    }

    params.push(limit);
    const limitIdx = params.length;

    const sql = `
      select id::text, title, slug, category, template_kind, version_number,
             body_markdown, linked_article_ids, linked_runbook_ids, linked_asset_ids,
             status, tags, created_at, updated_at,
             ${rankExpr} as rank,
             ${snippetExpr} as snippet
      from kb_articles
      where ${where.join(' and ')}
      order by rank desc, updated_at desc
      limit $${limitIdx}
    `;

    const res = await executeSql<Record<string, unknown>>(sql, params);
    const items = res.rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      slug: r.slug ? String(r.slug) : null,
      category: String(r.category ?? 'Architecture'),
      templateKind: String(r.template_kind ?? 'blank'),
      versionNumber: Number(r.version_number ?? 1),
      bodyMarkdown: String(r.body_markdown ?? ''),
      linkedArticleIds: Array.isArray(r.linked_article_ids) ? r.linked_article_ids : [],
      linkedRunbookIds: Array.isArray(r.linked_runbook_ids) ? r.linked_runbook_ids : [],
      linkedAssetIds: Array.isArray(r.linked_asset_ids) ? r.linked_asset_ids : [],
      status: String(r.status ?? 'published'),
      tags: Array.isArray(r.tags) ? r.tags : [],
      rank: Number(r.rank ?? 0),
      snippet: String(r.snippet ?? ''),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));

    return NextResponse.json({ ok: true, items, total: items.length, query: q });
  } catch (err) {
    console.error('[api/kb/search] GET error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to search Knowledge Base articles.'),
      { status: 500 },
    );
  }
}

/**
 * POST /api/kb/search
 * Snapshots a version of an existing `kb_articles` record into `kb_article_versions`
 * and increments `version_number` atomically.
 */
export async function POST(req: NextRequest) {
  const guard = await requireApiAccess(req, {
    level: 1,
    requireCsrf: true,
    routeKey: 'kb:snapshot',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const body = (await req.json()) as {
      articleId?: string;
      changeSummary?: string;
    };
    if (!body.articleId || !/^[0-9a-f-]{36}$/i.test(body.articleId)) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'Valid articleId UUID is required.'),
        { status: 400 },
      );
    }

    const found = await executeSql<{
      id: string;
      title: string;
      body_markdown: string;
      version_number: number;
      tags: string[];
    }>(
      `select id::text, title, body_markdown, version_number, tags
       from kb_articles
       where id = $1::uuid and archived_at is null`,
      [body.articleId],
    );

    const article = found.rows[0];
    if (!article) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'KB article not found.'), { status: 404 });
    }

    const inserted = await executeSql<{ id: string; version_number: number; created_at: string }>(
      `insert into kb_article_versions (article_id, version_number, title, body_markdown, change_summary, tags)
       values ($1::uuid, $2, $3, $4, $5, $6)
       returning id::text, version_number, created_at::text`,
      [
        article.id,
        article.version_number,
        article.title,
        article.body_markdown,
        (body.changeSummary || `Snapshot v${article.version_number}`).slice(0, 300),
        article.tags ?? [],
      ],
    );

    await executeSql(
      `update kb_articles set version_number = version_number + 1, updated_at = now() where id = $1::uuid`,
      [article.id],
    );

    await writeDatabaseAuditLog({
      actor: 'owner',
      action: 'kb.version_snapshot',
      target: article.id,
      ip: guard.ip,
      meta: { articleId: article.id, versionNumber: article.version_number },
    });

    return NextResponse.json({
      ok: true,
      version: inserted.rows[0],
      nextVersionNumber: article.version_number + 1,
    });
  } catch (err) {
    console.error('[api/kb/search] POST error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to save Knowledge Base version snapshot.'),
      { status: 500 },
    );
  }
}
