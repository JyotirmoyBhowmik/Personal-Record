import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  Clock,
  Copy,
  ExternalLink,
  FileWarning,
  Info,
  Lock,
  Mail,
  Plus,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Badge,
  Button,
  Card,
  Input,
  Label,
  SegmentedTabs,
  Select,
  StatusText,
  Textarea,
} from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import {
  FNF_COMPONENT_DEFAULTS,
  LEGAL_ENTITY_WRITING_ITEMS,
  OFFBOARDING_HYGIENE_ITEMS,
  computeLastWorkingDay,
  type BuyoutOption,
  type ClockAStartMode,
  type EarlyReleaseStatus,
  type FnfComponentType,
  type FnfDirection,
  type FnfStatus,
  type HandoverCategory,
  type HandoverStatus,
  type StatutoryClockResult,
} from '../../../lib/relocation-exit-engine';
import { formatINR } from '../../../lib/utils';
import { ExitCalculatorsPanel } from './ExitCalculatorsPanel';
import { ExitDocsPfInsurancePanel } from './ExitDocsPfInsurancePanel';
import {
  FNF_STATUS_LABELS,
  HANDOVER_CATEGORY_LABELS,
  HANDOVER_STATUS_LABELS,
  LINKED_MODULE_ROUTES,
  type ExitBundleResponse,
  type FnfItemDto,
  type HandoverItemDto,
} from './exitTypes';
import type { RelocationPlanDto } from './types';

type ExitSubTab =
  | 'exit_plan'
  | 'handover'
  | 'fnf_clocks'
  | 'calculators'
  | 'tax_docs'
  | 'pf_uan'
  | 'insurance';

interface ExitSettlementTabProps {
  plan: RelocationPlanDto;
  onPlanAnchorsSynced: () => Promise<void>;
}

function clockStatusTone(status: StatutoryClockResult['status']): 'ok' | 'warn' | 'danger' | 'neutral' {
  if (status === 'overdue') return 'danger';
  if (status === 'due_today') return 'warn';
  if (status === 'on_track') return 'ok';
  return 'neutral';
}

function clockStatusLabel(clock: StatutoryClockResult): string {
  if (clock.status === 'not_started' || clock.daysLeft === null) return 'Set start date';
  if (clock.status === 'overdue') return `Overdue by ${Math.abs(clock.daysLeft)}d`;
  if (clock.status === 'due_today') return 'Due today';
  return `${clock.daysLeft}d remaining`;
}

