import { db, getSetting, setSetting } from '../../lib/db';
import { apiFetch } from '../../lib/csrf-client';
import { canSyncWithServer } from '../../lib/postgres-sync-helper';
import { recordRecentRecord } from '../../core/moduleRegistry';
import {
  checkPassphraseVerifier,
  createPassphraseVerifier,
  decryptNotePayload,
  encryptNotePayload,
} from './crypto';
import {
  deleteNoteEntryFromPostgres,
  fetchNotesVaultFromPostgres,
  syncNoteEntryToPostgres,
} from './postgresSync';
import {
  DEFAULT_CATEGORIES,
  noteDraftSchema,
  storedNoteEntrySchema,
  type NoteEntry,
  type NoteEntryDraft,
  type NoteEntryType,
  type NotesEncryptedEnvelope,
  type SensitiveNotePayload,
} from './types';

const VAULT_VERIFIER_KEY = 'notesVaultVerifier';
const CATEGORIES_KEY = 'notesVaultCategories';

export interface NotesQueryOptions {
  type?: NoteEntryType | 'all';
  tag?: string;
  category?: string;
  pinnedOnly?: boolean;
  sensitiveOnly?: boolean;
  scope?: 'active' | 'archived' | 'trash' | 'all';
  sort?: 'recent' | 'alphabetical' | 'custom';
}

function normalizeTags(tags: string[]): string[] {
  return Array.from(
    new Set(
      tags
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean),
    ),
  );
}

async function trackNoteRecent(entry: NoteEntry) {
  try {
    await recordRecentRecord({
      moduleId: 'notes-vault',
      recordId: entry.id,
      title: entry.title,
      subtitle: `${entry.type} · ${entry.category}`,
      route: `/personal/notes-vault?record=${encodeURIComponent(entry.id)}`,
    });
  } catch {
    // Non-blocking
  }
}

// ---------------------------------------------------------------------------
// Vault Passphrase Verifier (NEVER stores the passphrase itself)
// ---------------------------------------------------------------------------

interface NotesVaultMetaState {
  verifier?: NotesEncryptedEnvelope | null;
  categories?: string[];
}

async function readRemoteNotesMeta(): Promise<NotesVaultMetaState> {
  const res = await apiFetch('/api/module-state/notes-vault-meta', { method: 'GET' });
  if (!res.ok) return {};
  const json = (await res.json()) as { hasState?: boolean; data?: NotesVaultMetaState };
  return json.hasState && json.data ? json.data : {};
}

async function writeRemoteNotesMeta(patch: Partial<NotesVaultMetaState>): Promise<void> {
  const current = await readRemoteNotesMeta().catch(() => ({} as NotesVaultMetaState));
  const next = { ...current, ...patch };
  const res = await apiFetch('/api/module-state/notes-vault-meta', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: next }),
  });
  if (!res.ok) {
    throw new Error(`Failed to save Notes Vault metadata (${res.status}).`);
  }
}

export async function hasVaultPassphrase(): Promise<boolean> {
  if (canSyncWithServer()) {
    const meta = await readRemoteNotesMeta();
    return Boolean(meta.verifier && meta.verifier.ciphertext);
  }
  const v = await getSetting<NotesEncryptedEnvelope | null>(VAULT_VERIFIER_KEY, null);
  return Boolean(v && v.ciphertext);
}

export async function setupVaultPassphrase(passphrase: string): Promise<void> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('Passphrase must be at least 6 characters.');
  }
  const existing = await hasVaultPassphrase();
  if (existing) {
    throw new Error('Vault passphrase is already configured.');
  }
  const verifier = await createPassphraseVerifier(passphrase);
  if (canSyncWithServer()) {
    await writeRemoteNotesMeta({ verifier });
    return;
  }
  await setSetting(VAULT_VERIFIER_KEY, verifier);
}

export async function verifyVaultPassphrase(passphrase: string): Promise<boolean> {
  const verifier = canSyncWithServer()
    ? (await readRemoteNotesMeta()).verifier ?? null
    : await getSetting<NotesEncryptedEnvelope | null>(VAULT_VERIFIER_KEY, null);
  if (!verifier) return false;
  return checkPassphraseVerifier(verifier, passphrase);
}

// ---------------------------------------------------------------------------
// User-Managed Categories
// ---------------------------------------------------------------------------

