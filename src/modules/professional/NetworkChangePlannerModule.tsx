import React, { useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  Mail,
  Plus,
  Printer,
  Trash2,
  Upload,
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
import { parseCsv, toCsv } from '../../lib/csv';
import {
  buildChangeCommsDraft,
  buildChangeIcsCalendar,
  buildChangeMarkdownReport,
  CHANGE_PHASES,
  CHANGE_STATUSES,
  createChangeFromTemplate,
  type ChangeCheckStep,
  type ChangePhase,
  type ChangeStatus,
  type ChangeTemplateKey,
  type NetworkChangeRecord,
} from '../../lib/engines/networkChangeEngine';
import { downloadTextFile, generateId } from '../../lib/utils';

function toLocalDatetimeInput(val?: string | null): string {
  if (!val) return '';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(val)) return val;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toIsoOrNull(val?: string): string | null {
  if (!val || !val.trim()) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function mapRowToChange(row: Record<string, unknown>): NetworkChangeRecord {
  const meta = (row.meta && typeof row.meta === 'object' ? row.meta : {}) as Record<string, unknown>;
  const rawSteps = Array.isArray(meta.steps)
    ? (meta.steps as ChangeCheckStep[])
    : Array.isArray(row.implementationSteps)
      ? (row.implementationSteps as ChangeCheckStep[])
      : [];

  return {
    id: String(row.id || generateId()),
    rfcNumber: String(row.rfcNumber || row.rfc_number || 'CHG-00001'),
    title: String(row.title || 'Untitled Network Change'),
    systems: String(meta.systems || row.systems || ''),
    environment: (['production', 'staging', 'core_wan', 'datacenter', 'cloud_vpc', 'dr'].includes(
      String(row.environment || ''),
    )
      ? String(row.environment)
      : 'production') as NetworkChangeRecord['environment'],
    windowStart: toLocalDatetimeInput(
      String(meta.windowStart || row.scheduledStart || row.scheduled_start || ''),
    ),
    windowEnd: toLocalDatetimeInput(
      String(meta.windowEnd || row.scheduledEnd || row.scheduled_end || ''),
    ),
    riskLevel: (['low', 'medium', 'high', 'critical'].includes(
      String(row.riskLevel || row.risk_level || ''),
    )
      ? String(row.riskLevel || row.risk_level)
      : 'medium') as NetworkChangeRecord['riskLevel'],
    owner: String(row.implementer || meta.owner || ''),
    approver: String(row.approver || ''),
    status: (['draft', 'cab_review', 'approved', 'in_progress', 'completed', 'rolled_back', 'cancelled'].includes(
      String(row.status || ''),
    )
      ? String(row.status)
      : 'draft') as ChangeStatus,
    rollbackTrigger: String(row.rollbackPlan || row.rollback_plan || meta.rollbackTrigger || ''),
    steps: rawSteps,
    createdAt: typeof row.createdAt === 'string' ? row.createdAt : undefined,
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : undefined,
  };
}

function mapChangeToApi(plan: NetworkChangeRecord): Record<string, unknown> {
  const preChecks = plan.steps.filter((s) => s.phase === 'Pre-Check');
  return {
    id: plan.id,
    rfcNumber: plan.rfcNumber,
    title: plan.title,
    environment: plan.environment,
    riskLevel: plan.riskLevel,
    blastRadiusScore:
      plan.riskLevel === 'critical' ? 95 : plan.riskLevel === 'high' ? 75 : plan.riskLevel === 'medium' ? 45 : 20,
    scheduledStart: toIsoOrNull(plan.windowStart),
    scheduledEnd: toIsoOrNull(plan.windowEnd),
    implementer: plan.owner,
    approver: plan.approver,
    status: plan.status,
    preChecks,
    implementationSteps: plan.steps,
    rollbackPlan: plan.rollbackTrigger,
    meta: {
      systems: plan.systems,
      windowStart: plan.windowStart,
      windowEnd: plan.windowEnd,
      owner: plan.owner,
      rollbackTrigger: plan.rollbackTrigger,
      steps: plan.steps,
    },
  };
}

const RISK_TONE: Record<NetworkChangeRecord['riskLevel'], 'ok' | 'warn' | 'danger'> = {
  low: 'ok',
  medium: 'warn',
  high: 'danger',
  critical: 'danger',
};

export const NetworkChangePlannerModule: React.FC = () => {
  const {
    items: plans,
    loaded,
    createItem,
    updateItem,
    deleteItem,
    importItems,
  } = useDbModuleCollection<NetworkChangeRecord>({
    moduleId: 'network-change-planner',
    toApiPayload: mapChangeToApi,
    fromApiRow: mapRowToChange,
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stepPhase, setStepPhase] = useState<ChangePhase>('Pre-Check');
  const [stepDesc, setStepDesc] = useState('');
  const [stepCmd, setStepCmd] = useState('');
  const [commsStage, setCommsStage] = useState<'advance-notice' | 'starting' | 'completed' | 'rolled-back'>(
    'advance-notice',
  );
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const csvInputRef = useRef<HTMLInputElement>(null);

  const activePlan = useMemo(() => {
    if (!plans.length) return null;
    if (selectedId) {
      const found = plans.find((p) => p.id === selectedId);
      if (found) return found;
    }
    return plans[0];
  }, [plans, selectedId]);

  const filteredPlans = useMemo(
    () => (statusFilter === 'all' ? plans : plans.filter((p) => p.status === statusFilter)),
    [plans, statusFilter],
  );

  const handleCreateTemplate = async (template: ChangeTemplateKey) => {
    const draft = createChangeFromTemplate(template, generateId().slice(0, 8));
    const saved = await createItem(draft);
    setSelectedId(saved.id);
    toast.success(`Created ${saved.rfcNumber} from template.`);
  };

  const patchActive = (patch: Partial<NetworkChangeRecord>) => {
    if (!activePlan) return;
    void updateItem(activePlan.id, patch);
  };

  const handleAddStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePlan || !stepDesc.trim()) return;
    const nextStep: ChangeCheckStep = {
      id: generateId(),
      phase: stepPhase,
      description: stepDesc.trim(),
      command: stepCmd.trim(),
      done: false,
    };
    patchActive({ steps: [...activePlan.steps, nextStep] });
    setStepDesc('');
    setStepCmd('');
  };

  const toggleStep = (stepId: string) => {
    if (!activePlan) return;
    const nowIso = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
    patchActive({
      steps: activePlan.steps.map((s) =>
        s.id === stepId
          ? { ...s, done: !s.done, completedAt: !s.done ? nowIso : undefined }
          : s,
      ),
    });
  };

  const updateStepEvidence = (stepId: string, evidenceNote: string) => {
    if (!activePlan) return;
    patchActive({
      steps: activePlan.steps.map((s) => (s.id === stepId ? { ...s, evidenceNote } : s)),
    });
  };

  const removeStep = (stepId: string) => {
    if (!activePlan) return;
    patchActive({ steps: activePlan.steps.filter((s) => s.id !== stepId) });
  };

  const handleExportMarkdown = () => {
    if (!activePlan) return;
    downloadTextFile(
      `${activePlan.rfcNumber || 'change-plan'}.md`,
      buildChangeMarkdownReport(activePlan),
      'text/markdown',
    );
    toast.success('Exported Markdown change report.');
  };

  const handleExportIcs = () => {
    if (!activePlan) return;
    downloadTextFile(
      `${activePlan.rfcNumber || 'change-window'}.ics`,
      buildChangeIcsCalendar(activePlan),
      'text/calendar;charset=utf-8',
    );
    toast.success('Exported .ics calendar invite for maintenance window.');
  };

  const handleExportCsv = () => {
    const rows = plans.map((p) => ({
      id: p.id,
      rfcNumber: p.rfcNumber,
      title: p.title,
      systems: p.systems,
      environment: p.environment,
      windowStart: p.windowStart,
      windowEnd: p.windowEnd,
      riskLevel: p.riskLevel,
      owner: p.owner,
      approver: p.approver,
      status: p.status,
      rollbackTrigger: p.rollbackTrigger,
      stepsJson: JSON.stringify(p.steps),
    }));
    downloadTextFile('network-changes.csv', toCsv(rows), 'text/csv;charset=utf-8');
    toast.success(`Exported ${rows.length} change records to CSV.`);
  };

  const handleImportCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = parseCsv(String(reader.result || ''));
        const imported: NetworkChangeRecord[] = parsed.map((row) => {
          let steps: ChangeCheckStep[] = [];
          try {
            if (row.stepsJson) steps = JSON.parse(row.stepsJson) as ChangeCheckStep[];
          } catch {
            steps = [];
          }
          return {
            id: row.id || generateId(),
            rfcNumber: row.rfcNumber || `CHG-${10000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 90000)}`,
            title: row.title || 'Imported Network Change',
            systems: row.systems || '',
            environment: (['production', 'staging', 'core_wan', 'datacenter', 'cloud_vpc', 'dr'].includes(
              row.environment,
            )
              ? row.environment
              : 'production') as NetworkChangeRecord['environment'],
            windowStart: row.windowStart || '',
            windowEnd: row.windowEnd || '',
            riskLevel: (['low', 'medium', 'high', 'critical'].includes(row.riskLevel)
              ? row.riskLevel
              : 'medium') as NetworkChangeRecord['riskLevel'],
            owner: row.owner || '',
            approver: row.approver || '',
            status: (['draft', 'cab_review', 'approved', 'in_progress', 'completed', 'rolled_back', 'cancelled'].includes(
              row.status,
            )
              ? row.status
              : 'draft') as ChangeStatus,
            rollbackTrigger: row.rollbackTrigger || '',
            steps,
          };
        });
        const count = await importItems(imported);
        toast.success(`Imported ${count} change plan(s) from CSV.`);
      } catch {
        toast.error('Failed to import CSV file.');
      }
      if (csvInputRef.current) csvInputRef.current.value = '';
    };
    reader.readAsText(file);
  };

  const commsText = useMemo(
    () => (activePlan ? buildChangeCommsDraft(activePlan, commsStage) : ''),
    [activePlan, commsStage],
  );

  const handleCopyComms = async () => {
    try {
      await navigator.clipboard.writeText(commsText);
      toast.success('Copied comms draft to clipboard.');
    } catch {
      toast.error('Clipboard copy unavailable.');
    }
  };

  const completedSteps = activePlan ? activePlan.steps.filter((s) => s.done).length : 0;

  return (
    <ModuleShell
      moduleId="network-change-planner"
      exportData={plans}
      onImportData={(inc) => {
        if (Array.isArray(inc)) {
          void importItems(inc as NetworkChangeRecord[]).then((c) =>
            toast.success(`Imported ${c} network change plan(s).`),
          );
        } else if (inc && typeof inc === 'object' && 'steps' in inc) {
          void createItem(inc as Omit<NetworkChangeRecord, 'id'>).then((s) => {
            setSelectedId(s.id);
            toast.success('Imported change plan.');
          });
        }
      }}
      actions={
        <>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleImportCsv}
          />
          <Button variant="outline" size="sm" onClick={() => csvInputRef.current?.click()}>
            <Upload className="h-3.5 w-3.5" />
            Import CSV
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportCsv} disabled={!plans.length}>
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportIcs} disabled={!activePlan}>
            <Calendar className="h-3.5 w-3.5" />
            .ics
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportMarkdown} disabled={!activePlan}>
            <Download className="h-3.5 w-3.5" />
            Markdown
          </Button>
          <Button variant="default" size="sm" onClick={() => window.print()} disabled={!activePlan}>
            <Printer className="h-3.5 w-3.5" />
            Print / PDF
          </Button>
        </>
      }
    >
      {/* Template launcher & saved change selector */}
      <Card className="no-print p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Create From Template</h2>
            <p className="text-xs text-muted-foreground">
              Start a CAB-ready RFC with pre-populated pre-checks, execution steps, post-checks, and rollback steps.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void handleCreateTemplate('firewall-rule-add')}>
              <Plus className="h-3.5 w-3.5" />
              Firewall Rule Add
            </Button>
            <Button size="sm" variant="outline" onClick={() => void handleCreateTemplate('vlan-change')}>
              <Plus className="h-3.5 w-3.5" />
              VLAN Change
            </Button>
            <Button size="sm" variant="outline" onClick={() => void handleCreateTemplate('router-switch-upgrade')}>
              <Plus className="h-3.5 w-3.5" />
              Router / Switch Upgrade
            </Button>
          </div>
        </div>

        {plans.length > 0 && (
          <div className="border-t border-border pt-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                Saved Change Records ({filteredPlans.length}/{plans.length})
              </span>
              <Select
                aria-label="Filter by status"
                className="w-40 h-8 text-xs"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                {CHANGE_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {filteredPlans.map((p) => {
                const isSelected = activePlan?.id === p.id;
                const doneCnt = p.steps.filter((s) => s.done).length;
                return (
                  <div
                    key={p.id}
                    onClick={() => setSelectedId(p.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') setSelectedId(p.id);
                    }}
                    className={`rounded-lg border p-3 text-left transition cursor-pointer ${
                      isSelected
                        ? 'border-primary bg-primary/5'
                        : 'border-border hover:border-primary/40 bg-card'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-foreground">{p.rfcNumber}</span>
                      <div className="flex items-center gap-1.5">
                        <Badge tone={RISK_TONE[p.riskLevel]}>{p.riskLevel}</Badge>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteItem(p.id);
                            if (selectedId === p.id) setSelectedId(null);
                            toast.success(`Removed ${p.rfcNumber}.`);
                          }}
                          className="text-muted-foreground hover:text-destructive p-0.5 cursor-pointer"
                          aria-label={`Delete ${p.rfcNumber}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="text-xs font-medium text-foreground truncate mt-1">{p.title}</div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground mt-1.5">
                      <span className="capitalize">{p.status.replace('_', ' ')}</span>
                      <span className="font-mono tabular-nums">
                        {doneCnt}/{p.steps.length} done
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      {!activePlan ? (
        <EmptyState
          title={loaded ? 'No network changes planned yet' : 'Loading change records...'}
          description="Pick one of the templates above (Firewall Rule Add, VLAN Change, or Router/Switch Upgrade) to create your first RFC with checklist, .ics calendar invite, and comms drafts."
          action={
            <Button size="sm" onClick={() => void handleCreateTemplate('firewall-rule-add')}>
              <Plus className="h-4 w-4" />
              Start Firewall Rule Change
            </Button>
          }
        />
      ) : (
        <>
          {/* Metadata Editor */}
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-foreground">
                  {activePlan.rfcNumber} — Change Metadata
                </h2>
                <StatusText tone={RISK_TONE[activePlan.riskLevel]}>
                  {activePlan.riskLevel.toUpperCase()} RISK
                </StatusText>
              </div>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                Progress: {completedSteps} / {activePlan.steps.length} steps verified
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <Label htmlFor="nc-rfc">RFC / Ticket #</Label>
                <Input
                  id="nc-rfc"
                  value={activePlan.rfcNumber}
                  onChange={(e) => patchActive({ rfcNumber: e.target.value })}
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="nc-title">Change Title</Label>
                <Input
                  id="nc-title"
                  value={activePlan.title}
                  onChange={(e) => patchActive({ title: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="nc-status">Status</Label>
                <Select
                  id="nc-status"
                  value={activePlan.status}
                  onChange={(e) => patchActive({ status: e.target.value as ChangeStatus })}
                >
                  {CHANGE_STATUSES.map((st) => (
                    <option key={st.value} value={st.value}>
                      {st.label}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <Label htmlFor="nc-env">Environment</Label>
                <Select
                  id="nc-env"
                  value={activePlan.environment}
                  onChange={(e) =>
                    patchActive({ environment: e.target.value as NetworkChangeRecord['environment'] })
                  }
                >
                  <option value="production">Production</option>
                  <option value="core_wan">Core WAN</option>
                  <option value="datacenter">Datacenter</option>
                  <option value="cloud_vpc">Cloud VPC</option>
                  <option value="dr">DR Site</option>
                  <option value="staging">Staging</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="nc-risk">Risk Level</Label>
                <Select
                  id="nc-risk"
                  value={activePlan.riskLevel}
                  onChange={(e) =>
                    patchActive({ riskLevel: e.target.value as NetworkChangeRecord['riskLevel'] })
                  }
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="nc-start">Window Start</Label>
                <Input
                  id="nc-start"
                  type="datetime-local"
                  value={activePlan.windowStart}
                  onChange={(e) => patchActive({ windowStart: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="nc-end">Window End</Label>
                <Input
                  id="nc-end"
                  type="datetime-local"
                  value={activePlan.windowEnd}
                  onChange={(e) => patchActive({ windowEnd: e.target.value })}
                />
              </div>

              <div>
                <Label htmlFor="nc-owner">Implementer</Label>
                <Input
                  id="nc-owner"
                  value={activePlan.owner}
                  onChange={(e) => patchActive({ owner: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="nc-approver">Approver / CAB</Label>
                <Input
                  id="nc-approver"
                  value={activePlan.approver}
                  onChange={(e) => patchActive({ approver: e.target.value })}
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="nc-systems">Affected Devices / Systems</Label>
                <Input
                  id="nc-systems"
                  value={activePlan.systems}
                  onChange={(e) => patchActive({ systems: e.target.value })}
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-4">
                <Label htmlFor="nc-rb">Rollback Trigger Criteria</Label>
                <Textarea
                  id="nc-rb"
                  rows={2}
                  value={activePlan.rollbackTrigger}
                  onChange={(e) => patchActive({ rollbackTrigger: e.target.value })}
                />
              </div>
            </div>
          </Card>

          {/* Add Checklist Step */}
          <Card className="no-print p-5">
            <h2 className="text-sm font-semibold text-foreground mb-3">Add Checklist Step</h2>
            <form onSubmit={handleAddStep} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3">
                <Label htmlFor="nc-phase">Phase</Label>
                <Select
                  id="nc-phase"
                  value={stepPhase}
                  onChange={(e) => setStepPhase(e.target.value as ChangePhase)}
                >
                  {CHANGE_PHASES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="sm:col-span-4">
                <Label htmlFor="nc-sdesc">Action / Verification</Label>
                <Input
                  id="nc-sdesc"
                  value={stepDesc}
                  onChange={(e) => setStepDesc(e.target.value)}
                  placeholder="Verify BGP peers & session count"
                  required
                />
              </div>
              <div className="sm:col-span-3">
                <Label htmlFor="nc-scmd">CLI Command (optional)</Label>
                <Input
                  id="nc-scmd"
                  className="font-mono text-xs"
                  value={stepCmd}
                  onChange={(e) => setStepCmd(e.target.value)}
                  placeholder="show ip bgp summary"
                />
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" className="w-full">
                  <Plus className="h-4 w-4" />
                  Add
                </Button>
              </div>
            </form>
          </Card>

          {/* 4-Phase Checklists with Timestamps & Evidence Notes */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {CHANGE_PHASES.map((phase) => {
              const phaseSteps = activePlan.steps.filter((s) => s.phase === phase);
              return (
                <Card key={phase} className="p-5 space-y-3">
                  <div className="flex items-center justify-between border-b border-border pb-2">
                    <h3 className="text-sm font-semibold text-foreground">{phase}</h3>
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      {phaseSteps.filter((x) => x.done).length}/{phaseSteps.length}
                    </span>
                  </div>
                  {phaseSteps.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No steps added for {phase}.</p>
                  ) : (
                    <div className="space-y-3">
                      {phaseSteps.map((s) => (
                        <div
                          key={s.id}
                          className="rounded-md border border-border/70 p-2.5 space-y-2 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <label className="flex items-start gap-2 cursor-pointer flex-1">
                              <input
                                type="checkbox"
                                checked={s.done}
                                onChange={() => toggleStep(s.id)}
                                className="mt-0.5 accent-primary"
                              />
                              <div className="space-y-0.5 flex-1">
                                <div
                                  className={
                                    s.done
                                      ? 'line-through text-muted-foreground'
                                      : 'text-foreground font-medium'
                                  }
                                >
                                  {s.description}
                                </div>
                                {s.command && (
                                  <div className="font-mono text-[11px] text-primary break-all">
                                    {s.command}
                                  </div>
                                )}
                                {s.completedAt && (
                                  <div className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                                    <CheckCircle2 className="h-3 w-3" />
                                    Verified {s.completedAt}
                                  </div>
                                )}
                              </div>
                            </label>
                            <button
                              type="button"
                              onClick={() => removeStep(s.id)}
                              className="no-print text-muted-foreground hover:text-destructive p-1 cursor-pointer"
                              aria-label="Delete step"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <Input
                            className="h-7 text-[11px]"
                            value={s.evidenceNote || ''}
                            onChange={(e) => updateStepEvidence(s.id, e.target.value)}
                            placeholder="Evidence note / command output summary..."
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>

          {/* Stakeholder Comms Draft Generator */}
          <Card className="no-print p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-semibold text-foreground">
                  Stakeholder Notification Drafts
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  aria-label="Comms stage"
                  className="h-8 text-xs w-44"
                  value={commsStage}
                  onChange={(e) =>
                    setCommsStage(
                      e.target.value as 'advance-notice' | 'starting' | 'completed' | 'rolled-back',
                    )
                  }
                >
                  <option value="advance-notice">Advance Notice</option>
                  <option value="starting">Maintenance Starting</option>
                  <option value="completed">Completed Successfully</option>
                  <option value="rolled-back">Rolled Back</option>
                </Select>
                <Button size="sm" variant="outline" onClick={() => void handleCopyComms()}>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Draft
                </Button>
              </div>
            </div>
            <Textarea readOnly rows={8} className="font-mono text-xs bg-muted/30" value={commsText} />
          </Card>
        </>
      )}
    </ModuleShell>
  );
};
