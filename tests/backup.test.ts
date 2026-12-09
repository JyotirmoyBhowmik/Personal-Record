import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, saveModuleData, setSetting } from '../src/lib/db';
import {
  BACKUP_SCHEMA_VERSION,
  applyBackupImport,
  exportVersionedBackup,
  previewBackupImport,
} from '../src/core/backup';

async function resetDb() {
  await db.moduleStates.clear();
  await db.settings.clear();
  await db.favorites.clear();
  await db.recents.clear();
  await db.vaultItems.clear();
}

describe('Versioned Backup Export & Non-Destructive Import Preview', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('exports a schemaVersion 2 plain JSON payload containing all tables including vault items', async () => {
    await saveModuleData('subscriptions', [{ id: '1', name: 'Netflix', amount: 649 }]);
    await setSetting('theme', 'dark');
    await db.vaultItems.put({
      id: 'v-1',
      title: 'Passport',
      category: 'Passport',
      expiryDate: '2027-01-15',
      reminderDays: 60,
      envelope: {
        v: 1,
        alg: 'AES-256-GCM',
        kdf: 'PBKDF2-SHA256',
        iter: 210000,
        salt: 'c2FsdA==',
        iv: 'aXY=',
        ciphertext: 'Y2lwaGVy',
      },
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const raw = await exportVersionedBackup();
    const parsed = JSON.parse(raw);

    expect(parsed.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(parsed.encrypted).toBe(false);
    expect(parsed.payload.moduleStates).toHaveLength(1);
    expect(parsed.payload.vaultItems).toHaveLength(1);
    expect(parsed.payload.settings).toHaveLength(1);

    await db.vaultItems.clear();
    const preview = await previewBackupImport(raw);
    expect(preview.vaultItems).toHaveLength(1);
    expect(preview.vaultItems[0].status).toBe('added');
  });

  it('encrypts and decrypts backups with AES-256-GCM passphrase', async () => {
    await saveModuleData('tax-tds', { basicSalary: 1200000 });
    const encryptedRaw = await exportVersionedBackup('super-secret-pass');
    expect(encryptedRaw).not.toContain('1200000');

    await expect(previewBackupImport(encryptedRaw)).rejects.toThrow(/encrypted/i);
    await expect(previewBackupImport(encryptedRaw, 'wrong-pass')).rejects.toThrow(/decrypt/i);

    const preview = await previewBackupImport(encryptedRaw, 'super-secret-pass');
    expect(preview.encrypted).toBe(true);
    expect(preview.modules).toHaveLength(1);
  });

  it('previews added, updated, and skipped items WITHOUT modifying local IndexedDB', async () => {
    // Seed backup source
    await saveModuleData('subscriptions', [{ id: '1', name: 'Netflix', amount: 649 }]);
    await saveModuleData('home-maintenance', [{ id: 'a1', name: 'RO Filter' }]);
    await saveModuleData('fd-sip-ladder', [{ id: 'fd1', institution: 'SBI' }]);
    const backupJson = await exportVersionedBackup();

    // Mutate local state so we have:
    // - subscriptions: identical -> skipped
    // - home-maintenance: different -> updated
    // - fd-sip-ladder: missing locally -> added
    await db.moduleStates.delete('fd-sip-ladder');
    await saveModuleData('home-maintenance', [{ id: 'a1', name: 'RO Filter (Local Edit)' }]);

    const preview = await previewBackupImport(backupJson);

    const byId = Object.fromEntries(preview.modules.map((m) => [m.id, m.status]));
    expect(byId['subscriptions']).toBe('skipped');
    expect(byId['home-maintenance']).toBe('updated');
    expect(byId['fd-sip-ladder']).toBe('added');

    // Confirm preview did NOT overwrite local data silently
    const localMaintenance = await db.moduleStates.get('home-maintenance');
    expect((localMaintenance?.data as Array<{ name: string }>)[0].name).toBe('RO Filter (Local Edit)');
    expect(await db.moduleStates.get('fd-sip-ladder')).toBeUndefined();
  });

  it('respects add-only vs merge strategies on confirmed import', async () => {
    await saveModuleData('home-maintenance', [{ id: 'a1', name: 'From Backup' }]);
    await saveModuleData('fd-sip-ladder', [{ id: 'fd1', institution: 'HDFC' }]);
    const backupJson = await exportVersionedBackup();

    await db.moduleStates.delete('fd-sip-ladder');
    await saveModuleData('home-maintenance', [{ id: 'a1', name: 'Keep Local' }]);

    const preview = await previewBackupImport(backupJson);

    // 1. Add-only strategy must add fd-sip-ladder and preserve local home-maintenance
    const addOnlyRes = await applyBackupImport(preview, 'add-only');
    expect(addOnlyRes.added).toBeGreaterThanOrEqual(1);
    expect(addOnlyRes.updated).toBe(0);
    expect(await db.moduleStates.get('fd-sip-ladder')).toBeDefined();
    expect(((await db.moduleStates.get('home-maintenance'))?.data as Array<{ name: string }>)[0].name).toBe('Keep Local');

    // 2. Merge strategy updates changed datasets explicitly
    const preview2 = await previewBackupImport(backupJson);
    const mergeRes = await applyBackupImport(preview2, 'merge');
    expect(mergeRes.updated).toBeGreaterThanOrEqual(1);
    expect(((await db.moduleStates.get('home-maintenance'))?.data as Array<{ name: string }>)[0].name).toBe('From Backup');
  });
});
