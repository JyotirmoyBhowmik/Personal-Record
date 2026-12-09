import { z } from 'zod';
import {
  db,
  type AppSettingRecord,
  type FavoriteRecord,
  type ModuleStateRecord,
  type RecentVisitRecord,
  type VaultItemRecord,
} from '../lib/db';
import { decryptString, encryptString, type EncryptedEnvelope } from '../lib/crypto';
import { MODULE_REGISTRY_BY_ID } from './moduleRegistry';

export const BACKUP_SCHEMA_VERSION = 2;

export interface VersionedBackupPayload {
  schemaVersion: number;
  app?: string;
  exportedAt: string;
  origin: string;
  moduleStates: ModuleStateRecord[];
  settings: AppSettingRecord[];
  favorites: FavoriteRecord[];
  recents: RecentVisitRecord[];
  vaultItems: VaultItemRecord[];
}

export type DiffStatus = 'added' | 'updated' | 'skipped';

export interface BackupDiffItem {
  id: string;
  label: string;
  status: DiffStatus;
  detail: string;
}

export interface BackupImportPreview {
  schemaVersion: number;
  exportedAt: string;
  encrypted: boolean;
  modules: BackupDiffItem[];
  vaultItems: BackupDiffItem[];
  settings: BackupDiffItem[];
  favorites: { added: number; skipped: number };
  recents: { added: number; updated: number; skipped: number };
  totals: {
    added: number;
    updated: number;
    skipped: number;
  };
  payload: VersionedBackupPayload;
}

export type BackupImportStrategy = 'merge' | 'add-only';

export interface BackupApplyResult {
  added: number;
  updated: number;
  skipped: number;
}

const moduleStateSchema = z.object({
  moduleId: z.string().min(1),
  data: z.unknown(),
  updatedAt: z.string(),
});

const settingSchema = z.object({
  key: z.string().min(1),
  value: z.unknown(),
});

const favoriteSchema = z.object({
  moduleId: z.string().min(1),
  addedAt: z.string(),
});

const recentSchema = z.object({
  moduleId: z.string().min(1),
  visitedAt: z.string(),
});

const vaultItemSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  category: z.enum(['Passport', 'Insurance', 'Warranty', 'PAN / Aadhaar', 'Vehicle', 'Other']),
  expiryDate: z.string(),
  reminderDays: z.number(),
  envelope: z.object({
    v: z.literal(1),
    alg: z.literal('AES-256-GCM'),
    kdf: z.literal('PBKDF2-SHA256'),
    iter: z.number(),
    salt: z.string(),
    iv: z.string(),
    ciphertext: z.string(),
  }),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const backupPayloadSchema = z.object({
  schemaVersion: z.number().int().min(1).max(BACKUP_SCHEMA_VERSION),
  app: z.string().optional(),
  exportedAt: z.string(),
  origin: z.string().optional().default('personal.jyotirmoyb.com'),
  moduleStates: z.array(moduleStateSchema).optional().default([]),
  settings: z.array(settingSchema).optional().default([]),
  favorites: z.array(favoriteSchema).optional().default([]),
  recents: z.array(recentSchema).optional().default([]),
  vaultItems: z.array(vaultItemSchema).optional().default([]),
});

function stableStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

export async function exportVersionedBackup(passphrase?: string): Promise<string> {
  const [moduleStates, settings, favorites, recents, vaultItems] = await Promise.all([
    db.moduleStates.toArray(),
    db.settings.toArray(),
    db.favorites.toArray(),
    db.recents.toArray(),
    db.vaultItems.toArray(),
  ]);

  const payload: VersionedBackupPayload = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    app: 'personal-record',
    exportedAt: new Date().toISOString(),
    origin: 'personal.jyotirmoyb.com',
    moduleStates,
    settings,
    favorites,
    recents,
    vaultItems,
  };

  if (passphrase && passphrase.trim().length > 0) {
    if (passphrase.trim().length < 4) {
      throw new Error('Encryption passphrase must be at least 4 characters.');
    }
    const envelope = await encryptString(JSON.stringify(payload), passphrase.trim());
    return JSON.stringify(
      {
        schemaVersion: BACKUP_SCHEMA_VERSION,
        encrypted: true,
        envelope,
      },
      null,
      2,
    );
  }

  return JSON.stringify(
    {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      encrypted: false,
      payload,
    },
    null,
    2,
  );
}

