export type MaintenancePriority = 'low' | 'medium' | 'high' | 'critical';
export type MaintenanceStatus = 'scheduled' | 'due' | 'overdue' | 'completed' | 'paused';

export interface MaintenanceServiceHistoryEntry {
  id: string;
  date: string;
  costInr: number;
  vendorName?: string;
  partsReplaced?: string;
  notes?: string;
}

export interface HomeMaintenanceRecord {
  id: string;
  roomId?: string | null;
  itemId?: string | null;
  title: string;
  category: string;
  vendorName?: string | null;
  vendorPhone?: string | null;
  frequencyDays: number;
  lastCompletedDate?: string | null;
  nextDueDate: string;
  warrantyExpiryDate?: string | null;
  estimatedCost: number;
  priority: MaintenancePriority;
  status: MaintenanceStatus;
  notes?: string | null;
  serviceHistory: MaintenanceServiceHistoryEntry[];
  meta?: {
    roomName?: string;
    itemName?: string;
    amcPlanNumber?: string;
    legacyId?: string;
  };
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface MaintenanceTaskEvaluation {
  effectiveStatus: MaintenanceStatus;
  daysUntilDue: number | null;
  warrantyDaysLeft: number | null;
  warrantyState: 'expired' | 'expiring' | 'active' | 'none';
}

export interface MaintenanceVendorSummary {
  vendorName: string;
  vendorPhone: string;
  categories: string[];
  taskCount: number;
  serviceCount: number;
  totalSpentInr: number;
}

export interface MaintenanceDashboardStats {
  totalTasks: number;
  overdueCount: number;
  dueSoonCount: number;
  expiringWarrantyCount: number;
  totalSpentYtdInr: number;
  totalSpentAllTimeInr: number;
  upcomingQuarterEstimateInr: number;
  vendors: MaintenanceVendorSummary[];
}

export const STARTER_HOME_MAINTENANCE_TASKS: Array<
  Omit<HomeMaintenanceRecord, 'id' | 'createdAt' | 'updatedAt'>
> = [
  {
    title: 'Kent RO + UV Water Purifier Filter & Membrane AMC',
    category: 'Kitchen',
    vendorName: 'Kent Authorized AMC',
    vendorPhone: '+91 98110 22334',
    frequencyDays: 180,
    lastCompletedDate: '2026-06-15',
    nextDueDate: '2026-12-12',
    warrantyExpiryDate: '2027-06-30',
    estimatedCost: 2400,
    priority: 'high',
    status: 'scheduled',
    notes: 'Replace sediment, activated carbon, and post-carbon cartridges; verify TDS < 80 ppm.',
    serviceHistory: [
      {
        id: 'sh-ro-1',
        date: '2026-06-15',
        costInr: 2250,
        vendorName: 'Kent Authorized AMC',
        partsReplaced: 'Sediment + Carbon filter kit',
        notes: 'Output TDS measured at 52 ppm',
      },
    ],
    tags: ['water', 'amc'],
  },
  {
    title: 'Daikin 1.5T Inverter Split AC Coil Wash & Gas Check',
    category: 'HVAC',
    vendorName: 'Urban Company / Daikin Care',
    vendorPhone: '+91 98201 44556',
    frequencyDays: 180,
    lastCompletedDate: '2026-04-10',
    nextDueDate: '2026-10-07',
    warrantyExpiryDate: '2028-04-01',
    estimatedCost: 950,
    priority: 'medium',
    status: 'scheduled',
    notes: 'Jet pump indoor + outdoor condenser wash before peak summer.',
    serviceHistory: [
      {
        id: 'sh-ac-1',
        date: '2026-04-10',
        costInr: 899,
        vendorName: 'Urban Company',
        partsReplaced: 'Drain pipe flush',
        notes: 'Cooling delta verified at 11°C',
      },
    ],
    tags: ['ac', 'seasonal'],
  },
  {
    title: 'Luminous Home Inverter Distilled Water Top-Up',
    category: 'Electrical',
    vendorName: 'Local Battery Care',
    vendorPhone: '+91 98300 77889',
    frequencyDays: 90,
    lastCompletedDate: '2026-09-20',
    nextDueDate: '2026-12-19',
    warrantyExpiryDate: '2027-11-15',
    estimatedCost: 350,
    priority: 'high',
    status: 'scheduled',
    notes: 'Check gravity floats on all 6 tubular cells and clean terminal petroleum jelly.',
    serviceHistory: [],
    tags: ['power', 'battery'],
  },
  {
    title: 'Kitchen Chimney Deep Degreasing & Baffle Wash',
    category: 'Kitchen',
    vendorName: 'Faber Service Center',
    vendorPhone: '+91 98450 33112',
    frequencyDays: 120,
    lastCompletedDate: '2026-08-25',
    nextDueDate: '2026-12-23',
    warrantyExpiryDate: '2027-01-20',
    estimatedCost: 1100,
    priority: 'low',
    status: 'scheduled',
    notes: 'Clean oil collector tray, blower wheel, and aluminum duct clamp.',
    serviceHistory: [],
    tags: ['kitchen'],
  },
];

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computeNextServiceDueDate(completedDateIso: string, frequencyDays: number): string {
  const safeFreq = Math.max(1, Math.round(Number(frequencyDays) || 90));
  const base =
    completedDateIso && /^\d{4}-\d{2}-\d{2}/.test(completedDateIso)
      ? new Date(`${completedDateIso.slice(0, 10)}T00:00:00`)
      : new Date();
  if (Number.isNaN(base.getTime())) {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + safeFreq);
    return toIsoDate(fallback);
  }
  base.setDate(base.getDate() + safeFreq);
  return toIsoDate(base);
}

