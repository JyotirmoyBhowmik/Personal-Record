import { db } from '../../lib/db';
import { notesEncryptedEnvelopeSchema, type NotesEncryptedEnvelope } from '../notes-vault/types';
import {
  PERSONAL_THING_CONDITIONS,
  PERSONAL_THING_STATUSES,
  type CarryChecklist,
  type CarryChecklistItem,
  type LendDirection,
  type LendRecord,
  type MaintenanceLog,
  type MaintenanceTask,
  type PersonalThing,
  type PersonalThingCondition,
  type PersonalThingStatus,
  type PersonalThingWishlistItem,
} from './types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function canSyncWithServer(): boolean {
  return typeof window !== 'undefined' && typeof fetch === 'function';
}

function asUuidOrNull(val?: string): string | null {
  if (!val) return null;
  return UUID_RE.test(val) ? val : null;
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

export function mapPersonalThingStatusToPg(
  status: PersonalThingStatus,
  condition?: PersonalThingCondition,
): 'active' | 'lent' | 'borrowed' | 'repair' | 'lost' | 'retired' {
  switch (status) {
    case 'Lent out':
      return 'lent';
    case 'Borrowed':
      return 'borrowed';
    case 'Lost':
      return 'lost';
    case 'Sold':
    case 'Gifted':
    case 'Discarded':
      return 'retired';
    default:
      return condition === 'Needs repair' ? 'repair' : 'active';
  }
}

function mapPgStatusToPersonalThing(status: unknown, metaStatus?: unknown): PersonalThingStatus {
  if (
    typeof metaStatus === 'string' &&
    (PERSONAL_THING_STATUSES as readonly string[]).includes(metaStatus)
  ) {
    return metaStatus as PersonalThingStatus;
  }
  switch (status) {
    case 'lent':
      return 'Lent out';
    case 'borrowed':
      return 'Borrowed';
    case 'lost':
      return 'Lost';
    case 'retired':
      return 'Sold';
    default:
      return 'In use';
  }
}

function parseEncryptedEnvelope(raw: unknown): NotesEncryptedEnvelope | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const parsed = notesEncryptedEnvelopeSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Maps a PersonalThing to Postgres payload.
 * Security invariant: when `serialSensitive === true`, plaintext `serialNumber` is NEVER
 * emitted anywhere in the payload — only the AES-256-GCM encrypted envelope fields are sent.
 */
export function mapPersonalThingToPgPayload(thing: PersonalThing): Record<string, unknown> {
  const isSensitive = Boolean(thing.serialSensitive && thing.encryptedSerial);
  const meta: Record<string, unknown> = {
    legacyId: thing.id,
    purchasedFrom: thing.purchasedFrom,
    condition: thing.condition,
    status: thing.status,
    carryItem: thing.carryItem,
    photoIds: thing.photoIds,
    invoiceAttachmentId: thing.invoiceAttachmentId,
    maintenanceTasks: thing.maintenanceTasks,
    maintenanceLogs: thing.maintenanceLogs,
    notes: thing.notes,
    serialSensitive: isSensitive,
  };

  if (isSensitive && thing.encryptedSerial) {
    meta.encryptedSerial = thing.encryptedSerial;
  } else if (!thing.serialSensitive && thing.serialNumber) {
    meta.serialNumber = thing.serialNumber;
  }

  const payload: Record<string, unknown> = {
    name: thing.name,
    category: thing.category,
    brand: thing.brand ?? null,
    model: thing.model ?? null,
    serialEncrypted: isSensitive ? thing.encryptedSerial?.ciphertext ?? null : null,
    serialIv: isSensitive ? thing.encryptedSerial?.iv ?? null : null,
    serialSalt: isSensitive ? thing.encryptedSerial?.salt ?? null : null,
    purchaseDate: toIsoDate(thing.purchaseDate) ?? null,
    purchasePrice: thing.purchasePrice ?? 0,
    currentValue: thing.purchasePrice ?? 0,
    warrantyExpiryDate: toIsoDate(thing.warrantyExpiry) ?? null,
    locationLabel: thing.currentLocation,
    status: mapPersonalThingStatusToPg(thing.status, thing.condition),
    tags: thing.tags,
    archivedAt: thing.archived ? thing.updatedAt : null,
    meta,
  };
  if (UUID_RE.test(thing.id)) payload.id = thing.id;
  return payload;
}

export function mapPgRowToPersonalThing(row: Record<string, unknown>): PersonalThing {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);

  let encryptedSerial = parseEncryptedEnvelope(meta.encryptedSerial);
  if (!encryptedSerial && row.serialEncrypted && row.serialIv && row.serialSalt) {
    encryptedSerial = parseEncryptedEnvelope({
      v: 1,
      alg: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA256',
      iter: 310_000,
      salt: String(row.serialSalt),
      iv: String(row.serialIv),
      ciphertext: String(row.serialEncrypted),
    });
  } else if (!encryptedSerial && row.serial_encrypted && row.serial_iv && row.serial_salt) {
    encryptedSerial = parseEncryptedEnvelope({
      v: 1,
      alg: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA256',
      iter: 310_000,
      salt: String(row.serial_salt),
      iv: String(row.serial_iv),
      ciphertext: String(row.serial_encrypted),
    });
  }

  const serialSensitive = Boolean(meta.serialSensitive || encryptedSerial);
  const priceNum = Number(row.purchasePrice ?? row.purchase_price ?? 0);
  const rawCondition = String(meta.condition ?? 'Good');
  const condition: PersonalThingCondition = (PERSONAL_THING_CONDITIONS as readonly string[]).includes(
    rawCondition,
  )
    ? (rawCondition as PersonalThingCondition)
    : 'Good';

  const maintenanceTasks: MaintenanceTask[] = Array.isArray(meta.maintenanceTasks)
    ? (meta.maintenanceTasks as MaintenanceTask[])
    : [];
  const maintenanceLogs: MaintenanceLog[] = Array.isArray(meta.maintenanceLogs)
    ? (meta.maintenanceLogs as MaintenanceLog[])
    : [];

  return {
    id,
    name: String(row.name ?? 'Personal Item'),
    category: String(row.category ?? 'Other'),
    brand: typeof row.brand === 'string' && row.brand ? row.brand : undefined,
    model: typeof row.model === 'string' && row.model ? row.model : undefined,
    serialNumber:
      !serialSensitive && typeof meta.serialNumber === 'string' && meta.serialNumber
        ? meta.serialNumber
        : undefined,
    serialSensitive,
    encryptedSerial,
    purchaseDate: toIsoDate(row.purchaseDate ?? row.purchase_date),
    purchasePrice: Number.isFinite(priceNum) && priceNum > 0 ? priceNum : undefined,
    purchasedFrom:
      typeof meta.purchasedFrom === 'string' && meta.purchasedFrom ? meta.purchasedFrom : undefined,
    warrantyExpiry: toIsoDate(row.warrantyExpiryDate ?? row.warranty_expiry_date),
    invoiceAttachmentId:
      typeof meta.invoiceAttachmentId === 'string' && meta.invoiceAttachmentId
        ? meta.invoiceAttachmentId
        : undefined,
    currentLocation:
      typeof (row.locationLabel ?? row.location_label) === 'string' &&
      String(row.locationLabel ?? row.location_label)
        ? String(row.locationLabel ?? row.location_label)
        : 'Home',
    condition,
    status: mapPgStatusToPersonalThing(row.status, meta.status),
    carryItem: Boolean(meta.carryItem),
    photoIds: Array.isArray(meta.photoIds) ? meta.photoIds.map(String) : [],
    maintenanceTasks,
    maintenanceLogs,
    notes: typeof meta.notes === 'string' && meta.notes ? meta.notes : undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export function mapLendRecordToPgPayload(
  record: LendRecord,
  thingName?: string,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    thingId: asUuidOrNull(record.thingId),
    direction: record.direction,
    person: record.person,
    lendDate: toIsoDate(record.date) ?? new Date().toISOString().slice(0, 10),
    expectedReturnDate: toIsoDate(record.expectedReturn) ?? null,
    returnedOn: toIsoDate(record.returnedOn) ?? null,
    notes: record.notes ?? null,
    tags: record.tags,
    archivedAt: record.archived ? record.updatedAt : null,
    meta: {
      legacyId: record.id,
      legacyThingId: record.thingId,
      ...(thingName ? { thingName } : {}),
    },
  };
  if (UUID_RE.test(record.id)) payload.id = record.id;
  return payload;
}

export function mapPgRowToLendRecord(row: Record<string, unknown>): LendRecord {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const thingId =
    typeof meta.legacyThingId === 'string' && meta.legacyThingId
      ? meta.legacyThingId
      : String(row.thingId ?? row.thing_id ?? '');
  const direction: LendDirection = row.direction === 'borrowed' ? 'borrowed' : 'lent-out';

  return {
    id,
    thingId,
    direction,
    person: String(row.person ?? ''),
    date: toIsoDate(row.lendDate ?? row.lend_date) ?? new Date().toISOString().slice(0, 10),
    expectedReturn: toIsoDate(row.expectedReturnDate ?? row.expected_return_date),
    returnedOn: toIsoDate(row.returnedOn ?? row.returned_on) ?? null,
    notes: typeof row.notes === 'string' && row.notes ? row.notes : undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export function mapCarryChecklistToPgPayload(checklist: CarryChecklist): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: checklist.name,
    items: checklist.items,
    lastResetAt: checklist.lastResetAt ?? null,
    notes: checklist.notes ?? null,
    tags: checklist.tags,
    archivedAt: checklist.archived ? checklist.updatedAt : null,
    meta: {
      legacyId: checklist.id,
    },
  };
  if (UUID_RE.test(checklist.id)) payload.id = checklist.id;
  return payload;
}

export function mapPgRowToCarryChecklist(row: Record<string, unknown>): CarryChecklist {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const rawItems = Array.isArray(row.items) ? row.items : [];
  const items: CarryChecklistItem[] = rawItems
    .map((entry): CarryChecklistItem | null => {
      if (!entry || typeof entry !== 'object') return null;
      const e = entry as Record<string, unknown>;
      const label = String(e.label ?? '').trim();
      if (!label) return null;
      return {
        id: String(e.id ?? crypto.randomUUID()),
        kind: e.kind === 'thing' ? 'thing' : 'text',
        ...(typeof e.thingId === 'string' ? { thingId: e.thingId } : {}),
        label,
        checked: Boolean(e.checked),
      };
    })
    .filter((x): x is CarryChecklistItem => x !== null);

  return {
    id,
    name: String(row.name ?? 'Carry Checklist'),
    items,
    lastResetAt:
      row.lastResetAt || row.last_reset_at
        ? toIsoTimestamp(row.lastResetAt ?? row.last_reset_at)
        : undefined,
    notes: typeof row.notes === 'string' && row.notes ? row.notes : undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

export function mapPersonalThingWishlistToPgPayload(
  wish: PersonalThingWishlistItem,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: wish.name,
    category: wish.category,
    brand: wish.brand ?? null,
    targetPrice: wish.targetPrice ?? null,
    notes: wish.notes ?? null,
    addedToShoppingAt: wish.addedToShoppingAt ?? null,
    tags: wish.tags,
    archivedAt: wish.archived ? wish.updatedAt : null,
    meta: {
      legacyId: wish.id,
    },
  };
  if (UUID_RE.test(wish.id)) payload.id = wish.id;
  return payload;
}

export function mapPgRowToPersonalThingWishlist(
  row: Record<string, unknown>,
): PersonalThingWishlistItem {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const priceRaw = row.targetPrice ?? row.target_price;
  const priceNum = priceRaw !== null && priceRaw !== undefined ? Number(priceRaw) : NaN;

  return {
    id,
    name: String(row.name ?? 'Wishlist Item'),
    category: String(row.category ?? 'Gadgets'),
    brand: typeof row.brand === 'string' && row.brand ? row.brand : undefined,
    targetPrice: Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : undefined,
    notes: typeof row.notes === 'string' && row.notes ? row.notes : undefined,
    addedToShoppingAt:
      row.addedToShoppingAt || row.added_to_shopping_at
        ? toIsoTimestamp(row.addedToShoppingAt ?? row.added_to_shopping_at)
        : undefined,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
    createdAt: toIsoTimestamp(row.createdAt ?? row.created_at),
    updatedAt: toIsoTimestamp(row.updatedAt ?? row.updated_at),
  };
}

async function upsertPgRecord(slug: string, payload: Record<string, unknown>): Promise<void> {
  if (!canSyncWithServer()) return;
  try {
    const id = payload.id ? encodeURIComponent(String(payload.id)) : '';
    if (id) {
      const patchRes = await fetch(`/api/${slug}/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      if (patchRes.ok) return;
      if (patchRes.status !== 404) return;
    }
    await fetch(`/api/${slug}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
  } catch {
    // Offline-safe non-blocking sync
  }
}

async function deletePgRecord(slug: string, id: string): Promise<void> {
  if (!canSyncWithServer() || !UUID_RE.test(id)) return;
  try {
    await fetch(`/api/${slug}/${encodeURIComponent(id)}?hard=true`, {
      method: 'DELETE',
      credentials: 'include',
    });
  } catch {
    // Offline-safe
  }
}

export async function syncPersonalThingToPostgres(thing: PersonalThing): Promise<void> {
  await upsertPgRecord('personal-things', mapPersonalThingToPgPayload(thing));
}

export async function deletePersonalThingFromPostgres(id: string): Promise<void> {
  await deletePgRecord('personal-things', id);
}

export async function syncLendRecordToPostgres(
  record: LendRecord,
  thingName?: string,
): Promise<void> {
  await upsertPgRecord('personal-thing-lends', mapLendRecordToPgPayload(record, thingName));
}

export async function syncCarryChecklistToPostgres(checklist: CarryChecklist): Promise<void> {
  await upsertPgRecord('personal-thing-checklists', mapCarryChecklistToPgPayload(checklist));
}

export async function syncPersonalThingWishlistToPostgres(
  wish: PersonalThingWishlistItem,
): Promise<void> {
  await upsertPgRecord('personal-thing-wishlist', mapPersonalThingWishlistToPgPayload(wish));
}

async function fetchPgCollection(slug: string): Promise<Record<string, unknown>[] | null> {
  if (!canSyncWithServer()) return null;
  try {
    const res = await fetch(`/api/${slug}?limit=500&includeArchived=true`, {
      credentials: 'include',
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { items?: Record<string, unknown>[] };
    return Array.isArray(json.items) ? json.items : [];
  } catch {
    return null;
  }
}

export async function hydratePersonalThingsFromPostgres(): Promise<void> {
  if (!canSyncWithServer()) return;
  const [pgThings, pgLends, pgChecklists, pgWishlist] = await Promise.all([
    fetchPgCollection('personal-things'),
    fetchPgCollection('personal-thing-lends'),
    fetchPgCollection('personal-thing-checklists'),
    fetchPgCollection('personal-thing-wishlist'),
  ]);

  if (pgThings && pgThings.length > 0) {
    await db.personalThings.bulkPut(pgThings.map(mapPgRowToPersonalThing));
  }
  if (pgLends && pgLends.length > 0) {
    await db.personalThingLends.bulkPut(pgLends.map(mapPgRowToLendRecord));
  }
  if (pgChecklists && pgChecklists.length > 0) {
    await db.personalThingChecklists.bulkPut(pgChecklists.map(mapPgRowToCarryChecklist));
  }
  if (pgWishlist && pgWishlist.length > 0) {
    await db.personalThingWishlist.bulkPut(pgWishlist.map(mapPgRowToPersonalThingWishlist));
  }
}