/**
 * Parses and validates an incoming backup file, comparing every item against
 * local IndexedDB state WITHOUT modifying anything.
 */
export async function previewBackupImport(
  rawJson: string,
  passphrase?: string,
): Promise<BackupImportPreview> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid JSON file. Please select a valid backup export.');
  }

  const root = parsed as Record<string, unknown>;
  let encrypted = false;
  let candidatePayload: unknown;

  if (root?.encrypted && root?.envelope) {
    encrypted = true;
    if (!passphrase || !passphrase.trim()) {
      throw new Error('This backup is encrypted. Enter the decryption passphrase first.');
    }
    try {
      const decrypted = await decryptString(root.envelope as EncryptedEnvelope, passphrase.trim());
      candidatePayload = JSON.parse(decrypted);
    } catch {
      throw new Error('Could not decrypt backup. Verify the passphrase and try again.');
    }
  } else if (root?.payload && typeof root.payload === 'object') {
    candidatePayload = root.payload;
  } else {
    candidatePayload = root;
  }

  const validated = backupPayloadSchema.safeParse(candidatePayload);
  if (!validated.success) {
    throw new Error('Backup format is invalid or unsupported.');
  }
  const payload = validated.data as VersionedBackupPayload;

  const [existingModules, existingVault, existingSettings, existingFavs, existingRecents] =
    await Promise.all([
      db.moduleStates.toArray(),
      db.vaultItems.toArray(),
      db.settings.toArray(),
      db.favorites.toArray(),
      db.recents.toArray(),
    ]);

  const modMap = new Map(existingModules.map((m) => [m.moduleId, m]));
  const vaultMap = new Map(existingVault.map((v) => [v.id, v]));
  const settingMap = new Map(existingSettings.map((s) => [s.key, s]));
  const favSet = new Set(existingFavs.map((f) => f.moduleId));
  const recentMap = new Map(existingRecents.map((r) => [r.moduleId, r]));

  const modules: BackupDiffItem[] = payload.moduleStates.map((incoming) => {
    const label = MODULE_REGISTRY_BY_ID[incoming.moduleId]?.title ?? incoming.moduleId;
    const existing = modMap.get(incoming.moduleId);
    if (!existing) {
      return { id: incoming.moduleId, label, status: 'added', detail: 'New module dataset' };
    }
    if (stableStringify(existing.data) === stableStringify(incoming.data)) {
      return { id: incoming.moduleId, label, status: 'skipped', detail: 'Identical to local data' };
    }
    return {
      id: incoming.moduleId,
      label,
      status: 'updated',
      detail: `Local updated ${existing.updatedAt.slice(0, 10)} → Backup ${incoming.updatedAt.slice(0, 10)}`,
    };
  });

  const vaultItems: BackupDiffItem[] = payload.vaultItems.map((incoming) => {
    const existing = vaultMap.get(incoming.id);
    if (!existing) {
      return { id: incoming.id, label: incoming.title, status: 'added', detail: incoming.category };
    }
    if (
      existing.updatedAt === incoming.updatedAt &&
      existing.envelope.ciphertext === incoming.envelope.ciphertext
    ) {
      return { id: incoming.id, label: incoming.title, status: 'skipped', detail: 'Unchanged' };
    }
    return { id: incoming.id, label: incoming.title, status: 'updated', detail: 'Modified vault document' };
  });

  const settings: BackupDiffItem[] = payload.settings.map((incoming) => {
    const existing = settingMap.get(incoming.key);
    if (!existing) {
      return { id: incoming.key, label: incoming.key, status: 'added', detail: 'New preference' };
    }
    if (stableStringify(existing.value) === stableStringify(incoming.value)) {
      return { id: incoming.key, label: incoming.key, status: 'skipped', detail: 'Unchanged' };
    }
    return { id: incoming.key, label: incoming.key, status: 'updated', detail: 'Preference changed' };
  });

  const favAdded = payload.favorites.filter((f) => !favSet.has(f.moduleId)).length;
  const favSkipped = payload.favorites.length - favAdded;

  let recAdded = 0;
  let recUpdated = 0;
  let recSkipped = 0;
  for (const r of payload.recents) {
    const ex = recentMap.get(r.moduleId);
    if (!ex) recAdded += 1;
    else if (ex.visitedAt === r.visitedAt) recSkipped += 1;
    else recUpdated += 1;
  }

  const countStatus = (list: BackupDiffItem[], status: DiffStatus) =>
    list.filter((i) => i.status === status).length;

  const totals = {
    added:
      countStatus(modules, 'added') +
      countStatus(vaultItems, 'added') +
      countStatus(settings, 'added') +
      favAdded +
      recAdded,
    updated:
      countStatus(modules, 'updated') +
      countStatus(vaultItems, 'updated') +
      countStatus(settings, 'updated') +
      recUpdated,
    skipped:
      countStatus(modules, 'skipped') +
      countStatus(vaultItems, 'skipped') +
      countStatus(settings, 'skipped') +
      favSkipped +
      recSkipped,
  };

  return {
    schemaVersion: payload.schemaVersion,
    exportedAt: payload.exportedAt,
    encrypted,
    modules,
    vaultItems,
    settings,
    favorites: { added: favAdded, skipped: favSkipped },
    recents: { added: recAdded, updated: recUpdated, skipped: recSkipped },
    totals,
    payload,
  };
}