export function daysBetweenIso(nowMs: number, targetDate?: string | null): number | null {
  if (!targetDate) return null;
  const targetMs = new Date(`${targetDate.slice(0, 10)}T00:00:00`).getTime();
  if (!Number.isFinite(targetMs)) return null;
  const todayMidnight = new Date(nowMs);
  todayMidnight.setHours(0, 0, 0, 0);
  return Math.round((targetMs - todayMidnight.getTime()) / (24 * 3600 * 1000));
}

export function evaluateMaintenanceTaskState(
  task: Pick<HomeMaintenanceRecord, 'nextDueDate' | 'warrantyExpiryDate' | 'status'>,
  nowMs: number = Date.now(),
): MaintenanceTaskEvaluation {
  const daysUntilDue = daysBetweenIso(nowMs, task.nextDueDate);
  const warrantyDaysLeft = daysBetweenIso(nowMs, task.warrantyExpiryDate);

  let effectiveStatus: MaintenanceStatus = task.status;
  if (task.status !== 'paused' && task.status !== 'completed' && daysUntilDue !== null) {
    if (daysUntilDue < 0) effectiveStatus = 'overdue';
    else if (daysUntilDue <= 14) effectiveStatus = 'due';
    else effectiveStatus = 'scheduled';
  }

  let warrantyState: 'expired' | 'expiring' | 'active' | 'none' = 'none';
  if (warrantyDaysLeft !== null) {
    if (warrantyDaysLeft < 0) warrantyState = 'expired';
    else if (warrantyDaysLeft <= 60) warrantyState = 'expiring';
    else warrantyState = 'active';
  }

  return {
    effectiveStatus,
    daysUntilDue,
    warrantyDaysLeft,
    warrantyState,
  };
}

