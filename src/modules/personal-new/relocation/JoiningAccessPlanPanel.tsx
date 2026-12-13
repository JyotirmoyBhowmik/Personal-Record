import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  Clock,
  ExternalLink,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import {
  ACCESS_CATEGORY_LABELS,
  ACCESS_STATUS_LABELS,
  type AccessRequestCategory,
  type AccessRequestStatus,
  type Plan306090,
} from '../../../lib/relocation-joining-engine';
import type { AccessRequestDto } from './settleJoiningTypes';

interface Props {
  mode: 'access_log' | 'plan_30_60_90';
  planId: string;
  accessRequests: AccessRequestDto[];
  plan306090: Plan306090;
  recentJournalEntries: Array<{ id: string; title: string; entry_date: string }>;
  onRefresh: () => Promise<void>;
}

const SLA_LABEL: Record<AccessRequestDto['sla']['slaState'], { text: string; cls: string }> = {
  on_track: { text: 'On track', cls: 'text-emerald-600 dark:text-emerald-400' },
  due_soon: { text: 'Due soon', cls: 'text-amber-600 dark:text-amber-400 font-medium' },
  overdue: { text: 'Overdue', cls: 'text-red-600 dark:text-red-400 font-semibold' },
  completed: { text: 'Provisioned', cls: 'text-emerald-600 dark:text-emerald-400' },
  rejected: { text: 'Rejected', cls: 'text-muted-foreground' },
};

