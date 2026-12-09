import { z } from 'zod';
import {
  COMPUTER_DEVICE_TYPES,
  HOME_INVENTORY_BUNDLE_FORMAT,
  HOME_INVENTORY_SCHEMA_VERSION,
  NETWORK_DEVICE_TYPES,
  POWER_SOURCE_DEVICE_TYPES,
  homeAttachmentManifestEntrySchema,
  storedHomeItemSchema,
  storedHomeMaintenanceTaskSchema,
  storedHomeMoveLogSchema,
  storedHomeRoomSchema,
  storedHomeWishlistSchema,
  type HomeAttachmentManifestEntry,
  type HomeItem,
  type HomeItemStatus,
  type HomeMaintenanceTask,
  type HomeMoveLog,
  type HomeRoom,
  type HomeWishlistItem,
  type StudyDeviceType,
} from './types';

// ---------------------------------------------------------------------------
// Date & Currency Helpers (Local Calendar Day, INR)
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

export function addDaysToDateString(baseDateStr: string, days: number): string {
  const base = parseDateString(baseDateStr) ?? new Date();
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + Math.max(1, Math.round(days)));
  return toDateString(next);
}

export function diffDaysFromReference(
  targetDateStr?: string | null,
  referenceDate: Date = new Date(),
): number | null {
  const target = parseDateString(targetDateStr);
  if (!target) return null;
  const refMid = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const targetMid = new Date(target.getFullYear(), target.getMonth(), target.getDate());
  return Math.round((targetMid.getTime() - refMid.getTime()) / 86_400_000);
}

export function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
}

// ---------------------------------------------------------------------------
// Maintenance Scheduling & Study Room IT Defaults
// ---------------------------------------------------------------------------

export interface MaintenanceDefaultSpec {
  title: string;
  intervalDays: number;
  notes: string;
}

/**
 * Study Room IT maintenance defaults:
 * - Firmware check every 90 days (network gear)
 * - UPS battery check every 6 months (180 days)
 * - Clean dust every 6 months (180 days)
 * - Backup test every month (30 days)
 */
export function getDefaultStudyMaintenanceSpecs(deviceType: StudyDeviceType): MaintenanceDefaultSpec[] {
  const specs: MaintenanceDefaultSpec[] = [];
  if (NETWORK_DEVICE_TYPES.includes(deviceType)) {
    specs.push({
      title: 'Firmware & security update check',
      intervalDays: 90,
      notes: 'Verify vendor security advisories and backup config before upgrading.',
    });
  }
  if (deviceType === 'UPS') {
    specs.push({
      title: 'UPS battery self-test & load check',
      intervalDays: 180,
      notes: 'Run battery runtime test and inspect vents/terminals.',
    });
  }
  if (COMPUTER_DEVICE_TYPES.includes(deviceType)) {
    specs.push({
      title: 'Backup restore verification test',
      intervalDays: 30,
      notes: 'Verify recent backup completed and spot-check file restore.',
    });
  }
  if (
    COMPUTER_DEVICE_TYPES.includes(deviceType) ||
    NETWORK_DEVICE_TYPES.includes(deviceType) ||
    deviceType === 'UPS' ||
    deviceType === 'Monitor' ||
    deviceType === 'Printer'
  ) {
    specs.push({
      title: 'Clean dust & airflow vents',
      intervalDays: 180,
      notes: 'Blow out dust filters, fans, and heat sinks.',
    });
  }
  return specs;
}

export function computeNextDueDate(completedDateStr: string, intervalDays: number): string {
  return addDaysToDateString(completedDateStr, Math.max(1, Math.round(intervalDays)));
}

export type MaintenanceDueState = 'overdue' | 'due-soon' | 'upcoming';

export interface MaintenanceDueEvaluation {
  state: MaintenanceDueState;
  daysUntil: number;
}