export function recordServiceCompletion(
  task: HomeMaintenanceRecord,
  input: {
    date: string;
    costInr: number;
    vendorName?: string;
    partsReplaced?: string;
    notes?: string;
  },
): {
  lastCompletedDate: string;
  nextDueDate: string;
  status: MaintenanceStatus;
  estimatedCost: number;
  serviceHistory: MaintenanceServiceHistoryEntry[];
} {
  const completedDate = input.date && /^\d{4}-\d{2}-\d{2}/.test(input.date)
    ? input.date.slice(0, 10)
    : toIsoDate(new Date());
  const nextDueDate = computeNextServiceDueDate(completedDate, task.frequencyDays);
  const cost = Math.max(0, Number(input.costInr) || 0);

  const entry: MaintenanceServiceHistoryEntry = {
    id: `svc-${Date.now().toString(36)}`,
    date: completedDate,
    costInr: cost,
    vendorName: (input.vendorName || task.vendorName || '').trim() || undefined,
    partsReplaced: (input.partsReplaced || '').trim() || undefined,
    notes: (input.notes || '').trim() || undefined,
  };

  const prevHistory = Array.isArray(task.serviceHistory) ? task.serviceHistory : [];
  return {
    lastCompletedDate: completedDate,
    nextDueDate,
    status: 'scheduled',
    estimatedCost: cost > 0 ? cost : Number(task.estimatedCost) || 0,
    serviceHistory: [entry, ...prevHistory].slice(0, 50),
  };
}

export function computeMaintenanceCostStats(
  tasks: HomeMaintenanceRecord[],
  nowMs: number = Date.now(),
): MaintenanceDashboardStats {
  const currentYear = String(new Date(nowMs).getFullYear());
  let overdueCount = 0;
  let dueSoonCount = 0;
  let expiringWarrantyCount = 0;
  let totalSpentYtdInr = 0;
  let totalSpentAllTimeInr = 0;
  let upcomingQuarterEstimateInr = 0;

  const vendorMap = new Map<
    string,
    {
      vendorName: string;
      vendorPhone: string;
      categories: Set<string>;
      taskCount: number;
      serviceCount: number;
      totalSpentInr: number;
    }
  >();

  for (const task of tasks) {
    const evalState = evaluateMaintenanceTaskState(task, nowMs);
    if (evalState.effectiveStatus === 'overdue') overdueCount++;
    else if (evalState.effectiveStatus === 'due') dueSoonCount++;

    if (evalState.warrantyState === 'expired' || evalState.warrantyState === 'expiring') {
      expiringWarrantyCount++;
    }

    if (
      task.status !== 'paused' &&
      task.status !== 'completed' &&
      evalState.daysUntilDue !== null &&
      evalState.daysUntilDue <= 90
    ) {
      upcomingQuarterEstimateInr += Math.max(0, Number(task.estimatedCost) || 0);
    }

    const vName = (task.vendorName || '').trim();
    if (vName) {
      const key = vName.toLowerCase();
      const existing = vendorMap.get(key) || {
        vendorName: vName,
        vendorPhone: (task.vendorPhone || '').trim(),
        categories: new Set<string>(),
        taskCount: 0,
        serviceCount: 0,
        totalSpentInr: 0,
      };
      if (!existing.vendorPhone && task.vendorPhone) existing.vendorPhone = task.vendorPhone.trim();
      if (task.category) existing.categories.add(task.category);
      existing.taskCount += 1;
      vendorMap.set(key, existing);
    }

    const history = Array.isArray(task.serviceHistory) ? task.serviceHistory : [];
    for (const h of history) {
      const amt = Math.max(0, Number(h.costInr) || 0);
      totalSpentAllTimeInr += amt;
      if ((h.date || '').startsWith(currentYear)) {
        totalSpentYtdInr += amt;
      }
      const hvName = (h.vendorName || vName).trim();
      if (hvName) {
        const key = hvName.toLowerCase();
        const existing = vendorMap.get(key) || {
          vendorName: hvName,
          vendorPhone: (task.vendorPhone || '').trim(),
          categories: new Set<string>(),
          taskCount: 0,
          serviceCount: 0,
          totalSpentInr: 0,
        };
        existing.serviceCount += 1;
        existing.totalSpentInr += amt;
        vendorMap.set(key, existing);
      }
    }
  }

  const vendors: MaintenanceVendorSummary[] = Array.from(vendorMap.values())
    .map((v) => ({
      vendorName: v.vendorName,
      vendorPhone: v.vendorPhone,
      categories: Array.from(v.categories),
      taskCount: v.taskCount,
      serviceCount: v.serviceCount,
      totalSpentInr: Math.round(v.totalSpentInr),
    }))
    .sort((a, b) => b.totalSpentInr - a.totalSpentInr || b.taskCount - a.taskCount);

  return {
    totalTasks: tasks.length,
    overdueCount,
    dueSoonCount,
    expiringWarrantyCount,
    totalSpentYtdInr: Math.round(totalSpentYtdInr),
    totalSpentAllTimeInr: Math.round(totalSpentAllTimeInr),
    upcomingQuarterEstimateInr: Math.round(upcomingQuarterEstimateInr),
    vendors,
  };
}

