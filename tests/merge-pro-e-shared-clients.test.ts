import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import {
  buildMergedClientPayload,
  detectClientDuplicates,
  normalizeEmail,
  normalizeGstin,
  normalizePhone,
} from '../src/modules/merged/sharedClientsEngine';
import { LEGACY_ROUTE_REDIRECTS, resolveLegacyRedirect } from '../src/core/redirects';
import { MODULE_ID_ALIASES } from '../src/lib/sensitive-modules';

async function setupClientsDb(): Promise<PGlite> {
  const db = new PGlite();
  const dir = path.resolve(process.cwd(), 'db/migrations');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const num = Number(file.slice(0, 4));
    if (num <= 23 || file === '0027_new_professional_modules.sql') {
      const sql = fs
        .readFileSync(path.join(dir, file), 'utf8')
        .replace(/^\s*create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;\s*/gim, '');
      await db.exec(sql);
    }
  }
  return db;
}

describe('Merge E — Shared Clients Directory (GST Invoice + Appointments + Inventory Suppliers)', () => {
  it('normalizes GSTIN, email, phone and detects deterministic vs ambiguous duplicates', () => {
    expect(normalizeGstin(' 27aabcu9603r1zm ')).toBe('27AABCU9603R1ZM');
    expect(normalizeEmail(' Billing@Acme.IN ')).toBe('billing@acme.in');
    expect(normalizePhone('+91 98765-43210')).toBe('9876543210');

    const dupes = detectClientDuplicates([
      { id: '1', clientName: 'Acme Corp Pvt Ltd', gstin: '27AABCU9603R1ZM', clientRole: 'client' },
      { id: '2', clientName: 'Acme Supplies', gstin: '27aabcu9603r1zm', clientRole: 'supplier' },
      { id: '3', clientName: 'Delta Systems', email: 'ops@delta.io', clientRole: 'client' },
      { id: '4', clientName: 'Delta Systems Ltd', phone: '9123456789', clientRole: 'supplier' },
    ]);

    expect(dupes.some((d) => d.matchReason === 'exact_gstin' && d.deterministic)).toBe(true);
    expect(dupes.some((d) => d.matchReason === 'same_name_ambiguous_contact' && !d.deterministic)).toBe(true);

    const merged = buildMergedClientPayload(
      { id: '1', clientName: 'Acme Corp', gstin: '27AABCU9603R1ZM', clientRole: 'client', sourceModules: ['gst-invoice'] },
      { id: '2', clientName: 'Acme Supplies', email: 'sales@acme.in', clientRole: 'supplier', sourceModules: ['inventory-tracker'] },
    );
    expect(merged.clientRole).toBe('both');
    expect(merged.email).toBe('sales@acme.in');
    expect(merged.sourceModules).toEqual(['gst-invoice', 'inventory-tracker']);
  });

  it('runs Migration 0037 idempotently, deduplicates by GSTIN/email/phone, links FKs, and queues ambiguous duplicates', async () => {
    const db = await setupClientsDb();

    // Seed overlapping records across GST Invoice, Appointments, and Inventory Suppliers
    await db.query(
      `insert into gst_invoices (invoice_number, seller_name, buyer_name, buyer_gstin, buyer_state_code, meta)
       values ('INV-101', 'Me', 'Acme Tech', '27AABCU9603R1ZM', '27', '{"buyerEmail":"billing@acme.in"}'::jsonb)`,
    );
    // Same email in appointments -> should dedupe deterministically into the same client!
    await db.query(
      `insert into appointments (client_name, client_email, client_phone, service_title, starts_at, ends_at)
       values ('Acme Tech Consulting', 'BILLING@ACME.IN', '+91 9876543210', 'Audit', now(), now() + interval '1 hour')`,
    );
    // Same phone in inventory suppliers -> should dedupe & upgrade client_role to 'both'!
    await db.query(
      `insert into inventory_skus (sku_code, name, supplier_name, supplier_contact)
       values ('SKU-1', 'SFP+ Transceiver', 'Acme Hardware', '9876543210')`,
    );
    // Two ambiguous same-name entries with NO matching GSTIN/email/phone -> should queue in client_merge_candidates!
    await db.query(
      `insert into gst_invoices (invoice_number, seller_name, buyer_name)
       values ('INV-102', 'Me', 'Beacon Labs')`,
    );
    await db.query(
      `insert into appointments (client_name, client_email, service_title, starts_at, ends_at)
       values ('Beacon Labs', 'other@beacon.example', 'Review', now() + interval '2 hours', now() + interval '3 hours')`,
    );

    const sql0037 = fs.readFileSync(
      path.resolve(process.cwd(), 'db/migrations/0037_merge_shared_clients_unified.sql'),
      'utf8',
    );
    await db.exec(sql0037);
    await db.exec(sql0037);

    // Acme should exist ONCE with client_role = 'both' and linked from all 3 tables!
    const acme = await db.query<{ id: string; client_role: string; source_modules: string[] }>(
      `select id, client_role, source_modules from business_clients where gstin_normalized = '27AABCU9603R1ZM'`,
    );
    expect(acme.rows).toHaveLength(1);
    expect(acme.rows[0].client_role).toBe('both');
    expect(acme.rows[0].source_modules).toContain('gst-invoice');
    expect(acme.rows[0].source_modules).toContain('appointment-booking');
    expect(acme.rows[0].source_modules).toContain('inventory-tracker');

    const invLink = await db.query<{ client_id: string }>(`select client_id from gst_invoices where invoice_number = 'INV-101'`);
    const apptLink = await db.query<{ client_id: string }>(`select client_id from appointments where client_email = 'BILLING@ACME.IN'`);
    const skuLink = await db.query<{ client_id: string }>(`select client_id from inventory_skus where sku_code = 'SKU-1'`);
    expect(invLink.rows[0].client_id).toBe(acme.rows[0].id);
    expect(apptLink.rows[0].client_id).toBe(acme.rows[0].id);
    expect(skuLink.rows[0].client_id).toBe(acme.rows[0].id);

    // Ambiguous Beacon Labs pair should be queued for Merge Review
    const candidates = await db.query<{ match_reason: string; status: string }>(
      `select match_reason, status from client_merge_candidates where status = 'pending'`,
    );
    expect(candidates.rows).toHaveLength(1);
    expect(candidates.rows[0].match_reason).toBe('same_name_ambiguous_contact');
  });

  it('maintains 1-hop redirects and alias IDs for shared-clients and suppliers', () => {
    expect(resolveLegacyRedirect('/professional/clients')).toBe('/professional/business/clients-projects');
    expect(resolveLegacyRedirect('/professional/business/shared-clients')).toBe(
      '/professional/business/clients-projects',
    );
    expect(resolveLegacyRedirect('/professional/business/suppliers')).toBe(
      '/professional/business/clients-projects',
    );
    expect(MODULE_ID_ALIASES['shared-clients']).toBe('clients-projects');
    expect(MODULE_ID_ALIASES['suppliers']).toBe('clients-projects');
    for (const target of Object.values(LEGACY_ROUTE_REDIRECTS)) {
      expect(LEGACY_ROUTE_REDIRECTS[target.split('?')[0]]).toBeUndefined();
    }
  });
});
