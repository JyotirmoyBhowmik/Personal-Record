import JSZip from 'jszip';
import { db, getSetting, setSetting } from '../../lib/db';
import { recordRecentRecord } from '../../core/moduleRegistry';
import { addToShopping } from '../../core/shoppingIntegration';
import {
  checkPassphraseVerifier,
  createPassphraseVerifier,
  decryptNotePayload,
  encryptNotePayload,
} from '../notes-vault/crypto';
import type { NotesEncryptedEnvelope } from '../notes-vault/types';
import {
  compressImageToBlob,
  type ImageCompressionDeps,
} from '../wardrobe/imageUtils';
import {
  addMonthsToDateString,
  duplicateChecklistDraft,
  parsePersonalThingsBundle,
  resetChecklistItems,
  serializePersonalThingsBundle,
  toDateString,
} from './engine';
import {
  DEFAULT_PERSONAL_THING_CATEGORIES,
  STARTER_CHECKLIST_PRESETS,
  carryChecklistDraftSchema,
  lendRecordDraftSchema,
  maintenanceTaskSchema,
  personalThingDraftSchema,
  personalThingWishlistDraftSchema,
  type CarryChecklist,
  type CarryChecklistDraft,
  type LendRecord,
  type LendRecordDraft,
  type MaintenanceLog,
  type MaintenanceTask,
  type PersonalThing,
  type PersonalThingAttachment,
  type PersonalThingAttachmentManifestEntry,
  type PersonalThingDraft,
  type PersonalThingStatus,
  type PersonalThingWishlistDraft,
  type PersonalThingWishlistItem,
  PERSONAL_THING_CONDITIONS,
  PERSONAL_THING_STATUSES,
} from './types';
import {
  deletePersonalThingFromPostgres,
  syncCarryChecklistToPostgres,
  syncLendRecordToPostgres,
  syncPersonalThingToPostgres,
  syncPersonalThingWishlistToPostgres,
} from './postgresSync';

const CATEGORIES_KEY = 'personalThingCategories';
const SERIAL_VERIFIER_KEY = 'personalThingsSerialVerifier';
const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB local IndexedDB limit for invoices

function newId(prefix: string): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeTags(tags?: string[]): string[] {
  return Array.from(new Set((tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean)));
}

function extensionForAttachment(mimeType: string, fallbackName?: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('pdf')) return 'pdf';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('png')) return 'png';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  const extFromName = fallbackName?.split('.').pop()?.toLowerCase();
  if (extFromName && /^[a-z0-9]{2,5}$/.test(extFromName)) return extFromName;
  return 'bin';
}

function mimeTypeForAttachmentPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

async function trackRecentThing(recordId: string, title: string, subtitle?: string) {
  try {
    await recordRecentRecord({
      moduleId: 'personal-things',
      recordId,
      title,
      subtitle,
      route: `/personal/personal-things?record=${encodeURIComponent(recordId)}`,
    });
  } catch {
    // Non-blocking
  }
}

// ---------------------------------------------------------------------------
// Editable Categories
// ---------------------------------------------------------------------------

export async function getPersonalThingCategories(): Promise<string[]> {
  const saved = await getSetting<string[]>(CATEGORIES_KEY, [...DEFAULT_PERSONAL_THING_CATEGORIES]);
  return Array.from(
    new Set([...DEFAULT_PERSONAL_THING_CATEGORIES, ...(Array.isArray(saved) ? saved : [])]),
  );
}

export async function addPersonalThingCategory(name: string): Promise<string[]> {
  const clean = name.trim();
  if (!clean) return getPersonalThingCategories();
  const current = await getPersonalThingCategories();
  if (current.some((c) => c.toLowerCase() === clean.toLowerCase())) return current;
  const next = [...current, clean];
  await setSetting(CATEGORIES_KEY, next);
  return next;
}

// ---------------------------------------------------------------------------
// Encrypted Sensitive Serial Number Vault (PBKDF2 310k + AES-256-GCM)
// ---------------------------------------------------------------------------

export async function hasSerialVaultPassphrase(): Promise<boolean> {
  const verifier = await getSetting<NotesEncryptedEnvelope | null>(SERIAL_VERIFIER_KEY, null);
  return Boolean(verifier);
}

export async function setupSerialVaultPassphrase(passphrase: string): Promise<void> {
  const verifier = await createPassphraseVerifier(passphrase);
  await setSetting(SERIAL_VERIFIER_KEY, verifier);
}

export async function verifySerialVaultPassphrase(passphrase: string): Promise<boolean> {
  const verifier = await getSetting<NotesEncryptedEnvelope | null>(SERIAL_VERIFIER_KEY, null);
  if (!verifier) {
    if (!passphrase || passphrase.length < 6) return false;
    await setupSerialVaultPassphrase(passphrase);
    return true;
  }
  return checkPassphraseVerifier(verifier, passphrase);
}

export async function encryptSerialNumber(
  serialNumber: string,
  passphrase: string,
): Promise<NotesEncryptedEnvelope> {
  const clean = serialNumber.trim();
  if (!clean) throw new Error('Serial number cannot be empty.');
  const verifier = await getSetting<NotesEncryptedEnvelope | null>(SERIAL_VERIFIER_KEY, null);
  if (!verifier) {
    await setupSerialVaultPassphrase(passphrase);
  } else {
    const ok = await checkPassphraseVerifier(verifier, passphrase);
    if (!ok) {
      throw new Error('Passphrase does not match your Personal Things serial vault passphrase.');
    }
  }
  return encryptNotePayload<{ serialNumber: string }>({ serialNumber: clean }, passphrase);
}

