import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import {
  REGISTRY_BY_ID,
  resolveCanonicalModuleId,
  resolveLegacyRedirect,
} from '../src/core/registry';
import { isSensitiveModuleSlug } from '../src/lib/sensitive-modules';
import {
  generateBrowserSecret,
  PASSPHRASE_WORD_LIST,
} from '../src/modules/merged/passwordGenEngine';
import { decryptNotePayload, encryptNotePayload } from '../src/modules/notes-vault/crypto';

describe('Merge D — Vault (Documents + Notes + Numbers + Encrypted Contacts + Password Gen)', () => {
  it('applies migration 0031 idempotently and redacts plaintext columns on encrypted vault_contacts', async () => {
    const pg = new PGlite();
    const migrationsDir = path.join(process.cwd(), 'db', 'migrations');
    const files = (await fs.readdir(migrationsDir))
      .filter((f) => /^\d{4}_.+\.sql$/i.test(f))
      .sort((a, b) => a.localeCompare(b));

    for (const f of files.filter((f) => f <= '0024_merge_personal_domain.sql')) {
      const sql = (await fs.readFile(path.join(migrationsDir, f), 'utf8')).replace(
        /^\s*create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;\s*/gim,
        '',
      );
      await pg.exec(sql);
    }

    const cId = crypto.randomUUID();
    await pg.query(
      `insert into vault_contacts (id, name, relationship, phone, email, is_encrypted, encrypted_payload)
       values ($1, 'ICE #1', 'Doctor', '+919999999999', 'doc@example.com', true, '{"ciphertext":"abc"}'::jsonb)`,
      [cId],
    );

    const m31 = await fs.readFile(path.join(migrationsDir, '0031_merge_vault_encrypted_contacts.sql'), 'utf8');
    await pg.exec(m31);
    await pg.exec(m31); // Idempotent re-run

    const row = await pg.query<{ phone: string | null; email: string | null; is_encrypted: boolean }>(
      `select phone, email, is_encrypted from vault_contacts where id = $1::uuid`,
      [cId],
    );
    expect(row.rows[0].is_encrypted).toBe(true);
    expect(row.rows[0].phone).toBeNull();
    expect(row.rows[0].email).toBeNull();

    await pg.close();
  }, 45_000);

  it('generates browser CSPRNG passwords & word-list passphrases with strength bits and encrypts Contacts with AES-GCM', async () => {
    const pw = generateBrowserSecret({
      mode: 'password',
      length: 24,
      uppercase: true,
      lowercase: true,
      digits: true,
      symbols: true,
      wordCount: 5,
      separator: '-',
      capitalizeWords: true,
    });
    expect(pw.value).toHaveLength(24);
    expect(pw.entropyBits).toBeGreaterThanOrEqual(110);
    expect(pw.strengthLabel).toBe('Very Strong');

    const phrase = generateBrowserSecret({
      mode: 'passphrase',
      length: 20,
      uppercase: true,
      lowercase: true,
      digits: true,
      symbols: false,
      wordCount: 6,
      separator: '-',
      capitalizeWords: true,
    });
    const parts = phrase.value.split('-');
    expect(parts).toHaveLength(6);
    expect(parts.every((w) => PASSPHRASE_WORD_LIST.includes(w.toLowerCase()))).toBe(true);
    expect(phrase.entropyBits).toBeGreaterThan(35);

    const contactPlain = {
      name: 'Dr. Sen',
      relationship: 'Family Physician',
      phone: '+91 98300 00001',
      email: 'drsen@clinic.in',
      emergency: true,
      notes: 'OPD Room 4',
    };
    const env = await encryptNotePayload(contactPlain, 'VaultStrongPass!9');
    expect(env.ciphertext).toBeTruthy();
    expect(env.ciphertext).not.toContain('98300');
    const dec = await decryptNotePayload<typeof contactPlain>(env, 'VaultStrongPass!9');
    expect(dec).toEqual(contactPlain);
  });

  it('enforces Level 2 defaults, 5 tabs, alias IDs, and 1-hop redirects for vault', () => {
    const entry = REGISTRY_BY_ID['vault'];
    expect(entry.sensitive).toBe(true);
    expect(isSensitiveModuleSlug('vault')).toBe(true);
    expect(isSensitiveModuleSlug('document-vault')).toBe(true);
    expect(isSensitiveModuleSlug('notes-vault')).toBe(true);
    expect(isSensitiveModuleSlug('vault-contacts')).toBe(true);
    expect(entry.subItems.map((s) => s.id)).toEqual([
      'documents',
      'notes',
      'numbers',
      'contacts',
      'password-gen',
    ]);
    expect(resolveCanonicalModuleId('document-vault')).toBe('vault');
    expect(resolveCanonicalModuleId('notes-vault')).toBe('vault');
    expect(resolveLegacyRedirect('/personal/vault/documents')).toBe('/personal/vault-health/vault?tab=documents');
    expect(resolveLegacyRedirect('/personal/notes-vault')).toBe('/personal/vault-health/vault?tab=notes');
  });
});
