import crypto from 'node:crypto';
import JSZip from 'jszip';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { buildApiError, formatZodIssues } from '../../../../src/db/validation';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import { computeRelocationBudgetAndCashFlow } from '../../../../src/lib/relocation-budget-engine';
import { computeExitClocks, type ClockAStartMode } from '../../../../src/lib/relocation-exit-engine';
import { DEFAULT_EXIT_SETTLEMENT_REFERENCE } from '../../../../src/lib/admin-types';
import { normalizeAgreementMoveIn, normalizeOldHomeExit } from '../../../../src/lib/relocation-housing-engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' };

const BinderRequestSchema = z.object({
  planId: z.string().uuid(),
  format: z.enum(['encrypted_zip', 'print_snapshot']).default('encrypted_zip'),
  passphrase: z.string().max(256).optional(),
});

const PBKDF2_ITERATIONS = 310_000;

/**
 * Encrypts UTF-8 plaintext using PBKDF2-SHA256 (310k iterations) + AES-256-GCM.
 * Compatible with standard Web Crypto / Node decryption using the exported salt, iv, authTag, and ciphertext.
 */
function encryptBinderJson(plaintext: string, passphrase: string) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(passphrase, salt, PBKDF2_ITERATIONS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  // Combine ciphertext + authTag in standard WebCrypto AES-GCM format (last 16 bytes = tag)
  const combined = Buffer.concat([encrypted, authTag]);

  return {
    format: 'personal-record-relocation-binder-v1',
    cipher: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ciphertext: combined.toString('base64'),
  };
}