export async function decryptSerialNumber(
  envelope: NotesEncryptedEnvelope,
  passphrase: string,
): Promise<string> {
  const decoded = await decryptNotePayload<{ serialNumber: string }>(envelope, passphrase);
  if (!decoded || typeof decoded.serialNumber !== 'string') {
    throw new Error('Could not decode encrypted serial number.');
  }
  return decoded.serialNumber;
}

// ---------------------------------------------------------------------------
// Local Attachments (Photos compressed <=1024px, Invoices as Photo or PDF)
// ---------------------------------------------------------------------------

export async function savePersonalThingAttachment(
  thingId: string,
  kind: 'photo' | 'invoice',
  file: Blob,
  fileName?: string,
  compressionDeps?: ImageCompressionDeps,
): Promise<PersonalThingAttachment> {
  if (file.size === 0) {
    throw new Error('Selected file is empty.');
  }

  const now = new Date().toISOString();
  const mime = (file.type || mimeTypeForAttachmentPath(fileName ?? '')).toLowerCase();
  const isPdf = mime === 'application/pdf' || (fileName ?? '').toLowerCase().endsWith('.pdf');

  let finalBlob: Blob = file;
  let finalMime = mime || 'application/octet-stream';
  let width: number | undefined;
  let height: number | undefined;

  if (kind === 'photo') {
    const compressed = await compressImageToBlob(
      file,
      { maxDimension: 1024, quality: 0.82 },
      compressionDeps,
    );
    finalBlob = compressed.blob;
    finalMime = compressed.mimeType;
    width = compressed.width;
    height = compressed.height;
  } else if (isPdf) {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error('PDF invoice must be 10 MB or smaller.');
    }
    finalBlob = file;
    finalMime = 'application/pdf';
  } else if (mime.startsWith('image/')) {
    const compressed = await compressImageToBlob(
      file,
      { maxDimension: 1600, quality: 0.86 },
      compressionDeps,
    );
    finalBlob = compressed.blob;
    finalMime = compressed.mimeType;
    width = compressed.width;
    height = compressed.height;
  } else {
    throw new Error('Invoice must be a PDF or an image file (JPG, PNG, WebP).');
  }

  const ext = extensionForAttachment(finalMime, fileName);
  const safeName =
    fileName?.trim() || `${kind}-${Date.now()}.${ext}`;

  const record: PersonalThingAttachment = {
    id: newId(kind === 'photo' ? 'ptphoto' : 'ptinv'),
    thingId,
    kind,
    fileName: safeName,
    mimeType: finalMime,
    blob: finalBlob,
    sizeBytes: finalBlob.size,
    width,
    height,
    createdAt: now,
    updatedAt: now,
  };

  await db.personalThingAttachments.put(record);
  return record;
}

export async function addPhotoToPersonalThing(
  thingId: string,
  file: Blob,
  fileName?: string,
  compressionDeps?: ImageCompressionDeps,
): Promise<{ thing: PersonalThing; attachment: PersonalThingAttachment }> {
  const existing = await db.personalThings.get(thingId);
  if (!existing) throw new Error('Item not found.');

  const attachment = await savePersonalThingAttachment(
    thingId,
    'photo',
    file,
    fileName,
    compressionDeps,
  );
  const updated: PersonalThing = {
    ...existing,
    photoIds: [...existing.photoIds, attachment.id],
    updatedAt: new Date().toISOString(),
  };
  await db.personalThings.put(updated);
  void syncPersonalThingToPostgres(updated);
  return { thing: updated, attachment };
}

export async function removePhotoFromPersonalThing(
  thingId: string,
  attachmentId: string,
): Promise<PersonalThing> {
  const existing = await db.personalThings.get(thingId);
  if (!existing) throw new Error('Item not found.');
  const updated: PersonalThing = {
    ...existing,
    photoIds: existing.photoIds.filter((id) => id !== attachmentId),
    updatedAt: new Date().toISOString(),
  };
  await db.transaction('rw', [db.personalThings, db.personalThingAttachments], async () => {
    await db.personalThings.put(updated);
    await db.personalThingAttachments.delete(attachmentId);
  });
  void syncPersonalThingToPostgres(updated);
  return updated;
}

export async function setInvoiceForPersonalThing(
  thingId: string,
  file: Blob,
  fileName?: string,
  compressionDeps?: ImageCompressionDeps,
): Promise<{ thing: PersonalThing; attachment: PersonalThingAttachment }> {
  const existing = await db.personalThings.get(thingId);
  if (!existing) throw new Error('Item not found.');

  const attachment = await savePersonalThingAttachment(
    thingId,
    'invoice',
    file,
    fileName,
    compressionDeps,
  );
  const prevInvoiceId = existing.invoiceAttachmentId;
  const updated: PersonalThing = {
    ...existing,
    invoiceAttachmentId: attachment.id,
    updatedAt: new Date().toISOString(),
  };

  await db.transaction('rw', [db.personalThings, db.personalThingAttachments], async () => {
    await db.personalThings.put(updated);
    if (prevInvoiceId && prevInvoiceId !== attachment.id) {
      await db.personalThingAttachments.delete(prevInvoiceId);
    }
  });
  void syncPersonalThingToPostgres(updated);

  return { thing: updated, attachment };
}

