import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { buildApiError, formatZodIssues } from '../../../../src/db/validation';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import { parseQuickCaptureInput } from '../../../../src/lib/quick-capture';
import { detectUnmaskedIndianId } from '../../../../src/lib/relocation-engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' };

const QuickCaptureSchema = z.object({
  mode: z.enum(['preview', 'commit']).default('preview'),
  planId: z.string().uuid().optional(),
  rawInput: z.string().max(240).optional(),
  relocationAction: z
    .enum(['set_anchor_lwd', 'set_anchor_joining', 'add_deposit_cost', 'add_mover_quote'])
    .optional(),
  title: z.string().max(180).optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  amount: z.coerce.number().min(0).max(50_000_000).nullable().optional(),
  vendor: z.string().max(140).nullable().optional(),
  allowUpdateExisting: z.boolean().default(false),
});

export async function POST(request: NextRequest) {
  await ensureDatabaseMigrated();

  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-quick-capture',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(buildApiError('BAD_JSON', 'Invalid JSON body.'), {
      status: 400,
      headers: NO_STORE,
    });
  }

  const parsedBody = QuickCaptureSchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'Invalid relocation quick capture payload.', formatZodIssues(parsedBody.error.issues)),
      { status: 400, headers: NO_STORE },
    );
  }

  const body = parsedBody.data;
  const piiHit = detectUnmaskedIndianId(`${body.rawInput ?? ''} ${body.title ?? ''} ${body.vendor ?? ''}`);
  if (piiHit) {
    return NextResponse.json(buildApiError('DATA_MINIMISATION', piiHit), {
      status: 400,
      headers: NO_STORE,
    });
  }

  // Parse rawInput if explicit action not provided
  const ruleParsed = body.rawInput ? parseQuickCaptureInput(body.rawInput) : null;
  const action = body.relocationAction ?? ruleParsed?.relocationAction;
  const date = body.date ?? ruleParsed?.date ?? null;
  const amount = body.amount ?? ruleParsed?.amount ?? null;
  const vendor = (body.vendor ?? ruleParsed?.relocationVendor ?? '').trim();
  const title = (body.title ?? ruleParsed?.title ?? '').trim();

  if (!action) {
    return NextResponse.json(
      buildApiError(
        'UNRECOGNISED_RULE',
        'Try formats like "last day 31 Jan", "joining 2 Mar", "deposit 60000", or "mover quote 28000 Acme".',
      ),
      { status: 400, headers: NO_STORE },
    );
  }

  // Find target active plan
  const planRes = body.planId
    ? await executeSql<{
        id: string;
        title: string;
        last_working_day: string | null;
        joining_date: string | null;
      }>(
        `select id::text, title, last_working_day::text, joining_date::text
         from relocation_plans where id = $1::uuid and archived_at is null limit 1`,
        [body.planId],
      )
    : await executeSql<{
        id: string;
        title: string;
        last_working_day: string | null;
        joining_date: string | null;
      }>(
        `select id::text, title, last_working_day::text, joining_date::text
         from relocation_plans
         where archived_at is null and status in ('planning', 'in_progress')
         order by updated_at desc
         limit 1`,
      );

  const plan = planRes.rows[0];
  if (!plan) {
    return NextResponse.json(
      buildApiError('NO_ACTIVE_PLAN', 'Create an active Relocation plan first before using Relocation Quick Capture.'),
      { status: 404, headers: NO_STORE },
    );
  }

  if (action === 'set_anchor_lwd' || action === 'set_anchor_joining') {
    if (!date) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'A valid date is required to update a relocation anchor date.'),
        { status: 400, headers: NO_STORE },
      );
    }
    const col = action === 'set_anchor_lwd' ? 'last_working_day' : 'joining_date';
    const currentValue = action === 'set_anchor_lwd' ? plan.last_working_day : plan.joining_date;
    const willOverwrite = Boolean(currentValue && currentValue.slice(0, 10) !== date);

    const preview = {
      action,
      planId: plan.id,
      planTitle: plan.title,
      targetTable: 'relocation_plans',
      field: col,
      previousValue: currentValue ? currentValue.slice(0, 10) : null,
      nextValue: date,
      willOverwrite,
      summary: `Update ${col.replace(/_/g, ' ')} on "${plan.title}" from ${currentValue ? currentValue.slice(0, 10) : 'unset'} to ${date}`,
      route: `/personal/life-events/relocation?tab=${action === 'set_anchor_lwd' ? 'exit' : 'joining'}`,
    };

    if (body.mode === 'preview') {
      return NextResponse.json({ ok: true, mode: 'preview', preview }, { status: 200, headers: NO_STORE });
    }
    if (willOverwrite && !body.allowUpdateExisting) {
      return NextResponse.json(
        buildApiError('CONFIRM_OVERWRITE', 'Anchor date already set. Confirm preview before updating existing date.'),
        { status: 409, headers: NO_STORE },
      );
    }

    await executeSql(
      `update relocation_plans set ${col} = $2::date, updated_at = now() where id = $1::uuid`,
      [plan.id, date],
    );
    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.quick_capture.anchor',
      target: plan.id,
      meta: { field: col, previousValue: preview.previousValue, nextValue: date },
      ip: guard.ip,
    });

    return NextResponse.json({ ok: true, mode: 'commit', id: plan.id, preview }, { status: 200, headers: NO_STORE });
  }

  if (action === 'add_deposit_cost') {
    if (!amount || amount <= 0) {
      return NextResponse.json(
        buildApiError('VALIDATION_ERROR', 'A positive INR deposit amount is required.'),
        { status: 400, headers: NO_STORE },
      );
    }
    const itemLabel = title || 'Housing Security Deposit';
    const existingRes = await executeSql<{ id: string; item: string; estimate: string; actual: string }>(
      `select id::text, item, estimate::text, actual::text
       from relocation_costs
       where plan_id = $1::uuid and archived_at is null
         and (category = 'deposits_brokerage' or lower(item) like '%deposit%')
       order by created_at asc
       limit 1`,
      [plan.id],
    );
    const existing = existingRes.rows[0] ?? null;

    const preview = {
      action,
      planId: plan.id,
      planTitle: plan.title,
      targetTable: 'relocation_costs',
      operation: existing ? 'existing_found' : 'create',
      existingId: existing?.id ?? null,
      existingLabel: existing?.item ?? null,
      amount,
      item: itemLabel,
      summary: existing
        ? `Deposit item "${existing.item}" already exists (est ₹${existing.estimate}). Confirm to add a separate entry or update.`
        : `Add Deposits & Brokerage cost "${itemLabel}" for ₹${amount.toLocaleString('en-IN')} on "${plan.title}"`,
      route: '/personal/life-events/relocation?tab=costs',
    };

    if (body.mode === 'preview') {
      return NextResponse.json({ ok: true, mode: 'preview', preview }, { status: 200, headers: NO_STORE });
    }

    const ins = await executeSql<{ id: string }>(
      `insert into relocation_costs
         (plan_id, category, item, estimate, actual, who_pays, reimbursable, claim_status, notes, meta)
       values ($1::uuid, 'deposits_brokerage', $2, $3::numeric, 0, 'self', false, 'not_applicable', 'Captured via Quick Capture', $4::jsonb)
       returning id::text`,
      [plan.id, itemLabel, String(amount), JSON.stringify({ capturedFrom: 'quick-capture' })],
    );

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'level2.relocation.quick_capture.deposit',
      target: ins.rows[0]?.id,
      meta: { planId: plan.id, amount },
      ip: guard.ip,
    });

    return NextResponse.json(
      { ok: true, mode: 'commit', id: ins.rows[0]?.id, preview },
      { status: 201, headers: NO_STORE },
    );
  }

  // add_mover_quote
  if (!amount || amount <= 0) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'A positive mover quote amount is required.'),
      { status: 400, headers: NO_STORE },
    );
  }
  const company = vendor || title.replace(/^Mover Quote:\s*/i, '').trim() || 'Mover';
  const existingQuoteRes = await executeSql<{ id: string; company: string; base_price: string }>(
    `select id::text, company, base_price::text
     from relocation_mover_quotes
     where plan_id = $1::uuid and archived_at is null and lower(company) = lower($2)
     limit 1`,
    [plan.id, company],
  );
  const existingQuote = existingQuoteRes.rows[0] ?? null;

  const preview = {
    action,
    planId: plan.id,
    planTitle: plan.title,
    targetTable: 'relocation_mover_quotes',
    operation: existingQuote ? 'skip_existing' : 'create',
    existingId: existingQuote?.id ?? null,
    company,
    amount,
    summary: existingQuote
      ? `Mover quote for "${existingQuote.company}" already exists (₹${existingQuote.base_price}) — skipped to avoid overwriting.`
      : `Add Mover Quote for "${company}" at ₹${amount.toLocaleString('en-IN')} on "${plan.title}"`,
    route: '/personal/life-events/relocation?tab=move',
  };

  if (body.mode === 'preview') {
    return NextResponse.json({ ok: true, mode: 'preview', preview }, { status: 200, headers: NO_STORE });
  }
  if (existingQuote) {
    return NextResponse.json(
      { ok: true, mode: 'commit', skipped: true, id: existingQuote.id, preview },
      { status: 200, headers: NO_STORE },
    );
  }

  const ins = await executeSql<{ id: string }>(
    `insert into relocation_mover_quotes
       (plan_id, company, base_price, notes)
     values ($1::uuid, $2, $3::numeric, 'Captured via Quick Capture')
     returning id::text`,
    [plan.id, company, String(amount)],
  );

  await writeDatabaseAuditLog({
    actor: guard.session.role,
    action: 'level2.relocation.quick_capture.mover_quote',
    target: ins.rows[0]?.id,
    meta: { planId: plan.id, company, amount },
    ip: guard.ip,
  });

  return NextResponse.json(
    { ok: true, mode: 'commit', id: ins.rows[0]?.id, preview },
    { status: 201, headers: NO_STORE },
  );
}
