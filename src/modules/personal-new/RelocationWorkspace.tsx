import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileArchive,
  GripVertical,
  Info,
  MapPin,
  Plus,
  Printer,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  WifiOff,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  SegmentedTabs,
  Select,
} from '../../components/ui/primitives';
import { apiFetch } from '../../lib/csrf-client';
import {
  RELOCATION_PHASES,
  RELOCATION_PHASE_MAP,
  daysUntilIso,
  type RelocationRiskLevel,
  type RelocationTaskOwner,
  type RelocationTaskStatus,
} from '../../lib/relocation-engine';
import { REFERENCE_STALE_DAYS } from '../../lib/relocation-reference-data';
import { downloadTextFile, formatINR } from '../../lib/utils';
import { AnchorRecomputeModal } from './relocation/AnchorRecomputeModal';
import { ExitSettlementTab } from './relocation/ExitSettlementTab';
import { GlossaryText, RelocationGlossaryModal } from './relocation/GlossaryText';
import { HousingTab } from './relocation/HousingTab';
import { JoiningAccessTab } from './relocation/JoiningAccessTab';
import { MoveTransportTab } from './relocation/MoveTransportTab';
import {
  OfflinePlaybookReaderModal,
  saveGenericPlaybookOfflineCache,
} from './relocation/OfflinePlaybookReaderModal';
import { PrintablePlaybookModal } from './relocation/PrintablePlaybookModal';
import { RelocationBinderModal } from './relocation/RelocationBinderModal';
import { RelocationCostsView } from './relocation/RelocationCostsView';
import { RelocationDependenciesView } from './relocation/RelocationDependenciesView';
import {
  RelocationIntegrationsTab,
  type RelocationIntegrationsSnapshot,
} from './relocation/RelocationIntegrationsTab';
import { RelocationTaskDetailDrawer } from './relocation/RelocationTaskDetailDrawer';
import { RelocationWizardModal } from './relocation/RelocationWizardModal';
import { RolePayTab } from './relocation/RolePayTab';
import { SettleInTab } from './relocation/SettleInTab';
import {
  OWNER_LABELS,
  STATUS_LABELS,
  riskDotClass,
  statusTextClass,
  type RelocationBundleResponse,
  type RelocationTaskDto,
} from './relocation/types';

const DISCLAIMER_ACK_KEY = 'pr_relocation_disclaimer_ack_v1';
const BEGINNER_MODE_PREF_KEY = 'pr_relocation_beginner_mode_v1';

type WorkspaceTab =
  | 'overview'
  | 'playbook'
  | 'dependencies'
  | 'costs'
  | 'exit'
  | 'role_pay'
  | 'housing'
  | 'move'
  | 'settle_in'
  | 'joining'
  | 'automations';
type DueFilter = 'all' | 'overdue' | 'next7' | 'undated';

function readInitialWorkspaceTab(): WorkspaceTab {
  if (typeof window === 'undefined') return 'overview';
  const param = new URLSearchParams(window.location.search).get('tab');
  if (param === 'role-pay' || param === 'role_pay') return 'role_pay';
  if (param === 'move' || param === 'move-transport' || param === 'move_transport') return 'move';
  if (param === 'settle-in' || param === 'settle_in') return 'settle_in';
  if (param === 'joining' || param === 'joining-access' || param === 'joining_access') return 'joining';
  if (param === 'automations' || param === 'integrations' || param === 'sync') return 'automations';
  if (
    param === 'overview' ||
    param === 'playbook' ||
    param === 'dependencies' ||
    param === 'costs' ||
    param === 'exit' ||
    param === 'housing'
  ) {
    return param;
  }
  return 'overview';
}