export async function removeInvoiceFromPersonalThing(thingId: string): Promise<PersonalThing> {
  const existing = await db.personalThings.get(thingId);
  if (!existing) throw new Error('Item not found.');
  const prevInvoiceId = existing.invoiceAttachmentId;
  const updated: PersonalThing = {
    ...existing,
    invoiceAttachmentId: undefined,
    updatedAt: new Date().toISOString(),
  };
  await db.transaction('rw', [db.personalThings, db.personalThingAttachments], async () => {
    await db.personalThings.put(updated);
    if (prevInvoiceId) await db.personalThingAttachments.delete(prevInvoiceId);
  });
  void syncPersonalThingToPostgres(updated);
  return updated;
}

// ---------------------------------------------------------------------------
// PersonalThing CRUD
// ---------------------------------------------------------------------------

export async function createPersonalThing(
  draft: PersonalThingDraft,
  options?: {
    passphrase?: string;
    photoFiles?: Array<{ blob: Blob; name?: string }>;
    invoiceFile?: { blob: Blob; name?: string };
    compressionDeps?: ImageCompressionDeps;
  },
): Promise<PersonalThing> {
  const parsed = personalThingDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const id = newId('pthing');

  let serialNumber = parsed.serialNumber?.trim() || undefined;
  let serialSensitive = Boolean(parsed.serialSensitive);
  let encryptedSerial: NotesEncryptedEnvelope | undefined;

  if (serialSensitive && serialNumber) {
    if (!options?.passphrase) {
      throw new Error('Passphrase is required to encrypt a sensitive serial number.');
    }
    encryptedSerial = await encryptSerialNumber(serialNumber, options.passphrase);
    serialNumber = undefined; // Never persist plaintext when marked sensitive
  } else if (!serialNumber) {
    serialSensitive = false;
  }

  const photoIds: string[] = [];
  if (options?.photoFiles?.length) {
    for (const pf of options.photoFiles) {
      const att = await savePersonalThingAttachment(
        id,
        'photo',
        pf.blob,
        pf.name,
        options.compressionDeps,
      );
      photoIds.push(att.id);
    }
  }

  let invoiceAttachmentId: string | undefined;
  if (options?.invoiceFile) {
    const inv = await savePersonalThingAttachment(
      id,
      'invoice',
      options.invoiceFile.blob,
      options.invoiceFile.name,
      options.compressionDeps,
    );
    invoiceAttachmentId = inv.id;
  }

  const thing: PersonalThing = {
    id,
    name: parsed.name,
    category: parsed.category,
    brand: parsed.brand || undefined,
    model: parsed.model || undefined,
    serialNumber,
    serialSensitive,
    encryptedSerial,
    purchaseDate: parsed.purchaseDate || undefined,
    purchasePrice: parsed.purchasePrice,
    purchasedFrom: parsed.purchasedFrom || undefined,
    warrantyExpiry: parsed.warrantyExpiry || undefined,
    invoiceAttachmentId,
    currentLocation: parsed.currentLocation,
    condition: parsed.condition,
    status: parsed.status,
    carryItem: parsed.carryItem,
    photoIds,
    maintenanceTasks: [],
    maintenanceLogs: [],
    notes: parsed.notes || undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };

  await db.personalThings.put(thing);
  void syncPersonalThingToPostgres(thing);
  await addPersonalThingCategory(thing.category);
  await trackRecentThing(thing.id, thing.name, `${thing.currentLocation} · ${thing.category}`);
  return thing;
}

