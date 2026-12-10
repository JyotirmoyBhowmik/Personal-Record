import { db, type VaultItemRecord } from '../db';
import type { EncryptedEnvelope } from '../crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type VaultUiCategory = VaultItemRecord['category'];
export type VaultPgCategory =
  | 'identity'
  | 'passport'
  | 'tax'
  | 'insurance'
  | 'property'
  | 'medical'
  | 'vehicle'
  | 'certificate'
  | 'other';

export interface DocumentPackPreset {
  id: string;
  name: string;
  description: string;
  recommendedCategories: VaultUiCategory[];
  /** International travel requires 6-month (180-day) passport validity */
  requireSixMonthPassport?: boolean;
}

export const DOCUMENT_PACK_PRESETS: readonly DocumentPackPreset[] = [
  {
    id: 'international-travel',
    name: 'International Travel & Visa Pack',
    description: 'Passport (6-month validity check), travel/health insurance, visa copies, and ID.',
    recommendedCategories: ['Passport', 'Insurance', 'PAN / Aadhaar'],
    requireSixMonthPassport: true,
  },
  {
    id: 'domestic-travel',
    name: 'Domestic Travel Pack',
    description: 'Government photo ID (Aadhaar/PAN/DL) and medical insurance card.',
    recommendedCategories: ['PAN / Aadhaar', 'Insurance'],
  },
  {
    id: 'tax-banking-kyc',
    name: 'Tax & Banking KYC Pack',
    description: 'PAN, Aadhaar, address proof, and tax/insurance certificates for Indian KYC.',
    recommendedCategories: ['PAN / Aadhaar', 'Insurance', 'Other'],
  },
  {
    id: 'vehicle-road',
    name: 'Vehicle & Road Pack',
    description: 'Driving licence, Vehicle RC, PUC, and motor insurance policy.',
    recommendedCategories: ['Vehicle', 'Insurance', 'PAN / Aadhaar'],
  },
] as const;

export interface VaultExpiryBuckets {
  expired: VaultItemRecord[];
  urgent7d: VaultItemRecord[];
  soon30d: VaultItemRecord[];
  upcoming90d: VaultItemRecord[];
  valid: VaultItemRecord[];
}

export interface DocumentPackReadiness {
  preset: DocumentPackPreset;
  matchedDocs: VaultItemRecord[];
  missingCategories: VaultUiCategory[];
  warnings: string[];
  ready: boolean;
}

function canSyncWithServer(): boolean {
  return typeof window !== 'undefined' && typeof fetch === 'function';
}

function toIsoDate(val: unknown): string | undefined {
  if (!val) return undefined;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const str = String(val).trim();
  if (!str) return undefined;
  const isoMatch = str.match(/^\d{4}-\d{2}-\d{2}/);
  if (isoMatch) return isoMatch[0];
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString().slice(0, 10);
}

