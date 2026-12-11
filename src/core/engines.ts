/**
 * Shared Platform Engines (built once, reused across Personal & Professional modules):
 *  1. Reminders engine (due items with configurable offset windows)
 *  2. Attachments engine (client-side image compression + Blob storage)
 *  3. Flashcards engine (5-box Leitner spaced repetition used by Language Companion & Certification Prep)
 *  4. Stock Ledger engine (quantity delta + threshold status used by Pantry & Business Inventory)
 *  5. Shopping hand-off (`addToShopping` from Pantry, Meal Planner, Wardrobe, and Home Wishlist)
 *  6. AI Proxy Client (`/api/ai` wrapper with graceful offline heuristic fallback)
 *  7. Versioned Import/Export (`schemaVersion` envelope + dry-run preview + apply)
 *  8. Soft Delete & Undo Toast (`deletedAt` / `archived` lifecycle + `triggerUndoToast`)
 *  9. Global Search (`MiniSearch` index across all 32 target modules)
 */

import { toast } from 'sonner';
import { apiFetch } from '../lib/csrf-client';
import { compressImageToBlob } from '../modules/wardrobe/imageUtils';
import {
  addToShopping,
  type AddToShoppingInput,
  type AddToShoppingResult,
} from './shoppingIntegration';
import {
  BACKUP_SCHEMA_VERSION,
  previewBackupImport,
  applyBackupImport,
  type VersionedBackupPayload,
  type BackupImportPreview,
  type BackupImportStrategy,
} from './backup';
import { createLiveSearchEngine } from './search';

export {
  compressImageToBlob,
  addToShopping,
  BACKUP_SCHEMA_VERSION,
  previewBackupImport,
  applyBackupImport,
  createLiveSearchEngine,
  type AddToShoppingInput,
  type AddToShoppingResult,
  type VersionedBackupPayload,
  type BackupImportPreview,
  type BackupImportStrategy,
};

export function triggerUndoToast(message: string, onUndo: () => Promise<void> | void): void {
  toast(message, {
    action: {
      label: 'Undo',
      onClick: () => {
        void onUndo();
      },
    },
  });
}

// ============================================================================
// 1. REMINDERS ENGINE (due items with configurable offset windows)
// ============================================================================

export interface DueReminderInput {
  id: string;
  title: string;
  moduleId: string;
  route: string;
  dueDate: string; // YYYY-MM-DD
  /** Alert offset thresholds in days before due date (default: [30, 14, 7, 1]) */
  offsets?: number[];
}

export interface DueReminderAlert {
  id: string;
  title: string;
  moduleId: string;
  route: string;
  dueDate: string;
  daysRemaining: number;
  matchedOffset: number | 'overdue';
  severity: 'danger' | 'warning' | 'info';
}