export async function updatePersonalThing(
  id: string,
  patch: Partial<PersonalThingDraft> & { archived?: boolean },
  options?: { passphrase?: string },
): Promise<PersonalThing> {
  const existing = await db.personalThings.get(id);
  if (!existing) throw new Error('Personal item not found.');

  let nextSerialNumber = existing.serialNumber;
  let nextSerialSensitive = existing.serialSensitive;
  let nextEncryptedSerial = existing.encryptedSerial;

  const serialTouched =
    patch.serialNumber !== undefined || patch.serialSensitive !== undefined;

  if (serialTouched) {
    const wantSensitive = patch.serialSensitive ?? existing.serialSensitive;
    const suppliedPlain = patch.serialNumber?.trim();

    if (wantSensitive) {
      if (suppliedPlain) {
        if (!options?.passphrase) {
          throw new Error('Passphrase is required to encrypt the serial number.');
        }
        nextEncryptedSerial = await encryptSerialNumber(suppliedPlain, options.passphrase);
        nextSerialNumber = undefined;
        nextSerialSensitive = true;
      } else if (existing.encryptedSerial) {
        // Keep existing encrypted serial untouched when user didn't replace it
        nextSerialNumber = undefined;
        nextSerialSensitive = true;
      } else if (existing.serialNumber) {
        if (!options?.passphrase) {
          throw new Error('Passphrase is required to encrypt the existing serial number.');
        }
        nextEncryptedSerial = await encryptSerialNumber(existing.serialNumber, options.passphrase);
        nextSerialNumber = undefined;
        nextSerialSensitive = true;
      } else {
        nextSerialNumber = undefined;
        nextEncryptedSerial = undefined;
        nextSerialSensitive = false;
      }
    } else {
      // Unmarking sensitive or updating plaintext serial
      nextSerialSensitive = false;
      nextEncryptedSerial = undefined;
      nextSerialNumber = suppliedPlain !== undefined ? (suppliedPlain || undefined) : existing.serialNumber;
    }
  }

  const merged: PersonalThing = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    category: patch.category !== undefined ? patch.category.trim() : existing.category,
    brand: patch.brand !== undefined ? (patch.brand.trim() || undefined) : existing.brand,
    model: patch.model !== undefined ? (patch.model.trim() || undefined) : existing.model,
    serialNumber: nextSerialNumber,
    serialSensitive: nextSerialSensitive,
    encryptedSerial: nextEncryptedSerial,
    purchaseDate:
      patch.purchaseDate !== undefined ? (patch.purchaseDate.trim() || undefined) : existing.purchaseDate,
    purchasePrice: patch.purchasePrice !== undefined ? patch.purchasePrice : existing.purchasePrice,
    purchasedFrom:
      patch.purchasedFrom !== undefined ? (patch.purchasedFrom.trim() || undefined) : existing.purchasedFrom,
    warrantyExpiry:
      patch.warrantyExpiry !== undefined
        ? (patch.warrantyExpiry.trim() || undefined)
        : existing.warrantyExpiry,
    currentLocation:
      patch.currentLocation !== undefined ? patch.currentLocation.trim() : existing.currentLocation,
    condition: patch.condition ?? existing.condition,
    status: patch.status ?? existing.status,
    carryItem: patch.carryItem !== undefined ? patch.carryItem : existing.carryItem,
    notes: patch.notes !== undefined ? (patch.notes.trim() || undefined) : existing.notes,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    archived: patch.archived !== undefined ? patch.archived : existing.archived,
    updatedAt: new Date().toISOString(),
  };

  await db.personalThings.put(merged);
  void syncPersonalThingToPostgres(merged);
  if (patch.category) await addPersonalThingCategory(merged.category);
  return merged;
}

export async function archivePersonalThing(id: string): Promise<PersonalThing> {
  return updatePersonalThing(id, { archived: true });
}

export async function restorePersonalThing(id: string): Promise<PersonalThing> {
  return updatePersonalThing(id, { archived: false });
}

export async function permanentlyDeletePersonalThing(id: string): Promise<void> {
  await db.transaction(
    'rw',
    [db.personalThings, db.personalThingAttachments, db.personalThingLends],
    async () => {
      await db.personalThings.delete(id);
      await db.personalThingAttachments.where('thingId').equals(id).delete();
      await db.personalThingLends.where('thingId').equals(id).delete();
    },
  );
  void deletePersonalThingFromPostgres(id);
}

// ---------------------------------------------------------------------------
// Maintenance Tasks (Recurring per item)
// ---------------------------------------------------------------------------

export async function addMaintenanceTask(
  thingId: string,
  input: { title: string; intervalMonths: number; nextDueDate?: string; notes?: string },
): Promise<PersonalThing> {
  const existing = await db.personalThings.get(thingId);
  if (!existing) throw new Error('Item not found.');

  const nextDue =
    input.nextDueDate?.trim() ||
    addMonthsToDateString(toDateString(), input.intervalMonths);

  const task: MaintenanceTask = maintenanceTaskSchema.parse({
    id: newId('ptmaint'),
    title: input.title,
    intervalMonths: input.intervalMonths,
    nextDueDate: nextDue,
    notes: input.notes?.trim() || undefined,
  });

  const updated: PersonalThing = {
    ...existing,
    maintenanceTasks: [...(existing.maintenanceTasks ?? []), task],
    updatedAt: new Date().toISOString(),
  };
  await db.personalThings.put(updated);
  void syncPersonalThingToPostgres(updated);
  return updated;
}

export async function completeMaintenanceTask(
  thingId: string,
  taskId: string,
  completedDate: string = toDateString(),
  notes?: string,
): Promise<PersonalThing> {
  const existing = await db.personalThings.get(thingId);
  if (!existing) throw new Error('Item not found.');

  const task = existing.maintenanceTasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Maintenance task not found.');

  const nextTasks = existing.maintenanceTasks.map((t) =>
    t.id === taskId
      ? {
          ...t,
          lastDoneDate: completedDate,
          nextDueDate: addMonthsToDateString(completedDate, t.intervalMonths),
        }
      : t,
  );

  const log: MaintenanceLog = {
    id: newId('ptmlog'),
    taskId: task.id,
    title: task.title,
    date: completedDate,
    notes: notes?.trim() || undefined,
  };

  const updated: PersonalThing = {
    ...existing,
    maintenanceTasks: nextTasks,
    maintenanceLogs: [log, ...(existing.maintenanceLogs ?? [])].slice(0, 100),
    updatedAt: new Date().toISOString(),
  };
  await db.personalThings.put(updated);
  void syncPersonalThingToPostgres(updated);
  return updated;
}

export async function removeMaintenanceTask(
  thingId: string,
  taskId: string,
): Promise<PersonalThing> {
  const existing = await db.personalThings.get(thingId);
  if (!existing) throw new Error('Item not found.');
  const updated: PersonalThing = {
    ...existing,
    maintenanceTasks: existing.maintenanceTasks.filter((t) => t.id !== taskId),
    updatedAt: new Date().toISOString(),
  };
  await db.personalThings.put(updated);
  void syncPersonalThingToPostgres(updated);
  return updated;
}