function toIsoTimestamp(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val.toISOString();
  if (typeof val === 'string' && val.trim()) {
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

export function daysUntilExpiry(expiryDate: string, nowMs: number = Date.now()): number | null {
  if (!expiryDate) return null;
  const target = new Date(`${expiryDate.slice(0, 10)}T00:00:00Z`).getTime();
  if (!Number.isFinite(target)) return null;
  const todayUtc = new Date(new Date(nowMs).toISOString().slice(0, 10) + 'T00:00:00Z').getTime();
  return Math.round((target - todayUtc) / (24 * 3600 * 1000));
}

export function classifyVaultExpiryBuckets(
  docs: VaultItemRecord[],
  nowMs: number = Date.now(),
): VaultExpiryBuckets {
  const buckets: VaultExpiryBuckets = {
    expired: [],
    urgent7d: [],
    soon30d: [],
    upcoming90d: [],
    valid: [],
  };

  for (const doc of docs) {
    const d = daysUntilExpiry(doc.expiryDate, nowMs);
    if (d === null) {
      buckets.valid.push(doc);
    } else if (d < 0) {
      buckets.expired.push(doc);
    } else if (d <= 7) {
      buckets.urgent7d.push(doc);
    } else if (d <= 30) {
      buckets.soon30d.push(doc);
    } else if (d <= 90) {
      buckets.upcoming90d.push(doc);
    } else {
      buckets.valid.push(doc);
    }
  }
  return buckets;
}

export function evaluateDocumentPack(
  packId: string,
  docs: VaultItemRecord[],
  nowMs: number = Date.now(),
): DocumentPackReadiness | null {
  const preset = DOCUMENT_PACK_PRESETS.find((p) => p.id === packId);
  if (!preset) return null;

  const matchedDocs = docs.filter(
    (d) =>
      (Array.isArray(d.packs) && d.packs.includes(preset.id)) ||
      preset.recommendedCategories.includes(d.category),
  );

  const presentCategories = new Set(matchedDocs.map((d) => d.category));
  const missingCategories = preset.recommendedCategories.filter((c) => !presentCategories.has(c));

  const warnings: string[] = [];
  for (const doc of matchedDocs) {
    const d = daysUntilExpiry(doc.expiryDate, nowMs);
    if (d !== null && d < 0) {
      warnings.push(`${doc.title} expired ${Math.abs(d)} day(s) ago.`);
    } else if (d !== null && d <= 30) {
      warnings.push(`${doc.title} expires in ${d} day(s) (${doc.expiryDate}).`);
    } else if (preset.requireSixMonthPassport && doc.category === 'Passport' && d !== null && d < 180) {
      warnings.push(
        `${doc.title} has only ${d} day(s) validity left — most countries require 180+ days (6 months) for visas & travel.`,
      );
    }
  }

  return {
    preset,
    matchedDocs,
    missingCategories,
    warnings,
    ready: missingCategories.length === 0 && warnings.length === 0,
  };
}

export function mapUiCategoryToPgDocCategory(cat: VaultUiCategory): VaultPgCategory {
  switch (cat) {
    case 'Passport':
      return 'passport';
    case 'Insurance':
      return 'insurance';
    case 'PAN / Aadhaar':
      return 'identity';
    case 'Vehicle':
      return 'vehicle';
    case 'Warranty':
      return 'certificate';
    default:
      return 'other';
  }
}

export function mapPgDocCategoryToUi(cat: unknown, metaCat?: unknown): VaultUiCategory {
  const valid: VaultUiCategory[] = [
    'Passport',
    'Insurance',
    'Warranty',
    'PAN / Aadhaar',
    'Vehicle',
    'Other',
  ];
  if (typeof metaCat === 'string' && valid.includes(metaCat as VaultUiCategory)) {
    return metaCat as VaultUiCategory;
  }
  switch (String(cat ?? 'other')) {
    case 'passport':
      return 'Passport';
    case 'insurance':
    case 'medical':
      return 'Insurance';
    case 'identity':
    case 'tax':
      return 'PAN / Aadhaar';
    case 'vehicle':
      return 'Vehicle';
    case 'certificate':
      return 'Warranty';
    default:
      return 'Other';
  }
}

function computePgDocStatus(expiryDate: string, reminderDays: number): 'active' | 'expiring' | 'expired' {
  const d = daysUntilExpiry(expiryDate);
  if (d === null) return 'active';
  if (d < 0) return 'expired';
  if (d <= Math.max(reminderDays, 30)) return 'expiring';
  return 'active';
}

/**
 * Maps a VaultItemRecord to a Postgres `vault_documents` payload.
 * Security invariant: ONLY AES-256-GCM ciphertext (`encryptedPayload`, `iv`, `salt`, `kdfIterations`)
 * is sent for secret fields — document numbers, private notes, and scans are NEVER sent in plaintext.
 */
export function mapVaultDocToPgPayload(doc: VaultItemRecord): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    title: doc.title,
    docCategory: mapUiCategoryToPgDocCategory(doc.category),
    issueDate: toIsoDate(doc.issueDate) ?? null,
    expiryDate: toIsoDate(doc.expiryDate) ?? null,
    reminderDays: doc.reminderDays || 90,
    status: computePgDocStatus(doc.expiryDate, doc.reminderDays || 90),
    encryptedPayload: doc.envelope.ciphertext,
    iv: doc.envelope.iv,
    salt: doc.envelope.salt,
    kdfIterations: doc.envelope.iter || 310_000,
    searchSummary: [doc.category, doc.holderName, ...(doc.packs ?? [])].filter(Boolean).join(' · ') || null,
    tags: doc.tags ?? [],
    meta: {
      legacyId: doc.id,
      uiCategory: doc.category,
      holderName: doc.holderName,
      packs: doc.packs ?? [],
      hasAttachment: Boolean(doc.hasAttachment),
      attachmentName: doc.attachmentName,
      alg: doc.envelope.alg,
      kdf: doc.envelope.kdf,
    },
  };
  if (UUID_RE.test(doc.id)) payload.id = doc.id;
  return payload;
}

