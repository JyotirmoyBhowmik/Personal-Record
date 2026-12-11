import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertTriangle, BookOpen, CheckCircle2, Link2, Save, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, Input, Label, Select } from '../../components/ui/primitives';
import { RunbookAssistantModule } from '../professional/RunbookAssistantModule';
import { NetworkChangePlannerModule } from '../professional/NetworkChangePlannerModule';
import { DrReadinessModule } from '../professional/DrReadinessModule';
import { apiFetch } from '../../lib/csrf-client';
import { generateId } from '../../lib/utils';
import {
  buildRiskEntryFromFailedDrTest,
  evaluateDrTestResult,
  parseEvidenceLinks,
} from './operationsEngine';

type OperationsTab = 'runbooks' | 'changes' | 'dr';

interface RunbookSummary {
  id: string;
  title: string;
  serviceName?: string;
  owner?: string | null;
  systems?: string | null;
  reviewDate?: string | null;
  evidenceLinks?: string[];
  status?: string;
}

interface ChangePlanSummary {
  id: string;
  rfcNumber?: string;
  title: string;
  owner?: string | null;
  systems?: string | null;
  reviewDate?: string | null;
  evidenceLinks?: string[];
  status?: string;
  preRunbookIds?: string[];
  postRunbookIds?: string[];
}

interface DrServiceSummary {
  id: string;
  serviceName: string;
  targetRtoMinutes: number;
  actualRtoMinutes?: number | null;
  targetRpoMinutes: number;
  actualRpoMinutes?: number | null;
  owner?: string | null;
  systems?: string | null;
  reviewDate?: string | null;
  evidenceLinks?: string[];
  status?: string;
  runbookId?: string | null;
  testPassed?: boolean | null;
  linkedRiskId?: string | null;
  drillNotes?: string | null;
}

function resolveOperationsTab(search: string): OperationsTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'changes') return 'changes';
  if (tab === 'dr') return 'dr';
  return 'runbooks';
}