// ---------------------------------------------------------------------------
// Lend & Borrow Records
// ---------------------------------------------------------------------------

export async function createLendRecord(draft: LendRecordDraft): Promise<LendRecord> {
  const parsed = lendRecordDraftSchema.parse(draft);
  const thing = await db.personalThings.get(parsed.thingId);
  if (!thing) throw new Error('Selected item was not found.');

  const now = new Date().toISOString();
  const record: LendRecord = {
    id: newId('ptlend'),
    thingId: parsed.thingId,
    direction: parsed.direction,
    person: parsed.person,
    date: parsed.date,
    expectedReturn: parsed.expectedReturn || undefined,
    returnedOn: null,
    notes: parsed.notes || undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };

  const nextStatus: PersonalThingStatus =
    parsed.direction === 'lent-out' ? 'Lent out' : 'Borrowed';

  const updatedThing: PersonalThing = {
    ...thing,
    status: nextStatus,
    updatedAt: now,
  };

  await db.transaction('rw', [db.personalThingLends, db.personalThings], async () => {
    await db.personalThingLends.put(record);
    await db.personalThings.put(updatedThing);
  });
  void syncLendRecordToPostgres(record, thing.name);
  void syncPersonalThingToPostgres(updatedThing);

  await trackRecentThing(
    thing.id,
    thing.name,
    `${nextStatus} · ${record.person}`,
  );
  return record;
}

export async function markLendReturned(
  lendId: string,
  returnedDate: string = toDateString(),
  restoredStatus: PersonalThingStatus = 'In use',
): Promise<LendRecord> {
  const record = await db.personalThingLends.get(lendId);
  if (!record) throw new Error('Lend record not found.');

  const now = new Date().toISOString();
  const updated: LendRecord = {
    ...record,
    returnedOn: returnedDate,
    updatedAt: now,
  };

  let restoredThing: PersonalThing | undefined;
  await db.transaction('rw', [db.personalThingLends, db.personalThings], async () => {
    await db.personalThingLends.put(updated);
    const thing = await db.personalThings.get(record.thingId);
    if (thing && (thing.status === 'Lent out' || thing.status === 'Borrowed')) {
      restoredThing = {
        ...thing,
        status: restoredStatus,
        updatedAt: now,
      };
      await db.personalThings.put(restoredThing);
    }
  });
  void syncLendRecordToPostgres(updated, restoredThing?.name);
  if (restoredThing) void syncPersonalThingToPostgres(restoredThing);

  return updated;
}

export async function undoMarkLendReturned(lendId: string): Promise<LendRecord> {
  const record = await db.personalThingLends.get(lendId);
  if (!record) throw new Error('Lend record not found.');
  const now = new Date().toISOString();
  const updated: LendRecord = { ...record, returnedOn: null, updatedAt: now };
  const status: PersonalThingStatus = record.direction === 'lent-out' ? 'Lent out' : 'Borrowed';
  let syncedThing: PersonalThing | undefined;
  await db.transaction('rw', [db.personalThingLends, db.personalThings], async () => {
    await db.personalThingLends.put(updated);
    const thing = await db.personalThings.get(record.thingId);
    if (thing) {
      syncedThing = { ...thing, status, updatedAt: now };
      await db.personalThings.put(syncedThing);
    }
  });
  void syncLendRecordToPostgres(updated, syncedThing?.name);
  if (syncedThing) void syncPersonalThingToPostgres(syncedThing);
  return updated;
}

export async function archiveLendRecord(lendId: string): Promise<void> {
  const updatedAt = new Date().toISOString();
  await db.personalThingLends.update(lendId, {
    archived: true,
    updatedAt,
  });
  const updated = await db.personalThingLends.get(lendId);
  if (updated) void syncLendRecordToPostgres(updated);
}

export async function restoreLendRecord(lendId: string): Promise<void> {
  const updatedAt = new Date().toISOString();
  await db.personalThingLends.update(lendId, {
    archived: false,
    updatedAt,
  });
  const updated = await db.personalThingLends.get(lendId);
  if (updated) void syncLendRecordToPostgres(updated);
}

// ---------------------------------------------------------------------------
// Carry Checklists
// ---------------------------------------------------------------------------

export async function createCarryChecklist(draft: CarryChecklistDraft): Promise<CarryChecklist> {
  const parsed = carryChecklistDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const checklist: CarryChecklist = {
    id: newId('ptchk'),
    name: parsed.name,
    items: parsed.items,
    notes: parsed.notes || undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  await db.personalThingChecklists.put(checklist);
  void syncCarryChecklistToPostgres(checklist);
  return checklist;
}

export async function updateCarryChecklist(
  id: string,
  patch: Partial<CarryChecklistDraft> & { archived?: boolean; lastResetAt?: string },
): Promise<CarryChecklist> {
  const existing = await db.personalThingChecklists.get(id);
  if (!existing) throw new Error('Checklist not found.');
  const updated: CarryChecklist = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    items: patch.items !== undefined ? patch.items : existing.items,
    notes: patch.notes !== undefined ? (patch.notes.trim() || undefined) : existing.notes,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    archived: patch.archived !== undefined ? patch.archived : existing.archived,
    lastResetAt: patch.lastResetAt !== undefined ? patch.lastResetAt : existing.lastResetAt,
    updatedAt: new Date().toISOString(),
  };
  await db.personalThingChecklists.put(updated);
  void syncCarryChecklistToPostgres(updated);
  return updated;
}