export const ExitSettlementTab: React.FC<ExitSettlementTabProps> = ({
  plan,
  onPlanAnchorsSynced,
}) => {
  const [subTab, setSubTab] = useState<ExitSubTab>('exit_plan');
  const [loading, setLoading] = useState(true);
  const [bundle, setBundle] = useState<ExitBundleResponse | null>(null);

  // Exit Plan form state
  const [resignationDate, setResignationDate] = useState('');
  const [noticeDays, setNoticeDays] = useState('60');
  const [buyoutOption, setBuyoutOption] = useState<BuyoutOption>('none');
  const [buyoutCost, setBuyoutCost] = useState('0');
  const [lwd, setLwd] = useState('');
  const [leaveBalance, setLeaveBalance] = useState('0');
  const [earlyRelease, setEarlyRelease] = useState<EarlyReleaseStatus>('not_requested');
  const [relievingDate, setRelievingDate] = useState('');
  const [companyPolicyDays, setCompanyPolicyDays] = useState('45');
  const [clockAMode, setClockAMode] = useState<ClockAStartMode>('last_working_day');
  const [clockACustomStart, setClockACustomStart] = useState('');
  const [gratuityPayableDate, setGratuityPayableDate] = useState('');
  const [legalChecklist, setLegalChecklist] = useState<Record<string, boolean>>({});
  const [hygieneChecklist, setHygieneChecklist] = useState<Record<string, boolean>>({});
  const [exitNotes, setExitNotes] = useState('');
  const [syncAnchors, setSyncAnchors] = useState(true);
  const [savingExitPlan, setSavingExitPlan] = useState(false);

  // Handover form state
  const [hoCategory, setHoCategory] = useState<HandoverCategory>('responsibility');
  const [hoTitle, setHoTitle] = useState('');
  const [hoReceiver, setHoReceiver] = useState('');
  const [hoDueDate, setHoDueDate] = useState('');
  const [hoEvidence, setHoEvidence] = useState('');
  const [hoLinkedModule, setHoLinkedModule] = useState<string>('');
  const [hoLinkedRef, setHoLinkedRef] = useState('');
  const [hoNotes, setHoNotes] = useState('');
  const [addingHo, setAddingHo] = useState(false);

  // F&F add form state
  const [fnfType, setFnfType] = useState<FnfComponentType>('final_salary');
  const [fnfLabel, setFnfLabel] = useState('Final Salary (Pro-Rata)');
  const [fnfDirection, setFnfDirection] = useState<FnfDirection>('credit');
  const [fnfExpected, setFnfExpected] = useState('0');
  const [fnfActual, setFnfActual] = useState('0');
  const [fnfEvidenceId, setFnfEvidenceId] = useState('');
  const [addingFnf, setAddingFnf] = useState(false);
  const [seedingFnf, setSeedingFnf] = useState(false);

  // Escalation AI assist state (uses /api/ai with redact: true)
  const [activeDraftKey, setActiveDraftKey] = useState<string>('hr_polite');
  const [polishedDrafts, setPolishedDrafts] = useState<Record<string, string>>({});
  const [polishingKey, setPolishingKey] = useState<string | null>(null);

  const hydrateFromBundle = useCallback((data: ExitBundleResponse) => {
    const ep = data.exitPlan;
    setResignationDate(ep.resignation_letter_date ?? '');
    setNoticeDays(String(ep.notice_period_days ?? 60));
    setBuyoutOption(ep.buyout_option ?? 'none');
    setBuyoutCost(String(ep.buyout_cost ?? 0));
    setLwd(ep.last_working_day ?? '');
    setLeaveBalance(String(ep.leave_balance_days ?? 0));
    setEarlyRelease(ep.early_release_status ?? 'not_requested');
    setRelievingDate(ep.relieving_date ?? '');
    setCompanyPolicyDays(String(ep.company_fnf_policy_days ?? 45));
    setClockAMode(ep.clock_a_start_mode ?? 'last_working_day');
    setClockACustomStart(ep.clock_a_custom_start ?? '');
    setGratuityPayableDate(ep.gratuity_payable_date ?? '');
    setLegalChecklist(ep.legal_entity_checklist ?? {});
    setHygieneChecklist(ep.offboarding_hygiene ?? {});
    setExitNotes(ep.notes ?? '');
  }, []);

  const loadExitBundle = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(
        `/api/relocation/exit?planId=${encodeURIComponent(plan.id)}`,
        { method: 'GET' },
      );
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Unable to load Exit & Settlement workspace.');
        return;
      }
      const typed = data as ExitBundleResponse;
      setBundle(typed);
      hydrateFromBundle(typed);
    } catch {
      toast.error('Network error loading Exit & Settlement workspace.');
    } finally {
      setLoading(false);
    }
  }, [plan.id, hydrateFromBundle]);

  useEffect(() => {
    void loadExitBundle();
  }, [loadExitBundle]);

  const computedLwdPreview = useMemo(
    () => computeLastWorkingDay(resignationDate, Number(noticeDays) || 0),
    [resignationDate, noticeDays],
  );

  const saveExitPlanPatch = async (
    patch: Record<string, unknown>,
    successMsg: string,
    shouldSyncAnchors = false,
  ) => {
    try {
      const res = await apiFetch('/api/relocation/exit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_exit_plan',
          planId: plan.id,
          ...patch,
          syncAnchors: shouldSyncAnchors,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Failed to save Exit & Settlement changes.');
        return;
      }
      toast.success(successMsg);
      await loadExitBundle();
      if (shouldSyncAnchors) {
        await onPlanAnchorsSynced();
      }
    } catch {
      toast.error('Network error saving Exit & Settlement changes.');
    }
  };

  const handleSaveExitPlanForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingExitPlan(true);
    try {
      await saveExitPlanPatch(
        {
          resignation_letter_date: resignationDate || null,
          notice_period_days: Number(noticeDays) || 0,
          buyout_option: buyoutOption,
          buyout_cost: Number(buyoutCost) || 0,
          last_working_day: lwd || computedLwdPreview || null,
          leave_balance_days: Number(leaveBalance) || 0,
          early_release_status: earlyRelease,
          relieving_date: relievingDate || null,
          company_fnf_policy_days: Number(companyPolicyDays) || 45,
          clock_a_start_mode: clockAMode,
          clock_a_custom_start: clockACustomStart || null,
          gratuity_payable_date: gratuityPayableDate || null,
          legal_entity_checklist: legalChecklist,
          offboarding_hygiene: hygieneChecklist,
          notes: exitNotes,
        },
        syncAnchors
          ? 'Saved Exit Plan & synced key dates to Relocation anchors.'
          : 'Saved Exit Plan.',
        syncAnchors,
      );
    } finally {
      setSavingExitPlan(false);
    }
  };

  const handleAddHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hoTitle.trim()) return;
    setAddingHo(true);
    try {
      const res = await apiFetch('/api/relocation/exit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_handover',
          planId: plan.id,
          category: hoCategory,
          title: hoTitle.trim(),
          receiver_name: hoReceiver.trim(),
          due_date: hoDueDate || null,
          evidence_ref: hoEvidence.trim(),
          linked_module: hoLinkedModule || null,
          linked_record_ref: hoLinkedRef.trim(),
          notes: hoNotes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not add handover item.');
        return;
      }
      toast.success('Added handover item.');
      setHoTitle('');
      setHoReceiver('');
      setHoDueDate('');
      setHoEvidence('');
      setHoLinkedRef('');
      setHoNotes('');
      await loadExitBundle();
    } catch {
      toast.error('Network error adding handover item.');
    } finally {
      setAddingHo(false);
    }
  };

  const handlePatchHandover = async (item: HandoverItemDto, patch: Record<string, unknown>) => {
    try {
      const res = await apiFetch('/api/relocation/exit', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'handover', id: item.id, ...patch }),
      });
      if (!res.ok) {
        toast.error('Could not update handover item.');
        return;
      }
      await loadExitBundle();
    } catch {
      toast.error('Network error updating handover item.');
    }
  };

  const handleArchiveEntity = async (entity: 'handover' | 'fnf', id: string) => {
    try {
      const res = await apiFetch('/api/relocation/exit', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity, id }),
      });
      if (!res.ok) {
        toast.error('Could not archive item.');
        return;
      }
      toast.success('Archived item.');
      await loadExitBundle();
    } catch {
      toast.error('Network error archiving item.');
    }
  };

  const handleSeedDefaultFnf = async () => {
    setSeedingFnf(true);
    try {
      const res = await apiFetch('/api/relocation/exit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'seed_default_fnf', planId: plan.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not seed F&F components.');
        return;
      }
      toast.success(
        data.created > 0
          ? `Added ${data.created} standard F&F components.`
          : 'F&F components already seeded.',
      );
      await loadExitBundle();
    } catch {
      toast.error('Network error seeding F&F components.');
    } finally {
      setSeedingFnf(false);
    }
  };

  const handleAddFnf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fnfLabel.trim()) return;
    setAddingFnf(true);
    try {
      const res = await apiFetch('/api/relocation/exit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_fnf',
          planId: plan.id,
          component_type: fnfType,
          label: fnfLabel.trim(),
          direction: fnfDirection,
          expected_amount: Number(fnfExpected) || 0,
          actual_amount: Number(fnfActual) || 0,
          evidence_attachment_id: fnfEvidenceId.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not add F&F component.');
        return;
      }
      toast.success('Added F&F component.');
      setFnfExpected('0');
      setFnfActual('0');
      setFnfEvidenceId('');
      await loadExitBundle();
    } catch {
      toast.error('Network error adding F&F component.');
    } finally {
      setAddingFnf(false);
    }
  };

  const handlePatchFnf = async (item: FnfItemDto, patch: Record<string, unknown>) => {
    try {
      const res = await apiFetch('/api/relocation/exit', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'fnf', id: item.id, ...patch }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not update F&F component.');
        return;
      }
      await loadExitBundle();
    } catch {
      toast.error('Network error updating F&F component.');
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Copied ${label} to clipboard.`);
    } catch {
      toast.error('Clipboard permission denied — copy manually from the text area.');
    }
  };

  const handlePolishWithAi = async (draftKey: string, subject: string, body: string) => {
    setPolishingKey(draftKey);
    try {
      const res = await apiFetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: 'rewrite',
          moduleId: 'relocation',
          redact: true,
          input: `Rewrite this Indian HR/payroll F&F follow-up email clearly, politely, and concisely while keeping all dates and facts unchanged (no legal threats, drafts only).\n\nSubject: ${subject}\n\n${body}`,
        }),
      });
      const data = await res.json();
      if (res.status === 403 && data.error?.code === 'AI_DISABLED') {
        toast.info('AI assistant is turned off in Admin AI Governance. Edit or copy the deterministic draft directly.');
        return;
      }
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'AI polish unavailable right now.');
        return;
      }
      setPolishedDrafts((prev) => ({ ...prev, [draftKey]: String(data.output ?? body) }));
      toast.success('Draft polished using Admin AI redaction settings (review before sending).');
    } catch {
      toast.error('Network error reaching AI rewrite service.');
    } finally {
      setPolishingKey(null);
    }
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-3 animate-pulse">
        <div className="h-24 rounded-lg bg-muted" />
        <div className="h-64 rounded-lg bg-muted" />
      </div>
    );
  }

  if (!bundle) {
    return (
      <Card className="p-6 text-center text-sm text-muted-foreground">
        Unable to load Exit &amp; Settlement data. Try refreshing.
      </Card>
    );
  }

  const { clocks, reconciliation, handoverItems, fnfItems, escalationDrafts, referenceData } = bundle;
  const activeDraft =
    escalationDrafts.find((d) => d.key === activeDraftKey) ?? escalationDrafts[0];
  const openHandovers = handoverItems.filter((h) => h.status !== 'verified').length;
  const missingDocsCount = bundle.exitPlan.tax_documents.filter(
    (d) => d.status !== 'received_in_vault',
  ).length;

  return (
    <div className="space-y-5">
      {/* Top Level-2 Sensitive Strip & KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Card className="p-3.5">
          <div className="text-xs text-muted-foreground flex items-center gap-1">
            <Lock className="h-3 w-3 text-primary" />
            <span>Last Working Day</span>
          </div>
          <div className="text-lg font-bold text-foreground font-mono tabular-nums mt-1">
            {bundle.exitPlan.last_working_day ?? 'Not set'}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            Notice: {bundle.exitPlan.notice_period_days}d · Leave: {bundle.exitPlan.leave_balance_days}d
          </div>
        </Card>

        <Card className="p-3.5">
          <div className="text-xs text-muted-foreground">Clock A · Wages (2 work d)</div>
          <div className="text-lg font-bold text-foreground font-mono tabular-nums mt-1">
            {clocks.clockA.dueDate ?? '—'}
          </div>
          <div className="mt-0.5">
            <StatusText tone={clockStatusTone(clocks.clockA.status)}>
              {clockStatusLabel(clocks.clockA)}
            </StatusText>
          </div>
        </Card>

        <Card className="p-3.5">
          <div className="text-xs text-muted-foreground">Clock B · Gratuity (30d)</div>
          <div className="text-lg font-bold text-foreground font-mono tabular-nums mt-1">
            {clocks.clockB.dueDate ?? '—'}
          </div>
          <div className="mt-0.5">
            <StatusText tone={clockStatusTone(clocks.clockB.status)}>
              {clockStatusLabel(clocks.clockB)}
            </StatusText>
          </div>
        </Card>

        <Card className="p-3.5">
          <div className="text-xs text-muted-foreground">Expected Net F&amp;F</div>
          <div className="text-lg font-bold text-foreground tabular-nums mt-1">
            {formatINR(reconciliation.expectedNet)}
          </div>
          <div className="text-[11px] text-muted-foreground tabular-nums mt-0.5">
            Received: {formatINR(reconciliation.actualNet)}
          </div>
        </Card>

        <Card className="p-3.5 col-span-2 lg:col-span-1">
          <div className="text-xs text-muted-foreground">Open Checks</div>
          <div className="text-lg font-bold text-foreground tabular-nums mt-1">
            {reconciliation.discrepancyCount} disc. · {missingDocsCount} docs
          </div>
          <div className="text-[11px] text-muted-foreground tabular-nums mt-0.5">
            {openHandovers} handover item(s) open
          </div>
        </Card>
      </div>

      {/* Sub-navigation across the 7 Exit & Settlement areas */}
      <SegmentedTabs<ExitSubTab>
        value={subTab}
        onChange={setSubTab}
        options={[
          { value: 'exit_plan', label: '1. Exit Plan' },
          { value: 'handover', label: `2. Handover (${handoverItems.length})` },
          { value: 'fnf_clocks', label: `3. F&F & Clocks (${fnfItems.length})` },
          { value: 'calculators', label: '4. Calculators & Reconcile' },
          { value: 'tax_docs', label: `5. Tax & Docs (${missingDocsCount} open)` },
          { value: 'pf_uan', label: '6. PF & UAN' },
          { value: 'insurance', label: '7. Insurance & Gap' },
        ]}
      />

      {/* ============================================================
          SECTION 1: EXIT PLAN & LEGAL-ENTITY SWITCH CHECKLIST
         ============================================================ */}
      {subTab === 'exit_plan' && (
        <div className="space-y-5">
          <Card className="p-4">
            <form onSubmit={(e) => void handleSaveExitPlanForm(e)} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                    <Briefcase className="h-4 w-4 text-primary" />
                    <span>Exit Timeline, Notice Period &amp; Buyout</span>
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Last Working Day computes automatically from resignation/transfer date + notice period and remains editable.
                  </p>
                </div>
                <Button type="submit" size="sm" disabled={savingExitPlan}>
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingExitPlan ? 'Saving...' : 'Save Exit Plan'}</span>
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <Label htmlFor="ep-resign">Resignation / Transfer Letter Date</Label>
                  <Input
                    id="ep-resign"
                    type="date"
                    value={resignationDate}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setResignationDate(nextDate);
                      const auto = computeLastWorkingDay(nextDate, Number(noticeDays) || 0);
                      if (auto && !lwd) setLwd(auto);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="ep-notice">Notice Period (days)</Label>
                  <Input
                    id="ep-notice"
                    type="number"
                    min="0"
                    max="365"
                    value={noticeDays}
                    onChange={(e) => setNoticeDays(e.target.value)}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="ep-lwd" className="text-xs font-medium text-muted-foreground">
                      Last Working Day (editable)
                    </label>
                    {computedLwdPreview && computedLwdPreview !== lwd && (
                      <button
                        type="button"
                        onClick={() => setLwd(computedLwdPreview)}
                        className="text-[11px] text-primary hover:underline cursor-pointer"
                      >
                        Use {computedLwdPreview}
                      </button>
                    )}
                  </div>
                  <Input
                    id="ep-lwd"
                    type="date"
                    value={lwd}
                    onChange={(e) => setLwd(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="ep-relieving">Relieving Date</Label>
                  <Input
                    id="ep-relieving"
                    type="date"
                    value={relievingDate}
                    onChange={(e) => setRelievingDate(e.target.value)}
                  />
                </div>

                <div>
                  <Label htmlFor="ep-buyout">Buyout Option</Label>
                  <Select
                    id="ep-buyout"
                    value={buyoutOption}
                    onChange={(e) => setBuyoutOption(e.target.value as BuyoutOption)}
                  >
                    <option value="none">None (Serve Full Notice)</option>
                    <option value="employer_waiver">Employer Waiver (No Recovery)</option>
                    <option value="employee_buyout">Employee Buyout (Recovery in F&amp;F)</option>
                    <option value="partial_buyout">Partial Buyout / Leave Offset</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="ep-buyout-cost">Estimated Buyout Cost (₹)</Label>
                  <Input
                    id="ep-buyout-cost"
                    type="number"
                    min="0"
                    value={buyoutCost}
                    onChange={(e) => setBuyoutCost(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="ep-leave">Earned Leave Balance (days)</Label>
                  <Input
                    id="ep-leave"
                    type="number"
                    min="0"
                    step="0.5"
                    value={leaveBalance}
                    onChange={(e) => setLeaveBalance(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="ep-early">Early-Release Request Status</Label>
                  <Select
                    id="ep-early"
                    value={earlyRelease}
                    onChange={(e) => setEarlyRelease(e.target.value as EarlyReleaseStatus)}
                  >
                    <option value="not_requested">Not Requested</option>
                    <option value="requested">Requested</option>
                    <option value="approved">Approved</option>
                    <option value="declined">Declined</option>
                  </Select>
                </div>
              </div>

              <div>
                <Label htmlFor="ep-notes">Exit Notes (no raw PAN / Aadhaar / UAN)</Label>
                <Textarea
                  id="ep-notes"
                  value={exitNotes}
                  onChange={(e) => setExitNotes(e.target.value)}
                  placeholder="Manager sign-off notes, exit interview date, HR point of contact..."
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncAnchors}
                  onChange={(e) => setSyncAnchors(e.target.checked)}
                />
                <span>
                  Also sync Notice Date, Last Working Day, and Relieving Date back to the main Relocation Plan anchors
                </span>
              </label>
            </form>
          </Card>

          {/* Legal-Entity Switch "Get these in writing" Checklist */}
          <Card
            className={`p-4 space-y-3 ${
              bundle.legalEntityChange ? 'border-amber-500/40 bg-amber-500/5' : ''
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <span>Legal-Entity Switch · &ldquo;Get These In Writing&rdquo;</span>
                  {bundle.legalEntityChange ? (
                    <Badge tone="warn">Legal Entity Change Active</Badge>
                  ) : (
                    <Badge tone="neutral">Optional (Same Legal Entity)</Badge>
                  )}
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Whenever your move changes the employing Indian legal entity (subsidiary, group transfer, or new employer), lock these 6 terms in signed writing before LWD.
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  void saveExitPlanPatch(
                    { legal_entity_checklist: legalChecklist },
                    'Saved Legal-Entity written confirmations checklist.',
                  )
                }
              >
                <Save className="h-3.5 w-3.5" />
                <span>Save Checklist</span>
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {LEGAL_ENTITY_WRITING_ITEMS.map((item) => {
                const checked = Boolean(legalChecklist[item.key]);
                return (
                  <label
                    key={item.key}
                    className="flex items-start gap-2.5 rounded-md border border-border bg-card p-3 cursor-pointer hover:bg-muted/20"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={checked}
                      onChange={(e) =>
                        setLegalChecklist((prev) => ({ ...prev, [item.key]: e.target.checked }))
                      }
                    />
                    <div className="space-y-0.5">
                      <div
                        className={`text-xs font-medium ${
                          checked ? 'line-through text-muted-foreground' : 'text-foreground'
                        }`}
                      >
                        {item.label}
                      </div>
                      <div className="text-[11px] text-muted-foreground">{item.why}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </Card>
        </div>
      )}

      {/* ============================================================
          SECTION 2: HANDOVER & OFFBOARDING HYGIENE
         ============================================================ */}
      {subTab === 'handover' && (
        <div className="space-y-5">
          {/* Quick cross-module links */}
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Connected Handover Workspaces
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Link handover responsibilities directly to your Work Journal, Knowledge Base notes, and Operations runbooks.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {Object.entries(LINKED_MODULE_ROUTES).map(([key, route]) => (
                <a
                  key={key}
                  href={route.href}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
                >
                  <span>{route.label}</span>
                  <ExternalLink className="h-3 w-3 text-muted-foreground" />
                </a>
              ))}
            </div>
          </Card>

          {/* Add handover item */}
          <Card className="p-4">
            <form onSubmit={(e) => void handleAddHandover(e)} className="space-y-3">
              <div className="text-sm font-semibold text-foreground">
                Add Handover Responsibility / Project / Account / Asset
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <Label htmlFor="ho-cat">Category</Label>
                  <Select
                    id="ho-cat"
                    value={hoCategory}
                    onChange={(e) => setHoCategory(e.target.value as HandoverCategory)}
                  >
                    {(Object.keys(HANDOVER_CATEGORY_LABELS) as HandoverCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {HANDOVER_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="ho-title">Item Title</Label>
                  <Input
                    id="ho-title"
                    value={hoTitle}
                    onChange={(e) => setHoTitle(e.target.value)}
                    placeholder="e.g., Production billing pipeline & on-call runbook"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="ho-receiver">Receiver / Owner</Label>
                  <Input
                    id="ho-receiver"
                    value={hoReceiver}
                    onChange={(e) => setHoReceiver(e.target.value)}
                    placeholder="e.g., Priya S. (Tech Lead)"
                  />
                </div>
                <div>
                  <Label htmlFor="ho-due">Due Date</Label>
                  <Input
                    id="ho-due"
                    type="date"
                    value={hoDueDate}
                    onChange={(e) => setHoDueDate(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="ho-mod">Linked Module</Label>
                  <Select
                    id="ho-mod"
                    value={hoLinkedModule}
                    onChange={(e) => setHoLinkedModule(e.target.value)}
                  >
                    <option value="">None</option>
                    <option value="work-journal">Work Journal</option>
                    <option value="knowledge-base">Knowledge Base</option>
                    <option value="operations">Operations Runbooks</option>
                    <option value="vault">Vault</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="ho-evidence">Evidence / Sign-off Ref</Label>
                  <Input
                    id="ho-evidence"
                    value={hoEvidence}
                    onChange={(e) => setHoEvidence(e.target.value)}
                    placeholder="e.g., Email ack / Jira ticket / IT receipt"
                  />
                </div>
                <div className="flex items-end">
                  <Button type="submit" size="sm" className="w-full" disabled={addingHo}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>{addingHo ? 'Adding...' : 'Add Handover Item'}</span>
                  </Button>
                </div>
              </div>
            </form>
          </Card>

          {/* Handover List */}
          <Card className="overflow-hidden">
            <div className="border-b border-border px-4 py-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">
                Handover Ledger ({handoverItems.length})
              </h3>
              <span className="text-xs text-muted-foreground tabular-nums">
                {handoverItems.filter((h) => h.status === 'verified').length}/{handoverItems.length} verified
              </span>
            </div>
            {handoverItems.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                No handover items recorded yet. Add responsibilities, projects, shared accounts, credentials, and assets above.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {handoverItems.map((item) => (
                  <div
                    key={item.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-mono text-muted-foreground">
                          {HANDOVER_CATEGORY_LABELS[item.category]}
                        </span>
                        <span className="text-sm font-medium text-foreground">{item.title}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {item.receiver_name && <span>Receiver: {item.receiver_name}</span>}
                        {item.due_date && (
                          <span className="font-mono tabular-nums">· Due {item.due_date}</span>
                        )}
                        {item.evidence_ref && <span>· Evidence: {item.evidence_ref}</span>}
                        {item.linked_module && LINKED_MODULE_ROUTES[item.linked_module] && (
                          <a
                            href={LINKED_MODULE_ROUTES[item.linked_module].href}
                            className="inline-flex items-center gap-1 text-primary hover:underline"
                          >
                            <span>{LINKED_MODULE_ROUTES[item.linked_module].label}</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Select
                        value={item.status}
                        onChange={(e) =>
                          void handlePatchHandover(item, {
                            status: e.target.value as HandoverStatus,
                          })
                        }
                        className="h-8 text-xs w-36"
                        aria-label={`Status for ${item.title}`}
                      >
                        {(Object.keys(HANDOVER_STATUS_LABELS) as HandoverStatus[]).map((st) => (
                          <option key={st} value={st}>
                            {HANDOVER_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </Select>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => void handleArchiveEntity('handover', item.id)}
                        title="Archive handover item"
                        aria-label={`Archive ${item.title}`}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Offboarding Hygiene Checklist */}
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                  <ShieldAlert className="h-4 w-4 text-primary" />
                  <span>Offboarding Security &amp; Device Hygiene Checklist</span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Complete before handing back company laptop, badge, and tokens.
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  void saveExitPlanPatch(
                    { offboarding_hygiene: hygieneChecklist },
                    'Saved offboarding hygiene checklist.',
                  )
                }
              >
                <Save className="h-3.5 w-3.5" />
                <span>Save Hygiene</span>
              </Button>
            </div>

            <div className="space-y-2">
              {OFFBOARDING_HYGIENE_ITEMS.map((item) => {
                const checked = Boolean(hygieneChecklist[item.key]);
                return (
                  <label
                    key={item.key}
                    className="flex items-start gap-2.5 rounded-md border border-border p-3 text-xs cursor-pointer hover:bg-muted/20"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={checked}
                      onChange={(e) =>
                        setHygieneChecklist((prev) => ({ ...prev, [item.key]: e.target.checked }))
                      }
                    />
                    <span className={checked ? 'line-through text-muted-foreground' : 'text-foreground'}>
                      {item.label}
                    </span>
                  </label>
                );
              })}
            </div>
          </Card>
        </div>
      )}

      {/* ============================================================
          SECTION 3: F&F TRACKER, TWO STATUTORY CLOCKS & ESCALATION
         ============================================================ */}
      {subTab === 'fnf_clocks' && (
        <div className="space-y-5">
          {/* TWO STATUTORY CLOCKS */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Clock A */}
            <Card className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                    <Clock className="h-4 w-4 text-primary" />
                    <span>{clocks.clockA.title}</span>
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {clocks.clockA.citation} · Verified{' '}
                    <span className="font-mono">{clocks.clockA.lastVerified}</span> ·{' '}
                    <StatusText tone="warn">Verify</StatusText>
                  </p>
                </div>
                <StatusText tone={clockStatusTone(clocks.clockA.status)}>
                  {clockStatusLabel(clocks.clockA)}
                </StatusText>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-md border border-border bg-muted/30 p-3 text-xs">
                <div>
                  <div className="text-muted-foreground">Statutory Reference Due</div>
                  <div className="text-base font-bold text-foreground font-mono tabular-nums mt-0.5">
                    {clocks.clockA.dueDate ?? 'Set LWD'}
                  </div>
                  <div className="text-[11px] text-muted-foreground font-mono">
                    Start: {clocks.clockA.startDate ?? '—'}
                  </div>
                </div>
                <div className="border-l border-border pl-3">
                  <div className="text-muted-foreground">
                    Company Policy ({clocks.clockA.companyPolicyDays}d)
                  </div>
                  <div className="text-base font-bold text-foreground font-mono tabular-nums mt-0.5">
                    {clocks.clockA.companyPolicyDueDate ?? '—'}
                  </div>
                  <div className="text-[11px] text-muted-foreground tabular-nums">
                    {clocks.clockA.companyPolicyDaysLeft === null ||
                    clocks.clockA.companyPolicyDaysLeft === undefined
                      ? 'Not computed'
                      : clocks.clockA.companyPolicyDaysLeft < 0
                        ? `Overdue by ${Math.abs(clocks.clockA.companyPolicyDaysLeft)}d`
                        : `${clocks.clockA.companyPolicyDaysLeft}d remaining`}
                  </div>
                </div>
              </div>

              <p className="text-xs text-muted-foreground leading-relaxed">{clocks.clockA.note}</p>

              {/* Clock A Configuration Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <div>
                  <Label htmlFor="clk-a-mode">Clock A Start Basis</Label>
                  <Select
                    id="clk-a-mode"
                    value={clockAMode}
                    onChange={(e) => setClockAMode(e.target.value as ClockAStartMode)}
                    className="h-8 text-xs"
                  >
                    <option value="last_working_day">Last Working Day</option>
                    <option value="relieving_date">Relieving Date</option>
                    <option value="custom">Custom Date</option>
                  </Select>
                </div>
                {clockAMode === 'custom' ? (
                  <div>
                    <Label htmlFor="clk-a-custom">Custom Start</Label>
                    <Input
                      id="clk-a-custom"
                      type="date"
                      value={clockACustomStart}
                      onChange={(e) => setClockACustomStart(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                ) : (
                  <div>
                    <Label htmlFor="clk-a-pol">Company Policy (days)</Label>
                    <Input
                      id="clk-a-pol"
                      type="number"
                      min="0"
                      max="365"
                      value={companyPolicyDays}
                      onChange={(e) => setCompanyPolicyDays(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                )}
                <div className="flex items-end">
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full h-8"
                    onClick={() =>
                      void saveExitPlanPatch(
                        {
                          clock_a_start_mode: clockAMode,
                          clock_a_custom_start: clockACustomStart || null,
                          company_fnf_policy_days: Number(companyPolicyDays) || 45,
                        },
                        'Updated Clock A settings.',
                      )
                    }
                  >
                    Update Clock A
                  </Button>
                </div>
              </div>
            </Card>

            {/* Clock B */}
            <Card className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                    <Clock className="h-4 w-4 text-primary" />
                    <span>{clocks.clockB.title}</span>
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {clocks.clockB.citation} · Verified{' '}
                    <span className="font-mono">{clocks.clockB.lastVerified}</span> ·{' '}
                    <StatusText tone="warn">Verify</StatusText>
                  </p>
                </div>
                <StatusText tone={clockStatusTone(clocks.clockB.status)}>
                  {clockStatusLabel(clocks.clockB)}
                </StatusText>
              </div>

              <div className="rounded-md border border-border bg-muted/30 p-3 flex items-center justify-between text-xs">
                <div>
                  <div className="text-muted-foreground">Statutory 30-Day Due Date</div>
                  <div className="text-base font-bold text-foreground font-mono tabular-nums mt-0.5">
                    {clocks.clockB.dueDate ?? 'Set Relieving / LWD'}
                  </div>
                </div>
                <div className="text-right font-mono text-[11px] text-muted-foreground">
                  <div>Payable from</div>
                  <div className="text-foreground font-medium">{clocks.clockB.startDate ?? '—'}</div>
                </div>
              </div>

              <p className="text-xs text-muted-foreground leading-relaxed">{clocks.clockB.note}</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <div>
                  <Label htmlFor="clk-b-date">Gratuity Payable Date Override (optional)</Label>
                  <Input
                    id="clk-b-date"
                    type="date"
                    value={gratuityPayableDate}
                    onChange={(e) => setGratuityPayableDate(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="flex items-end">
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full h-8"
                    onClick={() =>
                      void saveExitPlanPatch(
                        { gratuity_payable_date: gratuityPayableDate || null },
                        'Updated Clock B gratuity payable date.',
                      )
                    }
                  >
                    Update Clock B
                  </Button>
                </div>
              </div>
            </Card>
          </div>

          {/* F&F COMPONENTS LEDGER */}
          <Card className="overflow-hidden">
            <div className="border-b border-border px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Full &amp; Final (F&amp;F) Component Tracker
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Track every credit &amp; recovery line, encrypted Vault/attachment evidence ref, receipt date, and discrepancies.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {fnfItems.length === 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={seedingFnf}
                    onClick={() => void handleSeedDefaultFnf()}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{seedingFnf ? 'Seeding...' : 'Seed 10 Standard Components'}</span>
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => setSubTab('calculators')}>
                  Open Calculators
                </Button>
              </div>
            </div>

            {fnfItems.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                      <th className="px-4 py-2.5 font-medium">Component</th>
                      <th className="px-3 py-2.5 font-medium text-right">Expected (₹)</th>
                      <th className="px-3 py-2.5 font-medium text-right">Actual (₹)</th>
                      <th className="px-3 py-2.5 font-medium">Received Date</th>
                      <th className="px-3 py-2.5 font-medium">Status</th>
                      <th className="px-3 py-2.5 font-medium">Evidence Ref</th>
                      <th className="px-3 py-2.5 font-medium text-center">Flag</th>
                      <th className="px-3 py-2.5 font-medium" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {fnfItems.map((item) => (
                      <tr
                        key={item.id}
                        className={item.discrepancy_flag ? 'bg-amber-500/5' : ''}
                      >
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-foreground">{item.label}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {item.direction === 'deduction' ? 'Deduction' : 'Credit'} ·{' '}
                            {item.calc_source}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <Input
                            type="number"
                            min="0"
                            defaultValue={item.expected_amount}
                            onBlur={(e) => {
                              const nextVal = Number(e.target.value) || 0;
                              if (nextVal !== item.expected_amount) {
                                void handlePatchFnf(item, { expected_amount: nextVal });
                              }
                            }}
                            className="h-8 w-28 text-right font-mono tabular-nums text-xs ml-auto"
                            aria-label={`Expected amount for ${item.label}`}
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <Input
                            type="number"
                            min="0"
                            defaultValue={item.actual_amount}
                            onBlur={(e) => {
                              const nextVal = Number(e.target.value) || 0;
                              if (nextVal !== item.actual_amount) {
                                void handlePatchFnf(item, { actual_amount: nextVal });
                              }
                            }}
                            className="h-8 w-28 text-right font-mono tabular-nums text-xs ml-auto"
                            aria-label={`Actual received for ${item.label}`}
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <Input
                            type="date"
                            defaultValue={item.received_date ?? ''}
                            onBlur={(e) => {
                              const val = e.target.value || null;
                              if (val !== item.received_date) {
                                void handlePatchFnf(item, { received_date: val });
                              }
                            }}
                            className="h-8 w-36 text-xs"
                            aria-label={`Received date for ${item.label}`}
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <Select
                            value={item.status}
                            onChange={(e) =>
                              void handlePatchFnf(item, { status: e.target.value as FnfStatus })
                            }
                            className="h-8 text-xs w-36"
                            aria-label={`Status for ${item.label}`}
                          >
                            {(Object.keys(FNF_STATUS_LABELS) as FnfStatus[]).map((st) => (
                              <option key={st} value={st}>
                                {FNF_STATUS_LABELS[st]}
                              </option>
                            ))}
                          </Select>
                        </td>
                        <td className="px-3 py-2.5">
                          <Input
                            defaultValue={item.evidence_attachment_id}
                            onBlur={(e) => {
                              const val = e.target.value.trim();
                              if (val !== item.evidence_attachment_id) {
                                void handlePatchFnf(item, { evidence_attachment_id: val });
                              }
                            }}
                            placeholder="vault: / enc-att-id"
                            className="h-8 w-36 text-xs"
                            aria-label={`Encrypted evidence reference for ${item.label}`}
                          />
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              void handlePatchFnf(item, {
                                discrepancy_flag: !item.discrepancy_flag,
                              })
                            }
                            className={`inline-flex items-center justify-center h-7 w-7 rounded cursor-pointer ${
                              item.discrepancy_flag
                                ? 'text-amber-600 dark:text-amber-400 bg-amber-500/15'
                                : 'text-muted-foreground hover:bg-muted'
                            }`}
                            title={
                              item.discrepancy_flag
                                ? 'Flagged discrepancy (click to clear)'
                                : 'Flag discrepancy'
                            }
                          >
                            <FileWarning className="h-3.5 w-3.5" />
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => void handleArchiveEntity('fnf', item.id)}
                            aria-label={`Archive ${item.label}`}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Quick Add Custom F&F Component */}
            <form
              onSubmit={(e) => void handleAddFnf(e)}
              className="border-t border-border bg-muted/20 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end"
            >
              <div>
                <Label htmlFor="fnf-type">Component</Label>
                <Select
                  id="fnf-type"
                  value={fnfType}
                  onChange={(e) => {
                    const nextType = e.target.value as FnfComponentType;
                    setFnfType(nextType);
                    const def = FNF_COMPONENT_DEFAULTS.find((c) => c.component_type === nextType);
                    if (def) {
                      setFnfLabel(def.label);
                      setFnfDirection(def.direction);
                    }
                  }}
                >
                  {FNF_COMPONENT_DEFAULTS.map((c) => (
                    <option key={c.component_type} value={c.component_type}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="lg:col-span-2">
                <Label htmlFor="fnf-label">Label</Label>
                <Input
                  id="fnf-label"
                  value={fnfLabel}
                  onChange={(e) => setFnfLabel(e.target.value)}
                  required
                />
              </div>
              <div>
                <Label htmlFor="fnf-dir">Type</Label>
                <Select
                  id="fnf-dir"
                  value={fnfDirection}
                  onChange={(e) => setFnfDirection(e.target.value as FnfDirection)}
                >
                  <option value="credit">Credit (+)</option>
                  <option value="deduction">Deduction (-)</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="fnf-exp">Expected (₹)</Label>
                <Input
                  id="fnf-exp"
                  type="number"
                  min="0"
                  value={fnfExpected}
                  onChange={(e) => setFnfExpected(e.target.value)}
                />
              </div>
              <Button type="submit" size="sm" disabled={addingFnf}>
                <Plus className="h-3.5 w-3.5" />
                <span>{addingFnf ? 'Adding...' : 'Add Line'}</span>
              </Button>
            </form>
          </Card>

          {/* ESCALATION HELPER (DRAFTS ONLY) */}
          <Card className="p-4 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                  <Mail className="h-4 w-4 text-primary" />
                  <span>Escalation Helper (Drafts Only)</span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Templates are never sent automatically. Copy, review, or optionally polish with AI (obeying Admin AI redaction).
                </p>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <Info className="h-3.5 w-3.5" />
                <span>Guidance only — not legal advice</span>
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {escalationDrafts.map((draft) => (
                <button
                  key={draft.key}
                  type="button"
                  onClick={() => setActiveDraftKey(draft.key)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                    activeDraft?.key === draft.key
                      ? 'border-primary bg-primary/10 text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {draft.title}
                </button>
              ))}
            </div>

            {activeDraft && (
              <div className="space-y-3 rounded-md border border-border bg-muted/20 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-foreground">{activeDraft.title}</div>
                    <div className="text-[11px] text-muted-foreground">
                      Audience: {activeDraft.audience} · Subject: {activeDraft.subject}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {!activeDraft.isNoteOnly && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={polishingKey === activeDraft.key}
                        onClick={() =>
                          void handlePolishWithAi(
                            activeDraft.key,
                            activeDraft.subject,
                            polishedDrafts[activeDraft.key] ?? activeDraft.body,
                          )
                        }
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>
                          {polishingKey === activeDraft.key
                            ? 'Polishing...'
                            : 'Polish with AI (Redacted)'}
                        </span>
                      </Button>
                    )}
                    <Button
                      size="sm"
                      onClick={() =>
                        void handleCopyText(
                          `Subject: ${activeDraft.subject}\n\n${
                            polishedDrafts[activeDraft.key] ?? activeDraft.body
                          }`,
                          activeDraft.title,
                        )
                      }
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Draft</span>
                    </Button>
                  </div>
                </div>

                <Textarea
                  rows={10}
                  value={polishedDrafts[activeDraft.key] ?? activeDraft.body}
                  onChange={(e) =>
                    setPolishedDrafts((prev) => ({
                      ...prev,
                      [activeDraft.key]: e.target.value,
                    }))
                  }
                  className="font-mono text-xs leading-relaxed"
                  aria-label={`${activeDraft.title} draft text`}
                />
                {activeDraft.isNoteOnly && (
                  <div className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Informational note only — verify jurisdiction and consult an Indian labour-law specialist before formal statutory filings.
                    </span>
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ============================================================
          SECTION 4: CALCULATORS & STATEMENT RECONCILIATION
         ============================================================ */}
      {subTab === 'calculators' && (
        <ExitCalculatorsPanel
          planId={plan.id}
          leaveBalanceDefault={bundle.exitPlan.leave_balance_days}
          referenceData={referenceData}
          fnfItems={fnfItems}
          reconciliation={reconciliation}
          onApplied={loadExitBundle}
        />
      )}

      {/* ============================================================
          SECTIONS 5, 6, 7: TAX & DOCS, PF & UAN, INSURANCE & GAP
         ============================================================ */}
      {(subTab === 'tax_docs' || subTab === 'pf_uan' || subTab === 'insurance') && (
        <ExitDocsPfInsurancePanel
          mode={subTab}
          exitPlan={bundle.exitPlan}
          referenceData={referenceData}
          onSaveSection={(patch, msg) => saveExitPlanPatch(patch, msg)}
        />
      )}
    </div>
  );
};