export const JoiningAccessPlanPanel: React.FC<Props> = ({
  mode,
  planId,
  accessRequests,
  plan306090,
  recentJournalEntries,
  onRefresh,
}) => {
  // Access request creation form
  const [sysName, setSysName] = useState('');
  const [sysCat, setSysCat] = useState<AccessRequestCategory>('core');
  const [ticketId, setTicketId] = useState('');
  const [reqOn, setReqOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [approver, setApprover] = useState('');
  const [slaDays, setSlaDays] = useState('3');
  const [privileged, setPrivileged] = useState(false);
  const [creatingReq, setCreatingReq] = useState(false);

  // Escalation modal
  const [escalatingReq, setEscalatingReq] = useState<AccessRequestDto | null>(null);
  const [escNote, setEscNote] = useState('');
  const [submittingEsc, setSubmittingEsc] = useState(false);

  // 30-60-90 state
  const [planState, setPlanState] = useState<Plan306090>(plan306090);
  const [saving306090, setSaving306090] = useState(false);
  const [loggingMilestone, setLoggingMilestone] = useState<string | null>(null);

  useEffect(() => {
    setPlanState(plan306090);
  }, [plan306090, planId]);

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sysName.trim()) return;
    setCreatingReq(true);
    try {
      const res = await apiFetch('/api/relocation/joining', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_access_request',
          planId,
          system_name: sysName.trim(),
          category: sysCat,
          ticket_id: ticketId.trim(),
          requested_on: reqOn,
          approver: approver.trim(),
          sla_days: Math.max(0, Number(slaDays) || 3),
          privileged: privileged || sysCat === 'privileged_it',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not log access request.');
        return;
      }
      toast.success(`Logged access request for ${sysName.trim()}.`);
      setSysName('');
      setTicketId('');
      setApprover('');
      setPrivileged(false);
      await onRefresh();
    } catch {
      toast.error('Network error logging access request.');
    } finally {
      setCreatingReq(false);
    }
  };

  const handlePatchRequest = async (id: string, patch: Record<string, unknown>) => {
    try {
      const res = await apiFetch('/api/relocation/joining', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'access_request', id, ...patch }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not update access request.');
        return;
      }
      await onRefresh();
    } catch {
      toast.error('Network error updating access request.');
    }
  };

  const handleDeleteRequest = async (id: string) => {
    try {
      const res = await apiFetch('/api/relocation/joining', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'access_request', id }),
      });
      if (!res.ok) {
        toast.error('Could not archive access request.');
        return;
      }
      toast.success('Archived access request.');
      await onRefresh();
    } catch {
      toast.error('Network error archiving access request.');
    }
  };

  const handleEscalate = async () => {
    if (!escalatingReq || escNote.trim().length < 2) return;
    setSubmittingEsc(true);
    try {
      const res = await apiFetch('/api/relocation/joining', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'escalate_access_request',
          planId,
          id: escalatingReq.id,
          escalation_notes: escNote.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not record escalation.');
        return;
      }
      toast.success(`Recorded escalation for ${escalatingReq.system_name}.`);
      setEscalatingReq(null);
      setEscNote('');
      await onRefresh();
    } catch {
      toast.error('Network error recording escalation.');
    } finally {
      setSubmittingEsc(false);
    }
  };

  const handleSave306090 = async () => {
    setSaving306090(true);
    try {
      const res = await apiFetch('/api/relocation/joining', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_joining_plan',
          planId,
          plan_30_60_90: planState,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not save 30-60-90 plan.');
        return;
      }
      toast.success('Saved 30-60-90 onboarding plan.');
      await onRefresh();
    } catch {
      toast.error('Network error saving 30-60-90 plan.');
    } finally {
      setSaving306090(false);
    }
  };

  const handleLogToWorkJournal = async (milestone: 'day30' | 'day60' | 'day90') => {
    setLoggingMilestone(milestone);
    try {
      // Persist edits first
      await apiFetch('/api/relocation/joining', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_joining_plan',
          planId,
          plan_30_60_90: planState,
        }),
      });

      const res = await apiFetch('/api/relocation/joining', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'log_checkin_to_work_journal',
          planId,
          milestone,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not log check-in to Work Journal.');
        return;
      }
      toast.success('Logged check-in entry to Work Journal.');
      await onRefresh();
    } catch {
      toast.error('Network error logging check-in.');
    } finally {
      setLoggingMilestone(null);
    }
  };

  if (mode === 'access_log') {
    const overdueReqs = accessRequests.filter((r) => r.sla.isOverdue);

    return (
      <div className="space-y-4">
        {overdueReqs.length > 0 && (
          <div className="flex items-start gap-2.5 rounded-lg border border-red-300 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 px-4 py-3 text-xs">
            <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div>
              <strong className="text-red-700 dark:text-red-300">
                {overdueReqs.length} access request(s) breached SLA:
              </strong>{' '}
              <span className="text-foreground">
                {overdueReqs.map((r) => `${r.system_name} (+${r.sla.overdueDays}d)`).join(', ')}. Follow up with the approver or log an escalation below.
              </span>
            </div>
          </div>
        )}

        {/* Log New Access Request */}
        <Card className="p-4">
          <form onSubmit={(e) => void handleCreateRequest(e)} className="space-y-3">
            <div className="text-xs font-semibold text-foreground">Log New Access Request</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <div className="lg:col-span-2">
                <Label htmlFor="acc-sys">System / Tool</Label>
                <Input
                  id="acc-sys"
                  value={sysName}
                  onChange={(e) => setSysName(e.target.value)}
                  placeholder="e.g., Prod AWS Read-Only, GitHub Org, Jira"
                  required
                />
              </div>
              <div>
                <Label htmlFor="acc-cat">Category</Label>
                <Select
                  id="acc-cat"
                  value={sysCat}
                  onChange={(e) => setSysCat(e.target.value as AccessRequestCategory)}
                >
                  {(Object.keys(ACCESS_CATEGORY_LABELS) as AccessRequestCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {ACCESS_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="acc-ticket">Ticket ID</Label>
                <Input
                  id="acc-ticket"
                  value={ticketId}
                  onChange={(e) => setTicketId(e.target.value)}
                  placeholder="RITM-1042"
                  className="font-mono"
                />
              </div>
              <div>
                <Label htmlFor="acc-approver">Approver</Label>
                <Input
                  id="acc-approver"
                  value={approver}
                  onChange={(e) => setApprover(e.target.value)}
                  placeholder="Manager / InfoSec"
                />
              </div>
              <div>
                <Label htmlFor="acc-sla">SLA (Days)</Label>
                <Input
                  id="acc-sla"
                  type="number"
                  min={0}
                  max={180}
                  value={slaDays}
                  onChange={(e) => setSlaDays(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div className="flex items-center gap-2">
                  <Label htmlFor="acc-reqon" className="mb-0 text-xs">
                    Requested On:
                  </Label>
                  <Input
                    id="acc-reqon"
                    type="date"
                    value={reqOn}
                    onChange={(e) => setReqOn(e.target.value)}
                    className="h-7 text-xs w-36 font-mono tabular-nums"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={privileged}
                    onChange={(e) => setPrivileged(e.target.checked)}
                  />
                  <span>Privileged / Production Access</span>
                </label>
              </div>
              <Button type="submit" size="sm" disabled={creatingReq}>
                <Plus className="h-3.5 w-3.5" />
                <span>{creatingReq ? 'Logging...' : 'Add Request'}</span>
              </Button>
            </div>
          </form>
        </Card>

        {/* Access Request Table */}
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-muted-foreground">
                  <th className="py-2.5 px-3 font-medium">System &amp; Ticket</th>
                  <th className="py-2.5 px-3 font-medium">Approver</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Requested</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">SLA Due</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">SLA Health</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {accessRequests.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-muted-foreground">
                      No access requests logged yet. Add VPN, SSO, Git, cloud, or PAM tickets above to track SLAs and overdue escalations.
                    </td>
                  </tr>
                ) : (
                  accessRequests.map((req) => {
                    const slaInfo = SLA_LABEL[req.sla.slaState];
                    return (
                      <tr key={req.id} className="hover:bg-muted/20">
                        <td className="py-2.5 px-3 min-w-[200px]">
                          <div className="font-medium text-foreground">
                            {req.system_name}
                            {req.privileged && (
                              <span className="ml-1.5 text-[11px] font-mono text-amber-600 dark:text-amber-400">
                                [PAM]
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground font-mono">
                            {ACCESS_CATEGORY_LABELS[req.category]}
                            {req.ticket_id ? ` · ${req.ticket_id}` : ''}
                          </div>
                          {req.escalated_on && (
                            <div className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">
                              Escalated {req.escalated_on}: {req.escalation_notes}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-muted-foreground">{req.approver || '—'}</td>
                        <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap text-muted-foreground">
                          {req.requested_on}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                          {req.sla_due_date} ({req.sla_days}d)
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1 ${slaInfo.cls}`}>
                            <Clock className="h-3 w-3" />
                            <span>
                              {req.sla.isOverdue
                                ? `Overdue +${req.sla.overdueDays}d`
                                : slaInfo.text}
                            </span>
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <Select
                            value={req.status}
                            onChange={(e) =>
                              void handlePatchRequest(req.id, {
                                status: e.target.value as AccessRequestStatus,
                              })
                            }
                            className="h-7 text-xs w-32"
                          >
                            {(Object.keys(ACCESS_STATUS_LABELS) as AccessRequestStatus[]).map((st) => (
                              <option key={st} value={st}>
                                {ACCESS_STATUS_LABELS[st]}
                              </option>
                            ))}
                          </Select>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {req.sla.isOverdue && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setEscalatingReq(req);
                                  setEscNote(
                                    req.escalation_notes ||
                                      `SLA breached by ${req.sla.overdueDays} day(s); following up with ${req.approver || 'IT Helpdesk'} on ${req.ticket_id || req.system_name}.`,
                                  );
                                }}
                              >
                                Escalate
                              </Button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteRequest(req.id)}
                              className="p-1 text-muted-foreground hover:text-destructive"
                              title="Archive request"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Escalation Modal */}
        {escalatingReq && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label="Escalate Overdue Access Request"
          >
            <Card className="w-full max-w-md p-5 space-y-4 bg-card">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Record Escalation — {escalatingReq.system_name}
                </h3>
                <p className="text-xs text-muted-foreground mt-1">
                  Ticket {escalatingReq.ticket_id || 'unnumbered'} is overdue by{' '}
                  <strong>{escalatingReq.sla.overdueDays} day(s)</strong> (SLA due{' '}
                  {escalatingReq.sla_due_date}).
                </p>
              </div>
              <div>
                <Label htmlFor="esc-note-input">Escalation Note / Who Was Contacted</Label>
                <Input
                  id="esc-note-input"
                  value={escNote}
                  onChange={(e) => setEscNote(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setEscalatingReq(null)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={submittingEsc || escNote.trim().length < 2}
                  onClick={() => void handleEscalate()}
                >
                  {submittingEsc ? 'Saving...' : 'Save Escalation'}
                </Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // MODE: 30-60-90 PLAN
  const phases: Array<{ key: 'day30' | 'day60' | 'day90'; title: string; subtitle: string }> = [
    { key: 'day30', title: 'First 30 Days — Learn & Stabilise', subtitle: 'Architecture, team norms, core access, early alignment' },
    { key: 'day60', title: 'Days 31–60 — Contribute & Ship', subtitle: 'Independent delivery, cross-team relationships, quick wins' },
    { key: 'day90', title: 'Days 61–90 — Own & Scale', subtitle: 'Measurable impact, documentation, probation / check-in review' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span>Track goals, stakeholders, quick wins, learning &amp; check-in dates.</span>
          <a
            href="/professional/productivity-knowledge/work-journal"
            className="inline-flex items-center gap-1 text-primary hover:underline"
          >
            <BookMarked className="h-3.5 w-3.5" />
            <span>Open Work Journal</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        <Button size="sm" disabled={saving306090} onClick={() => void handleSave306090()}>
          <Save className="h-3.5 w-3.5" />
          <span>{saving306090 ? 'Saving...' : 'Save 30-60-90 Plan'}</span>
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {phases.map((ph) => {
          const data = planState[ph.key];
          const updateField = <K extends keyof typeof data>(field: K, value: (typeof data)[K]) => {
            setPlanState((prev) => ({
              ...prev,
              [ph.key]: { ...prev[ph.key], [field]: value },
            }));
          };

          return (
            <Card key={ph.key} className="p-4 space-y-3 flex flex-col">
              <div className="border-b border-border pb-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">{ph.title}</h3>
                  <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={data.completed}
                      onChange={(e) => updateField('completed', e.target.checked)}
                    />
                    <span>Done</span>
                  </label>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">{ph.subtitle}</p>
              </div>

              <div className="space-y-2.5 flex-1 text-xs">
                <div>
                  <Label htmlFor={`p306090-date-${ph.key}`}>Check-in Date</Label>
                  <Input
                    id={`p306090-date-${ph.key}`}
                    type="date"
                    value={data.checkinDate}
                    onChange={(e) => updateField('checkinDate', e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div>
                  <Label htmlFor={`p306090-goals-${ph.key}`}>Goals</Label>
                  <textarea
                    id={`p306090-goals-${ph.key}`}
                    rows={3}
                    value={data.goals}
                    onChange={(e) => updateField('goals', e.target.value)}
                    placeholder="Key outcomes to deliver..."
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground"
                  />
                </div>
                <div>
                  <Label htmlFor={`p306090-stake-${ph.key}`}>Key Stakeholders</Label>
                  <textarea
                    id={`p306090-stake-${ph.key}`}
                    rows={2}
                    value={data.stakeholders}
                    onChange={(e) => updateField('stakeholders', e.target.value)}
                    placeholder="Manager, peers, partner teams..."
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground"
                  />
                </div>
                <div>
                  <Label htmlFor={`p306090-wins-${ph.key}`}>Quick Wins</Label>
                  <textarea
                    id={`p306090-wins-${ph.key}`}
                    rows={2}
                    value={data.quickWins}
                    onChange={(e) => updateField('quickWins', e.target.value)}
                    placeholder="Visible early contributions..."
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground"
                  />
                </div>
                <div>
                  <Label htmlFor={`p306090-learn-${ph.key}`}>Learning Focus</Label>
                  <textarea
                    id={`p306090-learn-${ph.key}`}
                    rows={2}
                    value={data.learning}
                    onChange={(e) => updateField('learning', e.target.value)}
                    placeholder="Systems, runbooks, domain context..."
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                {data.workJournalEntryId ? (
                  <a
                    href={`/professional/productivity-knowledge/work-journal?record=${data.workJournalEntryId}`}
                    className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 hover:underline"
                  >
                    <span>Logged in Work Journal</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="text-[11px] text-muted-foreground">Not logged yet</span>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={loggingMilestone === ph.key}
                  onClick={() => void handleLogToWorkJournal(ph.key)}
                >
                  <span>
                    {loggingMilestone === ph.key ? 'Logging...' : 'Log to Work Journal'}
                  </span>
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      {recentJournalEntries.length > 0 && (
        <Card className="p-4 space-y-2">
          <div className="text-xs font-semibold text-foreground">Recent Work Journal Entries</div>
          <ul className="divide-y divide-border text-xs">
            {recentJournalEntries.slice(0, 5).map((entry) => (
              <li key={entry.id} className="py-1.5 flex items-center justify-between gap-2">
                <a
                  href={`/professional/productivity-knowledge/work-journal?record=${entry.id}`}
                  className="text-foreground hover:text-primary truncate"
                >
                  {entry.title}
                </a>
                <span className="font-mono tabular-nums text-muted-foreground shrink-0">
                  {entry.entry_date}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
};