export async function toggleCarryChecklistItem(
  checklistId: string,
  itemId: string,
): Promise<CarryChecklist> {
  const existing = await db.personalThingChecklists.get(checklistId);
  if (!existing) throw new Error('Checklist not found.');
  const items = existing.items.map((item) =>
    item.id === itemId ? { ...item, checked: !item.checked } : item,
  );
  return updateCarryChecklist(checklistId, { items });
}

export async function resetCarryChecklist(checklistId: string): Promise<CarryChecklist> {
  const existing = await db.personalThingChecklists.get(checklistId);
  if (!existing) throw new Error('Checklist not found.');
  return updateCarryChecklist(checklistId, {
    items: resetChecklistItems(existing.items),
    lastResetAt: new Date().toISOString(),
  });
}

export async function duplicateCarryChecklist(
  checklistId: string,
  newName?: string,
): Promise<CarryChecklist> {
  const existing = await db.personalThingChecklists.get(checklistId);
  if (!existing) throw new Error('Checklist not found.');
  const draft = duplicateChecklistDraft(existing, newName);
  return createCarryChecklist(draft);
}

export async function addStarterCarryChecklists(): Promise<CarryChecklist[]> {
  const created: CarryChecklist[] = [];
  for (const preset of STARTER_CHECKLIST_PRESETS) {
    const chk = await createCarryChecklist({
      name: preset.name,
      notes: preset.notes,
      tags: ['carry', 'checklist'],
      items: preset.items.map((label, idx) => ({
        id: newId(`chki-${idx}`),
        kind: 'text',
        label,
        checked: false,
      })),
    });
    created.push(chk);
  }
  return created;
}

// ---------------------------------------------------------------------------
// Wishlist + One-Tap Send to Shopping
// ---------------------------------------------------------------------------