export function mapPgRowToVaultDoc(row: Record<string, unknown>): VaultItemRecord {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);

  const envelope: EncryptedEnvelope = {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iter: Number(row.kdfIterations ?? row.kdf_iterations ?? 310_000) || 310_000,
    salt: String(row.salt ?? ''),
    iv: String(row.iv ?? ''),
    ciphertext: String(row.encryptedPayload ?? row.encrypted_payload ?? ''),
  };

  return {
    id,
    title: String(row.title ?? 'Encrypted Document'),
    category: mapPgDocCategoryToUi(row.docCategory ?? row.doc_category, meta.uiCategory),
    expiryDate: toIsoDate(row.expiryDate ?? row.expiry_date) ?? '',
    reminderDays: Number(row.reminderDays ?? row.reminder_days ?? 90) || 90,
    envelope,
    holderName: typeof meta.holderName === 'string' && meta.holderName ? meta.holderName : undefined,
    issueDate: toIsoDate(row.issueDate ?? row.issue_date),
    packs: Array.isArray(meta.packs) ? meta.packs.map(String) : [],
    hasAttachment: Boolean(meta.hasAttachment),
    attachmentName:
      typeof meta.attachmentName === 'string' && meta.attachmentName
        ? meta.attachmentName
        : undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export async function syncVaultDocToPostgres(doc: VaultItemRecord): Promise<void> {
  if (!canSyncWithServer()) return;
  try {
    const payload = mapVaultDocToPgPayload(doc);
    const id = payload.id ? encodeURIComponent(String(payload.id)) : '';
    if (id) {
      const patchRes = await fetch(`/api/document-vault/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      if (patchRes.ok) return;
      if (patchRes.status !== 404) return;
    }
    await fetch('/api/document-vault', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
  } catch {
    // Offline-safe non-blocking sync
  }
}

export async function deleteVaultDocFromPostgres(id: string): Promise<void> {
  if (!canSyncWithServer() || !UUID_RE.test(id)) return;
  try {
    await fetch(`/api/document-vault/${encodeURIComponent(id)}?hard=true`, {
      method: 'DELETE',
      credentials: 'include',
    });
  } catch {
    // Offline-safe
  }
}

export async function hydrateVaultDocsFromPostgres(): Promise<void> {
  if (!canSyncWithServer()) return;
  try {
    const res = await fetch('/api/document-vault?limit=500', { credentials: 'include' });
    if (!res.ok) return;
    const json = (await res.json()) as { items?: Record<string, unknown>[] };
    if (Array.isArray(json.items) && json.items.length > 0) {
      const mapped = json.items
        .map(mapPgRowToVaultDoc)
        .filter((d) => Boolean(d.envelope.ciphertext && d.envelope.iv && d.envelope.salt));
      if (mapped.length > 0) {
        await db.vaultItems.bulkPut(mapped);
      }
    }
  } catch {
    // Offline-safe
  }
}

// ---------------------------------------------------------------------------
// Formula-Safe Metadata CSV Export (NEVER exports document numbers or scans)
// ---------------------------------------------------------------------------

function csvCell(val: unknown): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function exportVaultMetadataCsv(docs: VaultItemRecord[]): string {
  const headers = [
    'id',
    'title',
    'category',
    'holderName',
    'issueDate',
    'expiryDate',
    'reminderDays',
    'packs',
    'hasAttachment',
    'tags',
  ];
  const lines = [
    headers.join(','),
    ...docs.map((d) =>
      [
        d.id,
        d.title,
        d.category,
        d.holderName ?? '',
        d.issueDate ?? '',
        d.expiryDate,
        d.reminderDays,
        (d.packs ?? []).join('; '),
        d.hasAttachment ? 'yes' : 'no',
        (d.tags ?? []).join('; '),
      ]
        .map(csvCell)
        .join(','),
    ),
  ];
  return lines.join('\n');
}
