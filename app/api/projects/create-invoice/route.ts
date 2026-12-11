import { NextRequest, NextResponse } from 'next/server';
import { requireApiAccess } from '@/src/lib/api-guard';
import { executeSql } from '@/src/db/index';
import { ensureDatabaseMigrated } from '@/src/db/migrate';
import { buildApiError, ProjectCreateInvoiceSchema } from '@/src/db/validation';
import { buildGstInvoiceFromTimeEntries } from '@/src/lib/engines/professionalModulesEngine';
import { writeDatabaseAuditLog } from '@/src/lib/auth-server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST /api/projects/create-invoice
 * One-click invoice generator: collects unbilled billable `project_time_entries`
 * for a project, creates a draft GST Invoice in `gst_invoices`, and marks the
 * time entries as invoiced (`invoiced_invoice_id`, `status = 'invoiced'`).
 */
export async function POST(req: NextRequest) {
  const guard = await requireApiAccess(req, {
    level: 1,
    requireCsrf: true,
    routeKey: 'projects:create-invoice',
    maxPerMinute: 30,
  });
  if (!guard.ok) return guard.response;

  try {
    await ensureDatabaseMigrated();
    const raw = await req.json();
    const parsed = ProjectCreateInvoiceSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        buildApiError(
          'VALIDATION_ERROR',
          'Invalid invoice generation request.',
          parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        ),
        { status: 400 },
      );
    }

    const { projectId, timeEntryIds, sellerName, sellerGstin, sellerStateCode, dueDays, notes } =
      parsed.data;

    const projRes = await executeSql<{
      id: string;
      client_id: string | null;
      project_name: string;
      hourly_rate_inr: string;
      gst_rate_pct: string;
      hsn_sac_code: string;
    }>(
      `select id::text, client_id::text, project_name, hourly_rate_inr::text, gst_rate_pct::text, hsn_sac_code
       from business_projects
       where id = $1::uuid and archived_at is null`,
      [projectId],
    );
    const project = projRes.rows[0];
    if (!project) {
      return NextResponse.json(buildApiError('NOT_FOUND', 'Project not found.'), { status: 404 });
    }

    let client = {
      id: project.client_id,
      clientName: 'Direct Client',
      company: null as string | null,
      gstin: null as string | null,
      stateCode: sellerStateCode as string | null,
    };

    if (project.client_id) {
      const cRes = await executeSql<{
        id: string;
        client_name: string;
        company: string | null;
        gstin: string | null;
        state_code: string | null;
      }>(
        `select id::text, client_name, company, gstin, state_code
         from business_clients
         where id = $1::uuid and archived_at is null`,
        [project.client_id],
      );
      if (cRes.rows[0]) {
        client = {
          id: cRes.rows[0].id,
          clientName: cRes.rows[0].client_name,
          company: cRes.rows[0].company,
          gstin: cRes.rows[0].gstin,
          stateCode: cRes.rows[0].state_code,
        };
      }
    }

    const entryParams: unknown[] = [projectId];
    let filterSql = `project_id = $1::uuid and archived_at is null and billable = true and invoiced_invoice_id is null and is_running = false and duration_minutes > 0`;
    if (timeEntryIds && timeEntryIds.length > 0) {
      entryParams.push(timeEntryIds);
      filterSql += ` and id = any($2::uuid[])`;
    }

    const entriesRes = await executeSql<{
      id: string;
      project_id: string;
      description: string;
      started_at: string;
      duration_minutes: number;
      billable: boolean;
      hourly_rate_inr: string;
    }>(
      `select id::text, project_id::text, description, started_at::text, duration_minutes, billable, hourly_rate_inr::text
       from project_time_entries
       where ${filterSql}
       order by started_at asc`,
      entryParams,
    );

    if (entriesRes.rows.length === 0) {
      return NextResponse.json(
        buildApiError('NO_UNBILLED_TIME', 'No unbilled billable time entries found for this project.'),
        { status: 400 },
      );
    }

    const invoiceDraft = buildGstInvoiceFromTimeEntries({
      projectName: project.project_name,
      projectHourlyRateInr: Number(project.hourly_rate_inr || 0),
      gstRatePct: Number(project.gst_rate_pct || 18),
      hsnSacCode: project.hsn_sac_code || '998314',
      client,
      entries: entriesRes.rows.map((e) => ({
        id: e.id,
        projectId: e.project_id,
        description: e.description,
        startedAt: e.started_at,
        durationMinutes: Number(e.duration_minutes || 0),
        billable: Boolean(e.billable),
        hourlyRateInr: Number(e.hourly_rate_inr || 0),
      })),
      sellerName,
      sellerGstin,
      sellerStateCode,
      dueDays,
      notes,
    });

    const inserted = await executeSql<{ id: string; invoice_number: string; total_amount: string }>(
      `insert into gst_invoices (
         client_id, doc_type, invoice_number, issue_date, due_date,
         seller_name, seller_gstin, seller_state_code,
         buyer_name, buyer_gstin, buyer_state_code,
         supply_type, taxable_subtotal, cgst_amount, sgst_amount, igst_amount, total_amount,
         status, line_items, notes, meta
       ) values (
         $1::uuid, $2, $3, $4::date, $5::date,
         $6, $7, $8,
         $9, $10, $11,
         $12, $13, $14, $15, $16, $17,
         $18, $19::jsonb, $20, $21::jsonb
       ) returning id::text, invoice_number, total_amount::text`,
      [
        invoiceDraft.clientId,
        invoiceDraft.docType,
        invoiceDraft.invoiceNumber,
        invoiceDraft.issueDate,
        invoiceDraft.dueDate,
        invoiceDraft.sellerName,
        invoiceDraft.sellerGstin,
        invoiceDraft.sellerStateCode,
        invoiceDraft.buyerName,
        invoiceDraft.buyerGstin,
        invoiceDraft.buyerStateCode,
        invoiceDraft.supplyType,
        invoiceDraft.taxableSubtotal,
        invoiceDraft.cgstAmount,
        invoiceDraft.sgstAmount,
        invoiceDraft.igstAmount,
        invoiceDraft.totalAmount,
        invoiceDraft.status,
        JSON.stringify(invoiceDraft.lineItems),
        invoiceDraft.notes,
        JSON.stringify({ sourceProjectId: projectId, timeEntryCount: entriesRes.rows.length }),
      ],
    );

    const createdInvoice = inserted.rows[0];
    const entryIdsToMark = entriesRes.rows.map((e) => e.id);

    await executeSql(
      `update project_time_entries
       set invoiced_invoice_id = $1::uuid, status = 'invoiced', updated_at = now()
       where id = any($2::uuid[])`,
      [createdInvoice.id, entryIdsToMark],
    );

    await writeDatabaseAuditLog({
      actor: 'owner',
      action: 'projects.create_gst_invoice',
      target: createdInvoice.id,
      ip: guard.ip,
      meta: {
        projectId,
        invoiceId: createdInvoice.id,
        invoiceNumber: createdInvoice.invoice_number,
        timeEntryCount: entryIdsToMark.length,
        totalAmount: invoiceDraft.totalAmount,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        invoice: {
          id: createdInvoice.id,
          invoiceNumber: createdInvoice.invoice_number,
          totalAmount: Number(createdInvoice.total_amount),
          taxableSubtotal: invoiceDraft.taxableSubtotal,
          cgstAmount: invoiceDraft.cgstAmount,
          sgstAmount: invoiceDraft.sgstAmount,
          igstAmount: invoiceDraft.igstAmount,
          entryCount: entryIdsToMark.length,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    console.error('[api/projects/create-invoice] POST error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to create GST invoice from unbilled time entries.'),
      { status: 500 },
    );
  }
}
