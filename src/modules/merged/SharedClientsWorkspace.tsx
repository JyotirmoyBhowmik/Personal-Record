import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Check,
  Clock,
  FileText,
  GitMerge,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, Input, Label, Select, Textarea } from '../../components/ui/primitives';
import { StructuredCollectionPanel } from '../shared/StructuredRecordModule';
import { usePostgresCollection } from '../../hooks/usePostgresCollection';
import { apiFetch } from '../../lib/csrf-client';
import {
  buildMergedClientPayload,
  detectClientDuplicates,
  type SharedClientRecord,
} from './sharedClientsEngine';
import {
  computeProjectBillingSummary,
  type TimeEntryLike,
} from '../../lib/engines/professionalModulesEngine';
import { formatINR } from '../../lib/utils';

interface MergeCandidateRow {
  id: string;
  primaryClientId: string;
  duplicateClientId: string;
  matchReason: string;
  confidence: number | string;
  status: 'pending' | 'merged' | 'dismissed';
}

interface ProjectRow {
  id: string;
  clientId?: string | null;
  projectName: string;
  scopeSummary?: string | null;
  billingType?: string;
  hourlyRateInr?: number | string;
  gstRatePct?: number | string;
  hsnSacCode?: string;
  retainerOrBudget?: number | string;
  startDate?: string | null;
  dueDate?: string | null;
  status: string;
}

interface TimeEntryRow extends TimeEntryLike {
  clientId?: string | null;
  endedAt?: string | null;
  isRunning?: boolean;
}

