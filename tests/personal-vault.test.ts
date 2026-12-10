import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import { decryptString, encryptString } from '../src/lib/crypto';
import type { VaultItemRecord } from '../src/lib/db';
import {
  classifyVaultExpiryBuckets,
  daysUntilExpiry,
  evaluateDocumentPack,
  exportVaultMetadataCsv,
  mapPgRowToVaultDoc,
  mapVaultDocToPgPayload,
} from '../src/lib/engines/documentVaultEngine';
import { encryptNotePayload } from '../src/modules/notes-vault/crypto';
import { exportNotesAsCsv } from '../src/modules/notes-vault/engine';
import {
  mapNoteEntryToPgPayload,
  mapPgRowToNoteEntry,
} from '../src/modules/notes-vault/postgresSync';
import type { NoteEntry } from '../src/modules/notes-vault/types';
import { executeSql } from '../src/db/index';
import { runDatabaseMigrations } from '../src/db/migrate';
import {
  createOrUpsertModuleRecordServer,
  getModuleRecordServer,
} from '../src/db/repository-server';
import { runDailyAlertScanAndDigest } from '../src/lib/outbox-worker';

describe('Personal Group 5: Document Vault — Encryption, Packs, Expiry Buckets & Zero-Plaintext Postgres Sync', () => {
  it('encrypts secrets client-side and never leaks document numbers, notes, or scans into Postgres payloads or CSV', async () => {
    const docId = '11111111-aaaa-4111-8111-111111111111';
    const secretPayload = {
      documentNumber: 'Z9988776',
      notes: 'Renew at Bengaluru PSK; carry Aadhaar',
      attachmentName: 'passport-scan.pdf',
      attachmentMime: 'application/pdf',
      attachmentDataUrl: 'data:application/pdf;base64,JVBERi0xLjQK',
    };
    const envelope = await encryptString(JSON.stringify(secretPayload), 'my-strong-vault-pass');
    expect(envelope.iter).toBe(310_000);
    expect(envelope.ciphertext).not.toContain('Z9988776');

    const doc: VaultItemRecord = {
      id: docId,
      title: '=Indian Passport (Self)',
      category: 'Passport',
      holderName: 'Aarav Mehta',
      issueDate: '2017-04-10',
      expiryDate: '2027-04-09',
      reminderDays: 90,
      packs: ['international-travel'],
      hasAttachment: true,
      attachmentName: 'passport-scan.pdf',
      tags: ['travel', 'identity'],
      envelope,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    };

    const pgPayload = mapVaultDocToPgPayload(doc);
    const serialized = JSON.stringify(pgPayload);
    expect(serialized).not.toContain('Z9988776');
    expect(serialized).not.toContain('Bengaluru PSK');
    expect(serialized).not.toContain('JVBERi0xLjQK');
    expect(pgPayload.docCategory).toBe('passport');
    expect(pgPayload.encryptedPayload).toBe(envelope.ciphertext);
    expect(pgPayload.iv).toBe(envelope.iv);
    expect(pgPayload.salt).toBe(envelope.salt);
    expect(pgPayload.kdfIterations).toBe(310_000);

    const restored = mapPgRowToVaultDoc({
      ...pgPayload,
      created_at: doc.createdAt,
      updated_at: doc.updatedAt,
    });
    expect(restored.id).toBe(docId);
    expect(restored.category).toBe('Passport');
    expect(restored.holderName).toBe('Aarav Mehta');
    expect(restored.packs).toEqual(['international-travel']);
    expect(restored.hasAttachment).toBe(true);
    expect(restored.attachmentName).toBe('passport-scan.pdf');

    const decrypted = JSON.parse(
      await decryptString(restored.envelope, 'my-strong-vault-pass'),
    ) as typeof secretPayload;
    expect(decrypted.documentNumber).toBe('Z9988776');
    expect(decrypted.attachmentName).toBe('passport-scan.pdf');

    // CSV metadata export escapes formula-injection titles and omits secret numbers/scans
    const csv = exportVaultMetadataCsv([doc]);
    expect(csv).toContain("'=Indian Passport (Self)");
    expect(csv).not.toContain('Z9988776');
    expect(csv).not.toContain('JVBERi0xLjQK');
  });

  it('classifies 90/30/7-day expiry buckets accurately and flags <180-day passport validity on International Travel Pack', async () => {
    const anchorMs = new Date('2026-12-10T08:00:00.000Z').getTime();
    const dummyEnv = await encryptString(JSON.stringify({ documentNumber: 'TEST' }), 'passphrase-123');
    const makeDoc = (id: string, title: string, category: VaultItemRecord['category'], expiryDate: string, packs: string[] = []): VaultItemRecord => ({
      id,
      title,
      category,
      expiryDate,
      reminderDays: 90,
      packs,
      envelope: dummyEnv,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    const docs = [
      makeDoc('d-exp', 'Old PUC', 'Vehicle', '2026-12-01'),
      makeDoc('d-7', 'Motor Insurance', 'Insurance', '2026-12-15', ['international-travel']),
      makeDoc('d-30', 'Health Policy', 'Insurance', '2027-01-02'),
      makeDoc('d-90', 'Passport (Expiring Soon)', 'Passport', '2027-02-20', ['international-travel']),
      makeDoc('d-ok', 'Aadhaar Card', 'PAN / Aadhaar', '2035-01-01', ['international-travel']),
    ];

    expect(daysUntilExpiry('2026-12-15', anchorMs)).toBe(5);
    const buckets = classifyVaultExpiryBuckets(docs, anchorMs);
    expect(buckets.expired.map((d) => d.id)).toEqual(['d-exp']);
    expect(buckets.urgent7d.map((d) => d.id)).toEqual(['d-7']);
    expect(buckets.soon30d.map((d) => d.id)).toEqual(['d-30']);
    expect(buckets.upcoming90d.map((d) => d.id)).toEqual(['d-90']);
    expect(buckets.valid.map((d) => d.id)).toEqual(['d-ok']);

    const pack = evaluateDocumentPack('international-travel', docs, anchorMs);
    expect(pack).not.toBeNull();
    expect(pack!.missingCategories).toEqual([]);
    expect(pack!.ready).toBe(false);
    expect(pack!.warnings.some((w) => w.includes('180+ days (6 months)'))).toBe(true);
    expect(pack!.warnings.some((w) => w.includes('Motor Insurance'))).toBe(true);
  });
});

describe('Personal Group 5: Secure Notes & Numbers — Zero-Plaintext Postgres Sync & CSV Safety', () => {
  it('never sends plaintext body or number value to Postgres for sensitive notes, while preserving non-sensitive structured notes losslessly', async () => {
    const secretId = '22222222-bbbb-4222-8222-222222222222';
    const wordId = '33333333-cccc-4333-8333-333333333333';
    const listId = '44444444-dddd-4444-8444-444444444444';

    const encryptedEnvelope = await encryptNotePayload(
      {
        body: 'Top-secret locker combination',
        numberData: {
          label: 'HDFC Locker PIN',
          value: '8841-0092',
          category: 'Finance',
          notes: 'Indiranagar Branch',
        },
      },
      'notes-pass-2026',
    );

    // Even if caller mistakenly passes a populated numberData.value on a sensitive entry,
    // mapNoteEntryToPgPayload MUST strip it and set plaintextBody = null.
    const sensitiveNote: NoteEntry = {
      id: secretId,
      type: 'number',
      title: 'HDFC Locker PIN',
      body: 'SHOULD_NEVER_LEAK_BODY',
      tags: ['bank', 'locker'],
      category: 'Finance',
      colorLabel: 'rose',
      pinned: true,
      sensitive: true,
      numberData: {
        label: 'HDFC Locker PIN',
        value: '8841-0092',
        category: 'Finance',
        notes: 'Indiranagar Branch',
      },
      encryptedPayload: encryptedEnvelope,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-05T08:00:00.000Z',
      archived: false,
      deletedAt: null,
    };

    const pgSensitive = mapNoteEntryToPgPayload(sensitiveNote);
    const serialized = JSON.stringify(pgSensitive);
    expect(pgSensitive.isEncrypted).toBe(true);
    expect(pgSensitive.plaintextBody).toBeNull();
    expect(pgSensitive.status).toBe('locked');
    expect(pgSensitive.entryType).toBe('number');
    expect(serialized).not.toContain('8841-0092');
    expect(serialized).not.toContain('SHOULD_NEVER_LEAK_BODY');
    expect(serialized).not.toContain('Indiranagar Branch');

    const restoredSensitive = mapPgRowToNoteEntry({
      ...pgSensitive,
      created_at: sensitiveNote.createdAt,
      updated_at: sensitiveNote.updatedAt,
    });
    expect(restoredSensitive.sensitive).toBe(true);
    expect(restoredSensitive.body).toBe('');
    expect(restoredSensitive.numberData?.label).toBe('HDFC Locker PIN');
    expect(restoredSensitive.numberData?.value).toBe('');
    expect(restoredSensitive.encryptedPayload?.v).toBe(1);
    expect(restoredSensitive.encryptedPayload?.ciphertext).toBe(encryptedEnvelope.ciphertext);

    // Non-sensitive Word note round-trips with full wordData and searchable plaintextBody
    const wordNote: NoteEntry = {
      id: wordId,
      type: 'word',
      title: '=Abhiman',
      body: 'Affectionate sulking',
      tags: ['bengali'],
      category: 'Learning',
      colorLabel: 'violet',
      pinned: false,
      sensitive: false,
      wordData: {
        term: 'Abhiman',
        meaning: 'Affectionate sulking',
        language: 'Bengali',
        exampleSentence: 'Amar opor abhiman kore theko na.',
        pronunciationNote: 'oh-bhee-mahn',
        source: 'Everyday Bengali',
      },
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
      archived: false,
      deletedAt: null,
    };
    const pgWord = mapNoteEntryToPgPayload(wordNote);
    expect(pgWord.isEncrypted).toBe(false);
    expect(pgWord.entryType).toBe('note');
    expect(String(pgWord.plaintextBody)).toContain('Affectionate sulking');

    const restoredWord = mapPgRowToNoteEntry({
      ...pgWord,
      created_at: wordNote.createdAt,
      updated_at: wordNote.updatedAt,
    });
    expect(restoredWord.type).toBe('word');
    expect(restoredWord.wordData?.language).toBe('Bengali');
    expect(restoredWord.wordData?.pronunciationNote).toBe('oh-bhee-mahn');

    // Non-sensitive List note maps to 'checklist' and round-trips to 'list'
    const listNote: NoteEntry = {
      id: listId,
      type: 'list',
      title: 'Train Kit',
      body: '',
      tags: ['travel'],
      category: 'Travel',
      colorLabel: 'emerald',
      pinned: false,
      sensitive: false,
      listData: {
        ordered: false,
        items: [{ id: 'i1', text: 'Power bank', checked: true }],
      },
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
      archived: false,
      deletedAt: null,
    };
    const pgList = mapNoteEntryToPgPayload(listNote);
    expect(pgList.entryType).toBe('checklist');
    const restoredList = mapPgRowToNoteEntry({
      ...pgList,
      created_at: listNote.createdAt,
      updated_at: listNote.updatedAt,
    });
    expect(restoredList.type).toBe('list');
    expect(restoredList.listData?.items[0].checked).toBe(true);

    // Formula-safe CSV export neutralizes leading '=' and redacts sensitive entries
    const csv = exportNotesAsCsv([sensitiveNote, wordNote]);
    expect(csv).toContain("'=Abhiman");
    expect(csv).toContain('[ENCRYPTED]');
    expect(csv).not.toContain('8841-0092');
  });
});

describe('Personal Group 5: Postgres Migration 0018 & Document Expiry Outbox Reminders', () => {
  beforeAll(async () => {
    await runDatabaseMigrations();
  }, 25_000);

  it('persists vault_documents (with meta) & vault_notes in Postgres and triggers 90/30/7d & expired Document Expiry alerts while skipping revoked docs', async () => {
    const expiringDocId = '55555555-aaaa-4555-8555-555555555555';
    const expiredDocId = '66666666-bbbb-4666-8666-666666666666';
    const revokedDocId = '77777777-cccc-4777-8777-777777777777';
    const noteId = '88888888-dddd-4888-8888-888888888888';

    await createOrUpsertModuleRecordServer('document-vault', {
      id: expiringDocId,
      title: 'Indian Passport (Expiring 75d)',
      docCategory: 'passport',
      expiryDate: '2027-02-23',
      reminderDays: 90,
      status: 'expiring',
      encryptedPayload: 'ZW5jcnlwdGVkLWRvYy0x',
      iv: 'aXYtMTIzNA==',
      salt: 'c2FsdC0xMjM0',
      kdfIterations: 310000,
      meta: { uiCategory: 'Passport', holderName: 'Priya Nair', packs: ['international-travel'] },
    });

    await createOrUpsertModuleRecordServer('document-vault', {
      id: expiredDocId,
      title: 'Vehicle PUC Certificate',
      docCategory: 'vehicle',
      expiryDate: '2026-12-05',
      reminderDays: 30,
      status: 'expired',
      encryptedPayload: 'ZW5jcnlwdGVkLWRvYy0y',
      iv: 'aXYtNTY3OA==',
      salt: 'c2FsdC01Njc4',
      kdfIterations: 310000,
      meta: { uiCategory: 'Vehicle', packs: ['vehicle-road'] },
    });

    await createOrUpsertModuleRecordServer('document-vault', {
      id: revokedDocId,
      title: 'Old Cancelled Passport',
      docCategory: 'passport',
      expiryDate: '2026-12-12',
      reminderDays: 90,
      status: 'revoked',
      encryptedPayload: 'ZW5jcnlwdGVkLWRvYy0z',
      iv: 'aXYtOTk5OQ==',
      salt: 'c2FsdC05OTk5',
      kdfIterations: 310000,
      meta: { uiCategory: 'Passport' },
    });

    await createOrUpsertModuleRecordServer('notes-vault', {
      id: noteId,
      title: 'Emergency Family Contacts',
      entryType: 'number',
      category: 'Personal',
      isPinned: true,
      isEncrypted: true,
      plaintextBody: null,
      encryptedPayload: 'ZW5jcnlwdGVkLW5vdGUtMQ==',
      iv: 'aXYtbm90ZQ==',
      salt: 'c2FsdC1ub3Rl',
      kdfIterations: 310000,
      status: 'locked',
      meta: { noteType: 'number', numberLabel: 'Emergency Contact' },
    });

    const fetchedDoc = await getModuleRecordServer('document-vault', expiringDocId);
    expect(fetchedDoc?.title).toBe('Indian Passport (Expiring 75d)');
    expect((fetchedDoc?.meta as Record<string, unknown>)?.holderName).toBe('Priya Nair');

    const fetchedNote = await getModuleRecordServer('notes-vault', noteId);
    expect(fetchedNote?.title).toBe('Emergency Family Contacts');
    expect(fetchedNote?.plaintextBody ?? fetchedNote?.plaintext_body).toBeNull();

    const anchorMs = new Date('2026-12-10T08:00:00.000Z').getTime();
    const digest = await runDailyAlertScanAndDigest({ nowMs: anchorMs });

    const docAlerts = digest.alerts.filter((a) => a.category === 'Document Expiry');
    expect(docAlerts.some((a) => a.title === 'Indian Passport (Expiring 75d)')).toBe(true);
    expect(docAlerts.some((a) => a.title === 'Vehicle PUC Certificate' && a.detail.toLowerCase().includes('expired'))).toBe(true);
    expect(docAlerts.some((a) => a.title === 'Old Cancelled Passport')).toBe(false);

    // Cleanup seeded rows
    await executeSql(`delete from vault_documents where id in ($1, $2, $3)`, [
      expiringDocId,
      expiredDocId,
      revokedDocId,
    ]);
    await executeSql(`delete from vault_notes where id = $1`, [noteId]);
  });
});