export async function POST(request: NextRequest) {
  await ensureDatabaseMigrated();

  const guard = await requireApiAccess(request, {
    level: 2,
    sensitiveSlug: 'relocation',
    requireCsrf: true,
    routeKey: 'relocation-binder-export',
    maxPerMinute: 20,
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

  const parsed = BinderRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      buildApiError('VALIDATION_ERROR', 'Invalid binder export request.', formatZodIssues(parsed.error.issues)),
      { status: 400, headers: NO_STORE },
    );
  }

  const { planId, format, passphrase } = parsed.data;
  if (format === 'encrypted_zip') {
    if (!passphrase || passphrase.trim().length < 10) {
      return NextResponse.json(
        buildApiError(
          'WEAK_PASSPHRASE',
          'Enter an export passphrase of at least 10 characters to encrypt your Relocation Binder ZIP.',
        ),
        { status: 400, headers: NO_STORE },
      );
    }
  }

  const planRes = await executeSql<{
    id: string;
    title: string;
    status: string;
    origin_city: string;
    origin_state: string;
    dest_city: string;
    dest_state: string;
    decision_on: string | null;
    notice_given_on: string | null;
    last_working_day: string | null;
    relieving_date: string | null;
    move_out_date: string | null;
    move_in_date: string | null;
    joining_date: string | null;
    budget_total: string;
    contingency_pct: string | null;
    notes: string;
  }>(
    `select id::text, title, status, origin_city, origin_state, dest_city, dest_state,
            decision_on::text, notice_given_on::text, last_working_day::text,
            relieving_date::text, move_out_date::text, move_in_date::text, joining_date::text,
            budget_total::text, coalesce(contingency_pct, 10)::text as contingency_pct, notes
     from relocation_plans
     where id = $1::uuid and archived_at is null
     limit 1`,
    [planId],
  );
  const plan = planRes.rows[0];
  if (!plan) {
    return NextResponse.json(buildApiError('NOT_FOUND', 'Relocation plan not found.'), {
      status: 404,
      headers: NO_STORE,
    });
  }

  const [
    tasksRes,
    costsRes,
    exitRes,
    fnfRes,
    handoverRes,
    housingRes,
    moversRes,
    kycRes,
    accessRes,
    contactsRes,
    vaultDocsRes,
  ] = await Promise.all([
    executeSql<{
      id: string;
      phase: number;
      title: string;
      status: string;
      owner: string;
      due_date: string | null;
      risk_level: string;
      blocked_reason: string;
      evidence_links: unknown;
    }>(
      `select id::text, phase, title, status, owner, due_date::text, risk_level, blocked_reason, evidence_links
       from relocation_tasks
       where plan_id = $1::uuid and archived_at is null
       order by phase asc, sort_order asc`,
      [planId],
    ),
    executeSql<{
      id: string;
      category: string;
      item: string;
      estimate: string;
      actual: string;
      paid_on: string | null;
      who_pays: 'self' | 'employer' | 'shared';
      reimbursable: boolean;
      claim_status: 'not_applicable' | 'draft' | 'submitted' | 'approved' | 'reimbursed' | 'rejected';
      claim_deadline: string | null;
      reimbursed_on: string | null;
      receipt_ref: string;
    }>(
      `select id::text, category, item, estimate::text, actual::text, paid_on::text,
              who_pays, reimbursable, claim_status, claim_deadline::text, reimbursed_on::text, receipt_ref
       from relocation_costs
       where plan_id = $1::uuid and archived_at is null
       order by created_at asc`,
      [planId],
    ),
    executeSql<{
      resignation_letter_date: string | null;
      last_working_day: string | null;
      relieving_date: string | null;
      clock_a_start_mode: string;
      clock_a_custom_start: string | null;
      gratuity_payable_date: string | null;
      company_fnf_policy_days: number;
    }>(
      `select resignation_letter_date::text, last_working_day::text, relieving_date::text,
              clock_a_start_mode, clock_a_custom_start::text, gratuity_payable_date::text,
              company_fnf_policy_days
       from relocation_exit_plans
       where plan_id = $1::uuid and archived_at is null
       limit 1`,
      [planId],
    ).catch(() => ({ rows: [] })),
    executeSql<{
      label: string;
      component_type: string;
      direction: string;
      expected_amount: string;
      actual_amount: string;
      status: string;
      received_date: string | null;
    }>(
      `select label, component_type, direction, expected_amount::text, actual_amount::text, status, received_date::text
       from relocation_fnf_items
       where plan_id = $1::uuid and archived_at is null
       order by created_at asc`,
      [planId],
    ).catch(() => ({ rows: [] })),
    executeSql<{
      title: string;
      receiver: string;
      status: string;
      due_date: string | null;
    }>(
      `select title, receiver_name as receiver, status, due_date::text
       from relocation_handover_items
       where plan_id = $1::uuid and archived_at is null
       order by created_at asc`,
      [planId],
    ).catch(() => ({ rows: [] })),
    executeSql<{
      old_home_exit: unknown;
      agreement_move_in: unknown;
    }>(
      `select old_home_exit, agreement_move_in
       from relocation_housing_plans
       where plan_id = $1::uuid and archived_at is null
       limit 1`,
      [planId],
    ).catch(() => ({ rows: [] })),
    executeSql<{
      company: string;
      contact_name: string;
      contact_phone: string;
      base_price: string;
      taxes: string;
      selected: boolean;
    }>(
      `select company, contact_name, contact_phone, base_price::text, taxes::text, selected
       from relocation_mover_quotes
       where plan_id = $1::uuid and archived_at is null`,
      [planId],
    ).catch(() => ({ rows: [] })),
    executeSql<{
      entity_name: string;
      category: string;
      status: string;
      due_date: string | null;
      updated_on: string | null;
      reference_last4: string;
    }>(
      `select entity_name, category, status, due_date::text, updated_on::text, reference_last4
       from relocation_kyc_entries
       where plan_id = $1::uuid and archived_at is null
       order by sort_order asc`,
      [planId],
    ).catch(() => ({ rows: [] })),
    executeSql<{
      system_name: string;
      category: string;
      status: string;
      sla_due_date: string | null;
      escalated_on: string | null;
    }>(
      `select system_name, category, status, sla_due_date::text, escalated_on::text
       from relocation_access_requests
       where plan_id = $1::uuid and archived_at is null`,
      [planId],
    ).catch(() => ({ rows: [] })),
    executeSql<{
      name: string;
      relationship: string | null;
      phone: string | null;
      email: string | null;
      meta: Record<string, unknown> | null;
    }>(
      `select name, relationship, phone, email, meta
       from vault_contacts
       where archived_at is null
       order by updated_at desc
       limit 30`,
    ).catch(() => ({ rows: [] })),
    executeSql<{
      id: string;
      title: string;
      doc_category: string;
      expiry_date: string | null;
      status: string;
    }>(
      `select id::text, title, doc_category, expiry_date::text, status
       from vault_documents
       where archived_at is null
       order by updated_at desc
       limit 40`,
    ).catch(() => ({ rows: [] })),
  ]);

  const exitRow = exitRes.rows[0] ?? null;
  const housingRow = housingRes.rows[0] ?? null;
  const oldExit = normalizeOldHomeExit(housingRow?.old_home_exit);
  const newAgreement = normalizeAgreementMoveIn(housingRow?.agreement_move_in);

  const lwd = exitRow?.last_working_day ?? plan.last_working_day;
  const relDate = exitRow?.relieving_date ?? plan.relieving_date;
  const fnfClocks = lwd
    ? computeExitClocks(
        {
          lastWorkingDay: lwd.slice(0, 10),
          relievingDate: relDate ? relDate.slice(0, 10) : null,
          clockAStartMode: (exitRow?.clock_a_start_mode as ClockAStartMode) || 'last_working_day',
          clockACustomStart: exitRow?.clock_a_custom_start ? exitRow.clock_a_custom_start.slice(0, 10) : null,
          gratuityPayableDate: exitRow?.gratuity_payable_date ? exitRow.gratuity_payable_date.slice(0, 10) : null,
          companyFnfPolicyDays: Number(exitRow?.company_fnf_policy_days ?? 45),
        },
        new Date().toISOString().slice(0, 10),
        DEFAULT_EXIT_SETTLEMENT_REFERENCE,
      )
    : null;

  const costItems = costsRes.rows.map((c) => ({
    id: c.id,
    category: c.category,
    item: c.item,
    estimate: Number(c.estimate || 0),
    actual: Number(c.actual || 0),
    paid_on: c.paid_on ? c.paid_on.slice(0, 10) : null,
    who_pays: c.who_pays,
    reimbursable: c.reimbursable,
    claim_status: c.claim_status,
    claim_deadline: c.claim_deadline ? c.claim_deadline.slice(0, 10) : null,
    reimbursed_on: c.reimbursed_on ? c.reimbursed_on.slice(0, 10) : null,
    receipt_ref: c.receipt_ref,
  }));

  const budgetSummary = computeRelocationBudgetAndCashFlow({
    costs: costItems,
    budgetTotal: Number(plan.budget_total || 0),
    contingencyPct: Number(plan.contingency_pct || 10),
    moveOutDate: plan.move_out_date,
    moveInDate: plan.move_in_date,
    joiningDate: plan.joining_date,
  });

  // Collect contacts from Movers, Housing landlord/broker, and Vault contacts
  const contacts: Array<{ role: string; name: string; company: string; phone: string; email: string }> = [];
  if (oldExit.landlordName) {
    contacts.push({
      role: 'Old Landlord',
      name: oldExit.landlordName,
      company: plan.origin_city,
      phone: '',
      email: '',
    });
  }
  if (newAgreement.ownerName) {
    contacts.push({
      role: 'New Landlord',
      name: newAgreement.ownerName,
      company: plan.dest_city,
      phone: '',
      email: '',
    });
  }
  for (const m of moversRes.rows) {
    contacts.push({
      role: m.selected ? 'Mover (Selected)' : 'Mover (Quote)',
      name: m.contact_name || m.company,
      company: m.company,
      phone: m.contact_phone || '',
      email: '',
    });
  }
  for (const vc of contactsRes.rows) {
    const companyMeta =
      vc.meta && typeof vc.meta === 'object' && typeof (vc.meta as Record<string, unknown>).company === 'string'
        ? String((vc.meta as Record<string, unknown>).company)
        : '';
    contacts.push({
      role: vc.relationship || 'Contact',
      name: vc.name,
      company: companyMeta,
      phone: vc.phone || '',
      email: vc.email || '',
    });
  }

  // Agreements list (Vault references only, never raw files)
  const agreements = [
    ...vaultDocsRes.rows.map((d) => ({
      source: 'Vault Document',
      title: d.title,
      category: d.doc_category,
      expiryDate: d.expiry_date ? d.expiry_date.slice(0, 10) : null,
      status: d.status,
      vaultRefId: d.id,
    })),
    ...(newAgreement.signedCopyVaultRef
      ? [
          {
            source: 'New Home Rent Agreement',
            title: newAgreement.signedCopyVaultRef,
            category: 'lease',
            expiryDate: newAgreement.renewalOrEscalationDate || null,
            status: newAgreement.registrationDate ? 'registered' : 'draft',
            vaultRefId: newAgreement.signedCopyVaultRef,
          },
        ]
      : []),
  ];

  const binderPayload = {
    generatedAt: new Date().toISOString(),
    disclaimer:
      'Guidance only — not legal, HR, or tax advice. ID numbers are minimised to last 4 digits; full documents live encrypted in Vault.',
    plan: {
      id: plan.id,
      title: plan.title,
      status: plan.status,
      origin: `${plan.origin_city}, ${plan.origin_state}`,
      destination: `${plan.dest_city}, ${plan.dest_state}`,
    },
    timeline: {
      decision_on: plan.decision_on ? plan.decision_on.slice(0, 10) : null,
      notice_given_on: plan.notice_given_on ? plan.notice_given_on.slice(0, 10) : null,
      last_working_day: plan.last_working_day ? plan.last_working_day.slice(0, 10) : null,
      relieving_date: plan.relieving_date ? plan.relieving_date.slice(0, 10) : null,
      move_out_date: plan.move_out_date ? plan.move_out_date.slice(0, 10) : null,
      move_in_date: plan.move_in_date ? plan.move_in_date.slice(0, 10) : null,
      joining_date: plan.joining_date ? plan.joining_date.slice(0, 10) : null,
    },
    contacts,
    checklists: {
      tasks: tasksRes.rows.map((t) => ({
        phase: t.phase,
        title: t.title,
        status: t.status,
        owner: t.owner,
        dueDate: t.due_date ? t.due_date.slice(0, 10) : null,
        riskLevel: t.risk_level,
        blockedReason: t.blocked_reason || null,
      })),
      handover: handoverRes.rows,
      accessRequests: accessRes.rows,
    },
    fnfStatement: {
      status:
        fnfRes.rows.length === 0
          ? 'not_started'
          : fnfRes.rows.every((f) => f.status === 'received' || f.status === 'waived')
            ? 'settled'
            : 'in_progress',
      lastWorkingDay: lwd ? lwd.slice(0, 10) : null,
      fnfReceivedOn:
        fnfRes.rows.find((f) => f.component_type === 'final_salary' && f.received_date)?.received_date?.slice(0, 10) ??
        null,
      gratuityReceivedOn:
        fnfRes.rows.find((f) => f.component_type === 'gratuity' && f.received_date)?.received_date?.slice(0, 10) ??
        null,
      clocks: fnfClocks
        ? {
            clockADue: fnfClocks.clockA.dueDate,
            clockAStatus: fnfClocks.clockA.status,
            clockBDue: fnfClocks.clockB.dueDate,
            clockBStatus: fnfClocks.clockB.status,
          }
        : null,
      items: fnfRes.rows.map((f) => ({
        component: f.label || f.component_type,
        direction: f.direction,
        expectedAmount: Number(f.expected_amount || 0),
        actualAmount: Number(f.actual_amount || 0),
        status: f.status,
      })),
    },
    agreements,
    addressUpdateStatus: {
      total: kycRes.rows.length,
      verified: kycRes.rows.filter((k) => k.status === 'verified').length,
      entries: kycRes.rows.map((k) => ({
        entity: k.entity_name,
        category: k.category,
        status: k.status,
        dueDate: k.due_date ? k.due_date.slice(0, 10) : null,
        updatedOn: k.updated_on ? k.updated_on.slice(0, 10) : null,
        referenceLast4: k.reference_last4,
      })),
    },
    budgetSummary: {
      budgetTotal: budgetSummary.budgetTotal,
      contingencyPct: budgetSummary.contingencyPct,
      totalEstimate: budgetSummary.totalEstimate,
      projectedTotalWithContingency: budgetSummary.projectedTotalWithContingency,
      totalActual: budgetSummary.totalActual,
      reimbursablePending: budgetSummary.reimbursablePending,
      moneyNeededBeforeFirstSalary: budgetSummary.moneyNeededBeforeFirstSalary,
    },
  };

  // Audit-log EVERY export (never log passphrase!)
  await writeDatabaseAuditLog({
    actor: guard.session.role,
    action: 'level2.relocation.binder.export',
    target: plan.id,
    meta: {
      planId: plan.id,
      format,
      encrypted: format === 'encrypted_zip',
      sections: [
        'timeline',
        'contacts',
        'checklists',
        'fnfStatement',
        'agreements',
        'addressUpdateStatus',
        'budgetSummary',
      ],
      taskCount: tasksRes.rows.length,
      kycCount: kycRes.rows.length,
    },
    ip: guard.ip,
  });

  if (format === 'print_snapshot') {
    return NextResponse.json({ ok: true, binder: binderPayload }, { status: 200, headers: NO_STORE });
  }

  // Encrypted ZIP export
  const encryptedEnvelope = encryptBinderJson(JSON.stringify(binderPayload, null, 2), passphrase!);
  const zip = new JSZip();
  zip.file(
    'README.txt',
    [
      'Personal-Record — Encrypted Relocation Binder',
      `Exported at: ${binderPayload.generatedAt}`,
      'Encryption: AES-256-GCM with PBKDF2-SHA256 (310,000 iterations)',
      '',
      'relocation-binder.enc.json contains your encrypted relocation timeline,',
      'contacts, checklists, F&F statement, agreements list, address-update status,',
      'and budget summary. Decrypt with the passphrase you entered at export time.',
      '',
      'Guidance only — not legal, HR, or tax advice.',
    ].join('\n'),
  );
  zip.file('relocation-binder.enc.json', JSON.stringify(encryptedEnvelope, null, 2));

  const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const safeSlug = plan.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'relocation-binder';

  return new NextResponse(new Uint8Array(zipBuffer), {
    status: 200,
    headers: {
      ...NO_STORE,
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${safeSlug}-encrypted-binder.zip"`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
