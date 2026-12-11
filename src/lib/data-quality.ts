import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import { resolveModuleTable } from '../db/schema';
import { captureRecordVersionServer } from './record-history';

export interface DuplicateGroup {
  key: string;
  label: string;
  keepId: string;
  duplicateIds: string[];
  count: number;
  locked?: boolean;
}

export interface MissingAssetMediaItem {
  id: string;
  name: string;
  category: string;
  missingInvoice: boolean;
  missingPhoto: boolean;
}

export interface ExpiringDocumentItem {
  id: string;
  source: 'vault' | 'certifications-cpe';
  title: string;
  category: string;
  expiryDate: string;
  expired: boolean;
  locked?: boolean;
}

export interface OrphanLinkItem {
  id: string;
  fromModule: string;
  fromId: string;
  toModule: string;
  toId: string;
  reason: string;
}

export interface UnreferencedAttachmentItem {
  id: string;
  moduleId: string;
  recordId: string | null;
  fileName: string;
  byteSize: number;
  reason: string;
}

export interface DataQualityReport {
  generatedAt: string;
  level2Unlocked: boolean;
  healthScore: number;
  summary: {
    duplicateAssets: number;
    duplicateClients: number;
    duplicateContacts: number;
    assetsMissingMedia: number;
    expiringOrExpiredDocuments: number;
    orphanLinks: number;
    unreferencedAttachments: number;
    totalIssues: number;
  };
  duplicateAssets: DuplicateGroup[];
  duplicateClients: DuplicateGroup[];
  duplicateContacts: DuplicateGroup[];
  assetsMissingInvoiceOrPhoto: MissingAssetMediaItem[];
  expiringOrExpiredDocuments: ExpiringDocumentItem[];
  orphanLinks: OrphanLinkItem[];
  unreferencedAttachments: UnreferencedAttachmentItem[];
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeKey(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

async function checkRecordExistsInModule(moduleSlug: string, recordId: string): Promise<boolean> {
  if (!recordId || recordId === 'module-root') return true;
  if (!UUID_REGEX.test(recordId)) return true; // Non-UUID synthetic/local IDs are ignored
  const meta = resolveModuleTable(moduleSlug);
  if (!meta) return true;
  const res = await executeSql<{ id: string }>(
    `select id::text from ${meta.tableName} where id = $1::uuid and archived_at is null limit 1`,
    [recordId],
  );
  return res.rows.length > 0;
}

export async function buildDataQualityReportServer(params: {
  level2Unlocked: boolean;
  now?: Date;
}): Promise<DataQualityReport> {
  await ensureDatabaseMigrated();
  const now = params.now ?? new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const plus30Iso = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);

  const [
    assetsRes,
    clientsRes,
    contactsRes,
    vaultDocsRes,
    certsRes,
    linksRes,
    attachmentsRes,
  ] = await Promise.all([
    executeSql<{
      id: string;
      name: string;
      brand: string | null;
      category: string;
      meta: Record<string, unknown> | null;
      created_at: string;
    }>(
      `select id::text, name, brand, category, meta, created_at::text
       from asset_items
       where archived_at is null
       order by created_at asc`,
    ),
    executeSql<{
      id: string;
      client_name: string;
      email: string | null;
      gstin: string | null;
      created_at: string;
    }>(
      `select id::text, client_name, email, gstin, created_at::text
       from business_clients
       where archived_at is null
       order by created_at asc`,
    ),
    executeSql<{
      id: string;
      name: string;
      phone: string | null;
      email: string | null;
      created_at: string;
    }>(
      `select id::text, name, phone, email, created_at::text
       from vault_contacts
       where archived_at is null
       order by created_at asc`,
    ),
    executeSql<{
      id: string;
      title: string;
      doc_category: string;
      expiry_date: string | null;
      attachment_id: string | null;
    }>(
      `select id::text, title, doc_category, expiry_date::text, attachment_id::text
       from vault_documents
       where archived_at is null`,
    ),
    executeSql<{
      id: string;
      name: string;
      issuer: string;
      expiry_date: string | null;
    }>(
      `select id::text, name, issuer, expiry_date::text
       from certifications_held
       where archived_at is null and expiry_date is not null and expiry_date <= $1::date
       order by expiry_date asc`,
      [plus30Iso],
    ),
    executeSql<{
      id: string;
      from_module: string;
      from_id: string;
      to_module: string;
      to_id: string;
    }>(
      `select id::text, from_module, from_id, to_module, to_id
       from record_links
       order by created_at desc
       limit 250`,
    ),
    executeSql<{
      id: string;
      module_id: string;
      record_id: string | null;
      file_name: string;
      byte_size: string;
    }>(
      `select id::text, module_id, record_id::text, file_name, byte_size::text
       from file_attachments
       where archived_at is null
       order by created_at desc
       limit 250`,
    ),
  ]);

  // 1. Duplicate Assets
  const assetBuckets = new Map<string, Array<{ id: string; label: string }>>();
  for (const row of assetsRes.rows) {
    const key = `${normalizeKey(row.name)}|${normalizeKey(row.brand)}`;
    if (!normalizeKey(row.name)) continue;
    const list = assetBuckets.get(key) ?? [];
    list.push({ id: row.id, label: row.brand ? `${row.name} (${row.brand})` : row.name });
    assetBuckets.set(key, list);
  }
  const duplicateAssets: DuplicateGroup[] = [];
  for (const [key, list] of assetBuckets) {
    if (list.length > 1) {
      duplicateAssets.push({
        key,
        label: list[0].label,
        keepId: list[0].id,
        duplicateIds: list.slice(1).map((x) => x.id),
        count: list.length,
      });
    }
  }

  // 2. Duplicate Clients (by normalized name, email, or GSTIN)
  const clientBuckets = new Map<string, Array<{ id: string; label: string }>>();
  for (const row of clientsRes.rows) {
    const key =
      normalizeKey(row.gstin) || normalizeKey(row.email) || normalizeKey(row.client_name);
    if (!key) continue;
    const list = clientBuckets.get(key) ?? [];
    list.push({ id: row.id, label: row.client_name });
    clientBuckets.set(key, list);
  }
  const duplicateClients: DuplicateGroup[] = [];
  for (const [key, list] of clientBuckets) {
    if (list.length > 1) {
      duplicateClients.push({
        key,
        label: list[0].label,
        keepId: list[0].id,
        duplicateIds: list.slice(1).map((x) => x.id),
        count: list.length,
      });
    }
  }

  // 3. Duplicate Contacts (Level 2 masked when locked)
  const contactBuckets = new Map<string, Array<{ id: string; label: string }>>();
  for (const row of contactsRes.rows) {
    const cleanPhone = String(row.phone ?? '').replace(/\D+/g, '');
    const key = cleanPhone.length >= 7 ? `phone:${cleanPhone}` : `name:${normalizeKey(row.name)}`;
    if (!key || key === 'name:') continue;
    const list = contactBuckets.get(key) ?? [];
    list.push({ id: row.id, label: row.name });
    contactBuckets.set(key, list);
  }
  const duplicateContacts: DuplicateGroup[] = [];
  for (const [key, list] of contactBuckets) {
    if (list.length > 1) {
      duplicateContacts.push(
        params.level2Unlocked
          ? {
              key,
              label: list[0].label,
              keepId: list[0].id,
              duplicateIds: list.slice(1).map((x) => x.id),
              count: list.length,
            }
          : {
              key: `locked:${duplicateContacts.length + 1}`,
              label: 'Level 2 locked — Duplicate contact group',
              keepId: '',
              duplicateIds: [],
              count: list.length,
              locked: true,
            },
      );
    }
  }

  // 4. Assets missing invoice or photo
  const attachmentRecordIds = new Set(
    attachmentsRes.rows
      .filter((a) =>
        ['assets-items', 'home-inventory', 'personal-things', 'assets'].includes(a.module_id) &&
        Boolean(a.record_id),
      )
      .map((a) => String(a.record_id)),
  );
  const assetsMissingInvoiceOrPhoto: MissingAssetMediaItem[] = [];
  for (const asset of assetsRes.rows) {
    const meta = (asset.meta ?? {}) as Record<string, unknown>;
    const hasLinkedFile = attachmentRecordIds.has(asset.id);
    const hasInvoice = Boolean(
      hasLinkedFile ||
        meta.invoiceUrl ||
        meta.invoiceAttachmentId ||
        meta.invoiceNumber ||
        meta.receiptUrl,
    );
    const hasPhoto = Boolean(hasLinkedFile || meta.photoUrl || meta.photoAttachmentId || meta.imageUrl);
    if (!hasInvoice || !hasPhoto) {
      assetsMissingInvoiceOrPhoto.push({
        id: asset.id,
        name: asset.name,
        category: asset.category,
        missingInvoice: !hasInvoice,
        missingPhoto: !hasPhoto,
      });
    }
  }

  // 5. Expired or soon-expiring documents & certifications (<= 30d)
  const expiringOrExpiredDocuments: ExpiringDocumentItem[] = [];
  const referencedVaultAttachmentIds = new Set<string>();
  for (const doc of vaultDocsRes.rows) {
    if (doc.attachment_id) referencedVaultAttachmentIds.add(doc.attachment_id);
    if (doc.expiry_date && doc.expiry_date <= plus30Iso) {
      expiringOrExpiredDocuments.push({
        id: doc.id,
        source: 'vault',
        title: params.level2Unlocked ? doc.title : 'Level 2 locked — Vault document expiring',
        category: params.level2Unlocked ? doc.doc_category : 'sensitive',
        expiryDate: doc.expiry_date,
        expired: doc.expiry_date < todayIso,
        locked: !params.level2Unlocked,
      });
    }
  }
  for (const cert of certsRes.rows) {
    if (!cert.expiry_date) continue;
    expiringOrExpiredDocuments.push({
      id: cert.id,
      source: 'certifications-cpe',
      title: `${cert.name} (${cert.issuer})`,
      category: 'certification',
      expiryDate: cert.expiry_date,
      expired: cert.expiry_date < todayIso,
    });
  }

  // 6. Orphan links
  const orphanLinks: OrphanLinkItem[] = [];
  for (const link of linksRes.rows) {
    const [fromOk, toOk] = await Promise.all([
      checkRecordExistsInModule(link.from_module, link.from_id),
      checkRecordExistsInModule(link.to_module, link.to_id),
    ]);
    if (!fromOk || !toOk) {
      orphanLinks.push({
        id: link.id,
        fromModule: link.from_module,
        fromId: link.from_id,
        toModule: link.to_module,
        toId: link.to_id,
        reason:
          !fromOk && !toOk
            ? 'Both source and target records are missing or archived'
            : !fromOk
              ? `Source record in ${link.from_module} is missing or archived`
              : `Target record in ${link.to_module} is missing or archived`,
      });
    }
  }

  // 7. Unreferenced attachments
  const unreferencedAttachments: UnreferencedAttachmentItem[] = [];
  for (const att of attachmentsRes.rows) {
    if (referencedVaultAttachmentIds.has(att.id)) continue;
    if (!att.record_id) {
      unreferencedAttachments.push({
        id: att.id,
        moduleId: att.module_id,
        recordId: null,
        fileName: att.file_name,
        byteSize: Number(att.byte_size || 0),
        reason: 'Attachment has no linked record_id',
      });
      continue;
    }
    const exists = await checkRecordExistsInModule(att.module_id, att.record_id);
    if (!exists) {
      unreferencedAttachments.push({
        id: att.id,
        moduleId: att.module_id,
        recordId: att.record_id,
        fileName: att.file_name,
        byteSize: Number(att.byte_size || 0),
        reason: `Linked record in ${att.module_id} no longer exists or is archived`,
      });
    }
  }

  const totalIssues =
    duplicateAssets.length +
    duplicateClients.length +
    duplicateContacts.length +
    assetsMissingInvoiceOrPhoto.length +
    expiringOrExpiredDocuments.length +
    orphanLinks.length +
    unreferencedAttachments.length;

  const healthScore = Math.max(0, Math.min(100, 100 - Math.min(95, totalIssues * 4)));

  return {
    generatedAt: now.toISOString(),
    level2Unlocked: params.level2Unlocked,
    healthScore,
    summary: {
      duplicateAssets: duplicateAssets.length,
      duplicateClients: duplicateClients.length,
      duplicateContacts: duplicateContacts.length,
      assetsMissingMedia: assetsMissingInvoiceOrPhoto.length,
      expiringOrExpiredDocuments: expiringOrExpiredDocuments.length,
      orphanLinks: orphanLinks.length,
      unreferencedAttachments: unreferencedAttachments.length,
      totalIssues,
    },
    duplicateAssets,
    duplicateClients,
    duplicateContacts,
    assetsMissingInvoiceOrPhoto,
    expiringOrExpiredDocuments,
    orphanLinks,
    unreferencedAttachments,
  };
}

export type DataQualityFixAction =
  | 'delete_orphan_links'
  | 'archive_unreferenced_attachments'
  | 'archive_duplicate_assets'
  | 'archive_duplicate_clients'
  | 'archive_duplicate_contacts';

export async function applyDataQualityFixServer(params: {
  action: DataQualityFixAction;
  ids: string[];
  level2Unlocked: boolean;
  actor: string;
}): Promise<{ ok: boolean; affectedCount: number; error?: string; status?: number }> {
  await ensureDatabaseMigrated();
  const validIds = params.ids.filter((id) => UUID_REGEX.test(id));
  if (validIds.length === 0) {
    return { ok: false, affectedCount: 0, error: 'Provide at least one valid UUID to fix.', status: 400 };
  }

  if (params.action === 'archive_duplicate_contacts' && !params.level2Unlocked) {
    return {
      ok: false,
      affectedCount: 0,
      error: 'Level 2 unlock is required to modify sensitive Vault contacts.',
      status: 423,
    };
  }

  if (params.action === 'delete_orphan_links') {
    const del = await executeSql<{ id: string }>(
      `delete from record_links where id = any($1::uuid[]) returning id::text`,
      [validIds],
    );
    return { ok: true, affectedCount: del.rows.length };
  }

  if (params.action === 'archive_unreferenced_attachments') {
    const upd = await executeSql<{ id: string }>(
      `update file_attachments set archived_at = now() where id = any($1::uuid[]) and archived_at is null returning id::text`,
      [validIds],
    );
    return { ok: true, affectedCount: upd.rows.length };
  }

  const tableMap: Record<
    'archive_duplicate_assets' | 'archive_duplicate_clients' | 'archive_duplicate_contacts',
    { tableName: string; moduleSlug: string }
  > = {
    archive_duplicate_assets: { tableName: 'asset_items', moduleSlug: 'assets-items' },
    archive_duplicate_clients: { tableName: 'business_clients', moduleSlug: 'clients-projects' },
    archive_duplicate_contacts: { tableName: 'vault_contacts', moduleSlug: 'vault-contacts' },
  };

  const target = tableMap[params.action];
  const existing = await executeSql<Record<string, unknown>>(
    `select * from ${target.tableName} where id = any($1::uuid[]) and archived_at is null`,
    [validIds],
  );

  for (const row of existing.rows) {
    await captureRecordVersionServer({
      moduleSlug: target.moduleSlug,
      tableName: target.tableName,
      recordId: String(row.id),
      action: 'delete',
      previousJson: row,
      changedBy: params.actor,
    }).catch(() => {});
  }

  const archived = await executeSql<{ id: string }>(
    `update ${target.tableName} set archived_at = now() where id = any($1::uuid[]) and archived_at is null returning id::text`,
    [validIds],
  );
  return { ok: true, affectedCount: archived.rows.length };
}