const MergeReviewPanel: React.FC = () => {
  const [clients, setClients] = useState<SharedClientRecord[]>([]);
  const [candidates, setCandidates] = useState<MergeCandidateRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [cRes, mRes] = await Promise.all([
        apiFetch('/api/clients-projects?pageSize=250'),
        apiFetch('/api/client-merge-candidates?pageSize=100'),
      ]);
      if (cRes.ok) {
        const cj = await cRes.json();
        setClients(Array.isArray(cj.items) ? cj.items : Array.isArray(cj.data) ? cj.data : []);
      }
      if (mRes.ok) {
        const mj = await mRes.json();
        const rows: MergeCandidateRow[] = Array.isArray(mj.items) ? mj.items : Array.isArray(mj.data) ? mj.data : [];
        setCandidates(rows.filter((r) => r.status === 'pending'));
      }
    } catch {
      // Ignore initial load error
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const clientById = useMemo(() => {
    const map = new Map<string, SharedClientRecord>();
    for (const c of clients) map.set(c.id, c);
    return map;
  }, [clients]);

  const reviewItems = useMemo(() => {
    const live = detectClientDuplicates(clients);
    const seenPairs = new Set<string>();
    const out: Array<{
      key: string;
      candidateId?: string;
      primary: SharedClientRecord;
      duplicate: SharedClientRecord;
      matchReason: string;
      confidence: number;
    }> = [];

    for (const cand of candidates) {
      const p = clientById.get(cand.primaryClientId);
      const d = clientById.get(cand.duplicateClientId);
      if (!p || !d) continue;
      const pairKey = [p.id, d.id].sort().join('::');
      seenPairs.add(pairKey);
      out.push({
        key: cand.id,
        candidateId: cand.id,
        primary: p,
        duplicate: d,
        matchReason: cand.matchReason,
        confidence: Number(cand.confidence || 0.75),
      });
    }

    for (const prop of live) {
      const pairKey = [prop.primaryId, prop.duplicateId].sort().join('::');
      if (seenPairs.has(pairKey)) continue;
      const p = clientById.get(prop.primaryId);
      const d = clientById.get(prop.duplicateId);
      if (!p || !d) continue;
      seenPairs.add(pairKey);
      out.push({
        key: pairKey,
        primary: p,
        duplicate: d,
        matchReason: prop.matchReason,
        confidence: prop.confidence,
      });
    }

    return out;
  }, [candidates, clients, clientById]);

  const handleApproveMerge = async (item: (typeof reviewItems)[number]) => {
    setBusyId(item.key);
    try {
      const mergedPayload = buildMergedClientPayload(item.primary, item.duplicate);
      const patchRes = await apiFetch(`/api/clients-projects/${item.primary.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mergedPayload),
      });
      if (!patchRes.ok) throw new Error(`Failed to update primary client (HTTP ${patchRes.status})`);
      await apiFetch(`/api/clients-projects/${item.duplicate.id}`, { method: 'DELETE' });
      if (item.candidateId) {
        await apiFetch(`/api/client-merge-candidates/${item.candidateId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'merged' }),
        });
      }
      toast.success(`Merged "${item.duplicate.clientName}" into "${item.primary.clientName}".`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Merge failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (item: (typeof reviewItems)[number]) => {
    setBusyId(item.key);
    try {
      if (item.candidateId) {
        await apiFetch(`/api/client-merge-candidates/${item.candidateId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'dismissed' }),
        });
      }
      toast.success('Dismissed duplicate candidate.');
      await loadData();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitMerge className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold text-foreground">
            Client &amp; Supplier Merge Review ({reviewItems.length} pending)
          </h3>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => void loadData()}>
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Rescan</span>
        </Button>
      </div>

      {reviewItems.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No ambiguous duplicate clients or suppliers detected.
        </p>
      ) : (
        <div className="space-y-3">
          {reviewItems.map((item) => (
            <div key={item.key} className="rounded-lg border border-border bg-muted/20 p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge tone="warn">{item.matchReason.replace(/_/g, ' ')}</Badge>
                  <span className="text-muted-foreground">Confidence: {Math.round(item.confidence * 100)}%</span>
                </div>
                <div className="flex items-center gap-2">
                  <Button type="button" size="sm" onClick={() => void handleApproveMerge(item)} disabled={busyId === item.key}>
                    <Check className="h-3.5 w-3.5" />
                    <span>Merge</span>
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => void handleDismiss(item)} disabled={busyId === item.key}>
                    <X className="h-3.5 w-3.5" />
                    <span>Dismiss</span>
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded border border-emerald-500/30 bg-emerald-500/5 p-2.5">
                  <div className="font-semibold">Keep: {item.primary.clientName}</div>
                  <div className="text-muted-foreground">GSTIN: {item.primary.gstin || '—'} · {item.primary.email || '—'}</div>
                </div>
                <div className="rounded border border-amber-500/30 bg-amber-500/5 p-2.5">
                  <div className="font-semibold">Archive: {item.duplicate.clientName}</div>
                  <div className="text-muted-foreground">GSTIN: {item.duplicate.gstin || '—'} · {item.duplicate.email || '—'}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
};

const ProjectsAndTimePanel: React.FC = () => {
  const clientsCol = usePostgresCollection<SharedClientRecord>('clients-projects', { pageSize: 200 });
  const projectsCol = usePostgresCollection<ProjectRow>('business-projects', { pageSize: 200 });
  const timeCol = usePostgresCollection<TimeEntryRow>('project-time-entries', { pageSize: 200 });

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [invoicingId, setInvoicingId] = useState<string | null>(null);
  const [lastInvoice, setLastInvoice] = useState<{ invoiceNumber: string; totalAmount: number } | null>(null);

  const runningEntry = useMemo(() => timeCol.items.find((e) => e.isRunning), [timeCol.items]);

  useEffect(() => {
    if (!runningEntry) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [runningEntry]);

  // Project form
  const [projForm, setProjForm] = useState({
    clientId: '',
    projectName: '',
    billingType: 'hourly',
    hourlyRateInr: '3500',
    retainerOrBudget: '0',
    gstRatePct: '18',
    hsnSacCode: '998314',
    dueDate: '',
    scopeSummary: '',
    status: 'in_progress',
  });

  // Time entry / timer form
  const [timeForm, setTimeForm] = useState({
    projectId: '',
    description: '',
    durationMinutes: '60',
    billable: true,
  });

  const clientMap = useMemo(() => new Map(clientsCol.items.map((c) => [c.id, c])), [clientsCol.items]);
  const projectMap = useMemo(() => new Map(projectsCol.items.map((p) => [p.id, p])), [projectsCol.items]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projForm.projectName.trim()) return toast.error('Project name is required.');
    await projectsCol.createItem({
      clientId: projForm.clientId || null,
      projectName: projForm.projectName.trim(),
      billingType: projForm.billingType,
      hourlyRateInr: Number(projForm.hourlyRateInr || 0),
      retainerOrBudget: Number(projForm.retainerOrBudget || 0),
      gstRatePct: Number(projForm.gstRatePct || 18),
      hsnSacCode: projForm.hsnSacCode.trim() || '998314',
      dueDate: projForm.dueDate || null,
      scopeSummary: projForm.scopeSummary.trim() || null,
      status: projForm.status,
    });
    setProjForm({
      clientId: '',
      projectName: '',
      billingType: 'hourly',
      hourlyRateInr: '3500',
      retainerOrBudget: '0',
      gstRatePct: '18',
      hsnSacCode: '998314',
      dueDate: '',
      scopeSummary: '',
      status: 'in_progress',
    });
    toast.success('Project created.');
  };

  const handleStartTimer = async () => {
    if (!timeForm.projectId) return toast.error('Select a project before starting the timer.');
    if (runningEntry) return toast.error('Stop the currently running timer first.');
    const proj = projectMap.get(timeForm.projectId);
    await timeCol.createItem({
      projectId: timeForm.projectId,
      clientId: proj?.clientId ?? null,
      description: timeForm.description.trim() || `${proj?.projectName || 'Project'} work session`,
      startedAt: new Date().toISOString(),
      durationMinutes: 0,
      billable: timeForm.billable,
      hourlyRateInr: Number(proj?.hourlyRateInr || 0),
      isRunning: true,
      status: 'running',
    });
    setTimeForm((prev) => ({ ...prev, description: '' }));
    toast.success('Live timer started.');
  };

  const handleStopTimer = async () => {
    if (!runningEntry) return;
    const elapsedMin = Math.max(
      1,
      Math.round((Date.now() - new Date(runningEntry.startedAt).getTime()) / 60_000),
    );
    await timeCol.updateItem(runningEntry.id, {
      endedAt: new Date().toISOString(),
      durationMinutes: elapsedMin,
      isRunning: false,
      status: 'logged',
    });
    toast.success(`Timer stopped (${elapsedMin} min logged).`);
  };

  const handleLogManualTime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!timeForm.projectId) return toast.error('Select a project.');
    if (!timeForm.description.trim()) return toast.error('Work description is required.');
    const mins = Math.max(1, Math.round(Number(timeForm.durationMinutes || 0)));
    const proj = projectMap.get(timeForm.projectId);
    await timeCol.createItem({
      projectId: timeForm.projectId,
      clientId: proj?.clientId ?? null,
      description: timeForm.description.trim(),
      startedAt: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      durationMinutes: mins,
      billable: timeForm.billable,
      hourlyRateInr: Number(proj?.hourlyRateInr || 0),
      isRunning: false,
      status: 'logged',
    });
    setTimeForm((prev) => ({ ...prev, description: '' }));
    toast.success(`Logged ${mins} min.`);
  };

  const handleCreateInvoiceFromUnbilled = async (projectId: string) => {
    setInvoicingId(projectId);
    try {
      const res = await apiFetch('/api/projects/create-invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        invoice?: { invoiceNumber: string; totalAmount: number; entryCount: number };
        error?: { message?: string };
      };
      if (!res.ok || !json.invoice) {
        throw new Error(json.error?.message || `Invoice creation failed (HTTP ${res.status})`);
      }
      setLastInvoice({ invoiceNumber: json.invoice.invoiceNumber, totalAmount: json.invoice.totalAmount });
      toast.success(
        `Draft GST Invoice ${json.invoice.invoiceNumber} (${formatINR(json.invoice.totalAmount)}) created from ${json.invoice.entryCount} unbilled entries.`,
      );
      await timeCol.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to create GST invoice.');
    } finally {
      setInvoicingId(null);
    }
  };

  const runningSeconds = runningEntry
    ? Math.max(0, Math.floor((nowMs - new Date(runningEntry.startedAt).getTime()) / 1000))
    : 0;
  const formatElapsed = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className="space-y-5">
      {lastInvoice && (
        <Card className="p-3.5 border-emerald-500/40 bg-emerald-500/5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>
            Created draft GST Invoice <strong className="font-mono">{lastInvoice.invoiceNumber}</strong> for{' '}
            <strong>{formatINR(lastInvoice.totalAmount)}</strong>.
          </span>
          <Link to="/professional/business/gst-invoice" className="text-primary font-semibold hover:underline">
            Open in GST Invoice →
          </Link>
        </Card>
      )}

      {/* Live Timer & Quick Time Logger */}
      <Card className="p-4 space-y-3 border-primary/20 bg-primary/[0.02]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">Time Tracker (Live Timer &amp; Manual Entry)</h3>
          </div>
          {runningEntry && (
            <div className="flex items-center gap-2">
              <Badge tone="warn">RUNNING · {formatElapsed(runningSeconds)}</Badge>
              <Button type="button" size="sm" variant="outline" onClick={() => void handleStopTimer()}>
                <Square className="h-3.5 w-3.5" />
                <span>Stop &amp; Log</span>
              </Button>
            </div>
          )}
        </div>
        <form onSubmit={(e) => void handleLogManualTime(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
          <div className="lg:col-span-2">
            <Label>Project</Label>
            <Select value={timeForm.projectId} onChange={(e) => setTimeForm({ ...timeForm, projectId: e.target.value })}>
              <option value="">Select Project...</option>
              {projectsCol.items.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectName} ({formatINR(Number(p.hourlyRateInr || 0))}/hr)
                </option>
              ))}
            </Select>
          </div>
          <div className="lg:col-span-2">
            <Label>Task Description</Label>
            <Input
              value={timeForm.description}
              onChange={(e) => setTimeForm({ ...timeForm, description: e.target.value })}
              placeholder="Firewall cutover, architecture review..."
            />
          </div>
          <div>
            <Label>Minutes (Manual)</Label>
            <Input
              type="number"
              min={1}
              value={timeForm.durationMinutes}
              onChange={(e) => setTimeForm({ ...timeForm, durationMinutes: e.target.value })}
            />
          </div>
          <div className="flex items-center gap-1.5">
            {!runningEntry && (
              <Button type="button" size="sm" variant="outline" onClick={() => void handleStartTimer()}>
                <Play className="h-3.5 w-3.5" />
                <span>Start</span>
              </Button>
            )}
            <Button type="submit" size="sm">
              <Plus className="h-3.5 w-3.5" />
              <span>Log</span>
            </Button>
          </div>
        </form>
        <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
          <input
            type="checkbox"
            checked={timeForm.billable}
            onChange={(e) => setTimeForm({ ...timeForm, billable: e.target.checked })}
          />
          <span>Billable time entry</span>
        </label>
      </Card>

      {/* Create Project */}
      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-semibold text-foreground">New Client Project</h3>
        <form onSubmit={(e) => void handleCreateProject(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <Label>Client (Shared Directory)</Label>
            <Select value={projForm.clientId} onChange={(e) => setProjForm({ ...projForm, clientId: e.target.value })}>
              <option value="">Select Client...</option>
              {clientsCol.items.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.clientName} {c.company ? `(${c.company})` : ''}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Project Name</Label>
            <Input
              value={projForm.projectName}
              onChange={(e) => setProjForm({ ...projForm, projectName: e.target.value })}
              placeholder="Zero-Trust Migration Phase 1"
              required
            />
          </div>
          <div>
            <Label>Billing Model</Label>
            <Select value={projForm.billingType} onChange={(e) => setProjForm({ ...projForm, billingType: e.target.value })}>
              <option value="hourly">Hourly</option>
              <option value="fixed">Fixed Price</option>
              <option value="retainer">Monthly Retainer</option>
            </Select>
          </div>
          <div>
            <Label>Hourly Rate (INR)</Label>
            <Input
              type="number"
              value={projForm.hourlyRateInr}
              onChange={(e) => setProjForm({ ...projForm, hourlyRateInr: e.target.value })}
            />
          </div>
          <div>
            <Label>Fixed Budget / Retainer (INR)</Label>
            <Input
              type="number"
              value={projForm.retainerOrBudget}
              onChange={(e) => setProjForm({ ...projForm, retainerOrBudget: e.target.value })}
            />
          </div>
          <div>
            <Label>GST Rate (%)</Label>
            <Input
              type="number"
              value={projForm.gstRatePct}
              onChange={(e) => setProjForm({ ...projForm, gstRatePct: e.target.value })}
            />
          </div>
          <div>
            <Label>HSN / SAC Code</Label>
            <Input
              value={projForm.hsnSacCode}
              onChange={(e) => setProjForm({ ...projForm, hsnSacCode: e.target.value })}
            />
          </div>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Label>Due Date</Label>
              <Input type="date" value={projForm.dueDate} onChange={(e) => setProjForm({ ...projForm, dueDate: e.target.value })} />
            </div>
            <Button type="submit" size="sm">
              <Plus className="h-3.5 w-3.5" />
              <span>Create</span>
            </Button>
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
            <Textarea
              rows={2}
              value={projForm.scopeSummary}
              onChange={(e) => setProjForm({ ...projForm, scopeSummary: e.target.value })}
              placeholder="Deliverables and scope summary..."
            />
          </div>
        </form>
      </Card>

      {/* Projects List with Billable Summary & 1-Click GST Invoice */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {projectsCol.items.map((proj) => {
          const client = proj.clientId ? clientMap.get(proj.clientId) : null;
          const entries = timeCol.items.filter((t) => t.projectId === proj.id);
          const billing = computeProjectBillingSummary(Number(proj.hourlyRateInr || 0), entries);
          return (
            <Card key={proj.id} className="p-4 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-foreground">{proj.projectName}</div>
                  <div className="text-muted-foreground">
                    {client ? `${client.clientName}${client.company ? ` (${client.company})` : ''}` : 'Unassigned Client'} ·{' '}
                    {proj.billingType || 'hourly'} · {formatINR(Number(proj.hourlyRateInr || 0))}/hr · GST {proj.gstRatePct || 18}%
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge tone={proj.status === 'in_progress' ? 'ok' : 'neutral'}>{proj.status}</Badge>
                  <Button type="button" size="sm" variant="ghost" onClick={() => void projectsCol.deleteItem(proj.id)}>
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </div>
              </div>
              {proj.scopeSummary && <p className="text-muted-foreground">{proj.scopeSummary}</p>}
              <div className="grid grid-cols-3 gap-2 rounded bg-muted/40 p-2.5 tabular-nums">
                <div>
                  <div className="text-[10px] text-muted-foreground">Unbilled</div>
                  <div className="font-semibold text-foreground">{billing.unbilledHours}h</div>
                  <div className="text-[11px] text-emerald-600">{formatINR(billing.unbilledAmountInr)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground">Invoiced</div>
                  <div className="font-semibold text-foreground">{billing.invoicedHours}h</div>
                  <div className="text-[11px] text-muted-foreground">{formatINR(billing.invoicedAmountInr)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground">Total Logged</div>
                  <div className="font-semibold text-foreground">{billing.totalHours}h</div>
                  <div className="text-[11px] text-muted-foreground">{entries.length} entries</div>
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  disabled={billing.unbilledHours <= 0 || invoicingId === proj.id}
                  onClick={() => void handleCreateInvoiceFromUnbilled(proj.id)}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>
                    {invoicingId === proj.id
                      ? 'Generating...'
                      : `Create GST Invoice (${formatINR(billing.unbilledAmountInr)})`}
                  </span>
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Recent Time Entries Table */}
      <Card className="overflow-x-auto">
        <div className="px-3 py-2.5 border-b border-border text-xs font-semibold text-foreground">
          Time Entries Log ({timeCol.items.length})
        </div>
        <table className="w-full text-xs">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Date</th>
              <th className="px-3 py-2">Project</th>
              <th className="px-3 py-2">Description</th>
              <th className="px-3 py-2">Duration</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {timeCol.items.map((entry) => {
              const proj = entry.projectId ? projectMap.get(entry.projectId) : null;
              return (
                <tr key={entry.id} className="hover:bg-muted/20">
                  <td className="px-3 py-2 font-mono">{String(entry.startedAt).slice(0, 10)}</td>
                  <td className="px-3 py-2 font-medium">{proj?.projectName || '—'}</td>
                  <td className="px-3 py-2">{entry.description}</td>
                  <td className="px-3 py-2 font-mono tabular-nums">
                    {entry.isRunning ? 'Running...' : `${entry.durationMinutes}m (${(entry.durationMinutes / 60).toFixed(2)}h)`}
                  </td>
                  <td className="px-3 py-2">
                    <Badge tone={entry.status === 'invoiced' ? 'ok' : entry.isRunning ? 'warn' : 'neutral'}>
                      {entry.status || (entry.invoicedInvoiceId ? 'invoiced' : 'logged')}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button type="button" size="sm" variant="ghost" onClick={() => void timeCol.deleteItem(entry.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
};

export const SharedClientsWorkspace: React.FC = () => {
  const location = useLocation();
  const initialTab = new URLSearchParams(location.search).get('tab') || 'clients';
  const [tab, setTab] = useState<'clients' | 'projects' | 'merge-review'>(
    initialTab === 'projects' || initialTab === 'merge-review' ? initialTab : 'clients',
  );

  useEffect(() => {
    const t = new URLSearchParams(location.search).get('tab');
    if (t === 'clients' || t === 'projects' || t === 'merge-review') {
      setTab(t);
    }
  }, [location.search]);

  return (
    <ModuleShell moduleId="clients-projects">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
          <Button type="button" size="sm" variant={tab === 'clients' ? 'default' : 'outline'} onClick={() => setTab('clients')}>
            Clients &amp; Suppliers
          </Button>
          <Button type="button" size="sm" variant={tab === 'projects' ? 'default' : 'outline'} onClick={() => setTab('projects')}>
            Projects, Timer &amp; Invoicing
          </Button>
          <Button type="button" size="sm" variant={tab === 'merge-review' ? 'default' : 'outline'} onClick={() => setTab('merge-review')}>
            Merge Review
          </Button>
        </div>

        {tab === 'projects' ? (
          <ProjectsAndTimePanel />
        ) : tab === 'merge-review' ? (
          <MergeReviewPanel />
        ) : (
          <div className="space-y-6">
            <StructuredCollectionPanel
              apiSlug="clients-projects"
              itemLabel="Client / Supplier"
              primaryField="clientName"
              subtitleField="clientRole"
              fields={[
                { key: 'clientName', label: 'Name', kind: 'text', required: true },
                {
                  key: 'clientRole',
                  label: 'Directory Role',
                  kind: 'select',
                  defaultValue: 'client',
                  options: [
                    { value: 'client', label: 'Client (Invoice / Booking)' },
                    { value: 'supplier', label: 'Supplier (Inventory)' },
                    { value: 'both', label: 'Both Client & Supplier' },
                  ],
                },
                { key: 'company', label: 'Company', kind: 'text' },
                { key: 'email', label: 'Email', kind: 'text' },
                { key: 'phone', label: 'Phone', kind: 'text' },
                { key: 'gstin', label: 'GSTIN', kind: 'text' },
                { key: 'stateCode', label: 'GST State Code', kind: 'text', placeholder: '27' },
                { key: 'billingAddress', label: 'Billing Address', kind: 'textarea' },
                {
                  key: 'status',
                  label: 'Status',
                  kind: 'select',
                  defaultValue: 'active',
                  options: [
                    { value: 'lead', label: 'Lead' },
                    { value: 'active', label: 'Active' },
                    { value: 'paused', label: 'Paused' },
                    { value: 'closed', label: 'Closed' },
                  ],
                },
              ]}
              metrics={[
                { label: 'Total Contacts', compute: (rows) => String(rows.length) },
                {
                  label: 'Clients',
                  compute: (rows) =>
                    String(rows.filter((r) => r.clientRole === 'client' || r.clientRole === 'both' || !r.clientRole).length),
                },
                {
                  label: 'Suppliers',
                  compute: (rows) =>
                    String(rows.filter((r) => r.clientRole === 'supplier' || r.clientRole === 'both').length),
                },
              ]}
            />
            <MergeReviewPanel />
          </div>
        )}
      </div>
    </ModuleShell>
  );
};

export default SharedClientsWorkspace;
