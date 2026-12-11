import { beforeAll, describe, expect, it } from 'vitest';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { executeSql } from '../src/db/index';
import {
  applyDataQualityFixServer,
  buildDataQualityReportServer,
} from '../src/lib/data-quality';

describe('Enhancement 5 — Data Quality Report and Safe One-Click Fixes', () => {
  beforeAll(async () => {
    await ensureDatabaseMigrated();
  });

  it('detects duplicates, missing media, expiring docs, orphan links, and unreferenced attachments, and applies safe fixes', async () => {
    // 1. Seed duplicate assets (missing invoice/photo)
    await executeSql(
      `insert into asset_items (name, brand, category) values
       ('Sony WH-1000XM5', 'Sony', 'Audio'),
       ('Sony WH-1000XM5', 'Sony', 'Audio')`,
    );

    // 2. Seed duplicate clients
    await executeSql(
      `insert into business_clients (client_name, email) values
       ('Apex Infra Ltd', 'billing@apexinfra.in'),
       ('Apex Infra Ltd', 'billing@apexinfra.in')`,
    );

    // 3. Seed duplicate sensitive contacts
    await executeSql(
      `insert into vault_contacts (name, phone) values
       ('Dr. Sharma Secret', '+919876543210'),
       ('Dr. Sharma Secret', '+919876543210')`,
    );

    // 4. Seed expiring vault document
    await executeSql(
      `insert into vault_documents (title, doc_category, expiry_date, encrypted_payload, iv, salt)
       values ('Indian Passport Secret', 'passport', '2026-12-20', 'enc', 'iv', 'salt')`,
    );

    // 5. Seed orphan record_link pointing to nonexistent UUID
    const ghostUuid = '00000000-0000-4000-8000-000000009999';
    await executeSql(
      `insert into record_links (from_module, from_id, to_module, to_id, kind)
       values ('assets-items', $1, 'bills', $1, 'related')`,
      [ghostUuid],
    );

    // 6. Seed unreferenced file attachment
    await executeSql(
      `insert into file_attachments (module_id, record_id, file_name, byte_size, blob_path)
       values ('assets-items', $1::uuid, 'orphan-receipt.pdf', 12345, '/blob/orphan.pdf')`,
      [ghostUuid],
    );

    // Report when Level 2 is LOCKED masks sensitive contacts and vault doc titles
    const lockedReport = await buildDataQualityReportServer({
      level2Unlocked: false,
      now: new Date('2026-12-11T00:00:00Z'),
    });
    expect(lockedReport.duplicateAssets.length).toBeGreaterThanOrEqual(1);
    expect(lockedReport.duplicateClients.length).toBeGreaterThanOrEqual(1);
    expect(lockedReport.duplicateContacts.length).toBeGreaterThanOrEqual(1);
    expect(lockedReport.duplicateContacts[0].locked).toBe(true);
    expect(lockedReport.duplicateContacts[0].label).not.toContain('Dr. Sharma');
    expect(lockedReport.assetsMissingInvoiceOrPhoto.length).toBeGreaterThanOrEqual(2);
    expect(lockedReport.expiringOrExpiredDocuments.some((d) => d.locked && !d.title.includes('Indian Passport'))).toBe(true);
    expect(lockedReport.orphanLinks.length).toBeGreaterThanOrEqual(1);
    expect(lockedReport.unreferencedAttachments.length).toBeGreaterThanOrEqual(1);

    // Attempting to fix sensitive contacts while Level 2 locked is refused (423)
    const blockedContactFix = await applyDataQualityFixServer({
      action: 'archive_duplicate_contacts',
      ids: [ghostUuid],
      level2Unlocked: false,
      actor: 'user',
    });
    expect(blockedContactFix.ok).toBe(false);
    expect(blockedContactFix.status).toBe(423);

    // Apply safe 1-click fixes for orphan links, unreferenced attachments, and duplicate assets
    const linkFix = await applyDataQualityFixServer({
      action: 'delete_orphan_links',
      ids: lockedReport.orphanLinks.map((l) => l.id),
      level2Unlocked: false,
      actor: 'admin',
    });
    expect(linkFix.ok).toBe(true);
    expect(linkFix.affectedCount).toBeGreaterThanOrEqual(1);

    const fileFix = await applyDataQualityFixServer({
      action: 'archive_unreferenced_attachments',
      ids: lockedReport.unreferencedAttachments.map((a) => a.id),
      level2Unlocked: false,
      actor: 'admin',
    });
    expect(fileFix.ok).toBe(true);
    expect(fileFix.affectedCount).toBeGreaterThanOrEqual(1);

    const assetFix = await applyDataQualityFixServer({
      action: 'archive_duplicate_assets',
      ids: lockedReport.duplicateAssets.flatMap((g) => g.duplicateIds),
      level2Unlocked: false,
      actor: 'admin',
    });
    expect(assetFix.ok).toBe(true);
    expect(assetFix.affectedCount).toBeGreaterThanOrEqual(1);

    // Verify duplicates & orphans are resolved on rescan
    const afterReport = await buildDataQualityReportServer({
      level2Unlocked: true,
      now: new Date('2026-12-11T00:00:00Z'),
    });
    expect(afterReport.orphanLinks.length).toBe(0);
    expect(afterReport.unreferencedAttachments.length).toBe(0);
    expect(afterReport.duplicateAssets.length).toBe(0);
    expect(afterReport.duplicateContacts[0].label).toContain('Dr. Sharma');
  });
});
