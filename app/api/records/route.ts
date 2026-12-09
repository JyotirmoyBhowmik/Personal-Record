import { NextResponse, type NextRequest } from 'next/server';
import { isDatabaseConfigured, queryPostgres } from '../../../src/lib/postgres';
import { requireAuthenticatedApiPost } from '../../../src/lib/api-guard';
import { verifyRequestSession } from '../../../src/lib/auth-server';

let schemaInitialized = false;

async function ensurePostgresRecordsSchema(): Promise<void> {
  if (schemaInitialized || !isDatabaseConfigured()) return;
  await queryPostgres(`
    CREATE TABLE IF NOT EXISTS pr_records (
      collection TEXT NOT NULL,
      record_id TEXT NOT NULL,
      payload JSONB NOT NULL,
      archived BOOLEAN NOT NULL DEFAULT FALSE,
      deleted_at TIMESTAMPTZ NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (collection, record_id)
    );
  `);
  await queryPostgres(`
    CREATE TABLE IF NOT EXISTS pr_audit_log (
      id TEXT PRIMARY KEY,
      timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      category TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'admin'
    );
  `);
  schemaInitialized = true;
}

export async function GET(request: NextRequest) {
  const enforceGate =
    process.env.ENFORCE_PASSWORD_GATE === 'true' ||
    Boolean(process.env.SITE_PASSWORD_HASH?.trim() || process.env.ADMIN_PASSWORD_HASH?.trim());

  if (enforceGate) {
    const session = await verifyRequestSession(request.headers);
    if (!session) {
      return NextResponse.json(
        { error: 'Authentication required.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  const configured = isDatabaseConfigured();
  const collection = request.nextUrl.searchParams.get('collection')?.trim();

  if (!configured) {
    return NextResponse.json(
      {
        configured: false,
        storageMode: 'indexeddb-local',
        records: [],
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    await ensurePostgresRecordsSchema();

    if (!collection) {
      const countRes = await queryPostgres<{ collection: string; cnt: string }>(
        `SELECT collection, COUNT(*)::text AS cnt FROM pr_records WHERE deleted_at IS NULL GROUP BY collection ORDER BY collection`,
      );
      return NextResponse.json(
        {
          configured: true,
          storageMode: 'neon-postgres',
          collections: countRes.rows.map((r) => ({
            collection: r.collection,
            count: Number(r.cnt),
          })),
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const res = await queryPostgres<{
      record_id: string;
      payload: unknown;
      archived: boolean;
      deleted_at: string | null;
      updated_at: string;
    }>(
      `SELECT record_id, payload, archived, deleted_at, updated_at
       FROM pr_records
       WHERE collection = $1
       ORDER BY updated_at DESC`,
      [collection],
    );

    return NextResponse.json(
      {
        configured: true,
        storageMode: 'neon-postgres',
        collection,
        records: res.rows.map((r) => r.payload),
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      {
        configured: true,
        storageMode: 'indexeddb-fallback',
        error: 'Database query failed; using local IndexedDB fallback.',
        records: [],
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(request: NextRequest) {
  const guard = await requireAuthenticatedApiPost(request, 'api-records', 120);
  if (!guard.ok) return guard.response;

  let body: {
    op?: 'upsert' | 'delete' | 'sync-snapshot' | 'audit';
    collection?: string;
    recordId?: string;
    payload?: unknown;
    hard?: boolean;
    snapshot?: Record<string, unknown[]>;
    entry?: {
      id: string;
      timestamp: string;
      category: string;
      action: string;
      detail: string;
      actor: string;
    };
  };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        ok: true,
        configured: false,
        storageMode: 'indexeddb-local',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    await ensurePostgresRecordsSchema();

    if (body.op === 'audit' && body.entry) {
      const e = body.entry;
      await queryPostgres(
        `INSERT INTO pr_audit_log (id, timestamp, category, action, detail, actor)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [
          String(e.id).slice(0, 100),
          e.timestamp || new Date().toISOString(),
          String(e.category).slice(0, 40),
          String(e.action).slice(0, 120),
          String(e.detail).slice(0, 1000),
          String(e.actor || 'admin').slice(0, 40),
        ],
      );
      return NextResponse.json({ ok: true, configured: true }, { status: 200 });
    }

    if (body.op === 'sync-snapshot' && body.snapshot && typeof body.snapshot === 'object') {
      let syncedCount = 0;
      for (const [col, items] of Object.entries(body.snapshot)) {
        if (!Array.isArray(items)) continue;
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as { id?: string; moduleId?: string; key?: string; archived?: boolean; deletedAt?: string | null };
          const id = rec.id || rec.moduleId || rec.key;
          if (!id) continue;
          await queryPostgres(
            `INSERT INTO pr_records (collection, record_id, payload, archived, deleted_at, updated_at)
             VALUES ($1, $2, $3::jsonb, $4, $5, NOW())
             ON CONFLICT (collection, record_id)
             DO UPDATE SET payload = EXCLUDED.payload, archived = EXCLUDED.archived, deleted_at = EXCLUDED.deleted_at, updated_at = NOW()`,
            [col, String(id), JSON.stringify(item), Boolean(rec.archived), rec.deletedAt ?? null],
          );
          syncedCount += 1;
        }
      }
      return NextResponse.json({ ok: true, configured: true, syncedCount }, { status: 200 });
    }

    const collection = body.collection?.trim();
    const recordId = body.recordId?.trim();
    if (!collection || !recordId) {
      return NextResponse.json(
        { error: 'collection and recordId are required.' },
        { status: 400 },
      );
    }

    if (body.op === 'delete') {
      if (body.hard) {
        await queryPostgres(
          `DELETE FROM pr_records WHERE collection = $1 AND record_id = $2`,
          [collection, recordId],
        );
      } else {
        await queryPostgres(
          `UPDATE pr_records SET deleted_at = NOW(), updated_at = NOW() WHERE collection = $1 AND record_id = $2`,
          [collection, recordId],
        );
      }
      return NextResponse.json({ ok: true, configured: true }, { status: 200 });
    }

    const recObj = (body.payload ?? {}) as { archived?: boolean; deletedAt?: string | null };
    await queryPostgres(
      `INSERT INTO pr_records (collection, record_id, payload, archived, deleted_at, updated_at)
       VALUES ($1, $2, $3::jsonb, $4, $5, NOW())
       ON CONFLICT (collection, record_id)
       DO UPDATE SET payload = EXCLUDED.payload, archived = EXCLUDED.archived, deleted_at = EXCLUDED.deleted_at, updated_at = NOW()`,
      [
        collection,
        recordId,
        JSON.stringify(body.payload ?? {}),
        Boolean(recObj.archived),
        recObj.deletedAt ?? null,
      ],
    );

    return NextResponse.json({ ok: true, configured: true }, { status: 200 });
  } catch {
    return NextResponse.json(
      { error: 'Failed to persist record to PostgreSQL.' },
      { status: 500 },
    );
  }
}
