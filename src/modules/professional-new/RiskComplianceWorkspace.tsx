import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileDown,
  Import,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, Input, Label, Select, Textarea } from '../../components/ui/primitives';
import { usePostgresCollection } from '../../hooks/usePostgresCollection';
import { apiFetch } from '../../lib/csrf-client';
import {
  buildRiskMatrix,
  buildRiskPayloadFromConfigReview,
  deriveSeverityFromScore,
  exportRisksToCsv,
  exportRisksToPdfBytes,
  type RiskRegisterEntry,
} from '../../lib/engines/professionalModulesEngine';
import { buildRiskEntryFromFailedDrTest } from '../merged/operationsEngine';
import { generateId } from '../../lib/utils';

type RiskTab = 'register' | 'matrix' | 'controls' | 'import';

interface ReferenceControl {
  id: string;
  framework: string;
  controlCode: string;
  domain: string;
  title: string;
  description: string;
}

interface ComplianceControlRow {
  id: string;
  framework: string;
  controlCode: string;
  title: string;
  evidenceLink?: string | null;
  nextReviewDate?: string | null;
  status: string;
}

function downloadBlob(bytes: Uint8Array | string, fileName: string, mime: string) {
  const blob = new Blob([bytes as unknown as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export const RiskComplianceWorkspace: React.FC = () => {
  const [tab, setTab] = useState<RiskTab>('register');
  const risksCol = usePostgresCollection<RiskRegisterEntry>('risk-compliance', { pageSize: 200 });
  const controlsCol = usePostgresCollection<ComplianceControlRow>('compliance-controls', { pageSize: 200 });

  // Reference controls from Postgres (ISO 27001:2022 Annex A & CIS Controls v8)
  const [refControls, setRefControls] = useState<ReferenceControl[]>([]);
  const [refFrameworkFilter, setRefFrameworkFilter] = useState<string>('all');
  const [refSearch, setRefSearch] = useState('');

  // Cross-module sources (Config Analyzer reviews & failed DR tests)
  const [configReviews, setConfigReviews] = useState<Array<Record<string, unknown>>>([]);
  const [failedDrTests, setFailedDrTests] = useState<Array<Record<string, unknown>>>([]);

  // Matrix cell filter
  const [matrixFilter, setMatrixFilter] = useState<{ l: number; i: number } | null>(null);

  const loadReferenceAndSources = useCallback(async () => {
    try {
      const [refRes, cfgRes, drRes] = await Promise.all([
        apiFetch('/api/compliance/reference-controls'),
        apiFetch('/api/config-analyzer?pageSize=30'),
        apiFetch('/api/dr-readiness?pageSize=50'),
      ]);
      if (refRes.ok) {
        const rj = (await refRes.json()) as { items?: ReferenceControl[] };
        setRefControls(rj.items ?? []);
      }
      if (cfgRes.ok) {
        const cj = (await cfgRes.json()) as { items?: Array<Record<string, unknown>> };
        setConfigReviews(cj.items ?? []);
      }
      if (drRes.ok) {
        const dj = (await drRes.json()) as { items?: Array<Record<string, unknown>> };
        const rows = dj.items ?? [];
        setFailedDrTests(
          rows.filter(
            (r) =>
              r.testPassed === false ||
              r.test_passed === false ||
              r.status === 'at_risk' ||
              r.status === 'overdue',
          ),
        );
      }
    } catch {
      // Ignore if locked
    }
  }, []);

  useEffect(() => {
    void loadReferenceAndSources();
  }, [loadReferenceAndSources]);

  const [riskForm, setRiskForm] = useState({
    title: '',
    description: '',
    category: 'Security',
    likelihood: '3',
    impact: '4',
    owner: '',
    reviewDueDate: '',
    evidenceLink: '',
    mitigationPlan: '',
    status: 'open',
    selectedControls: [] as string[],
  });

  const filteredRefControls = useMemo(() => {
    const q = refSearch.trim().toLowerCase();
    return refControls.filter((c) => {
      if (refFrameworkFilter !== 'all' && c.framework !== refFrameworkFilter) return false;
      if (q && !`${c.controlCode} ${c.title} ${c.domain}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [refControls, refFrameworkFilter, refSearch]);

  const matrix = useMemo(() => buildRiskMatrix(risksCol.items), [risksCol.items]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const overdueRisks = useMemo(
    () =>
      risksCol.items.filter(
        (r) => r.status === 'open' && r.reviewDueDate && String(r.reviewDueDate).slice(0, 10) < todayIso,
      ),
    [risksCol.items, todayIso],
  );

  const visibleRisks = useMemo(() => {
    if (!matrixFilter) return risksCol.items;
    return risksCol.items.filter(
      (r) => Number(r.likelihood) === matrixFilter.l && Number(r.impact) === matrixFilter.i && r.status !== 'closed',
    );
  }, [risksCol.items, matrixFilter]);

  const toggleControlCode = (code: string) => {
    setRiskForm((prev) => ({
      ...prev,
      selectedControls: prev.selectedControls.includes(code)
        ? prev.selectedControls.filter((c) => c !== code)
        : [...prev.selectedControls, code],
    }));
  };

  const handleCreateRisk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!riskForm.title.trim()) return toast.error('Risk title is required.');
    const l = Math.min(5, Math.max(1, Number(riskForm.likelihood) || 3));
    const i = Math.min(5, Math.max(1, Number(riskForm.impact) || 3));
    const score = l * i;
    await risksCol.createItem({
      title: riskForm.title.trim(),
      description: riskForm.description.trim() || null,
      category: riskForm.category.trim() || 'Security',
      severity: deriveSeverityFromScore(score),
      likelihood: l,
      impact: i,
      riskScore: score,
      owner: riskForm.owner.trim() || null,
      reviewDueDate: riskForm.reviewDueDate || null,
      evidenceLink: riskForm.evidenceLink.trim() || null,
      mitigationPlan: riskForm.mitigationPlan.trim() || null,
      controlCodes: riskForm.selectedControls,
      sourceModule: 'manual',
      status: riskForm.status,
    });
    setRiskForm({
      title: '',
      description: '',
      category: 'Security',
      likelihood: '3',
      impact: '4',
      owner: '',
      reviewDueDate: '',
      evidenceLink: '',
      mitigationPlan: '',
      status: 'open',
      selectedControls: [],
    });
    toast.success('Risk finding added to register.');
  };

  const handleAdoptReferenceControl = async (ref: ReferenceControl) => {
    const exists = controlsCol.items.some(
      (c) => c.controlCode === ref.controlCode && c.framework === ref.framework,
    );
    if (exists) return toast.message(`${ref.controlCode} is already tracked in your controls list.`);
    await controlsCol.createItem({
      framework: ref.framework,
      controlCode: ref.controlCode,
      title: ref.title,
      status: 'in_progress',
      nextReviewDate: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10),
    });
    toast.success(`Added ${ref.controlCode} (${ref.framework}) to tracked controls.`);
  };

  const handleImportConfigReview = async (rev: Record<string, unknown>) => {
    const payload = buildRiskPayloadFromConfigReview({
      reviewId: String(rev.id),
      reviewTitle: String(rev.title ?? 'Config Review'),
      vendorOrFormat: String(rev.vendorOrFormat ?? rev.vendor_or_format ?? 'network'),
      findingTitle: `${String(rev.title ?? 'Audit')} (${Number(rev.highOrErrorCount ?? rev.high_or_error_count ?? 0)} high findings)`,
      findingSeverity: Number(rev.highOrErrorCount ?? rev.high_or_error_count ?? 0) > 0 ? 'high' : 'medium',
      findingDetail: String(rev.summary ?? 'Imported from Config Analyzer saved review.'),
    });
    await risksCol.createItem(payload as unknown as Omit<RiskRegisterEntry, 'id'> & { id?: string });
    toast.success('Risk finding created from Config Analyzer review.');
  };

  const handleImportFailedDrTest = async (dr: Record<string, unknown>) => {
    const payload = buildRiskEntryFromFailedDrTest({
      id: generateId(),
      drServiceId: String(dr.id),
      serviceName: String(dr.serviceName ?? dr.service_name ?? 'Core Service'),
      owner: dr.owner ? String(dr.owner) : null,
      targetRtoMinutes: Number(dr.rtoMinutes ?? dr.rto_minutes ?? 60),
      actualRtoMinutes: Number(dr.rtoAchievedMinutes ?? dr.rto_achieved_minutes ?? 120),
      targetRpoMinutes: Number(dr.rpoMinutes ?? dr.rpo_minutes ?? 15),
      actualRpoMinutes: Number(dr.rpoAchievedMinutes ?? dr.rpo_achieved_minutes ?? 45),
      drillNotes: dr.notes ? String(dr.notes) : null,
    });
    await risksCol.createItem({
      ...(payload as unknown as Omit<RiskRegisterEntry, 'id'> & { id?: string }),
      severity: deriveSeverityFromScore(Number(payload.riskScore ?? 16)),
      controlCodes: ['A.5.30', 'A.8.13', 'CIS 11'],
      sourceModule: 'operations',
      sourceRecordId: String(dr.id),
    });
    toast.success('Risk finding created from failed DR test.');
  };

  const scoreTone = (score: number): 'danger' | 'warn' | 'ok' | 'neutral' => {
    if (score >= 16) return 'danger';
    if (score >= 9) return 'warn';
    if (score >= 4) return 'neutral';
    return 'ok';
  };

  return (
    <ModuleShell moduleId="risk-compliance">
        <div className="space-y-5">
          {/* KPI Strip + Export Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 flex-1">
              <Card className="p-3">
                <div className="text-[11px] text-muted-foreground">Open Risks</div>
                <div className="text-lg font-semibold tabular-nums">
                  {risksCol.items.filter((r) => r.status === 'open').length}
                </div>
              </Card>
              <Card className="p-3">
                <div className="text-[11px] text-muted-foreground">High / Critical</div>
                <div className="text-lg font-semibold tabular-nums text-rose-600">
                  {risksCol.items.filter((r) => r.status === 'open' && Number(r.riskScore) >= 12).length}
                </div>
              </Card>
              <Card className="p-3">
                <div className="text-[11px] text-muted-foreground">Overdue Reviews</div>
                <div className={`text-lg font-semibold tabular-nums ${overdueRisks.length > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                  {overdueRisks.length}
                </div>
              </Card>
              <Card className="p-3">
                <div className="text-[11px] text-muted-foreground">ISO / CIS Reference</div>
                <div className="text-lg font-semibold tabular-nums">{refControls.length} controls</div>
              </Card>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => downloadBlob(exportRisksToCsv(risksCol.items), 'risk-compliance-register.csv', 'text/csv;charset=utf-8')}
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => downloadBlob(exportRisksToPdfBytes(risksCol.items), 'risk-compliance-register.pdf', 'application/pdf')}
              >
                <FileDown className="h-3.5 w-3.5" />
                <span>Export PDF</span>
              </Button>
            </div>
          </div>

          {overdueRisks.length > 0 && (
            <Card className="p-3 border-amber-500/40 bg-amber-500/5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-medium text-amber-700 dark:text-amber-400">
                <AlertTriangle className="h-4 w-4" />
                <span>{overdueRisks.length} open risk finding(s) are past their review due date (synced to Reminders).</span>
              </div>
            </Card>
          )}

          {/* Tab Strip */}
          <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
            {(
              [
                ['register', 'Risk & Findings Register'],
                ['matrix', '5×5 Risk Matrix'],
                ['controls', `ISO 27001 & CIS Controls (${refControls.length})`],
                ['import', 'Import from Config / DR'],
              ] as Array<[RiskTab, string]>
            ).map(([id, label]) => (
              <Button key={id} type="button" size="sm" variant={tab === id ? 'default' : 'outline'} onClick={() => setTab(id)}>
                {label}
              </Button>
            ))}
          </div>

          {/* TAB: REGISTER */}
          {tab === 'register' && (
            <div className="space-y-4">
              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-semibold text-foreground">Log Risk / Security Finding</h3>
                <form onSubmit={(e) => void handleCreateRisk(e)} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <Label>Title</Label>
                      <Input
                        value={riskForm.title}
                        onChange={(e) => setRiskForm({ ...riskForm, title: e.target.value })}
                        placeholder="Overly permissive ingress rule on prod gateway"
                        required
                      />
                    </div>
                    <div>
                      <Label>Likelihood (1–5)</Label>
                      <Select value={riskForm.likelihood} onChange={(e) => setRiskForm({ ...riskForm, likelihood: e.target.value })}>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label>Impact (1–5)</Label>
                      <Select value={riskForm.impact} onChange={(e) => setRiskForm({ ...riskForm, impact: e.target.value })}>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label>Owner</Label>
                      <Input
                        value={riskForm.owner}
                        onChange={(e) => setRiskForm({ ...riskForm, owner: e.target.value })}
                        placeholder="NetSec Lead"
                      />
                    </div>
                    <div>
                      <Label>Due Date</Label>
                      <Input
                        type="date"
                        value={riskForm.reviewDueDate}
                        onChange={(e) => setRiskForm({ ...riskForm, reviewDueDate: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label>Evidence URL / Reference</Label>
                      <Input
                        value={riskForm.evidenceLink}
                        onChange={(e) => setRiskForm({ ...riskForm, evidenceLink: e.target.value })}
                        placeholder="https://... or ticket #"
                      />
                    </div>
                    <div>
                      <Label>Status</Label>
                      <Select value={riskForm.status} onChange={(e) => setRiskForm({ ...riskForm, status: e.target.value })}>
                        <option value="open">Open</option>
                        <option value="mitigated">Mitigated</option>
                        <option value="accepted">Accepted</option>
                        <option value="closed">Closed</option>
                      </Select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <Label>Description</Label>
                      <Textarea
                        rows={2}
                        value={riskForm.description}
                        onChange={(e) => setRiskForm({ ...riskForm, description: e.target.value })}
                        placeholder="Context, affected assets, and blast radius..."
                      />
                    </div>
                    <div>
                      <Label>Mitigation Plan</Label>
                      <Textarea
                        rows={2}
                        value={riskForm.mitigationPlan}
                        onChange={(e) => setRiskForm({ ...riskForm, mitigationPlan: e.target.value })}
                        placeholder="Remediation steps and target controls..."
                      />
                    </div>
                  </div>

                  {/* Selectable ISO 27001 & CIS Controls Picker */}
                  <div className="space-y-1.5">
                    <Label>
                      Map Controls (ISO 27001:2022 Annex A &amp; CIS Controls v8) — Selected:{' '}
                      {riskForm.selectedControls.length > 0 ? riskForm.selectedControls.join(', ') : 'None'}
                    </Label>
                    <div className="max-h-32 overflow-y-auto rounded-md border border-border p-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 text-xs">
                      {refControls.map((c) => {
                        const checked = riskForm.selectedControls.includes(c.controlCode);
                        return (
                          <label
                            key={c.id}
                            className={`flex items-start gap-1.5 rounded px-2 py-1 cursor-pointer border ${
                              checked ? 'border-primary bg-primary/10' : 'border-transparent hover:bg-muted/40'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleControlCode(c.controlCode)}
                              className="mt-0.5"
                            />
                            <span className="leading-tight">
                              <span className="font-mono font-semibold">{c.controlCode}</span> {c.title}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <Button type="submit" size="sm">
                      <Plus className="h-3.5 w-3.5" />
                      <span>Save Risk Finding</span>
                    </Button>
                  </div>
                </form>
              </Card>

              {matrixFilter && (
                <div className="flex items-center justify-between text-xs bg-muted/40 border border-border rounded px-3 py-2">
                  <span>
                    Filtered by Matrix Cell: Likelihood {matrixFilter.l} × Impact {matrixFilter.i} (Score{' '}
                    {matrixFilter.l * matrixFilter.i})
                  </span>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setMatrixFilter(null)}>
                    Clear Filter
                  </Button>
                </div>
              )}

              <Card className="divide-y divide-border">
                {visibleRisks.map((r) => {
                  const isOverdue =
                    r.status === 'open' && r.reviewDueDate && String(r.reviewDueDate).slice(0, 10) < todayIso;
                  return (
                    <div key={r.id} className="p-3.5 space-y-1.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={scoreTone(Number(r.riskScore))}>
                            {String(r.severity || deriveSeverityFromScore(Number(r.riskScore))).toUpperCase()} · {r.riskScore}
                          </Badge>
                          <span className="font-semibold text-sm text-foreground">{r.title}</span>
                          {isOverdue && <Badge tone="danger">OVERDUE</Badge>}
                          {r.sourceModule && r.sourceModule !== 'manual' && (
                            <Badge tone="neutral">from {r.sourceModule}</Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Select
                            value={r.status}
                            onChange={(e) => void risksCol.updateItem(r.id, { status: e.target.value })}
                            className="h-7 text-xs w-28"
                          >
                            <option value="open">Open</option>
                            <option value="mitigated">Mitigated</option>
                            <option value="accepted">Accepted</option>
                            <option value="closed">Closed</option>
                          </Select>
                          <Button type="button" size="sm" variant="ghost" onClick={() => void risksCol.deleteItem(r.id)}>
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        </div>
                      </div>
                      {r.description && <p className="text-muted-foreground">{r.description}</p>}
                      <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
                        <span>L:{r.likelihood} × I:{r.impact}</span>
                        <span>Owner: {r.owner || 'Unassigned'}</span>
                        <span>Due: {r.reviewDueDate ? String(r.reviewDueDate).slice(0, 10) : '—'}</span>
                        {r.controlCodes && r.controlCodes.length > 0 && (
                          <span className="font-mono text-foreground">Controls: {r.controlCodes.join(', ')}</span>
                        )}
                      </div>
                      {r.mitigationPlan && (
                        <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                          Mitigation: {r.mitigationPlan}
                        </div>
                      )}
                    </div>
                  );
                })}
                {visibleRisks.length === 0 && (
                  <div className="p-6 text-center text-xs text-muted-foreground">No risk items match the current view.</div>
                )}
              </Card>
            </div>
          )}

          {/* TAB: 5x5 RISK MATRIX */}
          {tab === 'matrix' && (
            <Card className="p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-foreground">5×5 Risk Heat Matrix (Likelihood × Impact)</h3>
                <span className="text-xs text-muted-foreground">Click any populated cell to inspect those findings</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr>
                      <th className="p-2 text-left text-muted-foreground">Likelihood \ Impact</th>
                      {[1, 2, 3, 4, 5].map((imp) => (
                        <th key={imp} className="p-2 text-center font-medium text-muted-foreground">
                          Impact {imp}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matrix.map((row) => (
                      <tr key={row[0].likelihood}>
                        <td className="p-2 font-medium text-muted-foreground">Likelihood {row[0].likelihood}</td>
                        {row.map((cell) => {
                          const bg =
                            cell.severity === 'critical'
                              ? 'bg-rose-500/20 border-rose-500/40'
                              : cell.severity === 'high'
                                ? 'bg-orange-500/20 border-orange-500/40'
                                : cell.severity === 'medium'
                                  ? 'bg-amber-500/15 border-amber-500/35'
                                  : 'bg-emerald-500/10 border-emerald-500/30';
                          return (
                            <td key={`${cell.likelihood}-${cell.impact}`} className="p-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setMatrixFilter({ l: cell.likelihood, i: cell.impact });
                                  setTab('register');
                                }}
                                className={`w-full min-h-[68px] rounded border p-2 text-left transition hover:opacity-90 ${bg}`}
                              >
                                <div className="flex items-center justify-between text-[11px] font-mono">
                                  <span>{cell.score}</span>
                                  <span className="font-semibold">{cell.items.length}</span>
                                </div>
                                {cell.items.slice(0, 2).map((item) => (
                                  <div key={item.id} className="truncate text-[10px] text-foreground mt-0.5">
                                    {item.title}
                                  </div>
                                ))}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* TAB: ISO 27001 & CIS CONTROLS */}
          {tab === 'controls' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">Reference Catalog (Postgres Table)</h3>
                  <Select
                    value={refFrameworkFilter}
                    onChange={(e) => setRefFrameworkFilter(e.target.value)}
                    className="w-52 h-8 text-xs"
                  >
                    <option value="all">All Frameworks</option>
                    <option value="ISO 27001:2022 Annex A">ISO 27001:2022 Annex A</option>
                    <option value="CIS Controls v8">CIS Controls v8</option>
                  </Select>
                </div>
                <Input
                  value={refSearch}
                  onChange={(e) => setRefSearch(e.target.value)}
                  placeholder="Search control code, domain, or title..."
                />
                <div className="max-h-96 overflow-y-auto divide-y divide-border text-xs">
                  {filteredRefControls.map((c) => (
                    <div key={c.id} className="py-2.5 flex items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-foreground">{c.controlCode}</span>
                          <Badge tone="neutral">{c.domain}</Badge>
                          <span className="text-[10px] text-muted-foreground">{c.framework}</span>
                        </div>
                        <div className="font-medium text-foreground">{c.title}</div>
                        <p className="text-[11px] text-muted-foreground">{c.description}</p>
                      </div>
                      <Button type="button" size="sm" variant="outline" onClick={() => void handleAdoptReferenceControl(c)}>
                        Track
                      </Button>
                    </div>
                  ))}
                </div>
              </Card>

              <Card className="p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">
                    Tracked Compliance Controls ({controlsCol.items.length})
                  </h3>
                </div>
                <div className="divide-y divide-border text-xs">
                  {controlsCol.items.map((c) => (
                    <div key={c.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold mr-2">{c.controlCode}</span>
                        <span className="font-medium text-foreground">{c.title}</span>
                        <div className="text-[11px] text-muted-foreground">
                          {c.framework} · Next review: {c.nextReviewDate ? String(c.nextReviewDate).slice(0, 10) : '—'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Select
                          value={c.status}
                          onChange={(e) => void controlsCol.updateItem(c.id, { status: e.target.value })}
                          className="h-7 text-xs w-32"
                        >
                          <option value="compliant">Compliant</option>
                          <option value="partial">Partial</option>
                          <option value="in_progress">In Progress</option>
                          <option value="non_compliant">Non-Compliant</option>
                          <option value="not_applicable">N/A</option>
                        </Select>
                        <Button type="button" size="sm" variant="ghost" onClick={() => void controlsCol.deleteItem(c.id)}>
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    </div>
                  ))}
                  {controlsCol.items.length === 0 && (
                    <p className="py-6 text-muted-foreground text-center">
                      Click "Track" on any ISO 27001 Annex A or CIS Control from the reference catalog.
                    </p>
                  )}
                </div>
              </Card>
            </div>
          )}

          {/* TAB: IMPORT FROM CONFIG ANALYZER & FAILED DR TESTS */}
          {tab === 'import' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Import className="h-4 w-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">
                    From Config Analyzer Saved Reviews ({configReviews.length})
                  </h3>
                </div>
                <div className="divide-y divide-border text-xs">
                  {configReviews.map((rev) => (
                    <div key={String(rev.id)} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-foreground">{String(rev.title ?? 'Saved Review')}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {String(rev.vendorOrFormat ?? rev.vendor_or_format ?? 'Config')} · High/Error:{' '}
                          {Number(rev.highOrErrorCount ?? rev.high_or_error_count ?? 0)}
                        </div>
                      </div>
                      <Button type="button" size="sm" variant="outline" onClick={() => void handleImportConfigReview(rev)}>
                        + Create Risk
                      </Button>
                    </div>
                  ))}
                  {configReviews.length === 0 && (
                    <p className="py-4 text-muted-foreground">No saved Config Analyzer reviews yet.</p>
                  )}
                </div>
              </Card>

              <Card className="p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-rose-500" />
                  <h3 className="text-sm font-semibold text-foreground">
                    From Failed / At-Risk DR Tests ({failedDrTests.length})
                  </h3>
                </div>
                <div className="divide-y divide-border text-xs">
                  {failedDrTests.map((dr) => (
                    <div key={String(dr.id)} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-foreground">{String(dr.serviceName ?? dr.service_name ?? 'Service')}</div>
                        <div className="text-[11px] text-muted-foreground">
                          Status: {String(dr.status)} · Owner: {String(dr.owner ?? 'Unassigned')}
                        </div>
                      </div>
                      <Button type="button" size="sm" variant="outline" onClick={() => void handleImportFailedDrTest(dr)}>
                        + Create Risk
                      </Button>
                    </div>
                  ))}
                  {failedDrTests.length === 0 && (
                    <p className="py-4 text-muted-foreground">No failed DR tests found.</p>
                  )}
                </div>
              </Card>
            </div>
          )}
        </div>
    </ModuleShell>
  );
};

export default RiskComplianceWorkspace;