export function computeDueReminder(
  input: DueReminderInput,
  referenceDate: Date = new Date(),
): DueReminderAlert | null {
  if (!input.dueDate) return null;
  const due = new Date(`${input.dueDate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(due.getTime())) return null;
  const ref = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
  );
  const daysRemaining = Math.round((due.getTime() - ref.getTime()) / 86_400_000);
  const offsets = (input.offsets && input.offsets.length > 0 ? input.offsets : [30, 14, 7, 1])
    .slice()
    .sort((a, b) => a - b);

  if (daysRemaining < 0) {
    return {
      id: input.id,
      title: input.title,
      moduleId: input.moduleId,
      route: input.route,
      dueDate: input.dueDate,
      daysRemaining,
      matchedOffset: 'overdue',
      severity: 'danger',
    };
  }

  const maxOffset = offsets[offsets.length - 1] ?? 30;
  if (daysRemaining > maxOffset) return null;

  const matchedOffset = offsets.find((o) => daysRemaining <= o) ?? maxOffset;
  const severity: 'danger' | 'warning' | 'info' =
    daysRemaining <= 3 ? 'danger' : daysRemaining <= 14 ? 'warning' : 'info';

  return {
    id: input.id,
    title: input.title,
    moduleId: input.moduleId,
    route: input.route,
    dueDate: input.dueDate,
    daysRemaining,
    matchedOffset,
    severity,
  };
}

export function collectDueReminders(
  inputs: readonly DueReminderInput[],
  referenceDate: Date = new Date(),
): DueReminderAlert[] {
  const alerts: DueReminderAlert[] = [];
  for (const item of inputs) {
    const alert = computeDueReminder(item, referenceDate);
    if (alert) alerts.push(alert);
  }
  return alerts.sort((a, b) => a.daysRemaining - b.daysRemaining);
}

// ============================================================================
// 3. FLASHCARDS ENGINE (Leitner 5-box spaced repetition)
// ============================================================================

export type LeitnerBox = 1 | 2 | 3 | 4 | 5;

export const LEITNER_INTERVAL_DAYS: Readonly<Record<LeitnerBox, number>> = {
  1: 1,
  2: 3,
  3: 7,
  4: 14,
  5: 30,
};

export interface LeitnerCardState {
  box: LeitnerBox;
  lastReviewedAt?: string;
  nextReviewDate: string; // YYYY-MM-DD
  streak: number;
}

export function advanceLeitnerBox(
  currentBox: LeitnerBox,
  remembered: boolean,
  currentStreak = 0,
  now: Date = new Date(),
): LeitnerCardState {
  const nextBox: LeitnerBox = remembered
    ? (Math.min(5, currentBox + 1) as LeitnerBox)
    : 1;
  const intervalDays = LEITNER_INTERVAL_DAYS[nextBox];
  const nextDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + intervalDays);
  const yyyy = nextDate.getFullYear();
  const mm = String(nextDate.getMonth() + 1).padStart(2, '0');
  const dd = String(nextDate.getDate()).padStart(2, '0');
  return {
    box: nextBox,
    lastReviewedAt: now.toISOString(),
    nextReviewDate: `${yyyy}-${mm}-${dd}`,
    streak: remembered ? currentStreak + 1 : 0,
  };
}

export function isLeitnerCardDue(nextReviewDate: string, referenceDate: Date = new Date()): boolean {
  if (!nextReviewDate) return true;
  const yyyy = referenceDate.getFullYear();
  const mm = String(referenceDate.getMonth() + 1).padStart(2, '0');
  const dd = String(referenceDate.getDate()).padStart(2, '0');
  const todayIso = `${yyyy}-${mm}-${dd}`;
  return nextReviewDate.slice(0, 10) <= todayIso;
}

// ============================================================================
// 4. STOCK LEDGER ENGINE (shared by Kitchen Pantry & Business Inventory)
// ============================================================================

export type StockHealthStatus = 'in_stock' | 'low' | 'out';

export interface StockLedgerItem {
  quantity: number;
  lowThreshold: number;
}

export function computeStockStatus(item: StockLedgerItem): StockHealthStatus {
  if (item.quantity <= 0) return 'out';
  if (item.quantity <= item.lowThreshold) return 'low';
  return 'in_stock';
}

export function applyStockDelta<T extends StockLedgerItem>(
  item: T,
  delta: number,
): T & { status: StockHealthStatus; updatedAt: string } {
  const nextQty = Math.max(0, Number((item.quantity + delta).toFixed(2)));
  const updated = {
    ...item,
    quantity: nextQty,
    updatedAt: new Date().toISOString(),
  };
  return {
    ...updated,
    status: computeStockStatus(updated),
  };
}

// ============================================================================
// 6. AI PROXY CLIENT (`/api/ai`)
// ============================================================================

export interface AiProxyRequest {
  prompt: string;
  systemInstruction?: string;
}

export interface AiProxyResponse {
  text: string;
  fromFallback: boolean;
}

export async function callAiProxy(
  req: AiProxyRequest,
  offlineFallback: () => string,
): Promise<AiProxyResponse> {
  try {
    const res = await apiFetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
    if (!res.ok) {
      return { text: offlineFallback(), fromFallback: true };
    }
    const data = (await res.json()) as { text?: string };
    if (data?.text && data.text.trim()) {
      return { text: data.text.trim(), fromFallback: false };
    }
    return { text: offlineFallback(), fromFallback: true };
  } catch {
    return { text: offlineFallback(), fromFallback: true };
  }
}

// ============================================================================
// 7. VERSIONED MODULE ENVELOPE (per-module or full-platform JSON import/export)
// ============================================================================

export interface VersionedSchemaEnvelope<T> {
  schemaVersion: number;
  moduleId: string;
  exportedAt: string;
  data: T;
}

export function createVersionedEnvelope<T>(
  moduleId: string,
  data: T,
  schemaVersion = BACKUP_SCHEMA_VERSION,
): VersionedSchemaEnvelope<T> {
  return {
    schemaVersion,
    moduleId,
    exportedAt: new Date().toISOString(),
    data,
  };
}

export function parseVersionedEnvelope<T>(
  rawJson: string,
  expectedModuleId?: string,
): VersionedSchemaEnvelope<T> {
  const parsed = JSON.parse(rawJson) as Partial<VersionedSchemaEnvelope<T>>;
  if (typeof parsed !== 'object' || parsed === null || typeof parsed.schemaVersion !== 'number') {
    throw new Error('Invalid versioned backup: missing numeric schemaVersion.');
  }
  if (expectedModuleId && parsed.moduleId !== expectedModuleId) {
    throw new Error(
      `Module mismatch: expected "${expectedModuleId}", received "${String(parsed.moduleId)}".`,
    );
  }
  if (!('data' in parsed)) {
    throw new Error('Invalid versioned backup: missing data payload.');
  }
  return parsed as VersionedSchemaEnvelope<T>;
}

// ============================================================================
// 8. SOFT DELETE LIFECYCLE HELPERS
// ============================================================================

export interface SoftDeletable {
  id: string;
  archived?: boolean;
  deletedAt?: string | null;
  updatedAt?: string;
}

export function softDeleteEntity<T extends SoftDeletable>(entity: T, now = new Date()): T {
  const iso = now.toISOString();
  return {
    ...entity,
    deletedAt: iso,
    updatedAt: iso,
  };
}

export function restoreSoftDeletedEntity<T extends SoftDeletable>(entity: T, now = new Date()): T {
  return {
    ...entity,
    archived: false,
    deletedAt: null,
    updatedAt: now.toISOString(),
  };
}

// ============================================================================
// 9. CROSS-MODULE REMINDER SOURCES CONTRACT & REGISTRY
// ============================================================================

export type ReminderKind =
  | 'due'
  | 'expiry'
  | 'maintenance'
  | 'appointment'
  | 'follow-up';

export type ReminderSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface ReminderRange {
  from: string; // ISO date YYYY-MM-DD or full ISO timestamp
  to: string; // ISO date YYYY-MM-DD or full ISO timestamp
  includeOverdue?: boolean;
  now?: Date;
}

export interface ReminderItem {
  sourceModule: string;
  sourceLabel?: string;
  sourceId?: string;
  recordId: string;
  title: string;
  date: string; // ISO YYYY-MM-DD or ISO timestamp
  kind: ReminderKind;
  severity: ReminderSeverity;
  amountOptional?: number;
  deepLink: string;
  overdue?: boolean;
  daysUntil?: number;
  advanceNoticeDays?: number;
  status?: string;
  sensitive?: boolean;
  locked?: boolean;
  actionTarget?: string;
}

export interface ReminderSource {
  id: string;
  label: string;
  sourceModule: string;
  sensitive?: boolean;
  getItems: (range: ReminderRange) => Promise<ReminderItem[]> | ReminderItem[];
}

const reminderSourceRegistry = new Map<string, ReminderSource>();

/**
 * Register a built-in or module-contributed ReminderSource.
 * New modules can register their own source without modifying the aggregator.
 */
export function registerReminderSource(source: ReminderSource): void {
  reminderSourceRegistry.set(source.id, source);
}

export function unregisterReminderSource(id: string): boolean {
  return reminderSourceRegistry.delete(id);
}

export function getRegisteredReminderSources(): ReminderSource[] {
  return Array.from(reminderSourceRegistry.values());
}

export function clearReminderSources(): void {
  reminderSourceRegistry.clear();
}