export async function getNoteCategories(): Promise<string[]> {
  const saved = canSyncWithServer()
    ? (await readRemoteNotesMeta().catch(() => ({} as NotesVaultMetaState))).categories ??
      DEFAULT_CATEGORIES
    : await getSetting<string[]>(CATEGORIES_KEY, DEFAULT_CATEGORIES);
  return Array.from(new Set([...DEFAULT_CATEGORIES, ...(Array.isArray(saved) ? saved : [])]));
}

export async function addNoteCategory(name: string): Promise<string[]> {
  const clean = name.trim();
  if (!clean) return getNoteCategories();
  const current = await getNoteCategories();
  if (current.some((c) => c.toLowerCase() === clean.toLowerCase())) return current;
  const next = [...current, clean];
  if (canSyncWithServer()) {
    await writeRemoteNotesMeta({ categories: next });
    return next;
  }
  await setSetting(CATEGORIES_KEY, next);
  return next;
}

// ---------------------------------------------------------------------------
// Encryption / Decryption Helpers for Sensitive Entries
// ---------------------------------------------------------------------------

async function prepareForStorage(
  base: NoteEntry,
  passphrase?: string,
): Promise<NoteEntry> {
  if (!base.sensitive) {
    const plain: NoteEntry = { ...base };
    delete plain.encryptedPayload;
    return plain;
  }

  if (!passphrase) {
    throw new Error('Unlock the Notes Vault with your passphrase before saving a sensitive entry.');
  }

  const secretPayload: SensitiveNotePayload = {
    body: base.body,
    wordData: base.wordData,
    numberData: base.numberData,
    listData: base.listData,
    sentenceData: base.sentenceData,
  };

  const encryptedPayload = await encryptNotePayload(secretPayload, passphrase);

  return {
    id: base.id,
    type: base.type,
    title: base.title,
    body: '',
    tags: base.tags,
    category: base.category,
    colorLabel: base.colorLabel,
    pinned: base.pinned,
    sensitive: true,
    sortOrder: base.sortOrder,
    // Keep non-secret label/category for Numbers table listing while stripping the actual value
    numberData: base.numberData
      ? { label: base.numberData.label, value: '', category: base.numberData.category, notes: '' }
      : undefined,
    encryptedPayload,
    createdAt: base.createdAt,
    updatedAt: base.updatedAt,
    archived: base.archived,
    deletedAt: base.deletedAt,
  };
}

export async function decryptNoteEntry(
  entry: NoteEntry,
  passphrase: string,
): Promise<NoteEntry> {
  if (!entry.sensitive || !entry.encryptedPayload) return entry;
  const payload = await decryptNotePayload<SensitiveNotePayload>(entry.encryptedPayload, passphrase);
  return {
    ...entry,
    body: payload.body ?? '',
    wordData: payload.wordData,
    numberData: payload.numberData,
    listData: payload.listData,
    sentenceData: payload.sentenceData,
  };
}

// ---------------------------------------------------------------------------
// CRUD API: create, update, archive, restore, delete, query, search
// ---------------------------------------------------------------------------