export function evaluateMaintenanceDue(
  task: Pick<HomeMaintenanceTask, 'nextDue'>,
  referenceDate: Date = new Date(),
  dueSoonDays = 14,
): MaintenanceDueEvaluation {
  const diff = diffDaysFromReference(task.nextDue, referenceDate) ?? 999;
  if (diff < 0) return { state: 'overdue', daysUntil: diff };
  if (diff <= dueSoonDays) return { state: 'due-soon', daysUntil: diff };
  return { state: 'upcoming', daysUntil: diff };
}

export interface CompletedTaskTransition {
  lastDone: string;
  nextDue: string;
  history: Array<{ date: string; notes?: string }>;
}

export function applyMaintenanceCompletion(
  task: Pick<HomeMaintenanceTask, 'intervalDays' | 'history'>,
  completedDate: string,
  notes?: string,
): CompletedTaskTransition {
  const cleanDate = parseDateString(completedDate) ? completedDate : toDateString();
  const nextDue = computeNextDueDate(cleanDate, task.intervalDays);
  const entry = { date: cleanDate, notes: notes?.trim() || undefined };
  return {
    lastDone: cleanDate,
    nextDue,
    history: [entry, ...(task.history ?? [])].slice(0, 100),
  };
}

// ---------------------------------------------------------------------------
// Warranty Status Logic (60-day window)
// ---------------------------------------------------------------------------

export type HomeWarrantyState = 'none' | 'active' | 'expiring' | 'expired';

export const HOME_WARRANTY_WINDOW_DAYS = 60;

export interface HomeWarrantyEvaluation {
  state: HomeWarrantyState;
  daysRemaining: number | null;
}

export function computeHomeWarrantyStatus(
  warrantyExpiry?: string | null,
  referenceDate: Date = new Date(),
  windowDays: number = HOME_WARRANTY_WINDOW_DAYS,
): HomeWarrantyEvaluation {
  const diff = diffDaysFromReference(warrantyExpiry, referenceDate);
  if (diff === null) return { state: 'none', daysRemaining: null };
  if (diff < 0) return { state: 'expired', daysRemaining: diff };
  if (diff <= windowDays) return { state: 'expiring', daysRemaining: diff };
  return { state: 'active', daysRemaining: diff };
}

export interface HomeWarrantyReportEntry {
  item: HomeItem;
  roomName: string;
  state: HomeWarrantyState;
  daysRemaining: number | null;
  hasInvoice: boolean;
}

export interface HomeWarrantyReport {
  expiringSoon: HomeWarrantyReportEntry[];
  expired: HomeWarrantyReportEntry[];
  active: HomeWarrantyReportEntry[];
  withoutWarranty: HomeWarrantyReportEntry[];
}