const RelocationWorkspaceInner: React.FC = () => {
  const [tab, setTab] = useState<WorkspaceTab>(readInitialWorkspaceTab);
  const [loading, setLoading] = useState(true);
  const [bundle, setBundle] = useState<RelocationBundleResponse | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');

  // Modals & drawers
  const [showWizard, setShowWizard] = useState(false);
  const [showAnchorsModal, setShowAnchorsModal] = useState(false);
  const [showBinderModal, setShowBinderModal] = useState(false);
  const [showGlossaryModal, setShowGlossaryModal] = useState(false);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [showOfflineModal, setShowOfflineModal] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [showAddTask, setShowAddTask] = useState(false);
  const [integrationsSnapshot, setIntegrationsSnapshot] =
    useState<RelocationIntegrationsSnapshot | null>(null);
  const [integrationsLoading, setIntegrationsLoading] = useState(false);

  // Beginner mode, progressive disclosure, offline status & first-use disclaimer
  const [beginnerMode, setBeginnerMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem(BEGINNER_MODE_PREF_KEY) !== '0';
  });
  const [showDisclaimerDetails, setShowDisclaimerDetails] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem(DISCLAIMER_ACK_KEY) !== '1';
  });
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [expandedTaskIds, setExpandedTaskIds] = useState<Record<string, boolean>>({});

  // Add custom task form
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskPhase, setNewTaskPhase] = useState('0');
  const [newTaskOwner, setNewTaskOwner] = useState<RelocationTaskOwner>('me');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [newTaskRisk, setNewTaskRisk] = useState<RelocationRiskLevel>('medium');
  const [newTaskWhy, setNewTaskWhy] = useState('');
  const [creatingTask, setCreatingTask] = useState(false);

  // Playbook filters
  const [searchQuery, setSearchQuery] = useState('');
  const [phaseFilter, setPhaseFilter] = useState<string>('all');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [dueFilter, setDueFilter] = useState<DueFilter>('all');

  // Bulk selection & drag-to-reorder
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [bulkStatusTarget, setBulkStatusTarget] = useState<RelocationTaskStatus>('done');
  const [bulkOverrideReason, setBulkOverrideReason] = useState('');
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);

  // Override prompt for inline status -> doing
  const [inlineOverride, setInlineOverride] = useState<{
    taskId: string;
    taskTitle: string;
    openDependencies: Array<{ id: string; title: string; status: string }>;
  } | null>(null);
  const [inlineOverrideReason, setInlineOverrideReason] = useState('');

  const importInputRef = useRef<HTMLInputElement>(null);

  const loadBundle = useCallback(async (planIdOverride?: string) => {
    setLoading(true);
    try {
      const pid = planIdOverride ?? selectedPlanId;
      const qs = pid ? `?planId=${encodeURIComponent(pid)}` : '';
      const res = await apiFetch(`/api/relocation${qs}`, { method: 'GET' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Unable to load relocation plans.');
        return;
      }
      setBundle(data as RelocationBundleResponse);
      if (data.activePlan?.id) {
        setSelectedPlanId(String(data.activePlan.id));
      }
    } catch {
      toast.error('Network error loading relocation workspace.');
    } finally {
      setLoading(false);
    }
  }, [selectedPlanId]);

  const loadIntegrations = useCallback(async (planId: string) => {
    if (!planId) return;
    setIntegrationsLoading(true);
    try {
      const res = await apiFetch(`/api/relocation/integrations?planId=${encodeURIComponent(planId)}`);
      const data = await res.json();
      if (res.ok && data.ok) {
        setIntegrationsSnapshot(data as RelocationIntegrationsSnapshot);
      }
    } catch {
      // Non-blocking
    } finally {
      setIntegrationsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBundle();
  }, [loadBundle]);

  const activePlan = bundle?.activePlan ?? null;

  useEffect(() => {
    if (activePlan?.id) {
      void loadIntegrations(activePlan.id);
    } else {
      setIntegrationsSnapshot(null);
    }
  }, [activePlan?.id, loadIntegrations]);
  const tasks = useMemo(() => bundle?.tasks ?? [], [bundle?.tasks]);
  const costs = useMemo(() => bundle?.costs ?? [], [bundle?.costs]);
  const templates = useMemo(() => bundle?.templates ?? [], [bundle?.templates]);
  const readiness = useMemo(() => bundle?.readiness ?? [], [bundle?.readiness]);
  const referenceAudit = bundle?.referenceAudit ?? null;

  // Track online/offline state for non-sensitive generic playbook reading
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const goOnline = () => setIsOffline(false);
    const goOffline = () => setIsOffline(true);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // Cache ONLY generic non-sensitive playbook templates & glossary for offline reading
  useEffect(() => {
    if (templates.length > 0) {
      saveGenericPlaybookOfflineCache(templates);
    }
  }, [templates]);

  const toggleBeginnerMode = () => {
    setBeginnerMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(BEGINNER_MODE_PREF_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const acknowledgeDisclaimer = () => {
    setShowDisclaimerDetails(false);
    try {
      window.localStorage.setItem(DISCLAIMER_ACK_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };
  const costSummary = bundle?.costSummary ?? {
    budgetTotal: 0,
    totalEstimate: 0,
    totalActual: 0,
    selfActual: 0,
    employerActual: 0,
    reimbursablePending: 0,
    reimbursedTotal: 0,
  };

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const next7Iso = useMemo(() => {
    const dt = new Date();
    dt.setDate(dt.getDate() + 7);
    return dt.toISOString().slice(0, 10);
  }, []);

  const activeTask = useMemo(
    () => (activeTaskId ? tasks.find((t) => t.id === activeTaskId) ?? null : null),
    [activeTaskId, tasks],
  );

  const next7Tasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          t.status !== 'done' &&
          t.status !== 'skipped' &&
          t.due_date &&
          t.due_date <= next7Iso,
      ),
    [tasks, next7Iso],
  );

  const blockedTasks = useMemo(() => tasks.filter((t) => t.status === 'blocked'), [tasks]);

  const linkedModulesPresent = useMemo(() => {
    const set = new Set<string>();
    for (const t of tasks) {
      if (t.linked_module) set.add(t.linked_module);
    }
    return Array.from(set).sort();
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((t) => {
      if (phaseFilter !== 'all' && String(t.phase) !== phaseFilter) return false;
      if (ownerFilter !== 'all' && t.owner !== ownerFilter) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (moduleFilter !== 'all' && (t.linked_module ?? '') !== moduleFilter) return false;
      if (dueFilter === 'overdue') {
        if (!t.due_date || t.due_date >= todayIso || t.status === 'done' || t.status === 'skipped') {
          return false;
        }
      } else if (dueFilter === 'next7') {
        if (!t.due_date || t.due_date > next7Iso || t.status === 'done' || t.status === 'skipped') {
          return false;
        }
      } else if (dueFilter === 'undated') {
        if (t.due_date) return false;
      }
      if (q) {
        const hay = `${t.title} ${t.why} ${t.notes} ${t.linked_module ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, phaseFilter, ownerFilter, statusFilter, moduleFilter, dueFilter, searchQuery, todayIso, next7Iso]);

  const handlePatchTask = async (taskId: string, patch: Record<string, unknown>) => {
    try {
      const res = await apiFetch('/api/relocation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'task', id: taskId, ...patch }),
      });
      const data = await res.json();
      if (res.status === 409 && data.error?.code === 'DEPENDENCY_OPEN') {
        const target = tasks.find((t) => t.id === taskId);
        setInlineOverride({
          taskId,
          taskTitle: target?.title ?? 'Task',
          openDependencies: data.openDependencies ?? [],
        });
        setInlineOverrideReason('');
        return {
          ok: false,
          needsOverride: true,
          openDependencies: data.openDependencies ?? [],
        };
      }
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not update task.');
        return { ok: false };
      }
      await loadBundle(activePlan?.id);
      return { ok: true };
    } catch {
      toast.error('Network error updating task.');
      return { ok: false };
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    try {
      const res = await apiFetch('/api/relocation', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'task', id: taskId }),
      });
      if (!res.ok) {
        toast.error('Could not archive task.');
        return;
      }
      toast.success('Archived task.');
      await loadBundle(activePlan?.id);
    } catch {
      toast.error('Network error archiving task.');
    }
  };

  const handleCreateCustomTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePlan || !newTaskTitle.trim()) return;
    setCreatingTask(true);
    try {
      const res = await apiFetch('/api/relocation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_task',
          planId: activePlan.id,
          phase: Number(newTaskPhase),
          title: newTaskTitle.trim(),
          why: newTaskWhy.trim(),
          owner: newTaskOwner,
          due_date: newTaskDue || null,
          risk_level: newTaskRisk,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not create task.');
        return;
      }
      toast.success('Added custom relocation task.');
      setNewTaskTitle('');
      setNewTaskWhy('');
      setNewTaskDue('');
      setShowAddTask(false);
      await loadBundle(activePlan.id);
    } catch {
      toast.error('Network error creating task.');
    } finally {
      setCreatingTask(false);
    }
  };

  const handleBulkStatus = async () => {
    if (!activePlan || selectedTaskIds.length === 0) return;
    try {
      const res = await apiFetch('/api/relocation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'bulk_status',
          planId: activePlan.id,
          taskIds: selectedTaskIds,
          status: bulkStatusTarget,
          ...(bulkOverrideReason.trim() ? { override_reason: bulkOverrideReason.trim() } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Bulk status change failed.');
        return;
      }
      toast.success(`Updated ${selectedTaskIds.length} task(s) to ${STATUS_LABELS[bulkStatusTarget]}.`);
      setSelectedTaskIds([]);
      setBulkOverrideReason('');
      await loadBundle(activePlan.id);
    } catch {
      toast.error('Network error applying bulk status.');
    }
  };

  const handleDropTask = async (targetTaskId: string) => {
    if (!activePlan || !dragTaskId || dragTaskId === targetTaskId) {
      setDragTaskId(null);
      return;
    }
    const currentOrder = tasks.map((t) => t.id);
    const fromIdx = currentOrder.indexOf(dragTaskId);
    const toIdx = currentOrder.indexOf(targetTaskId);
    if (fromIdx === -1 || toIdx === -1) {
      setDragTaskId(null);
      return;
    }
    const nextOrder = [...currentOrder];
    const [moved] = nextOrder.splice(fromIdx, 1);
    nextOrder.splice(toIdx, 0, moved);
    setDragTaskId(null);

    try {
      const res = await apiFetch('/api/relocation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reorder_tasks',
          planId: activePlan.id,
          orderedTaskIds: nextOrder,
        }),
      });
      if (!res.ok) {
        toast.error('Could not save task order.');
        return;
      }
      await loadBundle(activePlan.id);
    } catch {
      toast.error('Network error reordering tasks.');
    }
  };

  const handleExportPlanBundle = async () => {
    if (!activePlan) return;
    try {
      const res = await apiFetch(
        `/api/relocation?action=export&planId=${encodeURIComponent(activePlan.id)}`,
        { method: 'GET' },
      );
      const data = await res.json();
      if (res.status === 403) {
        toast.error(
          data.error?.message ||
            'Level 3 Admin elevation is required to export sensitive relocation plans. Elevate in Admin first.',
        );
        return;
      }
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not export plan.');
        return;
      }
      const slug = activePlan.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'plan';
      downloadTextFile(`relocation-${slug}-${todayIso}.json`, JSON.stringify(data, null, 2));
      toast.success('Exported relocation plan bundle.');
    } catch {
      toast.error('Network error exporting plan.');
    }
  };

  const handleImportPlanFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const res = await apiFetch('/api/relocation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import_bundle',
          plan: parsed.plan ?? parsed,
          tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
          costs: Array.isArray(parsed.costs) ? parsed.costs : [],
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not import relocation bundle.');
        return;
      }
      toast.success(
        `Imported "${data.plan.title}" (${data.importedTasksCount} tasks, ${data.importedCostsCount} costs).`,
      );
      await loadBundle(String(data.plan.id));
    } catch {
      toast.error('Invalid JSON file for relocation import.');
    } finally {
      if (importInputRef.current) importInputRef.current.value = '';
    }
  };

  const renderCountdown = (label: string, isoDate: string | null) => {
    const days = daysUntilIso(isoDate, todayIso);
    let valueText = 'Not set';
    let subText = 'Set in Edit Anchors';
    if (isoDate && days !== null) {
      if (days > 0) valueText = `T-${days}d`;
      else if (days === 0) valueText = 'Today';
      else valueText = `T+${Math.abs(days)}d`;
      subText = isoDate;
    }
    return (
      <Card className="p-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-xl font-bold text-foreground tabular-nums mt-1">{valueText}</div>
        <div className="text-xs text-muted-foreground font-mono tabular-nums mt-1">{subText}</div>
      </Card>
    );
  };

  const totalCompletedTasks = tasks.filter((t) => t.status === 'done' || t.status === 'skipped').length;
  const overallReadinessPct =
    tasks.length === 0 ? 0 : Math.round((totalCompletedTasks / tasks.length) * 100);

  return (
    <div className="space-y-5 min-w-0 max-w-full overflow-x-hidden">
      {/* First-use & reopenable "How this is not legal or tax advice" inline notice */}
      {showDisclaimerDetails ? (
        <div
          role="region"
          aria-label="How this is not legal or tax advice"
          className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3.5 space-y-2 text-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Info className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1.5 min-w-0">
                <h2 className="text-sm font-semibold text-foreground">
                  How this is not legal or tax advice (India domestic guidance)
                </h2>
                <p className="text-muted-foreground leading-relaxed">
                  Relocation checklists, statutory timelines, gratuity caps, HRA rules, and state notes are plain-language planning guides — <strong className="text-foreground">not legal, tax, employment, or immigration advice</strong>. Always verify final numbers against your signed offer letter, written HR policy, lease agreement, and official Indian government portals, or consult a qualified Chartered Accountant / lawyer.
                </p>
                <p className="text-muted-foreground leading-relaxed">
                  Privacy safeguard: store original IDs and agreements in your encrypted Vault (linked here, never duplicated) and enter only the last 4 digits of any ID number.
                </p>
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="min-h-[44px] sm:min-h-0 shrink-0"
              onClick={acknowledgeDisclaimer}
            >
              I understand
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-4 py-2.5 text-xs text-muted-foreground">
          <div className="flex items-center gap-2 min-w-0">
            <Info className="h-3.5 w-3.5 text-primary shrink-0" />
            <span>
              <strong className="text-foreground">India domestic guidance only</strong> — not legal or tax advice. Verified dates shown per task.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowDisclaimerDetails(true)}
            className="text-primary hover:underline font-medium shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
          >
            Read full notice
          </button>
        </div>
      )}

      {/* Offline Banner */}
      {isOffline && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>
              You appear to be offline. Personal plans require a server connection, but the generic 156-task playbook &amp; glossary are ready for offline reading.
            </span>
          </div>
          <Button size="sm" variant="outline" onClick={() => setShowOfflineModal(true)}>
            Open Offline Playbook
          </Button>
        </div>
      )}

      {/* Stale Reference Data (>90 days) Warning */}
      {referenceAudit && referenceAudit.staleRows > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              <strong>{referenceAudit.staleRows} reference rule(s)</strong> were last verified more than {REFERENCE_STALE_DAYS} days ago. Double-check official portals before relying on limits.
            </span>
          </div>
          <Link
            to="/admin/reference-data"
            className="font-medium text-amber-900 dark:text-amber-200 underline shrink-0"
          >
            Review in Admin Reference Data →
          </Link>
        </div>
      )}

      {/* Plan selector & top controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {bundle && bundle.plans.length > 0 && (
            <Select
              value={activePlan?.id ?? ''}
              onChange={(e) => {
                setSelectedPlanId(e.target.value);
                void loadBundle(e.target.value);
              }}
              aria-label="Select relocation plan"
              className="min-w-[200px] sm:min-w-[220px] min-h-[44px] sm:min-h-0"
            >
              {bundle.plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </Select>
          )}
          {activePlan && (activePlan.origin_city || activePlan.dest_city) && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span>
                {activePlan.origin_city || 'Origin'}
                {activePlan.origin_state ? `, ${activePlan.origin_state}` : ''} →{' '}
                {activePlan.dest_city || 'Destination'}
                {activePlan.dest_state ? `, ${activePlan.dest_state}` : ''}
              </span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={beginnerMode ? 'default' : 'outline'}
            size="sm"
            className="min-h-[44px] sm:min-h-0"
            onClick={toggleBeginnerMode}
            aria-pressed={beginnerMode}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>Beginner Mode: {beginnerMode ? 'On' : 'Off'}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="min-h-[44px] sm:min-h-0"
            onClick={() => setShowGlossaryModal(true)}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>Glossary</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="min-h-[44px] sm:min-h-0"
            onClick={() => setShowOfflineModal(true)}
          >
            <WifiOff className="h-3.5 w-3.5" />
            <span>Offline Guide</span>
          </Button>
          <Button size="sm" className="min-h-[44px] sm:min-h-0" onClick={() => setShowWizard(true)}>
            <Sparkles className="h-3.5 w-3.5" />
            <span>New Move Wizard</span>
          </Button>
          {activePlan && (
            <>
              <Button
                variant="outline"
                size="sm"
                className="min-h-[44px] sm:min-h-0"
                onClick={() => setShowAnchorsModal(true)}
              >
                <CalendarClock className="h-3.5 w-3.5" />
                <span>Edit Anchors</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="min-h-[44px] sm:min-h-0"
                onClick={() => setShowPrintModal(true)}
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Print Playbook</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="min-h-[44px] sm:min-h-0"
                onClick={() => setShowBinderModal(true)}
              >
                <FileArchive className="h-3.5 w-3.5" />
                <span>Relocation Binder</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="min-h-[44px] sm:min-h-0"
                onClick={() => void handleExportPlanBundle()}
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export JSON</span>
              </Button>
            </>
          )}
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleImportPlanFile(e)}
            className="hidden"
          />
          <Button
            variant="outline"
            size="sm"
            className="min-h-[44px] sm:min-h-0"
            onClick={() => importInputRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Import Bundle</span>
          </Button>
        </div>
      </div>

      {/* Main Content */}
      {loading && !bundle ? (
        <div className="space-y-3 animate-pulse">
          <div className="h-24 rounded-lg bg-muted" />
          <div className="h-64 rounded-lg bg-muted" />
        </div>
      ) : !activePlan ? (
        <Card className="p-8">
          <EmptyState
            title="Start your first India relocation plan"
            description="Answer 10 plain-language questions (one per screen, all skippable) to generate a tailored 9-phase playbook across notice, housing, F&F/EPF, movers, travel, and 30/60/90-day settling in."
            action={
              <Button onClick={() => setShowWizard(true)}>
                <Sparkles className="h-4 w-4" />
                <span>Launch 10-Question Wizard</span>
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <SegmentedTabs<WorkspaceTab>
            value={tab}
            onChange={setTab}
            options={[
              { value: 'overview', label: `Overview (${overallReadinessPct}%)` },
              { value: 'playbook', label: `Playbook (${tasks.length})` },
              { value: 'dependencies', label: 'Dependencies' },
              { value: 'costs', label: `Costs & Claims (${costs.length})` },
              { value: 'exit', label: 'Exit & Settlement' },
              { value: 'role_pay', label: 'Role & Pay' },
              { value: 'housing', label: 'Housing' },
              { value: 'move', label: 'Move & Transport' },
              { value: 'settle_in', label: 'Settle-in' },
              { value: 'joining', label: 'Joining & Access' },
              { value: 'automations', label: 'Automations & Sync' },
            ]}
          />

          {/* TAB 1: OVERVIEW */}
          {tab === 'overview' && (
            <div className="space-y-5">
              {/* Countdowns + Cost vs Budget */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {renderCountdown('Last Working Day', activePlan.last_working_day)}
                {renderCountdown(
                  activePlan.move_out_date ? 'Move-Out Date' : 'Move-In Date',
                  activePlan.move_out_date ?? activePlan.move_in_date,
                )}
                {renderCountdown('Joining Date', activePlan.joining_date)}
                <Card className="p-4">
                  <div className="text-xs text-muted-foreground">Cost vs Budget</div>
                  <div className="text-xl font-bold text-foreground tabular-nums mt-1">
                    {formatINR(costSummary.totalActual)}
                  </div>
                  <div className="text-xs text-muted-foreground tabular-nums mt-1">
                    of {formatINR(costSummary.budgetTotal)} budget · Est.{' '}
                    {formatINR(costSummary.totalEstimate)}
                  </div>
                </Card>
              </div>

              {/* Next 7 Days & Blocked Tasks */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                      <Calendar className="h-4 w-4 text-primary" />
                      <span>Next 7 Days &amp; Overdue</span>
                    </h3>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {next7Tasks.length} due
                    </span>
                  </div>
                  {next7Tasks.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-3">
                      Nothing urgent due in the next 7 days. Set anchor dates to schedule tasks automatically.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {next7Tasks.slice(0, 8).map((t) => {
                        const isOverdue = Boolean(t.due_date && t.due_date < todayIso);
                        return (
                          <li key={t.id} className="py-2.5 flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setActiveTaskId(t.id)}
                              className="text-left min-w-0 hover:text-primary"
                            >
                              <div className="text-sm font-medium text-foreground truncate">
                                {t.title}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                P{t.phase} · {OWNER_LABELS[t.owner]}
                              </div>
                            </button>
                            <span
                              className={`text-xs font-mono tabular-nums shrink-0 ${
                                isOverdue ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-muted-foreground'
                              }`}
                            >
                              {t.due_date}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Card>

                <Card className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4 text-red-500" />
                      <span>Blocked Tasks</span>
                    </h3>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {blockedTasks.length} blocked
                    </span>
                  </div>
                  {blockedTasks.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-3">
                      No blocked tasks right now.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {blockedTasks.map((t) => (
                        <li key={t.id} className="py-2.5 flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setActiveTaskId(t.id)}
                            className="text-left min-w-0 hover:text-primary"
                          >
                            <div className="text-sm font-medium text-foreground truncate">
                              {t.title}
                            </div>
                            <div className="text-xs text-red-600 dark:text-red-400 mt-0.5">
                              {t.blocked_reason || 'Blocked — click to add reason'}
                            </div>
                          </button>
                          <span className="text-xs text-muted-foreground shrink-0">P{t.phase}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>

              {/* 9-Phase Roadmap & Confidence Meter */}
              <Card className="overflow-hidden">
                <div className="border-b border-border px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      9-Phase Confidence Meter &amp; Readiness
                    </h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Each phase shows completion (<strong>Done + Skipped</strong>) and flags blocked or high-risk overdue tasks. Click any phase to open its Playbook checklist.
                    </p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-foreground font-semibold">
                    Overall: {overallReadinessPct}% ({totalCompletedTasks}/{tasks.length})
                  </span>
                </div>
                <div className="divide-y divide-border">
                  {readiness.map((r) => {
                    const barColor =
                      r.confidenceLevel === 'needs_attention'
                        ? 'bg-amber-500'
                        : r.confidenceLevel === 'high'
                          ? 'bg-emerald-600 dark:bg-emerald-500'
                          : 'bg-primary';
                    const confidenceTone =
                      r.confidenceLevel === 'needs_attention'
                        ? 'text-amber-700 dark:text-amber-300'
                        : r.confidenceLevel === 'high'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-muted-foreground';
                    return (
                      <button
                        key={r.phase}
                        type="button"
                        onClick={() => {
                          setPhaseFilter(String(r.phase));
                          setTab('playbook');
                        }}
                        className="w-full text-left px-4 py-3.5 hover:bg-muted/30 transition-colors space-y-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono text-xs text-muted-foreground w-5 shrink-0">
                              {r.phase}
                            </span>
                            <span className="text-sm font-medium text-foreground truncate">
                              {r.title}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className={`inline-flex items-center gap-1 text-xs font-medium ${confidenceTone}`}>
                              {r.confidenceLevel === 'needs_attention' ? (
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              ) : r.confidenceLevel === 'high' ? (
                                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                              ) : null}
                              <span>{r.confidenceLabel}</span>
                            </span>
                            <span className="text-xs font-mono tabular-nums font-semibold text-foreground w-10 text-right">
                              {r.scorePct}%
                            </span>
                          </div>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                          <div
                            className={`h-full transition-all ${barColor}`}
                            style={{ width: `${r.scorePct}%` }}
                          />
                        </div>
                        <p className="text-xs text-muted-foreground">{r.explanation}</p>
                      </button>
                    );
                  })}
                </div>
              </Card>
            </div>
          )}

          {/* TAB 2: PLAYBOOK */}
          {tab === 'playbook' && (
            <div className="space-y-4">
              {/* Filter Bar */}
              <Card className="p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                  <div className="lg:col-span-2 relative">
                    <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                    <Input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search tasks, steps, notes..."
                      className="pl-8"
                      aria-label="Search relocation tasks"
                    />
                  </div>
                  <Select
                    value={phaseFilter}
                    onChange={(e) => setPhaseFilter(e.target.value)}
                    aria-label="Filter by phase"
                  >
                    <option value="all">All Phases (0–8)</option>
                    {RELOCATION_PHASES.map((ph) => (
                      <option key={ph.id} value={String(ph.id)}>
                        {ph.id}. {ph.shortTitle}
                      </option>
                    ))}
                  </Select>
                  <Select
                    value={ownerFilter}
                    onChange={(e) => setOwnerFilter(e.target.value)}
                    aria-label="Filter by owner"
                  >
                    <option value="all">All Owners</option>
                    {(Object.keys(OWNER_LABELS) as RelocationTaskOwner[]).map((ow) => (
                      <option key={ow} value={ow}>
                        {OWNER_LABELS[ow]}
                      </option>
                    ))}
                  </Select>
                  <Select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    aria-label="Filter by status"
                  >
                    <option value="all">All Statuses</option>
                    {(Object.keys(STATUS_LABELS) as RelocationTaskStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {STATUS_LABELS[st]}
                      </option>
                    ))}
                  </Select>
                  <Select
                    value={dueFilter}
                    onChange={(e) => setDueFilter(e.target.value as DueFilter)}
                    aria-label="Filter by due window"
                  >
                    <option value="all">Any Due Date</option>
                    <option value="overdue">Overdue</option>
                    <option value="next7">Next 7 Days</option>
                    <option value="undated">Undated</option>
                  </Select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={moduleFilter}
                      onChange={(e) => setModuleFilter(e.target.value)}
                      className="h-8 text-xs w-44"
                      aria-label="Filter by linked module"
                    >
                      <option value="all">All Linked Modules</option>
                      {linkedModulesPresent.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </Select>
                    {(phaseFilter !== 'all' ||
                      ownerFilter !== 'all' ||
                      statusFilter !== 'all' ||
                      moduleFilter !== 'all' ||
                      dueFilter !== 'all' ||
                      searchQuery) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setPhaseFilter('all');
                          setOwnerFilter('all');
                          setStatusFilter('all');
                          setModuleFilter('all');
                          setDueFilter('all');
                          setSearchQuery('');
                        }}
                      >
                        Reset Filters
                      </Button>
                    )}
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setShowAddTask((v) => !v)}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Custom Task</span>
                  </Button>
                </div>
              </Card>

              {/* Inline Add Custom Task */}
              {showAddTask && (
                <Card className="p-4">
                  <form onSubmit={(e) => void handleCreateCustomTask(e)} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="sm:col-span-2">
                        <Label htmlFor="custom-task-title">Task Title</Label>
                        <Input
                          id="custom-task-title"
                          value={newTaskTitle}
                          onChange={(e) => setNewTaskTitle(e.target.value)}
                          placeholder="e.g., Cancel gym membership & collect deposit"
                          required
                        />
                      </div>
                      <div>
                        <Label htmlFor="custom-task-phase">Phase</Label>
                        <Select
                          id="custom-task-phase"
                          value={newTaskPhase}
                          onChange={(e) => setNewTaskPhase(e.target.value)}
                        >
                          {RELOCATION_PHASES.map((ph) => (
                            <option key={ph.id} value={String(ph.id)}>
                              {ph.id}. {ph.shortTitle}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="custom-task-owner">Owner</Label>
                        <Select
                          id="custom-task-owner"
                          value={newTaskOwner}
                          onChange={(e) => setNewTaskOwner(e.target.value as RelocationTaskOwner)}
                        >
                          {(Object.keys(OWNER_LABELS) as RelocationTaskOwner[]).map((ow) => (
                            <option key={ow} value={ow}>
                              {OWNER_LABELS[ow]}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="custom-task-due">Due Date</Label>
                        <Input
                          id="custom-task-due"
                          type="date"
                          value={newTaskDue}
                          onChange={(e) => setNewTaskDue(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="custom-task-risk">Risk</Label>
                        <Select
                          id="custom-task-risk"
                          value={newTaskRisk}
                          onChange={(e) => setNewTaskRisk(e.target.value as RelocationRiskLevel)}
                        >
                          <option value="low">Low</option>
                          <option value="medium">Medium</option>
                          <option value="high">High</option>
                        </Select>
                      </div>
                      <div className="sm:col-span-2">
                        <Label htmlFor="custom-task-why">Why it matters (optional)</Label>
                        <Input
                          id="custom-task-why"
                          value={newTaskWhy}
                          onChange={(e) => setNewTaskWhy(e.target.value)}
                          placeholder="Short plain-language reason..."
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => setShowAddTask(false)}>
                        Cancel
                      </Button>
                      <Button type="submit" size="sm" disabled={creatingTask}>
                        {creatingTask ? 'Adding...' : 'Save Task'}
                      </Button>
                    </div>
                  </form>
                </Card>
              )}

              {/* Bulk status bar */}
              {selectedTaskIds.length > 0 && (
                <Card className="p-3 bg-muted/40 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs font-medium text-foreground tabular-nums">
                    {selectedTaskIds.length} task(s) selected
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={bulkStatusTarget}
                      onChange={(e) => setBulkStatusTarget(e.target.value as RelocationTaskStatus)}
                      className="h-8 text-xs w-36"
                    >
                      {(Object.keys(STATUS_LABELS) as RelocationTaskStatus[]).map((st) => (
                        <option key={st} value={st}>
                          Set to {STATUS_LABELS[st]}
                        </option>
                      ))}
                    </Select>
                    {bulkStatusTarget === 'doing' && (
                      <Input
                        value={bulkOverrideReason}
                        onChange={(e) => setBulkOverrideReason(e.target.value)}
                        placeholder="Override reason (if deps open)"
                        className="h-8 text-xs w-52"
                      />
                    )}
                    <Button size="sm" onClick={() => void handleBulkStatus()}>
                      Apply Bulk Status
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setSelectedTaskIds([])}>
                      Clear
                    </Button>
                  </div>
                </Card>
              )}

              {/* Task list with drag-to-reorder */}
              <Card className="overflow-hidden">
                <div className="border-b border-border bg-muted/30 px-4 py-2.5 flex items-center justify-between text-xs text-muted-foreground">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={
                        filteredTasks.length > 0 &&
                        filteredTasks.every((t) => selectedTaskIds.includes(t.id))
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedTaskIds(filteredTasks.map((t) => t.id));
                        } else {
                          setSelectedTaskIds([]);
                        }
                      }}
                    />
                    <span>
                      Showing {filteredTasks.length} of {tasks.length} tasks · Drag handle to reorder
                    </span>
                  </label>
                  <span>Click any task for Beginner-mode guide</span>
                </div>

                {filteredTasks.length === 0 ? (
                  <div className="p-8 text-center text-sm text-muted-foreground">
                    No tasks match your active filters.
                  </div>
                ) : (
                  <div className="divide-y divide-border">
                    {filteredTasks.map((task) => {
                      const checked = selectedTaskIds.includes(task.id);
                      const isOverdue =
                        Boolean(task.due_date && task.due_date < todayIso) &&
                        task.status !== 'done' &&
                        task.status !== 'skipped';
                      const isExpanded = Boolean(expandedTaskIds[task.id]);

                      return (
                        <div
                          key={task.id}
                          draggable
                          onDragStart={() => setDragTaskId(task.id)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => void handleDropTask(task.id)}
                          className={`px-4 py-3 hover:bg-muted/20 transition-colors space-y-2.5 ${
                            dragTaskId === task.id ? 'opacity-50' : ''
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                              <span
                                className="mt-1 text-muted-foreground cursor-grab active:cursor-grabbing shrink-0 hidden sm:inline-flex"
                                title="Drag to reorder"
                              >
                                <GripVertical className="h-4 w-4" />
                              </span>
                              <input
                                type="checkbox"
                                className="mt-1.5 h-4 w-4 shrink-0"
                                checked={checked}
                                onChange={(e) =>
                                  setSelectedTaskIds((prev) =>
                                    e.target.checked
                                      ? [...prev, task.id]
                                      : prev.filter((id) => id !== task.id),
                                  )
                                }
                                aria-label={`Select ${task.title}`}
                              />
                              <div className="min-w-0 flex-1 space-y-1">
                                <button
                                  type="button"
                                  onClick={() => setActiveTaskId(task.id)}
                                  className="text-left min-w-0 w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                                >
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`h-2 w-2 rounded-full shrink-0 ${riskDotClass(task.risk_level)}`}
                                      title={`${task.risk_level} risk`}
                                    />
                                    <span
                                      className={`text-sm font-medium leading-snug ${statusTextClass(task.status)}`}
                                    >
                                      {task.title}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground mt-0.5">
                                    <span>
                                      P{task.phase} {RELOCATION_PHASE_MAP[task.phase]?.shortTitle}
                                    </span>
                                    <span>·</span>
                                    <span>{OWNER_LABELS[task.owner]}</span>
                                    {task.est_time && (
                                      <>
                                        <span>·</span>
                                        <span>{task.est_time}</span>
                                      </>
                                    )}
                                    {task.depends_on.length > 0 && (
                                      <>
                                        <span>·</span>
                                        <span>{task.depends_on.length} prereq(s)</span>
                                      </>
                                    )}
                                    {task.linked_module && (
                                      <>
                                        <span>·</span>
                                        <span className="font-mono">{task.linked_module}</span>
                                      </>
                                    )}
                                  </div>
                                </button>

                                {/* Beginner Mode prominent inline "What happens if I skip this" */}
                                {beginnerMode && task.skip_consequence && (
                                  <div className="flex items-start gap-1.5 text-xs text-muted-foreground pt-0.5">
                                    <ShieldAlert className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                                    <span>
                                      <strong className="text-foreground">If skipped:</strong>{' '}
                                      <GlossaryText text={task.skip_consequence} enabled={beginnerMode} />
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-end gap-2 shrink-0 pl-6 sm:pl-0">
                              <span
                                className={`text-xs font-mono tabular-nums ${
                                  isOverdue
                                    ? 'text-red-600 dark:text-red-400 font-semibold'
                                    : 'text-muted-foreground'
                                }`}
                              >
                                {task.due_date ?? 'Undated'}
                              </span>
                              <Select
                                value={task.status}
                                onChange={(e) =>
                                  void handlePatchTask(task.id, {
                                    status: e.target.value as RelocationTaskStatus,
                                  })
                                }
                                className="min-h-[44px] sm:min-h-0 sm:h-8 text-xs w-32"
                                aria-label={`Status for ${task.title}`}
                              >
                                {(Object.keys(STATUS_LABELS) as RelocationTaskStatus[]).map((st) => (
                                  <option key={st} value={st}>
                                    {STATUS_LABELS[st]}
                                  </option>
                                ))}
                              </Select>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="min-h-[44px] sm:min-h-0"
                                onClick={() =>
                                  setExpandedTaskIds((prev) => ({
                                    ...prev,
                                    [task.id]: !prev[task.id],
                                  }))
                                }
                                aria-expanded={isExpanded}
                              >
                                {isExpanded ? (
                                  <>
                                    <span>Less</span>
                                    <ChevronUp className="h-3.5 w-3.5" />
                                  </>
                                ) : (
                                  <>
                                    <span>Steps</span>
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  </>
                                )}
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                className="min-h-[44px] sm:min-h-0"
                                onClick={() => setActiveTaskId(task.id)}
                              >
                                Guide
                              </Button>
                            </div>
                          </div>

                          {/* Progressive Disclosure Inline Quick Steps */}
                          {isExpanded && (
                            <div className="ml-6 sm:ml-10 rounded-lg border border-border bg-muted/25 p-3 space-y-2 text-xs">
                              {task.why && (
                                <p className="text-foreground leading-relaxed">
                                  <strong>Why:</strong>{' '}
                                  <GlossaryText text={task.why} enabled={beginnerMode} />
                                </p>
                              )}
                              {task.how_steps.length > 0 && (
                                <ol className="list-decimal pl-5 space-y-1 text-muted-foreground">
                                  {task.how_steps.map((step, idx) => (
                                    <li key={idx}>
                                      <GlossaryText text={step} enabled={beginnerMode} />
                                    </li>
                                  ))}
                                </ol>
                              )}
                              <div className="flex items-center justify-between pt-1">
                                <span className="text-muted-foreground tabular-nums">
                                  Est. cost: {task.est_cost_range || '₹0'} · Verified{' '}
                                  {task.last_verified ?? 'Unverified'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setActiveTaskId(task.id)}
                                  className="text-primary hover:underline font-medium"
                                >
                                  Show full details, Ask-HR script &amp; links →
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* TAB 3: DEPENDENCIES */}
          {tab === 'dependencies' && (
            <RelocationDependenciesView
              tasks={tasks}
              onSelectTask={(t) => setActiveTaskId(t.id)}
              onPatchTask={handlePatchTask}
            />
          )}

          {/* TAB 4: COSTS & CLAIMS */}
          {tab === 'costs' && (
            <RelocationCostsView
              planId={activePlan.id}
              plan={activePlan}
              costs={costs}
              summary={costSummary}
              budgetCashFlow={integrationsSnapshot?.budgetCashFlow ?? null}
              onRefresh={async () => {
                await Promise.all([loadBundle(activePlan.id), loadIntegrations(activePlan.id)]);
              }}
            />
          )}

          {/* TAB 5: EXIT & SETTLEMENT */}
          {tab === 'exit' && (
            <ExitSettlementTab
              plan={activePlan}
              onPlanAnchorsSynced={() => loadBundle(activePlan.id)}
            />
          )}

          {/* TAB 6: ROLE & PAY */}
          {tab === 'role_pay' && (
            <RolePayTab
              plan={activePlan}
              onCostsSynced={() => loadBundle(activePlan.id)}
            />
          )}

          {/* TAB 7: HOUSING */}
          {tab === 'housing' && <HousingTab plan={activePlan} />}

          {/* TAB 8: MOVE & TRANSPORT */}
          {tab === 'move' && (
            <MoveTransportTab
              planId={activePlan.id}
              onParentRefresh={() => loadBundle(activePlan.id)}
            />
          )}

          {/* TAB 9: SETTLE-IN */}
          {tab === 'settle_in' && (
            <SettleInTab
              planId={activePlan.id}
              onParentRefresh={() => loadBundle(activePlan.id)}
            />
          )}

          {/* TAB 10: JOINING & ACCESS */}
          {tab === 'joining' && <JoiningAccessTab planId={activePlan.id} />}

          {/* TAB 11: AUTOMATIONS & CROSS-MODULE SYNC */}
          {tab === 'automations' && (
            <RelocationIntegrationsTab
              planId={activePlan.id}
              snapshot={integrationsSnapshot}
              loading={integrationsLoading}
              onRefresh={() => loadIntegrations(activePlan.id)}
              onParentRefresh={() => loadBundle(activePlan.id)}
            />
          )}
        </>
      )}

      {/* Modals & Drawer */}
      <RelocationWizardModal
        open={showWizard}
        templates={templates}
        onClose={() => setShowWizard(false)}
        onCreated={(newPlanId) => {
          setShowWizard(false);
          setSelectedPlanId(newPlanId);
          void loadBundle(newPlanId);
        }}
      />

      {activePlan && (
        <AnchorRecomputeModal
          open={showAnchorsModal}
          plan={activePlan}
          onClose={() => setShowAnchorsModal(false)}
          onApplied={() => {
            setShowAnchorsModal(false);
            void loadBundle(activePlan.id);
          }}
        />
      )}

      {activePlan && (
        <RelocationBinderModal
          open={showBinderModal}
          planId={activePlan.id}
          planTitle={activePlan.title}
          onClose={() => setShowBinderModal(false)}
        />
      )}

      {activePlan && (
        <PrintablePlaybookModal
          open={showPrintModal}
          plan={activePlan}
          tasks={tasks}
          onClose={() => setShowPrintModal(false)}
        />
      )}

      <RelocationGlossaryModal
        open={showGlossaryModal}
        onClose={() => setShowGlossaryModal(false)}
      />

      <OfflinePlaybookReaderModal
        open={showOfflineModal}
        isOffline={isOffline}
        onClose={() => setShowOfflineModal(false)}
      />

      <RelocationTaskDetailDrawer
        task={activeTask}
        allTasks={tasks}
        beginnerMode={beginnerMode}
        linkableRecords={integrationsSnapshot?.linkableRecords ?? null}
        onClose={() => setActiveTaskId(null)}
        onSaveTask={handlePatchTask}
        onDeleteTask={handleDeleteTask}
      />

      {/* Inline Dependency Override Modal (triggered from Playbook status dropdown) */}
      {inlineOverride && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Dependency Override Required"
        >
          <Card className="w-full max-w-md p-5 space-y-4 bg-card">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Prerequisite task(s) not finished yet
                </h3>
                <p className="text-xs text-muted-foreground mt-1">
                  <strong>{inlineOverride.taskTitle}</strong> cannot be moved to In Progress while these upstream tasks are open unless you record a reason:
                </p>
              </div>
            </div>
            <ul className="list-disc pl-6 text-xs text-foreground space-y-1">
              {inlineOverride.openDependencies.map((d) => (
                <li key={d.id}>
                  {d.title} ({d.status})
                </li>
              ))}
            </ul>
            <div>
              <Label htmlFor="inline-override-input">Override reason</Label>
              <Input
                id="inline-override-input"
                autoFocus
                value={inlineOverrideReason}
                onChange={(e) => setInlineOverrideReason(e.target.value)}
                placeholder="e.g., Received verbal HR confirmation..."
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setInlineOverride(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={inlineOverrideReason.trim().length < 3}
                onClick={async () => {
                  const res = await handlePatchTask(inlineOverride.taskId, {
                    status: 'doing',
                    override_reason: inlineOverrideReason.trim(),
                  });
                  if (res.ok) {
                    toast.success('Started task with written override reason.');
                    setInlineOverride(null);
                  }
                }}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Override &amp; Start</span>
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};

export const RelocationWorkspace: React.FC = () => {
  return (
    <ModuleShell moduleId="relocation">
      <RelocationWorkspaceInner />
    </ModuleShell>
  );
};

export default RelocationWorkspace;
