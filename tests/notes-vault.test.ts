import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import {
  NOTES_PBKDF2_ITERATIONS,
  checkPassphraseVerifier,
  createPassphraseVerifier,
  decryptNotePayload,
  encryptNotePayload,
} from '../src/modules/notes-vault/crypto';
import {
  LEITNER_INTERVAL_DAYS,
  detectQuickCapture,
  exportNotesAsCsv,
  exportNotesAsJson,
  exportNotesAsMarkdown,
  isWordDueForReview,
  maskSecretValue,
  parseBulkImportText,
  reorderListItems,
  scheduleLeitnerReview,
} from '../src/modules/notes-vault/engine';
import {
  archiveNoteEntry,
  createNoteEntry,
  decryptNoteEntry,
  deleteNoteEntry,
  importRawJsonEntries,
  queryNoteEntries,
  restoreNoteEntry,
  searchNoteEntries,
  setupVaultPassphrase,
  updateNoteEntry,
  verifyVaultPassphrase,
} from '../src/modules/notes-vault/storage';
import type { NoteEntry } from '../src/modules/notes-vault/types';

async function resetDb() {
  await db.notesEntries.clear();
  await db.settings.clear();
  await db.recents.clear();
}

describe('Notes Vault — AES-256-GCM Encryption (PBKDF2 310,000 iterations)', () => {
  it('round-trips payload encryption with random salt/IV and 310,000 PBKDF2 iterations', async () => {
    const secret = {
      body: '',
      numberData: { label: 'Passport Number', value: 'Z8492014', category: 'Identity', notes: 'Expires 2031' },
    };

    const env1 = await encryptNotePayload(secret, 'vault-pass-2026');
    const env2 = await encryptNotePayload(secret, 'vault-pass-2026');

    expect(env1.alg).toBe('AES-256-GCM');
    expect(env1.kdf).toBe('PBKDF2-SHA256');
    expect(env1.iter).toBe(NOTES_PBKDF2_ITERATIONS);
    expect(env1.iter).toBe(310_000);
    // Random salt and IV must produce distinct ciphertexts for identical input
    expect(env1.salt).not.toBe(env2.salt);
    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.ciphertext).not.toBe(env2.ciphertext);
    expect(env1.ciphertext).not.toContain('Z8492014');

    const decoded = await decryptNotePayload<typeof secret>(env1, 'vault-pass-2026');
    expect(decoded).toEqual(secret);
  });

  it('rejects wrong passphrase on both decryption and verifier checks', async () => {
    const verifier = await createPassphraseVerifier('correct-horse-battery');
    expect(await checkPassphraseVerifier(verifier, 'correct-horse-battery')).toBe(true);
    expect(await checkPassphraseVerifier(verifier, 'wrong-passphrase')).toBe(false);

    const envelope = await encryptNotePayload({ secret: 'top-secret' }, 'correct-horse-battery');
    await expect(decryptNotePayload(envelope, 'wrong-passphrase')).rejects.toThrow(/wrong vault passphrase/i);
  });
});

describe('Notes Vault — Quick-Capture Type Detection', () => {
  it('detects digits-only and label:value inputs as Number', () => {
    const digitsOnly = detectQuickCapture('4829104821');
    expect(digitsOnly.detectedType).toBe('number');
    expect(digitsOnly.draft.numberData?.value).toBe('4829104821');

    const labelValue = detectQuickCapture('Locker code: 9482-11');
    expect(labelValue.detectedType).toBe('number');
    expect(labelValue.draft.numberData?.label).toBe('Locker code');
    expect(labelValue.draft.numberData?.value).toBe('9482-11');
  });

  it('detects bulleted or numbered lines as List with checkbox items', () => {
    const bulletList = detectQuickCapture('Weekend Bag\n- Passport\n- Charger\n[x] Sunglasses');
    expect(bulletList.detectedType).toBe('list');
    expect(bulletList.draft.title).toBe('Weekend Bag');
    expect(bulletList.draft.listData?.ordered).toBe(false);
    expect(bulletList.draft.listData?.items).toHaveLength(3);
    expect(bulletList.draft.listData?.items[2].checked).toBe(true);

    const orderedList = detectQuickCapture('1. Backup keys\n2. Verify checksum');
    expect(orderedList.detectedType).toBe('list');
    expect(orderedList.draft.listData?.ordered).toBe(true);
    expect(orderedList.draft.listData?.items.map((i) => i.text)).toEqual(['Backup keys', 'Verify checksum']);
  });

  it('detects term: meaning and single words as Word, quotes as Sentence, and supports manual override', () => {
    const wordPair = detectQuickCapture('Saudade: A deep emotional state of nostalgic longing');
    expect(wordPair.detectedType).toBe('word');
    expect(wordPair.draft.wordData?.term).toBe('Saudade');
    expect(wordPair.draft.wordData?.meaning).toContain('nostalgic longing');

    const quote = detectQuickCapture('"Simplicity is prerequisite for reliability."');
    expect(quote.detectedType).toBe('sentence');
    expect(quote.draft.sentenceData?.text).toBe('Simplicity is prerequisite for reliability.');

    // User can override detected type before saving
    const overridden = detectQuickCapture('482910', 'mixed');
    expect(overridden.detectedType).toBe('number');
    expect(overridden.draft.type).toBe('mixed');
    expect(overridden.draft.body).toBe('482910');
  });
});

