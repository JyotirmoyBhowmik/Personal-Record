import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileLock2,
  Link2,
  Plus,
  ShieldAlert,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button, Input, Label, Select, Textarea } from '../../../components/ui/primitives';
import { REGISTRY_BY_ID } from '../../../core/registry';
import { apiFetch } from '../../../lib/csrf-client';
import {
  RELOCATION_PHASE_MAP,
  detectUnmaskedIndianId,
  minimiseIdToLast4,
  type RelocationEvidenceLink,
  type RelocationTaskOwner,
  type RelocationTaskStatus,
} from '../../../lib/relocation-engine';
import { isReferenceRowStale, REFERENCE_STALE_DAYS } from '../../../lib/relocation-reference-data';
import { GlossaryText } from './GlossaryText';
import {
  OWNER_LABELS,
  STATUS_LABELS,
  riskDotClass,
  type LinkableRecordsMap,
  type RelocationTaskDto,
} from './types';

interface PersistedRecordLink {
  id: string;
  fromModule: string;
  fromId: string;
  toModule: string;
  toId: string;
  kind: string;
  note?: string | null;
}

interface PersistedRecordTag {
  assignmentId: string;
  tagId: string;
  tagName: string;
  tagColor?: string;
}

const LINK_MODULE_OPTIONS: Array<{ value: string; label: string; route: string }> = [
  { value: 'vault', label: 'Documents (Vault)', route: '/personal/vault-health/vault' },
  { value: 'contacts', label: 'Contacts', route: '/personal/vault-health/vault' },
  { value: 'assets-items', label: 'Assets & Items', route: '/personal/home-things/assets-items' },
  { value: 'insurance', label: 'Insurance Policies', route: '/personal/money/insurance' },
  { value: 'vehicles', label: 'Vehicles', route: '/personal/home-things/vehicles' },
  { value: 'bills', label: 'Bills', route: '/personal/money/bills' },
  { value: 'travel', label: 'Trips (Travel)', route: '/personal/plan-learn/travel' },
  { value: 'loans', label: 'Loans', route: '/personal/money/loans' },
  { value: 'subscriptions', label: 'Subscriptions', route: '/personal/money/bills' },
];

interface RelocationTaskDetailDrawerProps {
  task: RelocationTaskDto | null;
  allTasks: RelocationTaskDto[];
  beginnerMode?: boolean;
  linkableRecords?: LinkableRecordsMap | null;
  onClose: () => void;
  onSaveTask: (
    taskId: string,
    patch: Record<string, unknown>,
  ) => Promise<{ ok: boolean; needsOverride?: boolean; openDependencies?: Array<{ id: string; title: string; status: string }> }>;
  onDeleteTask: (taskId: string) => Promise<void>;
}