export async function createPersonalThingWishlistItem(
  draft: PersonalThingWishlistDraft,
): Promise<PersonalThingWishlistItem> {
  const parsed = personalThingWishlistDraftSchema.parse(draft);
  const now = new Date().toISOString();
  const wish: PersonalThingWishlistItem = {
    id: newId('ptwish'),
    name: parsed.name,
    category: parsed.category,
    brand: parsed.brand || undefined,
    targetPrice: parsed.targetPrice,
    notes: parsed.notes || undefined,
    tags: normalizeTags(parsed.tags),
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  await db.personalThingWishlist.put(wish);
  void syncPersonalThingWishlistToPostgres(wish);
  return wish;
}

export async function archivePersonalThingWishlistItem(id: string): Promise<void> {
  const updatedAt = new Date().toISOString();
  await db.personalThingWishlist.update(id, {
    archived: true,
    updatedAt,
  });
  const updated = await db.personalThingWishlist.get(id);
  if (updated) void syncPersonalThingWishlistToPostgres(updated);
}

export async function restorePersonalThingWishlistItem(id: string): Promise<void> {
  const updatedAt = new Date().toISOString();
  await db.personalThingWishlist.update(id, {
    archived: false,
    updatedAt,
  });
  const updated = await db.personalThingWishlist.get(id);
  if (updated) void syncPersonalThingWishlistToPostgres(updated);
}

function mapPersonalThingCategoryToShopping(category: string): string {
  const lower = category.toLowerCase();
  if (lower.includes('gadget')) return 'Electronics';
  if (lower.includes('health') || lower.includes('grooming')) return 'Personal care';
  if (lower.includes('bag') || lower.includes('wallet') || lower.includes('watch')) return 'Clothing';
  if (lower.includes('tool')) return 'Household';
  return 'Other';
}

export async function sendPersonalThingWishToShopping(
  wishId: string,
  options?: { toWishlist?: boolean },
) {
  const wish = await db.personalThingWishlist.get(wishId);
  if (!wish) throw new Error('Wishlist item not found.');

  const result = await addToShopping({
    name: wish.name,
    quantity: 1,
    unit: 'pcs',
    category: mapPersonalThingCategoryToShopping(wish.category),
    estimatedPrice: wish.targetPrice,
    targetPrice: wish.targetPrice,
    brandPreference: wish.brand,
    notes: [wish.category, wish.notes].filter(Boolean).join(' · '),
    source: 'home-wishlist',
    toWishlist: options?.toWishlist ?? false,
    tags: wish.tags,
  });

  const now = new Date().toISOString();
  await db.personalThingWishlist.update(wishId, {
    addedToShoppingAt: now,
    updatedAt: now,
  });
  const updated = await db.personalThingWishlist.get(wishId);
  if (updated) void syncPersonalThingWishlistToPostgres(updated);

  return result;
}

// ---------------------------------------------------------------------------
// Export & Import: Versioned JSON + ZIP (with Photos & PDF Invoices)
// ---------------------------------------------------------------------------

export async function exportPersonalThingsJson(): Promise<string> {
  const [things, lends, checklists, wishlist, categories] = await Promise.all([
    db.personalThings.toArray(),
    db.personalThingLends.toArray(),
    db.personalThingChecklists.toArray(),
    db.personalThingWishlist.toArray(),
    getPersonalThingCategories(),
  ]);

  return serializePersonalThingsBundle({
    things,
    lends,
    checklists,
    wishlist,
    categories,
  });
}

export async function importPersonalThingsJson(rawJson: string): Promise<{
  things: number;
  lends: number;
  checklists: number;
  wishlist: number;
  attachments: number;
}> {
  const parsed = parsePersonalThingsBundle(rawJson);

  await db.transaction(
    'rw',
    [
      db.personalThings,
      db.personalThingLends,
      db.personalThingChecklists,
      db.personalThingWishlist,
    ],
    async () => {
      if (parsed.things.length) await db.personalThings.bulkPut(parsed.things);
      if (parsed.lends.length) await db.personalThingLends.bulkPut(parsed.lends);
      if (parsed.checklists.length) await db.personalThingChecklists.bulkPut(parsed.checklists);
      if (parsed.wishlist.length) await db.personalThingWishlist.bulkPut(parsed.wishlist);
    },
  );

  for (const t of parsed.things) void syncPersonalThingToPostgres(t);
  for (const l of parsed.lends) void syncLendRecordToPostgres(l);
  for (const c of parsed.checklists) void syncCarryChecklistToPostgres(c);
  for (const w of parsed.wishlist) void syncPersonalThingWishlistToPostgres(w);

  if (parsed.categories?.length) {
    const existing = await getPersonalThingCategories();
    await setSetting(CATEGORIES_KEY, Array.from(new Set([...existing, ...parsed.categories])));
  }

  return {
    things: parsed.things.length,
    lends: parsed.lends.length,
    checklists: parsed.checklists.length,
    wishlist: parsed.wishlist.length,
    attachments: 0,
  };
}

export async function exportPersonalThingsZip(): Promise<Blob> {
  const [things, lends, checklists, wishlist, attachments, categories] = await Promise.all([
    db.personalThings.toArray(),
    db.personalThingLends.toArray(),
    db.personalThingChecklists.toArray(),
    db.personalThingWishlist.toArray(),
    db.personalThingAttachments.toArray(),
    getPersonalThingCategories(),
  ]);

  const zip = new JSZip();
  const folder = zip.folder('attachments');
  const attachmentManifest: PersonalThingAttachmentManifestEntry[] = [];

  for (const att of attachments) {
    const ext = extensionForAttachment(att.mimeType, att.fileName);
    const archiveFile = `${att.id}.${ext}`;
    attachmentManifest.push({
      id: att.id,
      thingId: att.thingId,
      kind: att.kind,
      fileName: att.fileName,
      archivePath: `attachments/${archiveFile}`,
      mimeType: att.mimeType,
      width: att.width,
      height: att.height,
    });
    const buffer = await att.blob.arrayBuffer();
    folder?.file(archiveFile, new Uint8Array(buffer));
  }

  const manifestJson = serializePersonalThingsBundle({
    things,
    lends,
    checklists,
    wishlist,
    categories,
    attachmentManifest,
  });

  zip.file('personal-things.json', manifestJson);
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
}

export async function importPersonalThingsZip(
  zipInput: Blob | ArrayBuffer | Uint8Array,
): Promise<{
  things: number;
  lends: number;
  checklists: number;
  wishlist: number;
  attachments: number;
}> {
  const data = zipInput instanceof Blob ? await zipInput.arrayBuffer() : zipInput;
  const zip = await JSZip.loadAsync(data);

  const jsonFile = zip.file('personal-things.json');
  if (!jsonFile) {
    throw new Error('Invalid Personal Things ZIP archive: missing personal-things.json.');
  }

  const rawJson = await jsonFile.async('string');
  const parsed = parsePersonalThingsBundle(rawJson);

  const attachmentsToStore: PersonalThingAttachment[] = [];
  const now = new Date().toISOString();

  if (parsed.attachmentManifest && parsed.attachmentManifest.length > 0) {
    for (const meta of parsed.attachmentManifest) {
      const entry =
        zip.file(meta.archivePath) ??
        zip.file(meta.archivePath.replace(/^attachments\//, ''));
      if (!entry) continue;
      const bytes = await entry.async('uint8array');
      const mimeType = meta.mimeType || mimeTypeForAttachmentPath(meta.archivePath);
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
      attachmentsToStore.push({
        id: meta.id,
        thingId: meta.thingId,
        kind: meta.kind,
        fileName: meta.fileName,
        mimeType,
        blob,
        sizeBytes: blob.size,
        width: meta.width,
        height: meta.height,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  await db.transaction(
    'rw',
    [
      db.personalThings,
      db.personalThingLends,
      db.personalThingChecklists,
      db.personalThingWishlist,
      db.personalThingAttachments,
    ],
    async () => {
      if (parsed.things.length) await db.personalThings.bulkPut(parsed.things);
      if (parsed.lends.length) await db.personalThingLends.bulkPut(parsed.lends);
      if (parsed.checklists.length) await db.personalThingChecklists.bulkPut(parsed.checklists);
      if (parsed.wishlist.length) await db.personalThingWishlist.bulkPut(parsed.wishlist);
      if (attachmentsToStore.length) {
        await db.personalThingAttachments.bulkPut(attachmentsToStore);
      }
    },
  );

  for (const t of parsed.things) void syncPersonalThingToPostgres(t);
  for (const l of parsed.lends) void syncLendRecordToPostgres(l);
  for (const c of parsed.checklists) void syncCarryChecklistToPostgres(c);
  for (const w of parsed.wishlist) void syncPersonalThingWishlistToPostgres(w);

  if (parsed.categories?.length) {
    const existing = await getPersonalThingCategories();
    await setSetting(CATEGORIES_KEY, Array.from(new Set([...existing, ...parsed.categories])));
  }

  return {
    things: parsed.things.length,
    lends: parsed.lends.length,
    checklists: parsed.checklists.length,
    wishlist: parsed.wishlist.length,
    attachments: attachmentsToStore.length,
  };
}

// ---------------------------------------------------------------------------
// CSV Export & Import (Sensitive Serial Numbers Always Redacted)
// ---------------------------------------------------------------------------

function csvCell(val: unknown): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

export async function exportPersonalThingsCsv(): Promise<string> {
  const things = await db.personalThings.toArray();
  const headers = [
    'id',
    'name',
    'category',
    'brand',
    'model',
    'serialNumber',
    'currentLocation',
    'condition',
    'status',
    'carryItem',
    'purchaseDate',
    'purchasePrice',
    'purchasedFrom',
    'warrantyExpiry',
    'notes',
    'tags',
  ];
  const lines = [
    headers.join(','),
    ...things
      .filter((t) => !t.archived)
      .map((t) =>
        [
          t.id,
          t.name,
          t.category,
          t.brand ?? '',
          t.model ?? '',
          t.serialSensitive ? '[encrypted]' : (t.serialNumber ?? ''),
          t.currentLocation,
          t.condition,
          t.status,
          t.carryItem ? 'true' : 'false',
          t.purchaseDate ?? '',
          t.purchasePrice ?? '',
          t.purchasedFrom ?? '',
          t.warrantyExpiry ?? '',
          t.notes ?? '',
          t.tags.join('; '),
        ]
          .map(csvCell)
          .join(','),
      ),
  ];
  return lines.join('\n');
}

export async function importPersonalThingsCsv(rawCsv: string): Promise<{ things: number }> {
  const rows = parseCsvRows(rawCsv);
  if (rows.length < 2) {
    throw new Error('CSV must include a header row and at least one item row.');
  }
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (names: string[]) => headers.findIndex((h) => names.includes(h));

  const nameIdx = idx(['name', 'item', 'title']);
  if (nameIdx < 0) throw new Error('CSV missing required "name" column.');

  const idIdx = idx(['id']);
  const catIdx = idx(['category']);
  const brandIdx = idx(['brand']);
  const modelIdx = idx(['model']);
  const serialIdx = idx(['serialnumber', 'serial_number', 'serial']);
  const locIdx = idx(['currentlocation', 'location', 'current_location']);
  const condIdx = idx(['condition']);
  const statusIdx = idx(['status']);
  const carryIdx = idx(['carryitem', 'carry_item', 'carry']);
  const purchaseDateIdx = idx(['purchasedate', 'purchase_date']);
  const priceIdx = idx(['purchaseprice', 'purchase_price', 'price']);
  const fromIdx = idx(['purchasedfrom', 'purchased_from']);
  const warIdx = idx(['warrantyexpiry', 'warranty_expiry']);
  const notesIdx = idx(['notes']);
  const tagsIdx = idx(['tags']);

  const now = new Date().toISOString();
  const imported: PersonalThing[] = [];

  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    const clean = (i: number) => (i >= 0 ? (cols[i] ?? '').replace(/^'/, '').trim() : '');
    const name = clean(nameIdx);
    if (!name) continue;

    const rawCond = clean(condIdx);
    const condition =
      PERSONAL_THING_CONDITIONS.find((c) => c.toLowerCase() === rawCond.toLowerCase()) ?? 'Good';
    const rawStatus = clean(statusIdx);
    const status =
      PERSONAL_THING_STATUSES.find((s) => s.toLowerCase() === rawStatus.toLowerCase()) ?? 'In use';
    const rawSerial = clean(serialIdx);
    const serialNumber =
      rawSerial && rawSerial.toLowerCase() !== '[encrypted]' ? rawSerial : undefined;
    const priceRaw = Number(clean(priceIdx));

    imported.push({
      id: clean(idIdx) || newId('pthing'),
      name,
      category: clean(catIdx) || 'Other',
      brand: clean(brandIdx) || undefined,
      model: clean(modelIdx) || undefined,
      serialNumber,
      serialSensitive: false,
      currentLocation: clean(locIdx) || 'Home',
      condition,
      status,
      carryItem: ['true', 'yes', '1'].includes(clean(carryIdx).toLowerCase()),
      purchaseDate: clean(purchaseDateIdx) || undefined,
      purchasePrice: Number.isFinite(priceRaw) && priceRaw > 0 ? priceRaw : undefined,
      purchasedFrom: clean(fromIdx) || undefined,
      warrantyExpiry: clean(warIdx) || undefined,
      photoIds: [],
      maintenanceTasks: [],
      maintenanceLogs: [],
      notes: clean(notesIdx) || undefined,
      tags: normalizeTags(clean(tagsIdx).split(/[;|]/)),
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (imported.length > 0) {
    await db.personalThings.bulkPut(imported);
    for (const thing of imported) void syncPersonalThingToPostgres(thing);
  }

  return { things: imported.length };
}