describe('Notes Vault — List Reorder, Masking & Spaced Repetition (Leitner)', () => {
  it('reorders list items immutably and handles out-of-bounds safely', () => {
    const original = ['A', 'B', 'C', 'D'];
    expect(reorderListItems(original, 0, 2)).toEqual(['B', 'C', 'A', 'D']);
    expect(reorderListItems(original, 3, 1)).toEqual(['A', 'D', 'B', 'C']);
    expect(reorderListItems(original, 1, 1)).toEqual(original);
    expect(reorderListItems(original, -1, 2)).toEqual(original);
    expect(original).toEqual(['A', 'B', 'C', 'D']);
  });

  it('masks sensitive number values keeping only last 4 digits when longer than 4 chars', () => {
    expect(maskSecretValue('Z8492014')).toBe('•••• 2014');
    expect(maskSecretValue('1234')).toBe('••••');
  });

  it('advances Leitner boxes 1->2->3->4->5 on "Knew it" and resets to box 1 on miss', () => {
    const base = new Date('2026-12-01T10:00:00.000Z');

    const r1 = scheduleLeitnerReview(undefined, true, base);
    expect(r1.box).toBe(2);
    expect(r1.correctCount).toBe(1);
    expect(r1.wrongCount).toBe(0);
    const diffDays1 = Math.round((new Date(r1.nextReviewAt).getTime() - base.getTime()) / 86_400_000);
    expect(diffDays1).toBe(LEITNER_INTERVAL_DAYS[2]);

    const r2 = scheduleLeitnerReview(r1, true, base);
    expect(r2.box).toBe(3);

    const r3 = scheduleLeitnerReview({ ...r2, box: 5 }, true, base);
    expect(r3.box).toBe(5);

    const missed = scheduleLeitnerReview(r3, false, base);
    expect(missed.box).toBe(1);
    expect(missed.wrongCount).toBe(1);
    const diffDaysMiss = Math.round((new Date(missed.nextReviewAt).getTime() - base.getTime()) / 86_400_000);
    expect(diffDaysMiss).toBe(LEITNER_INTERVAL_DAYS[1]);

    // Check due logic
    const wordEntry = {
      id: 'w1',
      type: 'word',
      title: 'Komorebi',
      body: '',
      tags: [],
      category: 'Learning',
      colorLabel: 'none',
      pinned: false,
      sensitive: false,
      createdAt: base.toISOString(),
      updatedAt: base.toISOString(),
      archived: false,
      deletedAt: null,
      wordData: {
        term: 'Komorebi',
        meaning: 'Sunlight filtering through trees',
        language: 'Japanese',
        exampleSentence: '',
        pronunciationNote: '',
        source: '',
        practice: r1,
      },
    } as NoteEntry;

    expect(isWordDueForReview(wordEntry, base)).toBe(false);
    const fourDaysLater = new Date(base.getTime() + 4 * 86_400_000);
    expect(isWordDueForReview(wordEntry, fourDaysLater)).toBe(true);
  });
});

