import { z } from 'zod';
import {
  PERSONAL_THINGS_BUNDLE_FORMAT,
  PERSONAL_THINGS_SCHEMA_VERSION,
  attachmentManifestEntrySchema,
  storedCarryChecklistSchema,
  storedLendRecordSchema,
  storedPersonalThingSchema,
  storedPersonalThingWishlistSchema,
  type CarryChecklist,
  type CarryChecklistDraft,
  type CarryChecklistItem,
  type LendRecord,
  type MaintenanceTask,
  type PersonalThing,
  type PersonalThingAttachmentManifestEntry,
  type PersonalThingStatus,
  type PersonalThingWishlistItem,
} from './types';

// ---------------------------------------------------------------------------
// Date Helpers (Local Calendar Day, Location-Neutral YYYY-MM-DD)
// ---------------------------------------------------------------------------

export function toDateString(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDateString(dateStr?: string | null): Date | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

export function diffDaysFromReference(
  targetDateStr?: string | null,
  referenceDate: Date = new Date(),
): number | null {
  const target = parseDateString(targetDateStr);
  if (!target) return null;
  const refMid = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
  );
  const targetMid = new Date(target.getFullYear(), target.getMonth(), target.getDate());
  return Math.round((targetMid.getTime() - refMid.getTime()) / 86_400_000);
}

export function addMonthsToDateString(baseDateStr: string, months: number): string {
  const base = parseDateString(baseDateStr) ?? new Date();
  const year = base.getFullYear();
  const monthIndex = base.getMonth() + Math.max(1, Math.round(months));
  const day = base.getDate();
  const targetYear = year + Math.floor(monthIndex / 12);
  const targetMonth = ((monthIndex % 12) + 12) % 12;
  const maxDay = new Date(targetYear, targetMonth + 1, 0).getDate();
  return toDateString(new Date(targetYear, targetMonth, Math.min(day, maxDay)));
}

export function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
}

// ---------------------------------------------------------------------------
// Warranty Status & RFC 5545 .ics Calendar Export
// ---------------------------------------------------------------------------

export type WarrantyState = 'none' | 'active' | 'expiring' | 'expired';

export interface WarrantyEvaluation {
  state: WarrantyState;
  daysRemaining: number | null;
}

export const WARRANTY_EXPIRING_THRESHOLD_DAYS = 60;

export function computeWarrantyStatus(
  warrantyExpiry?: string | null,
  referenceDate: Date = new Date(),
  expiringWindowDays: number = WARRANTY_EXPIRING_THRESHOLD_DAYS,
): WarrantyEvaluation {
  const diff = diffDaysFromReference(warrantyExpiry, referenceDate);
  if (diff === null) {
    return { state: 'none', daysRemaining: null };
  }
  if (diff < 0) {
    return { state: 'expired', daysRemaining: diff };
  }
  if (diff <= expiringWindowDays) {
    return { state: 'expiring', daysRemaining: diff };
  }
  return { state: 'active', daysRemaining: diff };
}

export interface WarrantyEntry {
  thing: PersonalThing;
  state: WarrantyState;
  daysRemaining: number | null;
  hasInvoice: boolean;
}

export interface WarrantyBuckets {
  expiringSoon: WarrantyEntry[];
  expired: WarrantyEntry[];
  active: WarrantyEntry[];
  withoutWarranty: WarrantyEntry[];
}

export function getWarrantyBuckets(
  things: PersonalThing[],
  referenceDate: Date = new Date(),
): WarrantyBuckets {
  const activeThings = things.filter(
    (t) => !t.archived && t.status !== 'Sold' && t.status !== 'Gifted' && t.status !== 'Discarded',
  );
  const expiringSoon: WarrantyEntry[] = [];
  const expired: WarrantyEntry[] = [];
  const active: WarrantyEntry[] = [];
  const withoutWarranty: WarrantyEntry[] = [];

  for (const thing of activeThings) {
    const evalRes = computeWarrantyStatus(thing.warrantyExpiry, referenceDate);
    const entry: WarrantyEntry = {
      thing,
      state: evalRes.state,
      daysRemaining: evalRes.daysRemaining,
      hasInvoice: Boolean(thing.invoiceAttachmentId),
    };
    if (evalRes.state === 'expiring') expiringSoon.push(entry);
    else if (evalRes.state === 'expired') expired.push(entry);
    else if (evalRes.state === 'active') active.push(entry);
    else withoutWarranty.push(entry);
  }

  expiringSoon.sort((a, b) => (a.daysRemaining ?? 999) - (b.daysRemaining ?? 999));
  expired.sort((a, b) => (b.daysRemaining ?? -999) - (a.daysRemaining ?? -999));
  active.sort((a, b) => (a.daysRemaining ?? 999) - (b.daysRemaining ?? 999));

  return { expiringSoon, expired, active, withoutWarranty };
}