/**
 * Applies a previously previewed import according to the user's explicit strategy.
 * - `merge`: writes both `added` and `updated` items, skipping identical items.
 * - `add-only`: writes ONLY `added` items; never overwrites existing records.
 */
export async function applyBackupImport(
  preview: BackupImportPreview,
  strategy: BackupImportStrategy = 'merge',
): Promise<BackupApplyResult> {
  const { payload } = preview;
  const modStatus = new Map(preview.modules.map((m) => [m.id, m.status]));
  const vaultStatus = new Map(preview.vaultItems.map((v) => [v.id, v.status]));
  const settingStatus = new Map(preview.settings.map((s) => [s.id, s.status]));

  const shouldWrite = (status: DiffStatus | undefined): boolean => {
    if (status === 'added') return true;
    if (status === 'updated') return strategy === 'merge';
    return false;
  };

  let added = 0;
  let updated = 0;
  let skipped = 0;

  await db.transaction(
    'rw',
    [db.moduleStates, db.settings, db.favorites, db.recents, db.vaultItems],
    async () => {
      for (const m of payload.moduleStates) {
        const st = modStatus.get(m.moduleId);
        if (shouldWrite(st)) {
          await db.moduleStates.put(m);
          if (st === 'added') added += 1;
          else updated += 1;
        } else {
          skipped += 1;
        }
      }

      for (const v of payload.vaultItems) {
        const st = vaultStatus.get(v.id);
        if (shouldWrite(st)) {
          await db.vaultItems.put(v);
          if (st === 'added') added += 1;
          else updated += 1;
        } else {
          skipped += 1;
        }
      }

      for (const s of payload.settings) {
        const st = settingStatus.get(s.key);
        if (shouldWrite(st)) {
          await db.settings.put(s);
          if (st === 'added') added += 1;
          else updated += 1;
        } else {
          skipped += 1;
        }
      }

      const existingFavs = new Set((await db.favorites.toArray()).map((f) => f.moduleId));
      for (const f of payload.favorites) {
        if (!existingFavs.has(f.moduleId)) {
          await db.favorites.put(f);
          added += 1;
        } else {
          skipped += 1;
        }
      }

      const existingRecents = new Map((await db.recents.toArray()).map((r) => [r.moduleId, r]));
      for (const r of payload.recents) {
        const ex = existingRecents.get(r.moduleId);
        if (!ex) {
          await db.recents.put(r);
          added += 1;
        } else if (strategy === 'merge' && ex.visitedAt !== r.visitedAt) {
          await db.recents.put(r);
          updated += 1;
        } else {
          skipped += 1;
        }
      }
    },
  );

  return { added, updated, skipped };
}