describe('Notes Vault — Bulk Import, Export & Dexie Storage CRUD', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('imports CSV and plain-text blocks and exports JSON/CSV/Markdown without leaking sensitive plaintext', async () => {
    const csv = [
      'title,type,content,category,tags,language',
      'Ikigai,word,"A reason for being",Learning,japanese;philosophy,Japanese',
      'Gym Locker,number,7421,General,gym,',
    ].join('\n');

    const csvDrafts = parseBulkImportText(csv, 'auto');
    expect(csvDrafts).toHaveLength(2);
    expect(csvDrafts[0].type).toBe('word');
    expect(csvDrafts[0].wordData?.meaning).toBe('A reason for being');
    expect(csvDrafts[0].tags).toEqual(['japanese', 'philosophy']);
    expect(csvDrafts[1].type).toBe('number');
    expect(csvDrafts[1].numberData?.value).toBe('7421');

    const textDrafts = parseBulkImportText('Passport PIN: 8821\n- Milk\n- Eggs', 'text');
    expect(textDrafts).toHaveLength(3);
    expect(textDrafts[0].type).toBe('number');

    // Create 1 plain and 1 sensitive entry in Dexie
    const plain = await createNoteEntry({
      type: 'word',
      title: 'Adda',
      body: 'Informal intellectual conversation',
      tags: ['bengali'],
      category: 'Learning',
      colorLabel: 'amber',
      pinned: true,
      sensitive: false,
      wordData: {
        term: 'Adda',
        meaning: 'Informal intellectual conversation',
        language: 'Bengali',
        exampleSentence: 'Evening adda over cha.',
        pronunciationNote: 'ahd-dah',
        source: '',
      },
    });

    await setupVaultPassphrase('my-vault-key');
    expect(await verifyVaultPassphrase('my-vault-key')).toBe(true);

    const sensitive = await createNoteEntry(
      {
        type: 'number',
        title: 'Home Safe Code',
        body: '',
        tags: ['home'],
        category: 'Identity & Docs',
        colorLabel: 'rose',
        pinned: false,
        sensitive: true,
        numberData: {
          label: 'Home Safe Code',
          value: '9918-4420',
          category: 'Home',
          notes: 'Master bedroom closet',
        },
      },
      'my-vault-key',
    );

    // Verify stored row in Dexie has NO plaintext secret value
    const storedSensitive = await db.notesEntries.get(sensitive.id);
    expect(storedSensitive?.sensitive).toBe(true);
    expect(storedSensitive?.encryptedPayload?.iter).toBe(310_000);
    expect(storedSensitive?.numberData?.value).toBe('');
    expect(JSON.stringify(storedSensitive)).not.toContain('9918-4420');

    // Decrypt back cleanly
    const decrypted = await decryptNoteEntry(storedSensitive!, 'my-vault-key');
    expect(decrypted.numberData?.value).toBe('9918-4420');
    expect(decrypted.numberData?.notes).toBe('Master bedroom closet');

    // Export checks: JSON preserves ciphertext, CSV & Markdown redact sensitive content
    const allStored = await db.notesEntries.toArray();
    const exportedJson = exportNotesAsJson(allStored);
    expect(exportedJson).not.toContain('9918-4420');
    expect(exportedJson).toContain(storedSensitive!.encryptedPayload!.ciphertext);

    const exportedCsv = exportNotesAsCsv(allStored);
    expect(exportedCsv).toContain('[ENCRYPTED]');
    expect(exportedCsv).not.toContain('9918-4420');

    const exportedMd = exportNotesAsMarkdown(allStored);
    expect(exportedMd).toContain('Encrypted sensitive entry');
    expect(exportedMd).not.toContain('9918-4420');

    // Round-trip JSON re-import
    await db.notesEntries.clear();
    const importedCount = await importRawJsonEntries(exportedJson);
    expect(importedCount).toBe(2);
    expect((await db.notesEntries.get(plain.id))?.title).toBe('Adda');
  });

  it('supports create, update, archive, soft-delete to trash, restore, query, and search', async () => {
    const entry = await createNoteEntry({
      type: 'list',
      title: 'Goa Packing List',
      body: '',
      tags: ['travel'],
      category: 'Travel',
      colorLabel: 'cyan',
      pinned: false,
      sensitive: false,
      listData: {
        ordered: false,
        items: [
          { id: 'i1', text: 'Sunscreen SPF 50', checked: false },
          { id: 'i2', text: 'Power bank', checked: true },
        ],
      },
    });

    await updateNoteEntry(entry.id, { pinned: true });
    expect((await queryNoteEntries({ pinnedOnly: true })).map((e) => e.id)).toEqual([entry.id]);

    // Search matches nested list item text
    const hits = await searchNoteEntries('sunscreen');
    expect(hits).toHaveLength(1);
    expect(hits[0].id).toBe(entry.id);

    // Archive & restore
    await archiveNoteEntry(entry.id);
    expect(await queryNoteEntries({ scope: 'active' })).toHaveLength(0);
    expect(await queryNoteEntries({ scope: 'archived' })).toHaveLength(1);
    await restoreNoteEntry(entry.id);
    expect(await queryNoteEntries({ scope: 'active' })).toHaveLength(1);

    // Soft delete to Trash & restore
    await deleteNoteEntry(entry.id);
    expect(await queryNoteEntries({ scope: 'active' })).toHaveLength(0);
    expect(await queryNoteEntries({ scope: 'trash' })).toHaveLength(1);
    await restoreNoteEntry(entry.id);
    expect(await queryNoteEntries({ scope: 'active' })).toHaveLength(1);
  });
});