const OperationsGovernancePanel: React.FC<{ activeTab: OperationsTab }> = ({ activeTab }) => {
  const [runbooks, setRunbooks] = useState<RunbookSummary[]>([]);
  const [changes, setChanges] = useState<ChangePlanSummary[]>([]);
  const [drServices, setDrServices] = useState<DrServiceSummary[]>([]);

  const [selectedId, setSelectedId] = useState('');
  const [owner, setOwner] = useState('');
  const [systems, setSystems] = useState('');
  const [reviewDate, setReviewDate] = useState('');
  const [evidenceText, setEvidenceText] = useState('');
  const [status, setStatus] = useState('');

  // Change Plan runbook links
  const [preRunbookIds, setPreRunbookIds] = useState<string[]>([]);
  const [postRunbookIds, setPostRunbookIds] = useState<string[]>([]);

  // DR Test runbook link + RTO/RPO achieved vs target
  const [drRunbookId, setDrRunbookId] = useState('');
  const [actualRto, setActualRto] = useState('');
  const [actualRpo, setActualRpo] = useState('');
  const [linkedRiskId, setLinkedRiskId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [creatingRisk, setCreatingRisk] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [rbRes, chRes, drRes] = await Promise.all([
        apiFetch('/api/runbook-assistant?pageSize=100'),
        apiFetch('/api/network-change-planner?pageSize=100'),
        apiFetch('/api/dr-readiness?pageSize=100'),
      ]);
      if (rbRes.ok) {
        const j = await rbRes.json();
        setRunbooks(Array.isArray(j.items) ? j.items : Array.isArray(j.data) ? j.data : []);
      }
      if (chRes.ok) {
        const j = await chRes.json();
        setChanges(Array.isArray(j.items) ? j.items : Array.isArray(j.data) ? j.data : []);
      }
      if (drRes.ok) {
        const j = await drRes.json();
        setDrServices(Array.isArray(j.items) ? j.items : Array.isArray(j.data) ? j.data : []);
      }
    } catch {
      // Ignore initial load error
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Reset selection when switching tabs
  useEffect(() => {
    setSelectedId('');
  }, [activeTab]);

  const activeItems =
    activeTab === 'runbooks' ? runbooks : activeTab === 'changes' ? changes : drServices;

  useEffect(() => {
    if (!selectedId && activeItems.length > 0) {
      setSelectedId(activeItems[0].id);
    }
  }, [activeItems, selectedId]);

  const selectedRunbook = activeTab === 'runbooks' ? runbooks.find((r) => r.id === selectedId) : undefined;
  const selectedChange = activeTab === 'changes' ? changes.find((c) => c.id === selectedId) : undefined;
  const selectedDr = activeTab === 'dr' ? drServices.find((d) => d.id === selectedId) : undefined;

  useEffect(() => {
    const rec = selectedRunbook ?? selectedChange ?? selectedDr;
    if (!rec) return;
    setOwner(rec.owner ?? '');
    setSystems(rec.systems ?? (selectedDr ? selectedDr.serviceName : selectedRunbook?.serviceName ?? ''));
    setReviewDate(rec.reviewDate ? String(rec.reviewDate).slice(0, 10) : '');
    setEvidenceText(Array.isArray(rec.evidenceLinks) ? rec.evidenceLinks.join('\n') : '');
    setStatus(rec.status ?? 'active');

    if (selectedChange) {
      setPreRunbookIds(Array.isArray(selectedChange.preRunbookIds) ? selectedChange.preRunbookIds : []);
      setPostRunbookIds(Array.isArray(selectedChange.postRunbookIds) ? selectedChange.postRunbookIds : []);
    }
    if (selectedDr) {
      setDrRunbookId(selectedDr.runbookId ?? '');
      setActualRto(selectedDr.actualRtoMinutes != null ? String(selectedDr.actualRtoMinutes) : '');
      setActualRpo(selectedDr.actualRpoMinutes != null ? String(selectedDr.actualRpoMinutes) : '');
      setLinkedRiskId(selectedDr.linkedRiskId ?? null);
    }
  }, [selectedRunbook, selectedChange, selectedDr]);

  const toggleRunbookInList = (list: string[], id: string): string[] =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  const drEval = selectedDr
    ? evaluateDrTestResult({
        targetRtoMinutes: selectedDr.targetRtoMinutes,
        actualRtoMinutes: actualRto ? Number(actualRto) : null,
        targetRpoMinutes: selectedDr.targetRpoMinutes,
        actualRpoMinutes: actualRpo ? Number(actualRpo) : null,
      })
    : null;

  const handleSaveGovernance = async () => {
    if (!selectedId) return;
    setSaving(true);
    try {
      const evidenceLinks = parseEvidenceLinks(evidenceText);
      let endpoint = `/api/runbook-assistant/${selectedId}`;
      const body: Record<string, unknown> = {
        owner: owner.trim() || null,
        systems: systems.trim() || null,
        reviewDate: reviewDate || null,
        evidenceLinks,
        status: status.trim() || undefined,
      };

      if (activeTab === 'changes') {
        endpoint = `/api/network-change-planner/${selectedId}`;
        body.preRunbookIds = preRunbookIds;
        body.postRunbookIds = postRunbookIds;
      } else if (activeTab === 'dr' && selectedDr) {
        endpoint = `/api/dr-readiness/${selectedId}`;
        const parsedRto = actualRto.trim() !== '' ? Number(actualRto) : null;
        const parsedRpo = actualRpo.trim() !== '' ? Number(actualRpo) : null;
        const evaluation = evaluateDrTestResult({
          targetRtoMinutes: selectedDr.targetRtoMinutes,
          actualRtoMinutes: parsedRto,
          targetRpoMinutes: selectedDr.targetRpoMinutes,
          actualRpoMinutes: parsedRpo,
        });
        body.runbookId = drRunbookId || null;
        body.actualRtoMinutes = parsedRto;
        body.actualRpoMinutes = parsedRpo;
        body.testPassed = evaluation.passed;
        if (!status.trim()) {
          body.status = evaluation.statusRecommendation;
        }
      }

      const res = await apiFetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast.success('Operational metadata and links updated.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update record.');
    } finally {
      setSaving(false);
    }
  };

  const handleEscalateFailedDrToRisk = async () => {
    if (!selectedDr) return;
    setCreatingRisk(true);
    try {
      const riskId = generateId();
      const linkedRb = runbooks.find((r) => r.id === drRunbookId);
      const riskPayload = buildRiskEntryFromFailedDrTest({
        id: riskId,
        drServiceId: selectedDr.id,
        serviceName: selectedDr.serviceName,
        owner,
        systems,
        targetRtoMinutes: selectedDr.targetRtoMinutes,
        actualRtoMinutes: actualRto ? Number(actualRto) : selectedDr.actualRtoMinutes,
        targetRpoMinutes: selectedDr.targetRpoMinutes,
        actualRpoMinutes: actualRpo ? Number(actualRpo) : selectedDr.actualRpoMinutes,
        runbookTitle: linkedRb?.title,
        drillNotes: selectedDr.drillNotes,
        evidenceLinks: parseEvidenceLinks(evidenceText),
        reviewDate: reviewDate || null,
      });

      const riskRes = await apiFetch('/api/risk-compliance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(riskPayload),
      });
      if (!riskRes.ok) {
        const errData = await riskRes.json().catch(() => ({}));
        throw new Error(errData.error || `Risk & Compliance returned HTTP ${riskRes.status}`);
      }

      await apiFetch(`/api/dr-readiness/${selectedDr.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ linkedRiskId: riskId, testPassed: false, status: 'at_risk' }),
      });

      setLinkedRiskId(riskId);
      toast.success('Risk Register entry created in Risk & Compliance and linked to this DR test.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create Risk Register entry.');
    } finally {
      setCreatingRisk(false);
    }
  };

  if (activeItems.length === 0) {
    return (
      <Card className="p-4 text-xs text-muted-foreground">
        Create your first {activeTab === 'runbooks' ? 'Runbook' : activeTab === 'changes' ? 'Change Plan' : 'DR Test'} below to manage shared governance fields (Owner, Systems, Review Date, Evidence Links) and cross-tab Runbook/Risk links.
      </Card>
    );
  }

  return (
    <Card className="p-4 space-y-4 border-primary/20 bg-primary/[0.02]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link2 className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold text-foreground">
            Operations Governance &amp; Cross-Links
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <Select
            aria-label="Select operations record"
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="min-w-[220px]"
          >
            {activeTab === 'runbooks' &&
              runbooks.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            {activeTab === 'changes' &&
              changes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.rfcNumber ? `${c.rfcNumber} — ` : ''}
                  {c.title}
                </option>
              ))}
            {activeTab === 'dr' &&
              drServices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.serviceName} (RTO {d.targetRtoMinutes}m / RPO {d.targetRpoMinutes}m)
                </option>
              ))}
          </Select>
          <Button type="button" size="sm" onClick={() => void handleSaveGovernance()} disabled={saving}>
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? 'Saving...' : 'Save Links & Meta'}</span>
          </Button>
        </div>
      </div>

      {/* Shared Governance Fields across all 3 tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div>
          <Label htmlFor="ops-owner">Owner</Label>
          <Input
            id="ops-owner"
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
            placeholder="e.g. SRE On-Call"
          />
        </div>
        <div>
          <Label htmlFor="ops-systems">Systems</Label>
          <Input
            id="ops-systems"
            value={systems}
            onChange={(e) => setSystems(e.target.value)}
            placeholder="e.g. Core-FW, Postgres-Primary"
          />
        </div>
        <div>
          <Label htmlFor="ops-review-date">Review Date</Label>
          <Input
            id="ops-review-date"
            type="date"
            value={reviewDate}
            onChange={(e) => setReviewDate(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="ops-status">Status</Label>
          <Input
            id="ops-status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            placeholder="active / scheduled / compliant"
          />
        </div>
        <div>
          <Label htmlFor="ops-evidence">Evidence Links (comma/newline)</Label>
          <Input
            id="ops-evidence"
            value={evidenceText}
            onChange={(e) => setEvidenceText(e.target.value)}
            placeholder="https://tickets/CHG-101"
          />
        </div>
      </div>

      {/* Change Plans: Pre & Post Runbook linking */}
      {activeTab === 'changes' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="rounded-lg border border-border/60 bg-background p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <BookOpen className="h-3.5 w-3.5 text-primary" />
              <span>Pre-Change Runbooks ({preRunbookIds.length})</span>
            </div>
            {runbooks.length === 0 ? (
              <p className="text-xs text-muted-foreground">No runbooks yet — create one in the Runbooks tab.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {runbooks.map((rb) => {
                  const active = preRunbookIds.includes(rb.id);
                  return (
                    <button
                      key={rb.id}
                      type="button"
                      onClick={() => setPreRunbookIds((prev) => toggleRunbookInList(prev, rb.id))}
                      className={`text-xs px-2.5 py-1 rounded-md border transition-colors ${
                        active
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'bg-muted/40 text-foreground border-border hover:bg-muted'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}
                      {rb.title}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-border/60 bg-background p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <BookOpen className="h-3.5 w-3.5 text-emerald-600" />
              <span>Post-Change Validation Runbooks ({postRunbookIds.length})</span>
            </div>
            {runbooks.length === 0 ? (
              <p className="text-xs text-muted-foreground">No runbooks yet — create one in the Runbooks tab.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {runbooks.map((rb) => {
                  const active = postRunbookIds.includes(rb.id);
                  return (
                    <button
                      key={rb.id}
                      type="button"
                      onClick={() => setPostRunbookIds((prev) => toggleRunbookInList(prev, rb.id))}
                      className={`text-xs px-2.5 py-1 rounded-md border transition-colors ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-muted/40 text-foreground border-border hover:bg-muted'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}
                      {rb.title}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* DR Tests: Linked Runbook, RTO/RPO Achieved vs Target, Failed DR -> Risk Entry */}
      {activeTab === 'dr' && selectedDr && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end pt-1">
          <div>
            <Label htmlFor="dr-runbook">Linked Recovery Runbook</Label>
            <Select
              id="dr-runbook"
              value={drRunbookId}
              onChange={(e) => setDrRunbookId(e.target.value)}
            >
              <option value="">None linked</option>
              {runbooks.map((rb) => (
                <option key={rb.id} value={rb.id}>
                  {rb.title}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="dr-actual-rto">
              Achieved RTO (min · Target {selectedDr.targetRtoMinutes}m)
            </Label>
            <Input
              id="dr-actual-rto"
              type="number"
              min={0}
              value={actualRto}
              onChange={(e) => setActualRto(e.target.value)}
              placeholder="e.g. 45"
            />
          </div>
          <div>
            <Label htmlFor="dr-actual-rpo">
              Achieved RPO (min · Target {selectedDr.targetRpoMinutes}m)
            </Label>
            <Input
              id="dr-actual-rpo"
              type="number"
              min={0}
              value={actualRpo}
              onChange={(e) => setActualRpo(e.target.value)}
              placeholder="e.g. 10"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {drEval?.passed === true && (
              <Badge tone="ok" className="gap-1">
                <CheckCircle2 className="h-3 w-3" />
                DR Target Met
              </Badge>
            )}
            {drEval?.passed === false && (
              <>
                <Badge tone="danger" className="gap-1">
                  <AlertTriangle className="h-3 w-3" />
                  DR Test Failed
                </Badge>
                {linkedRiskId ? (
                  <Link
                    to="/professional/network-security/risk-compliance"
                    className="text-xs font-medium text-primary hover:underline"
                  >
                    View Linked Risk →
                  </Link>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    onClick={() => void handleEscalateFailedDrToRisk()}
                    disabled={creatingRisk}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>{creatingRisk ? 'Creating...' : 'Create Risk Entry'}</span>
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </Card>
  );
};

export const OperationsWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveOperationsTab(location.search);

  return (
    <ModuleShell moduleId="operations">
      <EmbeddedModuleProvider>
        <div className="space-y-6">
          <OperationsGovernancePanel activeTab={activeTab} />
          {activeTab === 'runbooks' && <RunbookAssistantModule />}
          {activeTab === 'changes' && <NetworkChangePlannerModule />}
          {activeTab === 'dr' && <DrReadinessModule />}
        </div>
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default OperationsWorkspace;
