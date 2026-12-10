import { db } from '../../lib/db';
import type {
  ListEntryData,
  NoteColorLabel,
  NoteEntry,
  NoteEntryType,
  NotesEncryptedEnvelope,
  NumberEntryData,
  SentenceEntryData,
  WordEntryData,
} from './types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type VaultNotePgType = 'note' | 'number' | 'checklist' | 'contact' | 'credentials';
export type VaultNotePgStatus = 'active' | 'locked' | 'trashed';

function canSyncWithServer(): boolean {
  return typeof window !== 'undefined' && typeof fetch === 'function';
}

function toIsoTimestamp(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val.toISOString();
  if (typeof val === 'string' && val.trim()) {
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

export function mapNoteTypeToPgEntryType(type: NoteEntryType): VaultNotePgType {
  switch (type) {
    case 'list':
      return 'checklist';
    case 'number':
      return 'number';
    default:
      return 'note';
  }
}

export function mapPgEntryTypeToNoteType(entryType: unknown, metaNoteType?: unknown): NoteEntryType {
  const valid: NoteEntryType[] = ['word', 'number', 'list', 'sentence', 'mixed'];
  if (typeof metaNoteType === 'string' && valid.includes(metaNoteType as NoteEntryType)) {
    return metaNoteType as NoteEntryType;
  }
  switch (String(entryType ?? 'note')) {
    case 'checklist':
      return 'list';
    case 'number':
    case 'credentials':
      return 'number';
    default:
      return 'mixed';
  }
}

function buildNonSensitiveSearchPlaintext(entry: NoteEntry): string {
  const parts: string[] = [];
  if (entry.body) parts.push(entry.body);
  if (entry.wordData) {
    parts.push(
      entry.wordData.term,
      entry.wordData.meaning,
      entry.wordData.language,
      entry.wordData.exampleSentence,
    );
  }
  if (entry.numberData) {
    parts.push(entry.numberData.label, entry.numberData.value, entry.numberData.notes);
  }
  if (entry.listData) {
    for (const item of entry.listData.items) {
      parts.push(item.text, item.note ?? '');
    }
  }
  if (entry.sentenceData) {
    parts.push(entry.sentenceData.text, entry.sentenceData.sourceOrAuthor);
  }
  return parts.map((p) => p.trim()).filter(Boolean).join('\n');
}

/**
 * Maps a stored NoteEntry to a Postgres `vault_notes` payload.
 *
 * SECURITY INVARIANT:
 * When `entry.sensitive === true`:
 * - `isEncrypted` is ALWAYS `true`
 * - `plaintextBody` is ALWAYS `null` (so Postgres full-text `search_vector` NEVER indexes secret text)
 * - Only AES-256-GCM ciphertext (`encryptedPayload`, `iv`, `salt`, `kdfIterations`) and non-secret
 *   metadata (`title`, `category`, `tags`, `noteType`, `colorLabel`, non-secret `numberLabel`) are sent.
 * - Secret `body`, `wordData`, `numberData.value`, `numberData.notes`, `listData`, and `sentenceData`
 *   are NEVER included in the payload.
 */
export function mapNoteEntryToPgPayload(entry: NoteEntry): Record<string, unknown> {
  const status: VaultNotePgStatus = entry.deletedAt
    ? 'trashed'
    : entry.sensitive
      ? 'locked'
      : 'active';

  const archivedAt = entry.archived ? entry.updatedAt : null;

  if (entry.sensitive) {
    const payload: Record<string, unknown> = {
      title: entry.title,
      entryType: mapNoteTypeToPgEntryType(entry.type),
      category: entry.category || 'General',
      isPinned: Boolean(entry.pinned),
      isEncrypted: true,
      plaintextBody: null,
      encryptedPayload: entry.encryptedPayload?.ciphertext ?? null,
      iv: entry.encryptedPayload?.iv ?? null,
      salt: entry.encryptedPayload?.salt ?? null,
      kdfIterations: entry.encryptedPayload?.iter ?? 310_000,
      status,
      tags: entry.tags ?? [],
      archivedAt,
      meta: {
        legacyId: entry.id,
        noteType: entry.type,
        colorLabel: entry.colorLabel,
        sortOrder: entry.sortOrder,
        deletedAt: entry.deletedAt,
        ...(entry.numberData
          ? {
              numberLabel: entry.numberData.label,
              numberCategory: entry.numberData.category,
            }
          : {}),
      },
    };
    if (UUID_RE.test(entry.id)) payload.id = entry.id;
    return payload;
  }

  const payload: Record<string, unknown> = {
    title: entry.title,
    entryType: mapNoteTypeToPgEntryType(entry.type),
    category: entry.category || 'General',
    isPinned: Boolean(entry.pinned),
    isEncrypted: false,
    plaintextBody: buildNonSensitiveSearchPlaintext(entry) || null,
    encryptedPayload: null,
    iv: null,
    salt: null,
    kdfIterations: 310_000,
    status,
    tags: entry.tags ?? [],
    archivedAt,
    meta: {
      legacyId: entry.id,
      noteType: entry.type,
      colorLabel: entry.colorLabel,
      sortOrder: entry.sortOrder,
      deletedAt: entry.deletedAt,
      rawBody: entry.body,
      ...(entry.wordData ? { wordData: entry.wordData } : {}),
      ...(entry.numberData ? { numberData: entry.numberData } : {}),
      ...(entry.listData ? { listData: entry.listData } : {}),
      ...(entry.sentenceData ? { sentenceData: entry.sentenceData } : {}),
    },
  };
  if (UUID_RE.test(entry.id)) payload.id = entry.id;
  return payload;
}

const VALID_COLORS: NoteColorLabel[] = ['none', 'blue', 'emerald', 'amber', 'violet', 'rose', 'cyan'];

export function mapPgRowToNoteEntry(row: Record<string, unknown>): NoteEntry {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};

  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const type = mapPgEntryTypeToNoteType(row.entryType ?? row.entry_type, meta.noteType);
  const colorRaw = String(meta.colorLabel ?? 'none');
  const colorLabel: NoteColorLabel = VALID_COLORS.includes(colorRaw as NoteColorLabel)
    ? (colorRaw as NoteColorLabel)
    : 'none';

  const sensitive = Boolean(row.isEncrypted ?? row.is_encrypted);
  const ciphertext = String(row.encryptedPayload ?? row.encrypted_payload ?? '');
  const iv = String(row.iv ?? '');
  const salt = String(row.salt ?? '');

  const encryptedPayload: NotesEncryptedEnvelope | undefined =
    sensitive && ciphertext && iv && salt
      ? {
          v: 1,
          alg: 'AES-256-GCM',
          kdf: 'PBKDF2-SHA256',
          iter: 310000,
          salt,
          iv,
          ciphertext,
        }
      : undefined;

  const statusStr = String(row.status ?? 'active');
  const archivedAt = row.archivedAt ?? row.archived_at;
  const deletedAt =
    typeof meta.deletedAt === 'string'
      ? meta.deletedAt
      : statusStr === 'trashed'
        ? toIsoTimestamp(row.updatedAt ?? row.updated_at)
        : null;

  const base: NoteEntry = {
    id,
    type,
    title: String(row.title ?? 'Untitled Note'),
    body: sensitive
      ? ''
      : typeof meta.rawBody === 'string'
        ? meta.rawBody
        : String(row.plaintextBody ?? row.plaintext_body ?? ''),
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    category: String(row.category ?? 'General') || 'General',
    colorLabel,
    pinned: Boolean(row.isPinned ?? row.is_pinned),
    sensitive,
    sortOrder: typeof meta.sortOrder === 'number' ? meta.sortOrder : undefined,
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
    archived: Boolean(archivedAt),
    deletedAt,
  };

  if (sensitive) {
    if (encryptedPayload) base.encryptedPayload = encryptedPayload;
    if (typeof meta.numberLabel === 'string' && meta.numberLabel) {
      base.numberData = {
        label: meta.numberLabel,
        value: '',
        category: typeof meta.numberCategory === 'string' ? meta.numberCategory : base.category,
        notes: '',
      };
    }
    return base;
  }

  if (meta.wordData && typeof meta.wordData === 'object') {
    base.wordData = meta.wordData as WordEntryData;
  }
  if (meta.numberData && typeof meta.numberData === 'object') {
    base.numberData = meta.numberData as NumberEntryData;
  }
  if (meta.listData && typeof meta.listData === 'object') {
    base.listData = meta.listData as ListEntryData;
  }
  if (meta.sentenceData && typeof meta.sentenceData === 'object') {
    base.sentenceData = meta.sentenceData as SentenceEntryData;
  }
  return base;
}

export async function syncNoteEntryToPostgres(entry: NoteEntry): Promise<void> {
  if (!canSyncWithServer()) return;
  try {
    const payload = mapNoteEntryToPgPayload(entry);
    const id = payload.id ? encodeURIComponent(String(payload.id)) : '';
    if (id) {
      const patchRes = await fetch(`/api/notes-vault/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      if (patchRes.ok) return;
      if (patchRes.status !== 404) return;
    }
    await fetch('/api/notes-vault', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
  } catch {
    // Offline-safe non-blocking sync
  }
}

export async function deleteNoteEntryFromPostgres(id: string): Promise<void> {
  if (!canSyncWithServer() || !UUID_RE.test(id)) return;
  try {
    await fetch(`/api/notes-vault/${encodeURIComponent(id)}?hard=true`, {
      method: 'DELETE',
      credentials: 'include',
    });
  } catch {
    // Offline-safe
  }
}

export async function hydrateNotesVaultFromPostgres(): Promise<void> {
  if (!canSyncWithServer()) return;
  try {
    const res = await fetch('/api/notes-vault?limit=500&includeArchived=true', {
      credentials: 'include',
    });
    if (!res.ok) return;
    const json = (await res.json()) as { items?: Record<string, unknown>[] };
    if (Array.isArray(json.items) && json.items.length > 0) {
      const mapped = json.items.map(mapPgRowToNoteEntry);
      if (mapped.length > 0) {
        await db.notesEntries.bulkPut(mapped);
      }
    }
  } catch {
    // Offline-safe
  }
}
