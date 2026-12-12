import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  FileLock2,
  Link2,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button, Input, Label, Select, Textarea } from '../../../components/ui/primitives';
import { REGISTRY_BY_ID } from '../../../core/registry';
import {
  RELOCATION_PHASE_MAP,
  detectUnmaskedIndianId,
  minimiseIdToLast4,
  type RelocationEvidenceLink,
  type RelocationTaskOwner,
  type RelocationTaskStatus,
} from '../../../lib/relocation-engine';
import { OWNER_LABELS, STATUS_LABELS, riskDotClass, type RelocationTaskDto } from './types';

interface RelocationTaskDetailDrawerProps {
  task: RelocationTaskDto | null;
  allTasks: RelocationTaskDto[];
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
  }, [task]);

  if (!task) return null;

  const phaseDef = RELOCATION_PHASE_MAP[task.phase];
  const linkedMod = task.linked_module ? REGISTRY_BY_ID[task.linked_module] : null;
  const upstreamDeps = (task.depends_on ?? [])
    .map((depId) => allTasks.find((t) => t.id === depId))
    .filter((t): t is RelocationTaskDto => Boolean(t));
  const openUpstreamDeps = upstreamDeps.filter((d) => d.status !== 'done' && d.status !== 'skipped');
  const piiError = detectUnmaskedIndianId(notes);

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
    >
      <div className="w-full max-w-2xl h-full bg-card border-l border-border flex flex-col shadow-xl">
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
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
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground shrink-0"
            aria-label="Close task drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Beginner-Mode Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Quick status / owner / due controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pb-5 border-b border-border">
            <div>
              <Label htmlFor="drawer-status">Status</Label>
              <Select
                id="drawer-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as RelocationTaskStatus)}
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

          {/* 1. Why this matters */}
          {task.why && (
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                <BookOpen className="h-3.5 w-3.5" />
                <span>Why this matters</span>
              </h3>
              <p className="text-sm text-foreground leading-relaxed">{task.why}</p>
            </section>
          )}

          {/* 2. Step-by-step */}
          {task.how_steps.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Steps to complete
              </h3>
              <ol className="list-decimal pl-5 space-y-1.5 text-sm text-foreground">
                {task.how_steps.map((s, idx) => (
                  <li key={idx} className="leading-relaxed">
                    {s}
                  </li>
                ))}
              </ol>
            </section>
          )}

          {/* 3. Documents needed */}
          {task.docs_needed.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                <FileLock2 className="h-3.5 w-3.5" />
                <span>Documents needed (store originals in Vault)</span>
              </h3>
              <ul className="list-disc pl-5 space-y-1 text-sm text-foreground">
                {task.docs_needed.map((doc, idx) => (
                  <li key={idx}>{doc}</li>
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
            <div className="grid grid-cols-2 gap-3">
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
                  <li key={idx}>{m}</li>
                ))}
              </ul>
            </section>
          )}

          {/* 6. What happens if I skip this */}
          {task.skip_consequence && (
            <section className="rounded-lg border border-border bg-muted/30 p-3.5 space-y-1">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                <span>What happens if I skip this</span>
              </h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {task.skip_consequence}
              </p>
            </section>
          )}

          {/* 7. Ask-HR script */}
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

          {/* 8. Official link (rendered ONLY when link_verified === true) & Reference Metadata */}
          <section className="rounded-lg border border-border p-3.5 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">Reference &amp; Verification</span>
              <span className="text-muted-foreground tabular-nums">
                v{task.template_version} · Verified {task.last_verified ?? 'Unverified'}
              </span>
            </div>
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
                Guidance only — no external official link is shown unless verified in reference data.
              </p>
            )}
          </section>

          {/* 9. Linked records & Vault evidence */}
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
          </section>

          {/* 10. Notes */}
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
        <div className="flex items-center justify-between border-t border-border px-6 py-4 bg-muted/20">
          <Button
            variant="ghost"
            size="sm"
            className="text-red-600 hover:text-red-700"
            onClick={() => void onDeleteTask(task.id).then(onClose)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Archive Task</span>
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => void handleSave()} disabled={saving || Boolean(piiError)}>
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