export const RelocationTaskDetailDrawer: React.FC<RelocationTaskDetailDrawerProps> = ({
  task,
  allTasks,
  beginnerMode = true,
  linkableRecords,
  onClose,
  onSaveTask,
  onDeleteTask,
}) => {
  const [status, setStatus] = useState<RelocationTaskStatus>('todo');
  const [owner, setOwner] = useState<RelocationTaskOwner>('me');
  const [dueDate, setDueDate] = useState('');
  const [estCost, setEstCost] = useState('0');
  const [actualCost, setActualCost] = useState('0');
  const [blockedReason, setBlockedReason] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [notes, setNotes] = useState('');
  const [evidenceLinks, setEvidenceLinks] = useState<RelocationEvidenceLink[]>([]);
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkRef, setNewLinkRef] = useState('');
  const [newLinkModule, setNewLinkModule] = useState('vault');
  const [saving, setSaving] = useState(false);
  const [copiedHr, setCopiedHr] = useState(false);

  // Progressive disclosure: hide advanced details by default in Beginner Mode
  const [showAdvanced, setShowAdvanced] = useState(!beginnerMode);

  // Live Postgres record_links & global record_tags for this task
  const [dbLinks, setDbLinks] = useState<PersistedRecordLink[]>([]);
  const [dbTags, setDbTags] = useState<PersistedRecordTag[]>([]);
  const [linkTargetModule, setLinkTargetModule] = useState('vault');
  const [linkTargetRecordId, setLinkTargetRecordId] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [newTagInput, setNewTagInput] = useState('');
  const [tagBusy, setTagBusy] = useState(false);

  useEffect(() => {
    setShowAdvanced(!beginnerMode);
  }, [beginnerMode, task?.id]);

  useEffect(() => {
    if (!task) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [task, onClose]);

  useEffect(() => {
    if (!task) return;
    setStatus(task.status);
    setOwner(task.owner);
    setDueDate(task.due_date ?? '');
    setEstCost(String(task.est_cost ?? 0));
    setActualCost(String(task.actual_cost ?? 0));
    setBlockedReason(task.blocked_reason ?? '');
    setOverrideReason(task.override_reason ?? '');
    setNotes(task.notes ?? '');
    setEvidenceLinks(Array.isArray(task.evidence_links) ? task.evidence_links : []);
    setNewLinkLabel('');
    setNewLinkRef('');
    setLinkTargetRecordId('');
    setNewTagInput('');

    let cancelled = false;
    void (async () => {
      try {
        const [linksRes, tagsRes] = await Promise.all([
          apiFetch(`/api/links?module=relocation&recordId=${encodeURIComponent(task.id)}`),
          apiFetch(`/api/tags?module=relocation&recordId=${encodeURIComponent(task.id)}`),
        ]);
        if (!cancelled && linksRes.ok) {
          const lj = (await linksRes.json()) as { links?: PersistedRecordLink[] };
          setDbLinks(Array.isArray(lj.links) ? lj.links : []);
        }
        if (!cancelled && tagsRes.ok) {
          const tj = (await tagsRes.json()) as {
            records?: Array<{
              assignmentId?: string;
              id?: string;
              tagId?: string;
              tagName?: string;
              tagColor?: string;
            }>;
          };
          const mapped = (Array.isArray(tj.records) ? tj.records : []).map((r) => ({
            assignmentId: String(r.assignmentId || r.id || ''),
            tagId: String(r.tagId || ''),
            tagName: String(r.tagName || 'tag'),
            tagColor: r.tagColor,
          }));
          setDbTags(mapped);
        }
      } catch {
        // Non-blocking
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [task]);

  if (!task) return null;

  const pickerOptions = linkableRecords?.[linkTargetModule] ?? [];

  const handleCreateRecordLink = async () => {
    if (!linkTargetRecordId) {
      toast.error('Select a record to link.');
      return;
    }
    setLinkBusy(true);
    try {
      const picked = pickerOptions.find((o) => o.id === linkTargetRecordId);
      const res = await apiFetch('/api/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromModule: 'relocation',
          fromId: task.id,
          toModule: linkTargetModule,
          toId: linkTargetRecordId,
          kind: 'relocation_task',
          note: picked?.label ?? null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error || 'Could not create record link.');
        return;
      }
      setDbLinks((prev) => [
        ...prev,
        {
          id: String(data.id),
          fromModule: 'relocation',
          fromId: task.id,
          toModule: linkTargetModule,
          toId: linkTargetRecordId,
          kind: 'relocation_task',
          note: picked?.label ?? null,
        },
      ]);
      setLinkTargetRecordId('');
      toast.success(`Linked to ${picked?.label ?? linkTargetModule}.`);
    } catch {
      toast.error('Network error linking record.');
    } finally {
      setLinkBusy(false);
    }
  };

  const handleDeleteRecordLink = async (linkId: string) => {
    try {
      const res = await apiFetch(`/api/links?id=${encodeURIComponent(linkId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        toast.error('Could not remove record link.');
        return;
      }
      setDbLinks((prev) => prev.filter((l) => l.id !== linkId));
      toast.success('Removed record link.');
    } catch {
      toast.error('Network error removing record link.');
    }
  };

  const handleAssignTag = async () => {
    const clean = newTagInput.trim();
    if (!clean) return;
    setTagBusy(true);
    try {
      const res = await apiFetch('/api/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'assign',
          name: clean,
          moduleId: 'relocation',
          recordId: task.id,
          recordTitle: task.title.slice(0, 120),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error || 'Could not assign tag.');
        return;
      }
      setDbTags((prev) => [
        ...prev.filter((t) => t.assignmentId !== String(data.assignmentId)),
        {
          assignmentId: String(data.assignmentId),
          tagId: String(data.tagId),
          tagName: clean,
        },
      ]);
      setNewTagInput('');
      toast.success(`Tagged task with #${clean}.`);
    } catch {
      toast.error('Network error assigning tag.');
    } finally {
      setTagBusy(false);
    }
  };

  const handleRemoveTag = async (assignmentId: string) => {
    try {
      const res = await apiFetch(`/api/tags?assignmentId=${encodeURIComponent(assignmentId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) return;
      setDbTags((prev) => prev.filter((t) => t.assignmentId !== assignmentId));
    } catch {
      // ignore
    }
  };

  const phaseDef = RELOCATION_PHASE_MAP[task.phase];
  const linkedMod = task.linked_module ? REGISTRY_BY_ID[task.linked_module] : null;
  const upstreamDeps = (task.depends_on ?? [])
    .map((depId) => allTasks.find((t) => t.id === depId))
    .filter((t): t is RelocationTaskDto => Boolean(t));
  const openUpstreamDeps = upstreamDeps.filter((d) => d.status !== 'done' && d.status !== 'skipped');
  const piiError = detectUnmaskedIndianId(notes);
  const taskVerificationStale = isReferenceRowStale(task.last_verified ?? '').stale;

  const handleCopyHrScript = async () => {
    if (!task.ask_hr_script) return;
    try {
      await navigator.clipboard.writeText(task.ask_hr_script);
      setCopiedHr(true);
      toast.success('Copied Ask-HR script to clipboard.');
      setTimeout(() => setCopiedHr(false), 2000);
    } catch {
      toast.error('Could not copy script.');
    }
  };

  const handleAddEvidenceLink = () => {
    if (!newLinkLabel.trim()) {
      toast.error('Enter a document or record label.');
      return;
    }
    const mod = REGISTRY_BY_ID[newLinkModule];
    const masked = minimiseIdToLast4(newLinkRef);
    setEvidenceLinks((prev) => [
      ...prev,
      {
        label: newLinkLabel.trim(),
        moduleId: newLinkModule,
        route: mod?.route ?? '/personal/vault-health/vault',
        ...(masked ? { refLast4: masked } : {}),
      },
    ]);
    setNewLinkLabel('');
    setNewLinkRef('');
  };

  const handleSave = async () => {
    if (piiError) {
      toast.error(piiError);
      return;
    }
    if (status === 'doing' && openUpstreamDeps.length > 0 && overrideReason.trim().length < 3) {
      toast.error(
        'An upstream dependency is still open. Enter a brief override reason (at least 3 characters) to start early.',
      );
      return;
    }
    setSaving(true);
    try {
      const res = await onSaveTask(task.id, {
        status,
        owner,
        due_date: dueDate || null,
        est_cost: Number(estCost) || 0,
        actual_cost: Number(actualCost) || 0,
        blocked_reason: blockedReason.trim(),
        override_reason: overrideReason.trim(),
        evidence_links: evidenceLinks,
        notes: notes.trim(),
      });
      if (res.ok) {
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Task detail: ${task.title}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl h-full bg-card border-l border-border flex flex-col shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 sm:px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>
                Phase {task.phase} · {phaseDef?.title ?? 'Relocation'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5 capitalize">
                <span className={`h-2 w-2 rounded-full ${riskDotClass(task.risk_level)}`} />
                {task.risk_level} risk
              </span>
              {task.est_time && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{task.est_time}</span>
                </>
              )}
            </div>
            <h2 className="text-lg font-semibold text-foreground mt-1 leading-snug">
              {task.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Close task drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Beginner-Mode Body (Basic first, Advanced behind progressive disclosure) */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6">
          {/* Quick status / owner / due controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pb-5 border-b border-border">
            <div>
              <Label htmlFor="drawer-status">Status</Label>
              <Select
                id="drawer-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as RelocationTaskStatus)}
                className="min-h-[44px] sm:min-h-0"
              >
                {(Object.keys(STATUS_LABELS) as RelocationTaskStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {STATUS_LABELS[st]}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="drawer-owner">Owner</Label>
              <Select
                id="drawer-owner"
                value={owner}
                onChange={(e) => setOwner(e.target.value as RelocationTaskOwner)}
                className="min-h-[44px] sm:min-h-0"
              >
                {(Object.keys(OWNER_LABELS) as RelocationTaskOwner[]).map((ow) => (
                  <option key={ow} value={ow}>
                    {OWNER_LABELS[ow]}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="drawer-due">Due Date</Label>
              <Input
                id="drawer-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="min-h-[44px] sm:min-h-0"
              />
            </div>
          </div>

          {/* Open dependency warning & override reason */}
          {openUpstreamDeps.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  {openUpstreamDeps.length} upstream prerequisite(s) still open
                </span>
              </div>
              <ul className="text-xs text-muted-foreground list-disc pl-5 space-y-0.5">
                {openUpstreamDeps.map((d) => (
                  <li key={d.id}>
                    {d.title} ({STATUS_LABELS[d.status]})
                  </li>
                ))}
              </ul>
              {status === 'doing' && (
                <div className="pt-1">
                  <Label htmlFor="drawer-override">
                    Written override reason (required to start before prerequisites finish)
                  </Label>
                  <Input
                    id="drawer-override"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="e.g., HR confirmed verbal approval; starting movers booking early"
                  />
                </div>
              )}
            </div>
          )}

          {status === 'blocked' && (
            <div>
              <Label htmlFor="drawer-blocked-reason">Blocked Reason</Label>
              <Input
                id="drawer-blocked-reason"
                value={blockedReason}
                onChange={(e) => setBlockedReason(e.target.value)}
                placeholder="Waiting on landlord NOC / HR email..."
              />
            </div>
          )}

          {/* BASIC 1: Why this matters */}
          {task.why && (
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                <BookOpen className="h-3.5 w-3.5" />
                <span>Why this matters</span>
              </h3>
              <p className="text-sm text-foreground leading-relaxed">
                <GlossaryText text={task.why} enabled={beginnerMode} />
              </p>
            </section>
          )}

          {/* BASIC 2: Step-by-step */}
          {task.how_steps.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Steps to complete
              </h3>
              <ol className="list-decimal pl-5 space-y-2 text-sm text-foreground">
                {task.how_steps.map((s, idx) => (
                  <li key={idx} className="leading-relaxed">
                    <GlossaryText text={s} enabled={beginnerMode} />
                  </li>
                ))}
              </ol>
            </section>
          )}

          {/* BASIC 3: Prominent "What happens if I skip this" */}
          {task.skip_consequence && (
            <section className="rounded-lg border border-amber-500/35 bg-amber-500/5 p-3.5 space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground flex items-center gap-1.5">
                <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>What happens if I skip this</span>
              </h3>
              <p className="text-sm text-foreground leading-relaxed">
                <GlossaryText text={task.skip_consequence} enabled={beginnerMode} />
              </p>
            </section>
          )}

          {/* Progressive Disclosure Toggle for Advanced Details */}
          <div className="border-t border-border pt-4">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="w-full min-h-[44px] flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-4 py-2.5 text-sm font-medium text-foreground hover:bg-muted/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>
                {showAdvanced
                  ? 'Hide extra details (docs, mistakes, Ask-HR script, links)'
                  : 'Show more details (docs, mistakes, Ask-HR script, costs, links)'}
              </span>
              {showAdvanced ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
              )}
            </button>
          </div>

          {showAdvanced && (
            <div className="space-y-6">
              {/* 3. Documents needed */}
              {task.docs_needed.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                    <FileLock2 className="h-3.5 w-3.5" />
                    <span>Documents needed (store originals in Vault)</span>
                  </h3>
                  <ul className="list-disc pl-5 space-y-1 text-sm text-foreground">
                    {task.docs_needed.map((doc, idx) => (
                      <li key={idx}>
                        <GlossaryText text={doc} enabled={beginnerMode} />
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">
                    Upload PDFs/photos into{' '}
                    <Link to="/personal/vault-health/vault" className="underline text-primary">
                      Vault
                    </Link>{' '}
                    and link them below. Never paste full Aadhaar, PAN, or UAN numbers here.
                  </p>
                </section>
              )}

              {/* 4. Time & cost */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Time &amp; Cost Estimate
                </h3>
                <div className="text-xs text-muted-foreground">
                  Typical time: <strong className="text-foreground">{task.est_time || 'Varies'}</strong>{' '}
                  · Typical cost range:{' '}
                  <strong className="text-foreground">{task.est_cost_range || '₹0 / Varies'}</strong>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="drawer-est-cost">Your Estimate (₹)</Label>
                    <Input
                      id="drawer-est-cost"
                      type="number"
                      min={0}
                      value={estCost}
                      onChange={(e) => setEstCost(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="drawer-actual-cost">Actual Spend (₹)</Label>
                    <Input
                      id="drawer-actual-cost"
                      type="number"
                      min={0}
                      value={actualCost}
                      onChange={(e) => setActualCost(e.target.value)}
                    />
                  </div>
                </div>
              </section>

              {/* 5. Common mistakes */}
              {task.mistakes.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Common mistakes to avoid
                  </h3>
                  <ul className="list-disc pl-5 space-y-1 text-sm text-muted-foreground">
                    {task.mistakes.map((m, idx) => (
                      <li key={idx}>
                        <GlossaryText text={m} enabled={beginnerMode} />
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* 6. Ask-HR script */}
              {task.ask_hr_script && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Ask-HR / Landlord Script
                    </h3>
                    <Button variant="outline" size="sm" onClick={() => void handleCopyHrScript()}>
                      {copiedHr ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedHr ? 'Copied' : 'Copy script'}</span>
                    </Button>
                  </div>
                  <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs font-mono text-foreground whitespace-pre-wrap leading-relaxed">
                    {task.ask_hr_script}
                  </div>
                </section>
              )}

              {/* 7. Official link & Reference Metadata */}
              <section className="rounded-lg border border-border p-3.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">Reference &amp; Verification</span>
                  <span className="text-muted-foreground tabular-nums">
                    v{task.template_version} · Verified {task.last_verified ?? 'Unverified'}
                  </span>
                </div>
                {taskVerificationStale && (
                  <div className="flex items-start gap-1.5 text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Reference date is older than {REFERENCE_STALE_DAYS} days — verify current portal rules or update in Admin Reference Data.
                    </span>
                  </div>
                )}
                {task.source && <p className="text-muted-foreground">Source: {task.source}</p>}
                {task.link_verified && task.official_link ? (
                  <a
                    href={task.official_link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-primary hover:underline font-medium"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Open verified official portal</span>
                  </a>
                ) : (
                  <p className="text-muted-foreground">
                    Guidance only — no external link is shown unless verified on an official Indian government or regulator domain.
                  </p>
                )}
              </section>

              {/* 8. Linked records & Vault evidence */}
              <section className="space-y-3 border-t border-border pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                    <Link2 className="h-3.5 w-3.5" />
                    <span>Linked Records &amp; Vault Evidence</span>
                  </h3>
                  {linkedMod && (
                    <Link
                      to={linkedMod.route}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      Open {linkedMod.title} →
                    </Link>
                  )}
                </div>

                {evidenceLinks.length > 0 && (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {evidenceLinks.map((lnk, idx) => (
                      <li
                        key={`${lnk.label}-${idx}`}
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-foreground">{lnk.label}</span>
                          {lnk.refLast4 && (
                            <span className="ml-2 font-mono text-muted-foreground">{lnk.refLast4}</span>
                          )}
                          {lnk.route && (
                            <Link to={lnk.route} className="ml-2 text-primary hover:underline">
                              Open
                            </Link>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setEvidenceLinks((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-muted-foreground hover:text-red-600 p-1"
                          aria-label="Remove linked record"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Input
                    value={newLinkLabel}
                    onChange={(e) => setNewLinkLabel(e.target.value)}
                    placeholder="Document label (e.g., Lease PDF)"
                  />
                  <Input
                    value={newLinkRef}
                    onChange={(e) => setNewLinkRef(e.target.value)}
                    placeholder="Ref / last 4 digits (auto-masked)"
                  />
                  <div className="flex gap-2">
                    <Select
                      value={newLinkModule}
                      onChange={(e) => setNewLinkModule(e.target.value)}
                      className="flex-1"
                    >
                      <option value="vault">Vault</option>
                      <option value="income-payslips">Income &amp; Payslips</option>
                      <option value="tax-tds">Tax &amp; TDS</option>
                      <option value="insurance">Insurance</option>
                      <option value="vehicles">Vehicles</option>
                      <option value="bills">Bills</option>
                      <option value="travel">Travel</option>
                      <option value="health">Health</option>
                    </Select>
                    <Button type="button" variant="outline" size="sm" onClick={handleAddEvidenceLink}>
                      <Plus className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                {/* Platform record_links */}
                <div className="pt-3 border-t border-border/70 space-y-2">
                  <div className="text-xs font-medium text-foreground">
                    Platform Record Links (Saved across Personal-Record)
                  </div>
                  {dbLinks.length > 0 && (
                    <ul className="divide-y divide-border rounded-lg border border-border">
                      {dbLinks.map((lnk) => {
                        const otherMod = lnk.fromModule === 'relocation' && lnk.fromId === task.id ? lnk.toModule : lnk.fromModule;
                        const otherId = lnk.fromModule === 'relocation' && lnk.fromId === task.id ? lnk.toId : lnk.fromId;
                        const modMeta = LINK_MODULE_OPTIONS.find((m) => m.value === otherMod);
                        return (
                          <li key={lnk.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                            <div className="min-w-0">
                              <span className="font-mono text-[11px] text-muted-foreground mr-2">
                                {modMeta?.label ?? otherMod}
                              </span>
                              <span className="font-medium text-foreground">
                                {lnk.note || otherId.slice(0, 8)}
                              </span>
                              {modMeta && (
                                <Link to={modMeta.route} className="ml-2 text-primary hover:underline">
                                  Open
                                </Link>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleDeleteRecordLink(lnk.id)}
                              className="text-muted-foreground hover:text-red-600 p-1"
                              aria-label="Remove platform record link"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Select
                      value={linkTargetModule}
                      onChange={(e) => {
                        setLinkTargetModule(e.target.value);
                        setLinkTargetRecordId('');
                      }}
                      aria-label="Target module for record link"
                    >
                      {LINK_MODULE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </Select>
                    <div className="sm:col-span-2 flex gap-2">
                      <Select
                        value={linkTargetRecordId}
                        onChange={(e) => setLinkTargetRecordId(e.target.value)}
                        aria-label="Select record to link"
                        className="flex-1"
                      >
                        <option value="">
                          {pickerOptions.length > 0
                            ? `Choose record (${pickerOptions.length})...`
                            : 'No records in module yet'}
                        </option>
                        {pickerOptions.map((rec) => (
                          <option key={rec.id} value={rec.id}>
                            {rec.label}
                            {rec.sub ? ` · ${rec.sub}` : ''}
                          </option>
                        ))}
                      </Select>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={linkBusy || !linkTargetRecordId}
                        onClick={() => void handleCreateRecordLink()}
                      >
                        Link
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Global Tags */}
                <div className="pt-3 border-t border-border/70 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <Tag className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Global Tags</span>
                  </div>
                  {dbTags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {dbTags.map((t) => (
                        <span
                          key={t.assignmentId}
                          className="inline-flex items-center gap-1 rounded border border-border bg-muted/40 px-2 py-0.5 text-xs text-foreground"
                        >
                          <span>#{t.tagName}</span>
                          <button
                            type="button"
                            onClick={() => void handleRemoveTag(t.assignmentId)}
                            className="text-muted-foreground hover:text-red-600"
                            aria-label={`Remove tag ${t.tagName}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <Input
                      value={newTagInput}
                      onChange={(e) => setNewTagInput(e.target.value)}
                      placeholder="Add tag (e.g., tax-hra, urgent-hr, rto-noc)"
                      className="flex-1"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={tagBusy || !newTagInput.trim()}
                      onClick={() => void handleAssignTag()}
                    >
                      Add Tag
                    </Button>
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* Personal Notes (always visible for quick capture) */}
          <section className="space-y-1.5">
            <Label htmlFor="drawer-notes">Personal Notes (last-4 digits only for IDs)</Label>
            <Textarea
              id="drawer-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Track email dates, ticket numbers, or follow-up details..."
            />
            {piiError && (
              <p className="text-xs text-red-600 dark:text-red-400">{piiError}</p>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 sm:px-6 py-4 bg-muted/20">
          <Button
            variant="ghost"
            size="sm"
            className="text-red-600 hover:text-red-700 min-h-[44px] sm:min-h-0"
            onClick={() => void onDeleteTask(task.id).then(onClose)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Archive Task</span>
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="min-h-[44px] sm:min-h-0" onClick={onClose}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="min-h-[44px] sm:min-h-0"
              onClick={() => void handleSave()}
              disabled={saving || Boolean(piiError)}
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