export function escapeIcsText(input: string): string {
  return input
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

function toIcsDateValue(dateStr: string): string {
  return dateStr.replace(/-/g, '');
}

function nextCalendarDayIcs(dateStr: string): string {
  const dt = parseDateString(dateStr);
  if (!dt) return toIcsDateValue(dateStr);
  const next = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + 1);
  return toIcsDateValue(toDateString(next));
}

function toIcsUtcStamp(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const h = String(date.getUTCHours()).padStart(2, '0');
  const min = String(date.getUTCMinutes()).padStart(2, '0');
  const sec = String(date.getUTCSeconds()).padStart(2, '0');
  return `${y}${m}${d}T${h}${min}${sec}Z`;
}

/**
 * Generates an RFC 5545 compliant .ics calendar file for one or more PersonalThing
 * warranty expiry dates, with 30-day and 7-day advance reminders.
 * Sensitive encrypted serial numbers are NEVER included in exported calendar events.
 */
export function generateWarrantyIcs(
  things: PersonalThing[],
  now: Date = new Date(),
): string {
  const valid = things.filter((t) => Boolean(parseDateString(t.warrantyExpiry)));
  const stamp = toIcsUtcStamp(now);
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Personal Record//Personal Things Warranty Tracker//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  for (const thing of valid) {
    const expiry = thing.warrantyExpiry!;
    const dtStart = toIcsDateValue(expiry);
    const dtEnd = nextCalendarDayIcs(expiry);
    const uid = `warranty-${thing.id}@personal.jyotirmoyb.com`;
    const summary = `Warranty expires: ${thing.name}`;

    const descParts: string[] = [`Item: ${thing.name}`, `Category: ${thing.category}`];
    if (thing.brand || thing.model) {
      descParts.push(`Brand/Model: ${[thing.brand, thing.model].filter(Boolean).join(' ')}`);
    }
    if (!thing.serialSensitive && thing.serialNumber) {
      descParts.push(`Serial: ${thing.serialNumber}`);
    }
    if (thing.purchasedFrom) descParts.push(`Purchased from: ${thing.purchasedFrom}`);
    if (thing.purchaseDate) descParts.push(`Purchase date: ${thing.purchaseDate}`);
    if (typeof thing.purchasePrice === 'number') {
      descParts.push(`Price: INR ${thing.purchasePrice}`);
    }
    descParts.push(`Location: ${thing.currentLocation}`);
    descParts.push(`Invoice attached: ${thing.invoiceAttachmentId ? 'Yes' : 'No'}`);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART;VALUE=DATE:${dtStart}`);
    lines.push(`DTEND;VALUE=DATE:${dtEnd}`);
    lines.push(`SUMMARY:${escapeIcsText(summary)}`);
    lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
    lines.push('BEGIN:VALARM');
    lines.push('ACTION:DISPLAY');
    lines.push('TRIGGER:-P30D');
    lines.push(`DESCRIPTION:${escapeIcsText(`30 days until warranty expires for ${thing.name}`)}`);
    lines.push('END:VALARM');
    lines.push('BEGIN:VALARM');
    lines.push('ACTION:DISPLAY');
    lines.push('TRIGGER:-P7D');
    lines.push(`DESCRIPTION:${escapeIcsText(`7 days until warranty expires for ${thing.name}`)}`);
    lines.push('END:VALARM');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------------------
// Lend & Borrow Tracking Logic
// ---------------------------------------------------------------------------

export function isLendActive(record: LendRecord): boolean {
  return !record.archived && !record.returnedOn;
}

export function isLendOverdue(
  record: LendRecord,
  referenceDate: Date = new Date(),
): boolean {
  if (!isLendActive(record) || !record.expectedReturn) return false;
  const diff = diffDaysFromReference(record.expectedReturn, referenceDate);
  return diff !== null && diff < 0;
}

export function getLendOverdueDays(
  record: LendRecord,
  referenceDate: Date = new Date(),
): number {
  if (!isLendActive(record) || !record.expectedReturn) return 0;
  const diff = diffDaysFromReference(record.expectedReturn, referenceDate);
  return diff !== null && diff < 0 ? Math.abs(diff) : 0;
}

export function getActiveLends(records: LendRecord[]): LendRecord[] {
  return records
    .filter(isLendActive)
    .sort((a, b) => (a.expectedReturn || '9999-12-31').localeCompare(b.expectedReturn || '9999-12-31'));
}

export function getOverdueLends(
  records: LendRecord[],
  referenceDate: Date = new Date(),
): LendRecord[] {
  return records
    .filter((r) => isLendOverdue(r, referenceDate))
    .sort((a, b) => (a.expectedReturn || '').localeCompare(b.expectedReturn || ''));
}

// ---------------------------------------------------------------------------
// Maintenance Task Reminders
// ---------------------------------------------------------------------------

export interface MaintenanceAlert {
  thing: PersonalThing;
  task: MaintenanceTask;
  state: 'overdue' | 'due-soon' | 'upcoming';
  daysUntil: number;
}

export function evaluateMaintenanceTask(
  task: MaintenanceTask,
  referenceDate: Date = new Date(),
): { state: 'overdue' | 'due-soon' | 'upcoming'; daysUntil: number } {
  const diff = diffDaysFromReference(task.nextDueDate, referenceDate) ?? 999;
  if (diff < 0) return { state: 'overdue', daysUntil: diff };
  if (diff <= 14) return { state: 'due-soon', daysUntil: diff };
  return { state: 'upcoming', daysUntil: diff };
}

export function getDueMaintenanceAlerts(
  things: PersonalThing[],
  referenceDate: Date = new Date(),
): MaintenanceAlert[] {
  const alerts: MaintenanceAlert[] = [];
  for (const thing of things) {
    if (
      thing.archived ||
      thing.status === 'Lost' ||
      thing.status === 'Sold' ||
      thing.status === 'Gifted' ||
      thing.status === 'Discarded'
    ) {
      continue;
    }
    for (const task of thing.maintenanceTasks ?? []) {
      const res = evaluateMaintenanceTask(task, referenceDate);
      if (res.state === 'overdue' || res.state === 'due-soon') {
        alerts.push({
          thing,
          task,
          state: res.state,
          daysUntil: res.daysUntil,
        });
      }
    }
  }
  alerts.sort((a, b) => a.daysUntil - b.daysUntil);
  return alerts;
}

// ---------------------------------------------------------------------------
// Carry Checklists Logic
// ---------------------------------------------------------------------------

export function resetChecklistItems(items: CarryChecklistItem[]): CarryChecklistItem[] {
  return items.map((item) => ({ ...item, checked: false }));
}

export function duplicateChecklistDraft(
  source: CarryChecklist,
  newName?: string,
): CarryChecklistDraft {
  const stamp = Date.now().toString(36);
  return {
    name: (newName ?? `${source.name} (Copy)`).trim(),
    notes: source.notes,
    tags: [...source.tags],
    items: source.items.map((item, idx) => ({
      ...item,
      id: `chk-${stamp}-${idx}`,
      checked: false,
    })),
  };
}

export function getChecklistProgress(checklist: CarryChecklist): {
  checked: number;
  total: number;
  percent: number;
} {
  const total = checklist.items.length;
  const checked = checklist.items.filter((i) => i.checked).length;
  const percent = total === 0 ? 0 : Math.round((checked / total) * 100);
  return { checked, total, percent };
}

// ---------------------------------------------------------------------------
// "Where is it?" Instant Search & Catalog Filters
// ---------------------------------------------------------------------------

export interface WhereIsItResult {
  thing: PersonalThing;
  location: string;
  activeLend?: LendRecord;
  score: number;
}

export function searchWhereIsIt(
  things: PersonalThing[],
  lends: LendRecord[],
  rawQuery: string,
  limit = 12,
): WhereIsItResult[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];

  const tokens = q.split(/\s+/).filter(Boolean);
  const activeLendByThing = new Map<string, LendRecord>();
  for (const lend of lends) {
    if (isLendActive(lend) && !activeLendByThing.has(lend.thingId)) {
      activeLendByThing.set(lend.thingId, lend);
    }
  }

  const results: WhereIsItResult[] = [];
  for (const thing of things) {
    if (thing.archived) continue;
    const nameL = thing.name.toLowerCase();
    const locL = thing.currentLocation.toLowerCase();
    const brandL = (thing.brand ?? '').toLowerCase();
    const modelL = (thing.model ?? '').toLowerCase();
    const catL = thing.category.toLowerCase();
    const tagsL = thing.tags.join(' ').toLowerCase();
    const notesL = (thing.notes ?? '').toLowerCase();
    const haystack = `${nameL} ${brandL} ${modelL} ${catL} ${locL} ${tagsL} ${notesL}`;

    if (!tokens.every((tok) => haystack.includes(tok))) continue;

    let score = 0;
    if (nameL === q) score += 100;
    else if (nameL.startsWith(q)) score += 70;
    else if (nameL.includes(q)) score += 45;
    if (locL.includes(q)) score += 30;
    if (brandL.includes(q) || modelL.includes(q)) score += 25;
    if (catL.includes(q)) score += 15;
    if (thing.carryItem) score += 5;

    results.push({
      thing,
      location: thing.currentLocation,
      activeLend: activeLendByThing.get(thing.id),
      score,
    });
  }

  results.sort((a, b) => b.score - a.score || a.thing.name.localeCompare(b.thing.name));
  return results.slice(0, limit);
}

export interface ThingFilterOptions {
  query?: string;
  category?: string;
  status?: PersonalThingStatus | 'ALL';
  location?: string;
  carryOnly?: boolean;
  includeArchived?: boolean;
}

export function filterPersonalThings(
  things: PersonalThing[],
  filters: ThingFilterOptions,
): PersonalThing[] {
  const q = (filters.query ?? '').trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

  return things.filter((thing) => {
    if (!filters.includeArchived && thing.archived) return false;
    if (filters.category && filters.category !== 'ALL' && thing.category !== filters.category) {
      return false;
    }
    if (filters.status && filters.status !== 'ALL' && thing.status !== filters.status) {
      return false;
    }
    if (
      filters.location &&
      filters.location !== 'ALL' &&
      thing.currentLocation.toLowerCase() !== filters.location.toLowerCase()
    ) {
      return false;
    }
    if (filters.carryOnly && !thing.carryItem) return false;

    if (tokens.length > 0) {
      const haystack = [
        thing.name,
        thing.category,
        thing.brand ?? '',
        thing.model ?? '',
        thing.currentLocation,
        thing.status,
        thing.condition,
        thing.purchasedFrom ?? '',
        thing.notes ?? '',
        thing.tags.join(' '),
        // Never index encrypted serials; only plaintext non-sensitive serials
        !thing.serialSensitive && thing.serialNumber ? thing.serialNumber : '',
      ]
        .join(' ')
        .toLowerCase();
      if (!tokens.every((t) => haystack.includes(t))) return false;
    }

    return true;
  });
}

// ---------------------------------------------------------------------------
// Value Summary & Insurance-Ready CSV Export
// ---------------------------------------------------------------------------

export interface CategoryValueBreakdown {
  category: string;
  count: number;
  valuedCount: number;
  totalValueInr: number;
}

export interface PersonalThingsValueSummary {
  totalValueInr: number;
  totalItemCount: number;
  valuedItemCount: number;
  byCategory: CategoryValueBreakdown[];
  missingPhoto: PersonalThing[];
  missingInvoice: PersonalThing[];
  missingPhotoOrInvoice: PersonalThing[];
}

export function computeValueSummary(things: PersonalThing[]): PersonalThingsValueSummary {
  const owned = things.filter(
    (t) =>
      !t.archived &&
      t.status !== 'Borrowed' &&
      t.status !== 'Sold' &&
      t.status !== 'Gifted' &&
      t.status !== 'Discarded',
  );

  let totalValueInr = 0;
  let valuedItemCount = 0;
  const catMap = new Map<string, CategoryValueBreakdown>();
  const missingPhoto: PersonalThing[] = [];
  const missingInvoice: PersonalThing[] = [];
  const missingPhotoOrInvoice: PersonalThing[] = [];

  for (const thing of owned) {
    const price =
      typeof thing.purchasePrice === 'number' && Number.isFinite(thing.purchasePrice) && thing.purchasePrice > 0
        ? thing.purchasePrice
        : 0;
    if (price > 0) {
      totalValueInr += price;
      valuedItemCount += 1;
    }

    const existing = catMap.get(thing.category) ?? {
      category: thing.category,
      count: 0,
      valuedCount: 0,
      totalValueInr: 0,
    };
    existing.count += 1;
    if (price > 0) {
      existing.valuedCount += 1;
      existing.totalValueInr += price;
    }
    catMap.set(thing.category, existing);

    const hasPhoto = (thing.photoIds?.length ?? 0) > 0;
    const hasInvoice = Boolean(thing.invoiceAttachmentId);
    if (!hasPhoto) missingPhoto.push(thing);
    if (!hasInvoice) missingInvoice.push(thing);
    if (!hasPhoto || !hasInvoice) missingPhotoOrInvoice.push(thing);
  }

  const byCategory = Array.from(catMap.values()).sort(
    (a, b) => b.totalValueInr - a.totalValueInr || b.count - a.count,
  );

  return {
    totalValueInr: Math.round(totalValueInr),
    totalItemCount: owned.length,
    valuedItemCount,
    byCategory,
    missingPhoto,
    missingInvoice,
    missingPhotoOrInvoice,
  };
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const raw = value === undefined || value === null ? '' : String(value);
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function exportInsuranceCsv(things: PersonalThing[]): string {
  const owned = things.filter((t) => !t.archived && t.status !== 'Borrowed');
  const headers = [
    'Name',
    'Category',
    'Brand',
    'Model',
    'Serial Number',
    'Purchase Date',
    'Purchase Price (INR)',
    'Purchased From',
    'Warranty Expiry',
    'Current Location',
    'Condition',
    'Status',
    'Everyday Carry',
    'Photos Attached',
    'Invoice Attached',
    'Notes',
  ];

  const rows = owned.map((t) => [
    t.name,
    t.category,
    t.brand ?? '',
    t.model ?? '',
    t.serialSensitive ? '[Encrypted]' : (t.serialNumber ?? ''),
    t.purchaseDate ?? '',
    t.purchasePrice ?? '',
    t.purchasedFrom ?? '',
    t.warrantyExpiry ?? '',
    t.currentLocation,
    t.condition,
    t.status,
    t.carryItem ? 'Yes' : 'No',
    t.photoIds.length,
    t.invoiceAttachmentId ? 'Yes' : 'No',
    t.notes ?? '',
  ]);

  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

// ---------------------------------------------------------------------------
// Versioned JSON Bundle Serialization & Parsing
// ---------------------------------------------------------------------------

export interface PersonalThingsBundleData {
  format: typeof PERSONAL_THINGS_BUNDLE_FORMAT;
  schemaVersion: typeof PERSONAL_THINGS_SCHEMA_VERSION;
  exportedAt: string;
  things: PersonalThing[];
  lends: LendRecord[];
  checklists: CarryChecklist[];
  wishlist: PersonalThingWishlistItem[];
  categories?: string[];
  attachmentManifest?: PersonalThingAttachmentManifestEntry[];
}

const personalThingsBundleSchema = z.object({
  format: z.literal(PERSONAL_THINGS_BUNDLE_FORMAT),
  schemaVersion: z.number().int().min(1),
  exportedAt: z.string(),
  things: z.array(storedPersonalThingSchema),
  lends: z.array(storedLendRecordSchema).default([]),
  checklists: z.array(storedCarryChecklistSchema).default([]),
  wishlist: z.array(storedPersonalThingWishlistSchema).default([]),
  categories: z.array(z.string()).optional(),
  attachmentManifest: z.array(attachmentManifestEntrySchema).optional(),
});

export function serializePersonalThingsBundle(input: {
  things: PersonalThing[];
  lends: LendRecord[];
  checklists: CarryChecklist[];
  wishlist: PersonalThingWishlistItem[];
  categories?: string[];
  attachmentManifest?: PersonalThingAttachmentManifestEntry[];
}): string {
  const bundle: PersonalThingsBundleData = {
    format: PERSONAL_THINGS_BUNDLE_FORMAT,
    schemaVersion: PERSONAL_THINGS_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    things: input.things,
    lends: input.lends,
    checklists: input.checklists,
    wishlist: input.wishlist,
    categories: input.categories,
    attachmentManifest: input.attachmentManifest,
  };
  return JSON.stringify(bundle, null, 2);
}

export function parsePersonalThingsBundle(rawJson: string): PersonalThingsBundleData {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawJson);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }
  const parsed = personalThingsBundleSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new Error('Invalid Personal Things export file or unsupported schema.');
  }
  if (parsed.data.schemaVersion > PERSONAL_THINGS_SCHEMA_VERSION) {
    throw new Error(
      `Export schema v${parsed.data.schemaVersion} is newer than supported v${PERSONAL_THINGS_SCHEMA_VERSION}.`,
    );
  }
  return {
    ...parsed.data,
    schemaVersion: PERSONAL_THINGS_SCHEMA_VERSION,
  };
}