export function buildHomeMaintenanceCsvRows(
  tasks: HomeMaintenanceRecord[],
  roomNameMap: Map<string, string> = new Map(),
): Array<Record<string, unknown>> {
  return tasks.map((t) => ({
    id: t.id,
    title: t.title,
    category: t.category,
    roomName: (t.roomId ? roomNameMap.get(t.roomId) : '') || t.meta?.roomName || '',
    vendorName: t.vendorName || '',
    vendorPhone: t.vendorPhone || '',
    frequencyDays: t.frequencyDays,
    lastCompletedDate: t.lastCompletedDate || '',
    nextDueDate: t.nextDueDate || '',
    warrantyExpiryDate: t.warrantyExpiryDate || '',
    estimatedCost: Number(t.estimatedCost) || 0,
    priority: t.priority,
    status: t.status,
    notes: t.notes || '',
  }));
}

export function parseHomeMaintenanceCsvRow(
  row: Record<string, string>,
): Omit<HomeMaintenanceRecord, 'id'> | null {
  const title = (row.title || row.name || '').trim();
  if (!title) return null;
  const freqDays =
    Number(row.frequencyDays) ||
    (Number(row.intervalMonths) ? Math.round(Number(row.intervalMonths) * 30) : 180);
  const lastDone = (row.lastCompletedDate || row.lastServiced || '').trim() || null;
  const nextDue =
    (row.nextDueDate || '').trim() ||
    computeNextServiceDueDate(lastDone || toIsoDate(new Date()), freqDays);
  const rawPriority = (row.priority || 'medium').toLowerCase();
  const priority: MaintenancePriority = ['low', 'medium', 'high', 'critical'].includes(rawPriority)
    ? (rawPriority as MaintenancePriority)
    : 'medium';
  const rawStatus = (row.status || 'scheduled').toLowerCase();
  const status: MaintenanceStatus = ['scheduled', 'due', 'overdue', 'completed', 'paused'].includes(
    rawStatus,
  )
    ? (rawStatus as MaintenanceStatus)
    : 'scheduled';

  return {
    title,
    category: (row.category || 'Appliance').trim(),
    vendorName: (row.vendorName || '').trim() || null,
    vendorPhone: (row.vendorPhone || '').trim() || null,
    frequencyDays: Math.max(1, Math.round(freqDays)),
    lastCompletedDate: lastDone,
    nextDueDate: nextDue.slice(0, 10),
    warrantyExpiryDate: (row.warrantyExpiryDate || row.warrantyUntil || '').trim() || null,
    estimatedCost: Math.max(0, Number(row.estimatedCost) || 0),
    priority,
    status,
    notes: (row.notes || '').trim() || null,
    serviceHistory: [],
    meta: row.roomName ? { roomName: row.roomName.trim() } : {},
    tags: ['csv-import'],
  };
}
