import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  History,
  IndianRupee,
  Phone,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Select,
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import { formatDate, formatINR } from '../../lib/utils';
import {
  buildHomeMaintenanceCsvRows,
  computeMaintenanceCostStats,
  computeNextServiceDueDate,
  evaluateMaintenanceTaskState,
  parseHomeMaintenanceCsvRow,
  recordServiceCompletion,
  STARTER_HOME_MAINTENANCE_TASKS,
  type HomeMaintenanceRecord,
  type MaintenancePriority,
  type MaintenanceStatus,
} from '../../lib/engines/homeMaintenanceEngine';

type ActiveTab = 'schedule' | 'history' | 'vendors';

interface SimpleRoomRow {
  id: string;
  name: string;
}

interface SimpleHomeItemRow {
  id: string;
  name: string;
  roomId?: string | null;
}

function StatTile({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'ok' | 'warn' | 'danger' | 'neutral';
}) {
  const valClass =
    tone === 'danger'
      ? 'text-rose-600 dark:text-rose-400'
      : tone === 'warn'
        ? 'text-amber-600 dark:text-amber-400'
        : tone === 'ok'
          ? 'text-emerald-600 dark:text-emerald-400'
          : 'text-foreground';
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={`mt-1 text-2xl font-bold tracking-tight ${valClass}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
    </Card>
  );
}

function statusBadgeTone(status: MaintenanceStatus): 'ok' | 'warn' | 'danger' | 'neutral' {
  if (status === 'overdue') return 'danger';
  if (status === 'due') return 'warn';
  if (status === 'scheduled' || status === 'completed') return 'ok';
  return 'neutral';
}

function priorityBadgeTone(priority: MaintenancePriority): 'danger' | 'warn' | 'neutral' {
  if (priority === 'critical') return 'danger';
  if (priority === 'high') return 'warn';
  return 'neutral';
}

export const HomeMaintenanceModule: React.FC = () => {
  const {
    items: tasks,
    loaded,
    createItem,
    updateItem,
    deleteItem,
    importItems,
  } = useDbModuleCollection<HomeMaintenanceRecord>({ moduleId: 'home-maintenance' });

  const { items: rooms } = useDbModuleCollection<SimpleRoomRow>({
    moduleId: 'home-rooms',
    apiSlug: 'home-rooms',
  });

  const { items: homeItems } = useDbModuleCollection<SimpleHomeItemRow>({
    moduleId: 'home-items',
    apiSlug: 'home-items',
  });

  const [tab, setTab] = useState<ActiveTab>('schedule');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | MaintenanceStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | MaintenancePriority>('all');
  const [showAddForm, setShowAddForm] = useState(false);
  const [seeding, setSeeding] = useState(false);

  // Add task form state
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Appliance');
  const [roomId, setRoomId] = useState('');
  const [itemId, setItemId] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [vendorPhone, setVendorPhone] = useState('');
  const [frequencyDays, setFrequencyDays] = useState(180);
  const [lastCompletedDate, setLastCompletedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [warrantyExpiryDate, setWarrantyExpiryDate] = useState('');
  const [estimatedCost, setEstimatedCost] = useState(1000);
  const [priority, setPriority] = useState<MaintenancePriority>('medium');
  const [notes, setNotes] = useState('');

  // Service completion inline panel state
  const [completingTaskId, setCompletingTaskId] = useState<string | null>(null);
  const [svcDate, setSvcDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [svcCost, setSvcCost] = useState('');
  const [svcVendor, setSvcVendor] = useState('');
  const [svcParts, setSvcParts] = useState('');
  const [svcNotes, setSvcNotes] = useState('');

  const roomNameMap = useMemo(() => new Map(rooms.map((r) => [r.id, r.name])), [rooms]);
  const itemNameMap = useMemo(() => new Map(homeItems.map((i) => [i.id, i.name])), [homeItems]);

  const stats = useMemo(() => computeMaintenanceCostStats(tasks), [tasks]);

  const enrichedTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks
      .map((t) => ({ task: t, evalState: evaluateMaintenanceTaskState(t) }))
      .filter(({ evalState }) => (statusFilter === 'all' ? true : evalState.effectiveStatus === statusFilter))
      .filter(({ task }) => (priorityFilter === 'all' ? true : task.priority === priorityFilter))
      .filter(({ task }) => {
        if (!q) return true;
        const roomLabel = (task.roomId ? roomNameMap.get(task.roomId) : '') || task.meta?.roomName || '';
        return (
          task.title.toLowerCase().includes(q) ||
          (task.category || '').toLowerCase().includes(q) ||
          (task.vendorName || '').toLowerCase().includes(q) ||
          roomLabel.toLowerCase().includes(q) ||
          (task.notes || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aDays = a.evalState.daysUntilDue ?? 9999;
        const bDays = b.evalState.daysUntilDue ?? 9999;
        return aDays - bDays;
      });
  }, [tasks, search, statusFilter, priorityFilter, roomNameMap]);

  const allServiceHistory = useMemo(() => {
    const rows: Array<{
      id: string;
      taskId: string;
      taskTitle: string;
      category: string;
      date: string;
      costInr: number;
      vendorName?: string;
      partsReplaced?: string;
      notes?: string;
    }> = [];
    for (const t of tasks) {
      for (const h of Array.isArray(t.serviceHistory) ? t.serviceHistory : []) {
        rows.push({
          id: h.id || `${t.id}-${h.date}`,
          taskId: t.id,
          taskTitle: t.title,
          category: t.category,
          date: h.date,
          costInr: Number(h.costInr) || 0,
          vendorName: h.vendorName || t.vendorName || undefined,
          partsReplaced: h.partsReplaced,
          notes: h.notes,
        });
      }
    }
    return rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [tasks]);

  const warrantyRows = useMemo(() => {
    return tasks
      .filter((t) => Boolean(t.warrantyExpiryDate))
      .map((t) => ({ task: t, evalState: evaluateMaintenanceTaskState(t) }))
      .sort((a, b) => (a.evalState.warrantyDaysLeft ?? 9999) - (b.evalState.warrantyDaysLeft ?? 9999));
  }, [tasks]);

  async function handleAddTask(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    const nextDueDate = computeNextServiceDueDate(lastCompletedDate, frequencyDays);
    await createItem({
      roomId: roomId || null,
      itemId: itemId || null,
      title: title.trim(),
      category: category.trim() || 'Appliance',
      vendorName: vendorName.trim() || null,
      vendorPhone: vendorPhone.trim() || null,
      frequencyDays: Math.max(1, Math.round(frequencyDays || 180)),
      lastCompletedDate: lastCompletedDate || null,
      nextDueDate,
      warrantyExpiryDate: warrantyExpiryDate || null,
      estimatedCost: Math.max(0, Number(estimatedCost) || 0),
      priority,
      status: 'scheduled',
      notes: notes.trim() || null,
      serviceHistory: [],
      meta: {
        roomName: roomId ? roomNameMap.get(roomId) : undefined,
        itemName: itemId ? itemNameMap.get(itemId) : undefined,
      },
      tags: [category.trim().toLowerCase() || 'appliance'],
    });
    setTitle('');
    setVendorName('');
    setVendorPhone('');
    setNotes('');
    setWarrantyExpiryDate('');
    setShowAddForm(false);
    toast.success('Maintenance schedule saved to Postgres.');
  }

  function openLogService(task: HomeMaintenanceRecord) {
    setCompletingTaskId(task.id);
    setSvcDate(new Date().toISOString().slice(0, 10));
    setSvcCost(String(Number(task.estimatedCost) || ''));
    setSvcVendor(task.vendorName || '');
    setSvcParts('');
    setSvcNotes('');
  }

  async function handleConfirmService(task: HomeMaintenanceRecord) {
    const patch = recordServiceCompletion(task, {
      date: svcDate,
      costInr: Number(svcCost) || 0,
      vendorName: svcVendor,
      partsReplaced: svcParts,
      notes: svcNotes,
    });
    await updateItem(task.id, patch);
    setCompletingTaskId(null);
    toast.success(`Logged service for "${task.title}" · Next due ${patch.nextDueDate}`);
  }

  async function handleSeedStarters() {
    setSeeding(true);
    try {
      let added = 0;
      for (const tpl of STARTER_HOME_MAINTENANCE_TASKS) {
        const exists = tasks.some(
          (t) => t.title.trim().toLowerCase() === tpl.title.trim().toLowerCase(),
        );
        if (!exists) {
          await createItem(tpl);
          added++;
        }
      }
      toast.success(
        added > 0 ? `Loaded ${added} Indian household maintenance templates.` : 'Starter tasks already present.',
      );
    } finally {
      setSeeding(false);
    }
  }

  async function handleImportJson(data: unknown) {
    if (!Array.isArray(data)) return;
    const normalized = data
      .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
      .map((row) => {
        if (typeof row.title === 'string' && row.nextDueDate) {
          return row as unknown as HomeMaintenanceRecord;
        }
        // Migrate legacy ApplianceLog JSON imports seamlessly
        const freqDays = Number(row.frequencyDays) || (Number(row.intervalMonths) ? Number(row.intervalMonths) * 30 : 180);
        const lastDone = String(row.lastCompletedDate || row.lastServiced || '').slice(0, 10) || null;
        return {
          title: String(row.title || row.name || 'Maintenance Task'),
          category: String(row.category || 'Appliance'),
          vendorName: row.vendorName ? String(row.vendorName) : null,
          vendorPhone: row.vendorPhone ? String(row.vendorPhone) : null,
          frequencyDays: Math.max(1, Math.round(freqDays)),
          lastCompletedDate: lastDone,
          nextDueDate: computeNextServiceDueDate(lastDone || new Date().toISOString().slice(0, 10), freqDays),
          warrantyExpiryDate: row.warrantyExpiryDate || row.warrantyUntil ? String(row.warrantyExpiryDate || row.warrantyUntil).slice(0, 10) : null,
          estimatedCost: Number(row.estimatedCost) || 0,
          priority: 'medium' as MaintenancePriority,
          status: 'scheduled' as MaintenanceStatus,
          notes: row.notes ? String(row.notes) : null,
          serviceHistory: Array.isArray(row.serviceHistory) ? row.serviceHistory : [],
          tags: ['imported'],
        } as unknown as HomeMaintenanceRecord;
      });
    if (normalized.length > 0) {
      await importItems(normalized);
      toast.success(`Imported ${normalized.length} maintenance record(s).`);
    }
  }

  async function handleImportCsv(rows: Array<Record<string, string>>) {
    const parsed = rows
      .map((r) => parseHomeMaintenanceCsvRow(r))
      .filter((r): r is Omit<HomeMaintenanceRecord, 'id'> => r !== null);
    if (parsed.length > 0) {
      await importItems(parsed as HomeMaintenanceRecord[]);
      toast.success(`Imported ${parsed.length} maintenance record(s) from CSV.`);
    }
  }

  return (
    <ModuleShell
      moduleId="home-maintenance"
      exportData={tasks}
      onImportData={handleImportJson}
      getCsvRows={() => buildHomeMaintenanceCsvRows(tasks, roomNameMap)}
      onImportCsv={handleImportCsv}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={handleSeedStarters} disabled={seeding}>
            <Sparkles className="mr-1.5 h-4 w-4" /> {seeding ? 'Loading...' : 'Load Household Starters'}
          </Button>
          <Button size="sm" onClick={() => setShowAddForm((v) => !v)}>
            <Plus className="mr-1.5 h-4 w-4" /> Log Appliance / Task
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile
            label="Overdue / Due Soon"
            value={`${stats.overdueCount} / ${stats.dueSoonCount}`}
            tone={stats.overdueCount > 0 ? 'danger' : stats.dueSoonCount > 0 ? 'warn' : 'ok'}
            hint={`${stats.totalTasks} scheduled tasks`}
          />
          <StatTile
            label="Warranties / AMCs"
            value={String(stats.expiringWarrantyCount)}
            tone={stats.expiringWarrantyCount > 0 ? 'warn' : 'ok'}
            hint="Expiring <= 60d or expired"
          />
          <StatTile
            label="YTD Service Spend"
            value={formatINR(stats.totalSpentYtdInr)}
            hint={`All-time: ${formatINR(stats.totalSpentAllTimeInr)}`}
          />
          <StatTile
            label="Next 90d Budget"
            value={formatINR(stats.upcomingQuarterEstimateInr)}
            hint="Estimated upcoming AMC/service"
          />
        </div>

        {showAddForm && (
          <Card className="p-5">
            <h2 className="mb-3 text-sm font-semibold text-foreground">Add Appliance / Maintenance Schedule</h2>
            <form onSubmit={handleAddTask} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="sm:col-span-2">
                <Label htmlFor="hm-title">Task / Appliance Name</Label>
                <Input
                  id="hm-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Daikin 1.5T Inverter AC Coil Wash"
                  required
                />
              </div>
              <div>
                <Label htmlFor="hm-cat">Category</Label>
                <Input
                  id="hm-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="Kitchen / HVAC / Electrical / Plumbing"
                />
              </div>
              <div>
                <Label htmlFor="hm-priority">Priority</Label>
                <Select
                  id="hm-priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as MaintenancePriority)}
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="hm-room">Link Room (Optional)</Label>
                <Select id="hm-room" value={roomId} onChange={(e) => setRoomId(e.target.value)}>
                  <option value="">— No room linked —</option>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="hm-item">Link Home Item (Optional)</Label>
                <Select id="hm-item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
                  <option value="">— No inventory item —</option>
                  {homeItems.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="hm-freq">Interval (Days)</Label>
                <Input
                  id="hm-freq"
                  type="number"
                  min={7}
                  value={frequencyDays}
                  onChange={(e) => setFrequencyDays(Number(e.target.value) || 90)}
                />
              </div>
              <div>
                <Label htmlFor="hm-cost">Est. Service Cost (INR)</Label>
                <Input
                  id="hm-cost"
                  type="number"
                  min={0}
                  value={estimatedCost}
                  onChange={(e) => setEstimatedCost(Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="hm-vname">Vendor / Technician</Label>
                <Input
                  id="hm-vname"
                  value={vendorName}
                  onChange={(e) => setVendorName(e.target.value)}
                  placeholder="Urban Company / Kent AMC"
                />
              </div>
              <div>
                <Label htmlFor="hm-vphone">Vendor Phone</Label>
                <Input
                  id="hm-vphone"
                  value={vendorPhone}
                  onChange={(e) => setVendorPhone(e.target.value)}
                  placeholder="+91 98..."
                />
              </div>
              <div>
                <Label htmlFor="hm-last">Last Serviced</Label>
                <Input
                  id="hm-last"
                  type="date"
                  value={lastCompletedDate}
                  onChange={(e) => setLastCompletedDate(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="hm-war">Warranty / AMC Until</Label>
                <Input
                  id="hm-war"
                  type="date"
                  value={warrantyExpiryDate}
                  onChange={(e) => setWarrantyExpiryDate(e.target.value)}
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <Label htmlFor="hm-notes">Service Notes / Filter Part Numbers</Label>
                <Input
                  id="hm-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Model number, filter SKU, distilled water check..."
                />
              </div>
              <Button type="submit" className="w-full">
                <Plus className="mr-1 h-4 w-4" /> Save Schedule
              </Button>
            </form>
          </Card>
        )}

        <div className="flex flex-wrap gap-2 border-b border-border pb-2">
          <Button variant={tab === 'schedule' ? 'default' : 'ghost'} size="sm" onClick={() => setTab('schedule')}>
            <Wrench className="mr-1.5 h-4 w-4" /> Schedule &amp; Tasks ({tasks.length})
          </Button>
          <Button variant={tab === 'history' ? 'default' : 'ghost'} size="sm" onClick={() => setTab('history')}>
            <History className="mr-1.5 h-4 w-4" /> Service History &amp; Spend ({allServiceHistory.length})
          </Button>
          <Button variant={tab === 'vendors' ? 'default' : 'ghost'} size="sm" onClick={() => setTab('vendors')}>
            <ShieldAlert className="mr-1.5 h-4 w-4" /> Vendors &amp; Warranties ({warrantyRows.length})
          </Button>
        </div>

        {tab === 'schedule' && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search appliance, room, vendor, notes..."
                className="max-w-xs"
              />
              <Select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | MaintenanceStatus)}
                className="w-40"
              >
                <option value="all">All statuses</option>
                <option value="overdue">Overdue</option>
                <option value="due">Due &lt;= 14d</option>
                <option value="scheduled">Scheduled</option>
                <option value="paused">Paused</option>
              </Select>
              <Select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value as 'all' | MaintenancePriority)}
                className="w-36"
              >
                <option value="all">All priorities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </Select>
            </div>

            {!loaded ? (
              <Card className="p-6 text-center text-sm text-muted-foreground">Loading maintenance schedules...</Card>
            ) : enrichedTasks.length === 0 ? (
              <EmptyState
                title="No maintenance schedules yet"
                description="Load the Indian household starter pack (RO, AC, Inverter, Chimney) or log an appliance above."
              />
            ) : (
              <div className="space-y-2.5">
                {enrichedTasks.map(({ task, evalState }) => {
                  const linkedRoom = (task.roomId ? roomNameMap.get(task.roomId) : '') || task.meta?.roomName;
                  const linkedItem = (task.itemId ? itemNameMap.get(task.itemId) : '') || task.meta?.itemName;
                  const isCompleting = completingTaskId === task.id;
                  return (
                    <Card key={task.id} className="space-y-3 p-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">{task.title}</span>
                            <Badge tone={statusBadgeTone(evalState.effectiveStatus)}>
                              {evalState.effectiveStatus === 'overdue' && (
                                <AlertTriangle className="mr-1 inline h-3 w-3" />
                              )}
                              {evalState.effectiveStatus === 'due' && (
                                <CalendarClock className="mr-1 inline h-3 w-3" />
                              )}
                              {evalState.effectiveStatus}
                            </Badge>
                            <Badge tone={priorityBadgeTone(task.priority)}>{task.priority}</Badge>
                            <Badge tone="neutral">{task.category}</Badge>
                            {linkedRoom && <Badge tone="neutral">{linkedRoom}</Badge>}
                          </div>

                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                            <span>
                              Next due:{' '}
                              <strong className="font-mono text-foreground">{formatDate(task.nextDueDate)}</strong>
                              {evalState.daysUntilDue !== null && (
                                <>
                                  {' '}
                                  (
                                  <StatusText
                                    tone={
                                      evalState.daysUntilDue < 0
                                        ? 'danger'
                                        : evalState.daysUntilDue <= 14
                                          ? 'warn'
                                          : 'ok'
                                    }
                                  >
                                    {evalState.daysUntilDue < 0
                                      ? `Overdue ${Math.abs(evalState.daysUntilDue)}d`
                                      : `In ${evalState.daysUntilDue}d`}
                                  </StatusText>
                                  )
                                </>
                              )}
                            </span>
                            <span>Every {task.frequencyDays}d</span>
                            <span>Est: {formatINR(Number(task.estimatedCost) || 0)}</span>
                            {task.vendorName && (
                              <span>
                                Vendor: {task.vendorName}
                                {task.vendorPhone ? ` (${task.vendorPhone})` : ''}
                              </span>
                            )}
                            {linkedItem && <span>Asset: {linkedItem}</span>}
                          </div>

                          {task.warrantyExpiryDate && (
                            <p className="text-xs text-muted-foreground">
                              Warranty / AMC until{' '}
                              <span className="font-mono">{formatDate(task.warrantyExpiryDate)}</span> ·{' '}
                              <StatusText
                                tone={
                                  evalState.warrantyState === 'expired'
                                    ? 'danger'
                                    : evalState.warrantyState === 'expiring'
                                      ? 'warn'
                                      : 'ok'
                                }
                              >
                                {evalState.warrantyState === 'expired'
                                  ? 'Expired'
                                  : `${evalState.warrantyDaysLeft}d remaining`}
                              </StatusText>
                            </p>
                          )}

                          {task.notes && <p className="text-xs text-muted-foreground">{task.notes}</p>}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <Button size="sm" variant="outline" onClick={() => openLogService(task)}>
                            <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Log Service
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              updateItem(task.id, {
                                status: task.status === 'paused' ? 'scheduled' : 'paused',
                              })
                            }
                          >
                            {task.status === 'paused' ? 'Resume' : 'Pause'}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => deleteItem(task.id)}
                            aria-label={`Delete ${task.title}`}
                          >
                            <Trash2 className="h-4 w-4 text-muted-foreground" />
                          </Button>
                        </div>
                      </div>

                      {isCompleting && (
                        <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
                          <p className="text-xs font-semibold text-foreground">
                            Record Completed Service (auto-advances next due by {task.frequencyDays} days)
                          </p>
                          <div className="grid gap-2.5 sm:grid-cols-4">
                            <div>
                              <Label className="text-[11px]">Service Date</Label>
                              <Input type="date" value={svcDate} onChange={(e) => setSvcDate(e.target.value)} />
                            </div>
                            <div>
                              <Label className="text-[11px]">Actual Cost (INR)</Label>
                              <Input
                                type="number"
                                min={0}
                                value={svcCost}
                                onChange={(e) => setSvcCost(e.target.value)}
                                placeholder="e.g. 1200"
                              />
                            </div>
                            <div>
                              <Label className="text-[11px]">Technician / Vendor</Label>
                              <Input value={svcVendor} onChange={(e) => setSvcVendor(e.target.value)} />
                            </div>
                            <div>
                              <Label className="text-[11px]">Parts Replaced</Label>
                              <Input
                                value={svcParts}
                                onChange={(e) => setSvcParts(e.target.value)}
                                placeholder="Filter, capacitor..."
                              />
                            </div>
                          </div>
                          <Textarea
                            rows={2}
                            value={svcNotes}
                            onChange={(e) => setSvcNotes(e.target.value)}
                            placeholder="Optional reading or warranty invoice reference..."
                          />
                          <div className="flex justify-end gap-2">
                            <Button size="sm" variant="outline" onClick={() => setCompletingTaskId(null)}>
                              Cancel
                            </Button>
                            <Button size="sm" onClick={() => handleConfirmService(task)}>
                              Save &amp; Advance Schedule
                            </Button>
                          </div>
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'history' && (
          <Card className="divide-y divide-border">
            {allServiceHistory.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">
                No completed services logged yet. Click &quot;Log Service&quot; on any task to record INR spend and parts history.
              </p>
            ) : (
              allServiceHistory.map((h) => (
                <div key={h.id} className="flex flex-col gap-2 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-foreground">{h.taskTitle}</span>
                      <Badge tone="neutral">{h.category}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(h.date)}
                      {h.vendorName ? ` · ${h.vendorName}` : ''}
                      {h.partsReplaced ? ` · Parts: ${h.partsReplaced}` : ''}
                    </p>
                    {h.notes && <p className="text-xs text-muted-foreground">{h.notes}</p>}
                  </div>
                  <div className="flex items-center gap-1 font-mono text-sm font-semibold text-foreground">
                    <IndianRupee className="h-3.5 w-3.5 text-muted-foreground" />
                    {h.costInr.toLocaleString('en-IN')}
                  </div>
                </div>
              ))
            )}
          </Card>
        )}

        {tab === 'vendors' && (
          <div className="grid gap-4 lg:grid-cols-12">
            <Card className="space-y-3 p-4 lg:col-span-6">
              <h3 className="text-sm font-semibold text-foreground">AMC &amp; Technician Directory</h3>
              {stats.vendors.length === 0 ? (
                <p className="text-xs text-muted-foreground">No vendors saved on maintenance tasks yet.</p>
              ) : (
                <div className="divide-y divide-border">
                  {stats.vendors.map((v) => (
                    <div key={v.vendorName} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                      <div>
                        <p className="font-semibold text-foreground">{v.vendorName}</p>
                        <p className="text-muted-foreground">
                          {v.categories.join(', ')} · {v.taskCount} task(s) · {v.serviceCount} logged service(s)
                        </p>
                      </div>
                      <div className="text-right">
                        {v.vendorPhone && (
                          <a
                            href={`tel:${v.vendorPhone.replace(/[^\d+]/g, '')}`}
                            className="inline-flex items-center gap-1 font-mono text-primary hover:underline"
                          >
                            <Phone className="h-3 w-3" /> {v.vendorPhone}
                          </a>
                        )}
                        <p className="font-mono text-muted-foreground">Spent {formatINR(v.totalSpentInr)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="space-y-3 p-4 lg:col-span-6">
              <h3 className="text-sm font-semibold text-foreground">Warranty &amp; AMC Tracker</h3>
              {warrantyRows.length === 0 ? (
                <p className="text-xs text-muted-foreground">No warranty or AMC expiry dates recorded yet.</p>
              ) : (
                <div className="divide-y divide-border">
                  {warrantyRows.map(({ task, evalState }) => (
                    <div key={task.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                      <div>
                        <p className="font-semibold text-foreground">{task.title}</p>
                        <p className="text-muted-foreground">
                          {task.vendorName || task.category} · Ends {formatDate(task.warrantyExpiryDate || '')}
                        </p>
                      </div>
                      <Badge
                        tone={
                          evalState.warrantyState === 'expired'
                            ? 'danger'
                            : evalState.warrantyState === 'expiring'
                              ? 'warn'
                              : 'ok'
                        }
                      >
                        {evalState.warrantyState === 'expired'
                          ? 'Expired'
                          : `${evalState.warrantyDaysLeft}d left`}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}
      </div>
    </ModuleShell>
  );
};