export async function createNoteEntry(
  draft: NoteEntryDraft,
  passphrase?: string,
): Promise<NoteEntry> {
  const parsed = noteDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const id = typeof globalThis.crypto !== 'undefined' && globalThis.crypto.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}`;

  const fullEntry: NoteEntry = {
    id,
    type: parsed.type,
    title: parsed.title,
    body: parsed.body,
    tags: normalizeTags(parsed.tags),
    category: parsed.category || 'General',
    colorLabel: parsed.colorLabel,
    pinned: parsed.pinned,
    sensitive: parsed.sensitive,
    sortOrder: parsed.sortOrder ?? Date.now(),
    wordData: parsed.wordData,
    numberData: parsed.numberData,
    listData: parsed.listData,
    sentenceData: parsed.sentenceData,
    createdAt: now,
    updatedAt: now,
    archived: false,
    deletedAt: null,
  };

  const toStore = await prepareForStorage(fullEntry, passphrase);
  if (canSyncWithServer()) {
    const saved = await syncNoteEntryToPostgres(toStore);
    await addNoteCategory(toStore.category).catch(() => {});
    await trackNoteRecent(saved);
    return toStore.sensitive ? fullEntry : saved;
  }
  await db.notesEntries.put(toStore);
  await addNoteCategory(toStore.category);
  await trackNoteRecent(toStore);
  return fullEntry;
}

export async function updateNoteEntry(
  id: string,
  patch: Partial<NoteEntryDraft> & { archived?: boolean; deletedAt?: string | null },
  passphrase?: string,
): Promise<NoteEntry> {
  const existing = canSyncWithServer()
    ? (await fetchNotesVaultFromPostgres()).find((e) => e.id === id)
    : await db.notesEntries.get(id);
  if (!existing) throw new Error('Note entry not found.');

  // If updating a sensitive entry while preserving encrypted fields, decrypt first when passphrase is provided
  let hydrated = existing;
  if (existing.sensitive && existing.encryptedPayload && passphrase) {
    hydrated = await decryptNoteEntry(existing, passphrase);
  }

  const merged: NoteEntry = {
    ...hydrated,
    ...patch,
    id: existing.id,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : hydrated.tags,
    updatedAt: new Date().toISOString(),
  };

  // Validate only when content fields changed (metadata toggles like pin/archive on locked sensitive entries must still work!)
  const isMetadataOnlyToggle =
    existing.sensitive &&
    !passphrase &&
    patch.body === undefined &&
    patch.wordData === undefined &&
    patch.numberData === undefined &&
    patch.listData === undefined &&
    patch.sentenceData === undefined &&
    patch.sensitive === undefined;

  if (isMetadataOnlyToggle) {
    const metadataOnly: NoteEntry = {
      ...existing,
      ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
      ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
      ...(patch.deletedAt !== undefined ? { deletedAt: patch.deletedAt } : {}),
      ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
      ...(patch.colorLabel !== undefined ? { colorLabel: patch.colorLabel } : {}),
      ...(patch.category !== undefined ? { category: patch.category } : {}),
      ...(patch.tags !== undefined ? { tags: normalizeTags(patch.tags) } : {}),
      updatedAt: merged.updatedAt,
    };
    if (canSyncWithServer()) {
      const saved = await syncNoteEntryToPostgres(metadataOnly);
      await trackNoteRecent(saved);
      return saved;
    }
    await db.notesEntries.put(metadataOnly);
    await trackNoteRecent(metadataOnly);
    return metadataOnly;
  }

  noteDraftSchema.parse({
    type: merged.type,
    title: merged.title,
    body: merged.body,
    tags: merged.tags,
    category: merged.category,
    colorLabel: merged.colorLabel,
    pinned: merged.pinned,
    sensitive: merged.sensitive,
    sortOrder: merged.sortOrder,
    wordData: merged.wordData,
    numberData: merged.numberData,
    listData: merged.listData,
    sentenceData: merged.sentenceData,
  });

  const toStore = await prepareForStorage(merged, passphrase);
  if (canSyncWithServer()) {
    const saved = await syncNoteEntryToPostgres(toStore);
    await addNoteCategory(toStore.category).catch(() => {});
    await trackNoteRecent(saved);
    return toStore.sensitive ? merged : saved;
  }
  await db.notesEntries.put(toStore);
  await addNoteCategory(toStore.category);
  await trackNoteRecent(toStore);
  return merged;
}

export async function archiveNoteEntry(id: string): Promise<NoteEntry> {
  const existing = canSyncWithServer()
    ? (await fetchNotesVaultFromPostgres()).find((e) => e.id === id)
    : await db.notesEntries.get(id);
  if (!existing) throw new Error('Note entry not found.');
  const updated: NoteEntry = {
    ...existing,
    archived: true,
    updatedAt: new Date().toISOString(),
  };
  if (canSyncWithServer()) {
    return syncNoteEntryToPostgres(updated);
  }
  await db.notesEntries.put(updated);
  return updated;
}

export async function restoreNoteEntry(id: string): Promise<NoteEntry> {
  const existing = canSyncWithServer()
    ? (await fetchNotesVaultFromPostgres()).find((e) => e.id === id)
    : await db.notesEntries.get(id);
  if (!existing) throw new Error('Note entry not found.');
  const updated: NoteEntry = {
    ...existing,
    archived: false,
    deletedAt: null,
    updatedAt: new Date().toISOString(),
  };
  if (canSyncWithServer()) {
    return syncNoteEntryToPostgres(updated);
  }
  await db.notesEntries.put(updated);
  return updated;
}

/** Soft-deletes into Trash (undoable and restorable from Trash view). */
export async function deleteNoteEntry(id: string): Promise<NoteEntry> {
  const existing = canSyncWithServer()
    ? (await fetchNotesVaultFromPostgres()).find((e) => e.id === id)
    : await db.notesEntries.get(id);
  if (!existing) throw new Error('Note entry not found.');
  const updated: NoteEntry = {
    ...existing,
    deletedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if (canSyncWithServer()) {
    return syncNoteEntryToPostgres(updated);
  }
  await db.notesEntries.put(updated);
  return updated;
}

export async function permanentlyDeleteNoteEntry(id: string): Promise<void> {
  if (canSyncWithServer()) {
    await deleteNoteEntryFromPostgres(id);
    return;
  }
  await db.notesEntries.delete(id);
}

export async function queryNoteEntries(options: NotesQueryOptions = {}): Promise<NoteEntry[]> {
  let rows = canSyncWithServer()
    ? await fetchNotesVaultFromPostgres()
    : options.type && options.type !== 'all'
      ? await db.notesEntries.where('type').equals(options.type).toArray()
      : await db.notesEntries.toArray();
  if (canSyncWithServer() && options.type && options.type !== 'all') {
    rows = rows.filter((r) => r.type === options.type);
  }

  const scope = options.scope ?? 'active';
  rows = rows.filter((r) => {
    if (scope === 'active') return !r.archived && !r.deletedAt;
    if (scope === 'archived') return r.archived && !r.deletedAt;
    if (scope === 'trash') return Boolean(r.deletedAt);
    return true;
  });

  if (options.tag) {
    const t = options.tag.toLowerCase();
    rows = rows.filter((r) => r.tags.includes(t));
  }
  if (options.category && options.category !== 'all') {
    rows = rows.filter((r) => r.category === options.category);
  }
  if (options.pinnedOnly) {
    rows = rows.filter((r) => r.pinned);
  }
  if (options.sensitiveOnly) {
    rows = rows.filter((r) => r.sensitive);
  }

  const sort = options.sort ?? 'recent';
  rows.sort((a, b) => {
    // Pinned entries stay first in active view unless sorting alphabetically/custom
    if (sort === 'recent' && a.pinned !== b.pinned) {
      return a.pinned ? -1 : 1;
    }
    if (sort === 'alphabetical') {
      return a.title.localeCompare(b.title);
    }
    if (sort === 'custom') {
      return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    }
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  return rows;
}

function buildSearchableText(entry: NoteEntry): string {
  const parts: string[] = [entry.title, entry.category, ...entry.tags];
  if (!entry.sensitive || !entry.encryptedPayload) {
    parts.push(entry.body);
    if (entry.wordData) {
      parts.push(
        entry.wordData.term,
        entry.wordData.meaning,
        entry.wordData.language,
        entry.wordData.exampleSentence,
        entry.wordData.pronunciationNote,
        entry.wordData.source,
      );
    }
    if (entry.numberData) {
      parts.push(entry.numberData.label, entry.numberData.value, entry.numberData.category, entry.numberData.notes);
    }
    if (entry.listData) {
      for (const item of entry.listData.items) {
        parts.push(item.text, item.note ?? '');
      }
    }
    if (entry.sentenceData) {
      parts.push(entry.sentenceData.text, entry.sentenceData.sourceOrAuthor, entry.sentenceData.purpose);
    }
  } else if (entry.numberData?.label) {
    parts.push(entry.numberData.label);
  }
  return parts.join(' ').toLowerCase();
}

export async function searchNoteEntries(
  query: string,
  options: NotesQueryOptions = {},
  decryptedById?: Record<string, NoteEntry>,
): Promise<NoteEntry[]> {
  const rows = await queryNoteEntries(options);
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  const tokens = q.split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    const candidate = decryptedById?.[row.id] ?? row;
    const haystack = buildSearchableText(candidate);
    return tokens.every((tok) => haystack.includes(tok));
  });
}

export async function importRawJsonEntries(rawJson: string): Promise<number> {
  const parsed = JSON.parse(rawJson);
  const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [];
  let count = 0;
  for (const item of arr) {
    const res = storedNoteEntrySchema.safeParse(item);
    if (res.success) {
      const entry = res.data as NoteEntry;
      if (canSyncWithServer()) {
        await syncNoteEntryToPostgres(entry);
      } else {
        await db.notesEntries.put(entry);
      }
      count += 1;
    }
  }
  return count;
}