export function buildHomeWarrantyReport(
  items: HomeItem[],
  rooms: HomeRoom[],
  referenceDate: Date = new Date(),
): HomeWarrantyReport {
  const roomMap = new Map(rooms.map((r) => [r.id, r.name]));
  const owned = items.filter((i) => !i.archived && i.status !== 'Sold' && i.status !== 'Discarded');

  const expiringSoon: HomeWarrantyReportEntry[] = [];
  const expired: HomeWarrantyReportEntry[] = [];
  const active: HomeWarrantyReportEntry[] = [];
  const withoutWarranty: HomeWarrantyReportEntry[] = [];

  for (const item of owned) {
    const evalRes = computeHomeWarrantyStatus(item.warrantyExpiry, referenceDate);
    const entry: HomeWarrantyReportEntry = {
      item,
      roomName: roomMap.get(item.roomId) ?? 'Unassigned',
      state: evalRes.state,
      daysRemaining: evalRes.daysRemaining,
      hasInvoice: Boolean(item.invoiceAttachmentId),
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

// ---------------------------------------------------------------------------
// Needs Attention Aggregator & Room Summaries
// ---------------------------------------------------------------------------

export interface HomeAttentionEntry {
  id: string;
  kind: 'maintenance-overdue' | 'maintenance-due' | 'warranty-expiring' | 'replace-soon' | 'needs-repair';
  severity: 'high' | 'medium';
  itemId: string;
  itemName: string;
  roomId: string;
  roomName: string;
  title: string;
  detail: string;
  route: string;
}

export function getHomeInventoryAttentionEntries(
  items: HomeItem[],
  tasks: HomeMaintenanceTask[],
  rooms: HomeRoom[],
  referenceDate: Date = new Date(),
): HomeAttentionEntry[] {
  const roomMap = new Map(rooms.map((r) => [r.id, r.name]));
  const activeItems = items.filter((i) => !i.archived && i.status !== 'Sold' && i.status !== 'Discarded');
  const itemMap = new Map(activeItems.map((i) => [i.id, i]));
  const entries: HomeAttentionEntry[] = [];

  // 1. Overdue & due-soon maintenance tasks
  for (const task of tasks) {
    if (task.archived) continue;
    const item = itemMap.get(task.itemId);
    if (!item) continue;
    const due = evaluateMaintenanceDue(task, referenceDate);
    if (due.state === 'overdue' || due.state === 'due-soon') {
      const roomName = roomMap.get(item.roomId) ?? 'Home';
      entries.push({
        id: `hi-maint-${task.id}`,
        kind: due.state === 'overdue' ? 'maintenance-overdue' : 'maintenance-due',
        severity: due.state === 'overdue' ? 'high' : 'medium',
        itemId: item.id,
        itemName: item.name,
        roomId: item.roomId,
        roomName,
        title: `${item.name}: ${task.title}`,
        detail:
          due.daysUntil < 0
            ? `${roomName} · Overdue by ${Math.abs(due.daysUntil)}d`
            : due.daysUntil === 0
              ? `${roomName} · Due today`
              : `${roomName} · Due in ${due.daysUntil}d`,
        route: `/personal/home-inventory?record=${encodeURIComponent(item.id)}`,
      });
    }
  }

  // 2. Warranties expiring within 60 days, plus Replace soon / Needs repair status
  for (const item of activeItems) {
    const roomName = roomMap.get(item.roomId) ?? 'Home';
    const w = computeHomeWarrantyStatus(item.warrantyExpiry, referenceDate);
    if (w.state === 'expiring' && w.daysRemaining !== null) {
      entries.push({
        id: `hi-war-${item.id}`,
        kind: 'warranty-expiring',
        severity: w.daysRemaining <= 14 ? 'high' : 'medium',
        itemId: item.id,
        itemName: item.name,
        roomId: item.roomId,
        roomName,
        title: `${item.name} warranty`,
        detail: `${roomName} · ${w.daysRemaining === 0 ? 'Expires today' : `Expires in ${w.daysRemaining}d`}`,
        route: `/personal/home-inventory?record=${encodeURIComponent(item.id)}`,
      });
    }

    if (item.status === 'Replace soon') {
      entries.push({
        id: `hi-replace-${item.id}`,
        kind: 'replace-soon',
        severity: 'medium',
        itemId: item.id,
        itemName: item.name,
        roomId: item.roomId,
        roomName,
        title: `Replace soon: ${item.name}`,
        detail: `${roomName} · ${item.category}`,
        route: `/personal/home-inventory?record=${encodeURIComponent(item.id)}`,
      });
    } else if (item.status === 'Needs repair') {
      entries.push({
        id: `hi-repair-${item.id}`,
        kind: 'needs-repair',
        severity: 'high',
        itemId: item.id,
        itemName: item.name,
        roomId: item.roomId,
        roomName,
        title: `Needs repair: ${item.name}`,
        detail: `${roomName} · ${item.category}`,
        route: `/personal/home-inventory?record=${encodeURIComponent(item.id)}`,
      });
    }

    // Bedroom mattress replace-by reminder
    if (item.bedroomDetails?.replaceByDate) {
      const diff = diffDaysFromReference(item.bedroomDetails.replaceByDate, referenceDate);
      if (diff !== null && diff <= 60) {
        entries.push({
          id: `hi-mattress-${item.id}`,
          kind: 'replace-soon',
          severity: diff < 0 ? 'high' : 'medium',
          itemId: item.id,
          itemName: item.name,
          roomId: item.roomId,
          roomName,
          title: `${item.name} replace-by`,
          detail:
            diff < 0
              ? `${roomName} · Past replace-by by ${Math.abs(diff)}d`
              : `${roomName} · Replace in ${diff}d`,
          route: `/personal/home-inventory?record=${encodeURIComponent(item.id)}`,
        });
      }
    }
  }

  // Sort high severity first, then alphabetically
  entries.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  return entries;
}

export interface RoomSummaryStat {
  roomId: string;
  itemCount: number;
  totalValueInr: number;
  attentionCount: number;
}

export function computeRoomSummaries(
  rooms: HomeRoom[],
  items: HomeItem[],
  tasks: HomeMaintenanceTask[],
  referenceDate: Date = new Date(),
): Record<string, RoomSummaryStat> {
  const attention = getHomeInventoryAttentionEntries(items, tasks, rooms, referenceDate);
  const attByRoom = new Map<string, number>();
  for (const a of attention) {
    attByRoom.set(a.roomId, (attByRoom.get(a.roomId) ?? 0) + 1);
  }

  const map: Record<string, RoomSummaryStat> = {};
  for (const room of rooms) {
    const roomItems = items.filter(
      (i) => !i.archived && i.roomId === room.id && i.status !== 'Sold' && i.status !== 'Discarded',
    );
    const totalValueInr = roomItems.reduce((sum, i) => {
      const price = typeof i.purchasePrice === 'number' && Number.isFinite(i.purchasePrice) ? i.purchasePrice : 0;
      const qty = Math.max(1, i.quantity || 1);
      return sum + price * qty;
    }, 0);

    map[room.id] = {
      roomId: room.id,
      itemCount: roomItems.length,
      totalValueInr: Math.round(totalValueInr),
      attentionCount: attByRoom.get(room.id) ?? 0,
    };
  }
  return map;
}

// ---------------------------------------------------------------------------
// Move History Helpers
// ---------------------------------------------------------------------------

export function buildMoveLogEntry(params: {
  id: string;
  item: Pick<HomeItem, 'id' | 'name'>;
  fromRoom: Pick<HomeRoom, 'id' | 'name' | 'zones'>;
  fromZoneId?: string;
  toRoom: Pick<HomeRoom, 'id' | 'name' | 'zones'>;
  toZoneId?: string;
  movedAt?: string;
  notes?: string;
}): HomeMoveLog {
  const fromZoneName = params.fromZoneId
    ? params.fromRoom.zones.find((z) => z.id === params.fromZoneId)?.name
    : undefined;
  const toZoneName = params.toZoneId
    ? params.toRoom.zones.find((z) => z.id === params.toZoneId)?.name
    : undefined;
  return {
    id: params.id,
    itemId: params.item.id,
    itemName: params.item.name,
    fromRoomId: params.fromRoom.id,
    fromRoomName: params.fromRoom.name,
    fromZoneName,
    toRoomId: params.toRoom.id,
    toRoomName: params.toRoom.name,
    toZoneName,
    movedAt: params.movedAt ?? new Date().toISOString(),
    notes: params.notes?.trim() || undefined,
  };
}

export function getItemMoveHistory(logs: HomeMoveLog[], itemId: string): HomeMoveLog[] {
  return logs
    .filter((l) => l.itemId === itemId)
    .sort((a, b) => b.movedAt.localeCompare(a.movedAt));
}

// ---------------------------------------------------------------------------
// Study Room: Network Overview Table & Dagre SVG Topology Diagram
// ---------------------------------------------------------------------------

export interface NetworkDeviceRow {
  itemId: string;
  name: string;
  deviceType: StudyDeviceType;
  role: string;
  ip: string;
  mac: string;
  vlanOrSsid: string;
  firmwareVersion: string;
  location: string;
  status: HomeItemStatus;
  managementUrl?: string;
  hasSecureNote: boolean;
  linkedNoteId?: string;
}

export function buildNetworkDeviceTable(
  items: HomeItem[],
  rooms: HomeRoom[],
  roomIdFilter?: string,
): NetworkDeviceRow[] {
  const roomMap = new Map(rooms.map((r) => [r.id, r]));

  const rows: NetworkDeviceRow[] = [];
  for (const item of items) {
    if (item.archived) continue;
    if (roomIdFilter && item.roomId !== roomIdFilter) continue;
    if (!item.itDetails && item.category !== 'Network and IT') continue;

    const room = roomMap.get(item.roomId);
    const zone = room?.zones.find((z) => z.id === item.zoneId);
    const location = [room?.name ?? 'Study Room', zone?.name].filter(Boolean).join(' · ');

    const net = item.itDetails?.network;
    rows.push({
      itemId: item.id,
      name: item.name,
      deviceType: item.itDetails?.deviceType ?? 'Other',
      role: net?.role || item.itDetails?.computer?.hostname || '',
      ip: net?.lanIp ?? '',
      mac: item.itDetails?.macAddress ?? '',
      vlanOrSsid: net?.vlanOrSsid ?? '',
      firmwareVersion: net?.firmwareVersion ?? '',
      location,
      status: item.status,
      managementUrl: net?.managementUrl,
      hasSecureNote: Boolean(net?.encryptedSecureNote),
      linkedNoteId: net?.linkedNoteId,
    });
  }

  // Sort network infrastructure first, then computers, then by IP/name
  const rank = (dt: StudyDeviceType): number => {
    if (dt === 'Modem or ONT') return 1;
    if (dt === 'Router') return 2;
    if (dt === 'Switch') return 3;
    if (dt === 'Access point') return 4;
    if (COMPUTER_DEVICE_TYPES.includes(dt)) return 5;
    if (POWER_SOURCE_DEVICE_TYPES.includes(dt)) return 6;
    return 7;
  };

  rows.sort((a, b) => rank(a.deviceType) - rank(b.deviceType) || a.name.localeCompare(b.name));
  return rows;
}

// Topology layout lives in ./topology.ts so `dagre` is code-split away from the Home launcher.

// ---------------------------------------------------------------------------
// Study Room: UPS & Power Strip Load Calculation
// ---------------------------------------------------------------------------

export interface PowerConnectedDevice {
  item: HomeItem;
  estimatedWatts: number;
}

export interface PowerSourceLoad {
  source: HomeItem;
  deviceType: StudyDeviceType;
  capacityWatts: number;
  connectedDevices: PowerConnectedDevice[];
  totalLoadWatts: number;
  headroomWatts: number;
  loadPercent: number | null;
  status: 'ok' | 'warn' | 'overload' | 'unrated';
}

export interface PowerLoadSummary {
  sources: PowerSourceLoad[];
  unassignedPoweredDevices: PowerConnectedDevice[];
  totalEstimatedWatts: number;
}

export function computePowerLoadSummary(items: HomeItem[]): PowerLoadSummary {
  const active = items.filter((i) => !i.archived && i.status !== 'Sold' && i.status !== 'Discarded');

  const powerSources = active.filter(
    (i) => i.itDetails && POWER_SOURCE_DEVICE_TYPES.includes(i.itDetails.deviceType),
  );
  const sourceIdSet = new Set(powerSources.map((s) => s.id));

  const devicesBySource = new Map<string, PowerConnectedDevice[]>();
  const unassignedPoweredDevices: PowerConnectedDevice[] = [];
  let totalEstimatedWatts = 0;

  for (const item of active) {
    if (!item.itDetails) continue;
    if (POWER_SOURCE_DEVICE_TYPES.includes(item.itDetails.deviceType)) continue;
    const watts =
      typeof item.itDetails.estimatedWatts === 'number' &&
      Number.isFinite(item.itDetails.estimatedWatts) &&
      item.itDetails.estimatedWatts > 0
        ? item.itDetails.estimatedWatts
        : 0;
    const srcId = item.itDetails.powerSourceItemId;

    if (srcId && sourceIdSet.has(srcId)) {
      const list = devicesBySource.get(srcId) ?? [];
      list.push({ item, estimatedWatts: watts });
      devicesBySource.set(srcId, list);
      totalEstimatedWatts += watts;
    } else if (watts > 0) {
      unassignedPoweredDevices.push({ item, estimatedWatts: watts });
      totalEstimatedWatts += watts;
    }
  }

  const sources: PowerSourceLoad[] = powerSources.map((source) => {
    const connected = devicesBySource.get(source.id) ?? [];
    const totalLoadWatts = Math.round(connected.reduce((acc, d) => acc + d.estimatedWatts, 0));
    const capacityWatts =
      typeof source.itDetails?.powerCapacityWatts === 'number' &&
      Number.isFinite(source.itDetails.powerCapacityWatts) &&
      source.itDetails.powerCapacityWatts > 0
        ? Math.round(source.itDetails.powerCapacityWatts)
        : 0;

    let loadPercent: number | null = null;
    let status: PowerSourceLoad['status'] = 'unrated';
    if (capacityWatts > 0) {
      loadPercent = Math.round((totalLoadWatts / capacityWatts) * 100);
      if (loadPercent > 90) status = 'overload';
      else if (loadPercent >= 75) status = 'warn';
      else status = 'ok';
    }

    return {
      source,
      deviceType: source.itDetails!.deviceType,
      capacityWatts,
      connectedDevices: connected.sort((a, b) => b.estimatedWatts - a.estimatedWatts),
      totalLoadWatts,
      headroomWatts: capacityWatts > 0 ? capacityWatts - totalLoadWatts : 0,
      loadPercent,
      status,
    };
  });

  return {
    sources,
    unassignedPoweredDevices: unassignedPoweredDevices.sort(
      (a, b) => b.estimatedWatts - a.estimatedWatts,
    ),
    totalEstimatedWatts: Math.round(totalEstimatedWatts),
  };
}

// ---------------------------------------------------------------------------
// Filter, Insurance Value Summary & Full Inventory CSV Export
// ---------------------------------------------------------------------------

export interface HomeItemFilterOptions {
  query?: string;
  roomId?: string;
  zoneId?: string;
  category?: string;
  status?: HomeItemStatus | 'ALL';
  warrantySoonOnly?: boolean;
  includeArchived?: boolean;
}

export function filterHomeItems(
  items: HomeItem[],
  rooms: HomeRoom[],
  filters: HomeItemFilterOptions,
  referenceDate: Date = new Date(),
): HomeItem[] {
  const q = (filters.query ?? '').trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const roomMap = new Map(rooms.map((r) => [r.id, r]));

  return items.filter((item) => {
    if (!filters.includeArchived && item.archived) return false;
    if (filters.roomId && filters.roomId !== 'ALL' && item.roomId !== filters.roomId) return false;
    if (filters.zoneId && filters.zoneId !== 'ALL' && (item.zoneId ?? '') !== filters.zoneId) return false;
    if (filters.category && filters.category !== 'ALL' && item.category !== filters.category) return false;
    if (filters.status && filters.status !== 'ALL' && item.status !== filters.status) return false;
    if (filters.warrantySoonOnly) {
      const w = computeHomeWarrantyStatus(item.warrantyExpiry, referenceDate);
      if (w.state !== 'expiring') return false;
    }

    if (tokens.length > 0) {
      const room = roomMap.get(item.roomId);
      const zone = room?.zones.find((z) => z.id === item.zoneId);
      const haystack = [
        item.name,
        item.category,
        item.brand ?? '',
        item.model ?? '',
        item.serialNumber ?? '',
        item.status,
        item.condition,
        room?.name ?? '',
        zone?.name ?? '',
        item.itDetails?.deviceType ?? '',
        item.itDetails?.macAddress ?? '',
        item.itDetails?.computer?.hostname ?? '',
        item.itDetails?.network?.lanIp ?? '',
        item.itDetails?.network?.vlanOrSsid ?? '',
        item.notes ?? '',
        item.tags.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      if (!tokens.every((t) => haystack.includes(t))) return false;
    }
    return true;
  });
}

export interface HomeInsuranceValueSummary {
  totalValueInr: number;
  totalItems: number;
  totalUnits: number;
  byRoom: Array<{ roomId: string; roomName: string; count: number; totalValueInr: number }>;
  byCategory: Array<{ category: string; count: number; totalValueInr: number }>;
  missingPhoto: HomeItem[];
  missingInvoice: HomeItem[];
}

export function computeInsuranceValueReport(
  items: HomeItem[],
  rooms: HomeRoom[],
): HomeInsuranceValueSummary {
  const roomMap = new Map(rooms.map((r) => [r.id, r.name]));
  const owned = items.filter((i) => !i.archived && i.status !== 'Sold' && i.status !== 'Discarded');

  let totalValueInr = 0;
  let totalUnits = 0;
  const byRoomMap = new Map<string, { roomId: string; roomName: string; count: number; totalValueInr: number }>();
  const byCatMap = new Map<string, { category: string; count: number; totalValueInr: number }>();
  const missingPhoto: HomeItem[] = [];
  const missingInvoice: HomeItem[] = [];

  for (const item of owned) {
    const qty = Math.max(1, item.quantity || 1);
    const unitPrice =
      typeof item.purchasePrice === 'number' && Number.isFinite(item.purchasePrice) && item.purchasePrice > 0
        ? item.purchasePrice
        : 0;
    const lineTotal = unitPrice * qty;
    totalValueInr += lineTotal;
    totalUnits += qty;

    const rName = roomMap.get(item.roomId) ?? 'Unassigned';
    const rEntry = byRoomMap.get(item.roomId) ?? {
      roomId: item.roomId,
      roomName: rName,
      count: 0,
      totalValueInr: 0,
    };
    rEntry.count += 1;
    rEntry.totalValueInr += lineTotal;
    byRoomMap.set(item.roomId, rEntry);

    const cEntry = byCatMap.get(item.category) ?? {
      category: item.category,
      count: 0,
      totalValueInr: 0,
    };
    cEntry.count += 1;
    cEntry.totalValueInr += lineTotal;
    byCatMap.set(item.category, cEntry);

    if ((item.photoIds?.length ?? 0) === 0) missingPhoto.push(item);
    if (!item.invoiceAttachmentId) missingInvoice.push(item);
  }

  return {
    totalValueInr: Math.round(totalValueInr),
    totalItems: owned.length,
    totalUnits,
    byRoom: Array.from(byRoomMap.values()).sort((a, b) => b.totalValueInr - a.totalValueInr),
    byCategory: Array.from(byCatMap.values()).sort((a, b) => b.totalValueInr - a.totalValueInr),
    missingPhoto,
    missingInvoice,
  };
}

function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  const raw = value === undefined || value === null ? '' : String(value);
  if (/[",\r\n]/.test(raw)) return `"${raw.replace(/"/g, '""')}"`;
  return raw;
}

export function exportHomeInventoryCsv(items: HomeItem[], rooms: HomeRoom[]): string {
  const roomMap = new Map(rooms.map((r) => [r.id, r]));
  const active = items.filter((i) => !i.archived);
  const headers = [
    'Room',
    'Zone',
    'Name',
    'Category',
    'Brand',
    'Model',
    'Serial Number',
    'Quantity',
    'Condition',
    'Status',
    'Purchase Date',
    'Unit Price (INR)',
    'Total Value (INR)',
    'Warranty Expiry',
    'IT Device Type',
    'LAN IP',
    'MAC Address',
    'Estimated Watts',
    'Photos',
    'Invoice',
    'Notes',
  ];

  const rows = active.map((i) => {
    const room = roomMap.get(i.roomId);
    const zone = room?.zones.find((z) => z.id === i.zoneId);
    const qty = Math.max(1, i.quantity || 1);
    const lineTotal = typeof i.purchasePrice === 'number' ? Math.round(i.purchasePrice * qty) : '';
    return [
      room?.name ?? '',
      zone?.name ?? '',
      i.name,
      i.category,
      i.brand ?? '',
      i.model ?? '',
      i.serialNumber ?? '',
      qty,
      i.condition,
      i.status,
      i.purchaseDate ?? '',
      i.purchasePrice ?? '',
      lineTotal,
      i.warrantyExpiry ?? '',
      i.itDetails?.deviceType ?? '',
      i.itDetails?.network?.lanIp ?? '',
      i.itDetails?.macAddress ?? '',
      i.itDetails?.estimatedWatts ?? '',
      i.photoIds.length,
      i.invoiceAttachmentId ? 'Yes' : 'No',
      i.notes ?? '',
    ];
  });

  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

// ---------------------------------------------------------------------------
// Versioned JSON Bundle Serialization & Parsing
// ---------------------------------------------------------------------------

export interface HomeInventoryBundleData {
  format: typeof HOME_INVENTORY_BUNDLE_FORMAT;
  schemaVersion: typeof HOME_INVENTORY_SCHEMA_VERSION;
  exportedAt: string;
  rooms: HomeRoom[];
  items: HomeItem[];
  maintenanceTasks: HomeMaintenanceTask[];
  moveLogs: HomeMoveLog[];
  wishlists: HomeWishlistItem[];
  categories?: string[];
  attachmentManifest?: HomeAttachmentManifestEntry[];
}

const homeInventoryBundleSchema = z.object({
  format: z.literal(HOME_INVENTORY_BUNDLE_FORMAT),
  schemaVersion: z.number().int().min(1),
  exportedAt: z.string(),
  rooms: z.array(storedHomeRoomSchema).default([]),
  items: z.array(storedHomeItemSchema).default([]),
  maintenanceTasks: z.array(storedHomeMaintenanceTaskSchema).default([]),
  moveLogs: z.array(storedHomeMoveLogSchema).default([]),
  wishlists: z.array(storedHomeWishlistSchema).default([]),
  categories: z.array(z.string()).optional(),
  attachmentManifest: z.array(homeAttachmentManifestEntrySchema).optional(),
});

export function serializeHomeInventoryBundle(input: {
  rooms: HomeRoom[];
  items: HomeItem[];
  maintenanceTasks: HomeMaintenanceTask[];
  moveLogs: HomeMoveLog[];
  wishlists: HomeWishlistItem[];
  categories?: string[];
  attachmentManifest?: HomeAttachmentManifestEntry[];
}): string {
  const bundle: HomeInventoryBundleData = {
    format: HOME_INVENTORY_BUNDLE_FORMAT,
    schemaVersion: HOME_INVENTORY_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    rooms: input.rooms,
    items: input.items,
    maintenanceTasks: input.maintenanceTasks,
    moveLogs: input.moveLogs,
    wishlists: input.wishlists,
    categories: input.categories,
    attachmentManifest: input.attachmentManifest,
  };
  return JSON.stringify(bundle, null, 2);
}

export function parseHomeInventoryBundle(rawJson: string): HomeInventoryBundleData {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawJson);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }
  const parsed = homeInventoryBundleSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new Error('Invalid Home Inventory export file or unsupported schema.');
  }
  if (parsed.data.schemaVersion > HOME_INVENTORY_SCHEMA_VERSION) {
    throw new Error(
      `Export schema v${parsed.data.schemaVersion} is newer than supported v${HOME_INVENTORY_SCHEMA_VERSION}.`,
    );
  }
  return {
    ...parsed.data,
    schemaVersion: HOME_INVENTORY_SCHEMA_VERSION,
  };
}
