import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Car,
  Check,
  CheckCircle2,
  Copy,
  FileLock2,
  Mail,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Utensils,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Select, Textarea } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import {
  buildRelocationEmailDraft,
  type AutomationActionPreview,
  type RelocationAutomationKey,
  type RelocationAutomationToggles,
  type RelocationEmailDraftKind,
  type VaultChecklistResult,
} from '../../../lib/relocation-integrations-engine';
import type { BudgetCashFlowSummary } from '../../../lib/relocation-budget-engine';
import type { LinkableRecordsMap } from './types';

export interface RelocationIntegrationsSnapshot {
  plan: {
    id: string;
    title: string;
    origin_city: string;
    origin_state: string;
    dest_city: string;
    dest_state: string;
    last_working_day: string | null;
    move_out_date: string | null;
    move_in_date: string | null;
    joining_date: string | null;
  };
  toggles: RelocationAutomationToggles;
  vaultChecklist: VaultChecklistResult;
  pantryUseUpItems: Array<{
    id: string;
    name: string;
    quantity: number;
    unit: string;
    expiryDate: string | null;
    category: string;
  }>;
  vehiclePlan: {
    interStateMove: boolean;
    rtoRuleNote: string;
    rtoSource: string;
    rtoLastVerified: string;
    rtoVerifyFlag: boolean;
    vehicleCount: number;
  };
  moduleCounts: Record<string, number>;
  actions: AutomationActionPreview[];
  budgetCashFlow: BudgetCashFlowSummary;
  linkableRecords: LinkableRecordsMap;
}

interface RelocationIntegrationsTabProps {
  planId: string;
  snapshot: RelocationIntegrationsSnapshot | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onParentRefresh: () => Promise<void>;
}

const AUTOMATION_GROUP_META: Array<{
  key: RelocationAutomationKey;
  title: string;
  description: string;
  routes: Array<{ label: string; to: string }>;
}> = [
  {
    key: 'vault_doc_audit',
    title: 'Vault Document Checklist & Address Proof',
    description: 'Checks Vault expiry dates and flags missing valid address proof before KYC updates.',
    routes: [{ label: 'Vault', to: '/personal/vault-health/vault' }],
  },
  {
    key: 'assets_transit_sync',
    title: 'Assets & Items (Transit, Delivery, Disposal, AMC)',
    description: 'Marks moving items in transit, updates delivered room locations, marks sold/donated, creates warranty/AMC tasks, and re-anchors maintenance.',
    routes: [{ label: 'Assets & Items', to: '/personal/home-things/assets-items' }],
  },
  {
    key: 'wardrobe_kitchen_shopping',
    title: 'Wardrobe, Kitchen & Shopping',
    description: 'Generates pantry use-up summary and sends new-home essentials to Shopping without duplicating items.',
    routes: [
      { label: 'Kitchen & Pantry', to: '/personal/kitchen-food/kitchen' },
      { label: 'Wardrobe', to: '/personal/home-things/wardrobe' },
    ],
  },
  {
    key: 'bills_tax_sync',
    title: 'Bills, Dues Calendar & Tax (HRA)',
    description: 'Schedules monthly rent on the Dues Calendar and adds HRA rent-receipt / landlord declaration proof tasks.',
    routes: [
      { label: 'Bills & Dues', to: '/personal/money/bills' },
      { label: 'Tax & TDS', to: '/personal/money/tax-tds' },
    ],
  },
  {
    key: 'money_networth_splits',
    title: 'Money, Net Worth & Expense Splitter',
    description: 'Links Net Worth liquid assets to cash-flow warnings and sends shared moving costs to Expense Splitter.',
    routes: [
      { label: 'Net Worth', to: '/personal/money/net-worth' },
      { label: 'Income & Payslips', to: '/personal/money/income-payslips' },
      { label: 'Expense Splitter', to: '/personal/money/expense-splitter' },
      { label: 'Loans', to: '/personal/money/loans' },
    ],
  },
  {
    key: 'vehicles_state_rto',
    title: 'Vehicles (Inter-State RTO, NOC, FASTag, PUC)',
    description: 'Creates inter-state RTO re-registration & Form 28 NOC tasks from reference data plus motor insurance/FASTag/PUC updates.',
    routes: [{ label: 'Vehicles', to: '/personal/home-things/vehicles' }],
  },
  {
    key: 'health_travel_contacts',
    title: 'Health, Travel, People & Contacts',
    description: 'Creates move-day Trip, saves mover & landlord contacts to Vault Contacts, and adds farewell/notify list.',
    routes: [
      { label: 'Travel', to: '/personal/plan-learn/travel' },
      { label: 'Health', to: '/personal/vault-health/health' },
      { label: 'People & Occasions', to: '/personal/plan-learn/people-occasions' },
    ],
  },
  {
    key: 'professional_handover_ai',
    title: 'Professional Links & Redacted Email Drafts',
    description: 'Quick links to Work Journal, Knowledge Base, Operations, Homelab/IPAM, Certifications, Learn, plus PII-redacted email drafts.',
    routes: [
      { label: 'Work Journal', to: '/professional/career/work-journal' },
      { label: 'Knowledge Base', to: '/professional/career/knowledge-base' },
      { label: 'Operations', to: '/professional/cloud-platform/operations' },
      { label: 'Homelab & IPAM', to: '/professional/homelab/homelab-ipam' },
      { label: 'Certifications', to: '/professional/career/certifications' },
      { label: 'Learn', to: '/personal/plan-learn/learn' },
    ],
  },
];

export const RelocationIntegrationsTab: React.FC<RelocationIntegrationsTabProps> = ({
  planId,
  snapshot,
  loading,
  onRefresh,
  onParentRefresh,
}) => {
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [applying, setApplying] = useState(false);
  const [savingToggle, setSavingToggle] = useState<string | null>(null);

  // Email draft panel (PII redaction ON by default)
  const [draftKind, setDraftKind] = useState<RelocationEmailDraftKind>('resignation');
  const [redactPii, setRedactPii] = useState(true);
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [aiPolishing, setAiPolishing] = useState(false);
  const [copiedDraft, setCopiedDraft] = useState(false);

  const generateLocalDraft = (kind: RelocationEmailDraftKind) => {
    const d = buildRelocationEmailDraft({
      kind,
      originCity: snapshot?.plan.origin_city || '',
      destCity: snapshot?.plan.dest_city || '',
      lastWorkingDay: snapshot?.plan.last_working_day,
      moveOutDate: snapshot?.plan.move_out_date,
      moveInDate: snapshot?.plan.move_in_date,
      joiningDate: snapshot?.plan.joining_date,
    });
    setDraftSubject(d.subject);
    setDraftBody(d.body);
  };

  useEffect(() => {
    if (!snapshot) return;
    generateLocalDraft(draftKind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKind, snapshot?.plan.id]);

  const actions = useMemo(() => snapshot?.actions ?? [], [snapshot?.actions]);
  const toggles = snapshot?.toggles;

  const visibleActions = useMemo(() => {
    return actions.filter((a) => (groupFilter === 'all' ? true : a.group === groupFilter));
  }, [actions, groupFilter]);

  const eligibleVisibleActions = useMemo(
    () =>
      visibleActions.filter(
        (a) => !a.alreadyExists && a.operation !== 'skip_existing' && Boolean(toggles?.[a.group]),
      ),
    [visibleActions, toggles],
  );

  const handleToggleGroup = async (key: RelocationAutomationKey, nextValue: boolean) => {
    setSavingToggle(key);
    try {
      const res = await apiFetch('/api/relocation/integrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_toggles',
          planId,
          toggles: { [key]: nextValue },
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not update automation toggle.');
        return;
      }
      toast.success(`${nextValue ? 'Enabled' : 'Paused'} automation group.`);
      await onRefresh();
    } catch {
      toast.error('Network error updating toggle.');
    } finally {
      setSavingToggle(null);
    }
  };

  const handleApplySelected = async () => {
    if (selectedKeys.length === 0) {
      toast.error('Select at least one previewed action to apply.');
      return;
    }
    setApplying(true);
    try {
      const res = await apiFetch('/api/relocation/integrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'apply_actions',
          planId,
          actionKeys: selectedKeys,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not apply selected automations.');
        return;
      }
      const appliedCount = Array.isArray(data.applied) ? data.applied.length : 0;
      const skippedCount = Array.isArray(data.skipped) ? data.skipped.length : 0;
      toast.success(
        `Applied ${appliedCount} action(s)${skippedCount > 0 ? ` · skipped ${skippedCount} existing/disabled` : ''}.`,
      );
      setSelectedKeys([]);
      await Promise.all([onRefresh(), onParentRefresh()]);
    } catch {
      toast.error('Network error applying automations.');
    } finally {
      setApplying(false);
    }
  };

  const handlePolishWithAi = async () => {
    if (!draftBody.trim()) return;
    setAiPolishing(true);
    try {
      const res = await apiFetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskMode: 'email-draft',
          redactSensitive: redactPii,
          prompt: [
            'Polish this formal Indian workplace/relocation email for clarity and politeness. Keep all bracketed placeholders intact and never invent personal IDs.',
            `Subject: ${draftSubject}`,
            draftBody,
          ].join('\n\n'),
        }),
      });
      if (!res.ok) {
        toast.info('AI Assistant is offline or unconfigured — keeping local template draft.');
        return;
      }
      const json = (await res.json()) as { text?: string; output?: string };
      const out = String(json.text || json.output || '').trim();
      if (out) {
        setDraftBody(out);
        toast.success(redactPii ? 'Polished draft with PII redaction ON.' : 'Polished draft.');
      }
    } catch {
      toast.info('AI Assistant unavailable — local template ready to copy.');
    } finally {
      setAiPolishing(false);
    }
  };

  const handleCopyDraft = async () => {
    try {
      await navigator.clipboard.writeText(`Subject: ${draftSubject}\n\n${draftBody}`);
      setCopiedDraft(true);
      toast.success('Copied email draft to clipboard.');
      setTimeout(() => setCopiedDraft(false), 2000);
    } catch {
      toast.error('Could not copy draft.');
    }
  };

  if (loading && !snapshot) {
    return (
      <div className="space-y-3 animate-pulse">
        <div className="h-24 rounded-lg bg-muted" />
        <div className="h-64 rounded-lg bg-muted" />
      </div>
    );
  }

  if (!snapshot) {
    return (
      <Card className="p-6 text-center space-y-2">
        <p className="text-sm font-medium text-foreground">Automations preview unavailable</p>
        <p className="text-xs text-muted-foreground">
          Ensure Level 2 is unlocked to load cross-module sync previews.
        </p>
        <Button size="sm" variant="outline" onClick={() => void onRefresh()}>
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Retry</span>
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {/* Safety notice */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3 text-xs">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <p className="text-muted-foreground">
            <strong className="text-foreground">Preview-first &amp; non-destructive:</strong> Every cross-module automation can be toggled ON/OFF, previews exact creates/updates below, and <strong>never overwrites existing records</strong>.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void onRefresh()}>
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh Preview</span>
        </Button>
      </div>

      {/* Vault Document Checklist & Address Proof Warning */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <FileLock2 className="h-4 w-4 text-primary" />
            <span>Vault Document Checklist &amp; Expiry Audit</span>
          </div>
          <Link to="/personal/vault-health/vault" className="text-xs font-medium text-primary hover:underline">
            Open Vault ({snapshot.vaultChecklist.totalDocs} docs) →
          </Link>
        </div>

        {snapshot.vaultChecklist.addressProofWarning && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs"
          >
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <p className="text-foreground">{snapshot.vaultChecklist.addressProofWarning}</p>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
          {snapshot.vaultChecklist.requiredChecklist.map((item) => (
            <div
              key={item.key}
              className="rounded-md border border-border/80 px-3 py-2 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="font-medium text-foreground truncate">{item.label}</div>
                <div className="text-[11px] text-muted-foreground truncate">
                  {item.matchedDocTitle ?? 'Not found in Vault'}
                </div>
              </div>
              <span
                className={`shrink-0 text-[11px] font-medium ${
                  item.status === 'valid'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : item.status === 'expiring_soon'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-red-600 dark:text-red-400'
                }`}
              >
                {item.status === 'valid'
                  ? 'Valid'
                  : item.status === 'expiring_soon'
                    ? 'Expiring'
                    : item.status === 'expired'
                      ? 'Expired'
                      : 'Missing'}
              </span>
            </div>
          ))}
        </div>
      </Card>

      {/* Automation Toggles Grid (8 groups) */}
      <Card className="p-4 space-y-3">
        <div className="border-b border-border pb-2.5">
          <h3 className="text-sm font-semibold text-foreground">Automation Controls (Toggleable per Plan)</h3>
          <p className="text-xs text-muted-foreground">
            Turn off any group to skip its actions during sync. Links open the target module directly.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {AUTOMATION_GROUP_META.map((grp) => {
            const enabled = Boolean(snapshot.toggles[grp.key]);
            return (
              <div
                key={grp.key}
                className="rounded-lg border border-border p-3 flex flex-col justify-between gap-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-foreground">{grp.title}</div>
                    <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                      {grp.description}
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium shrink-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={savingToggle === grp.key}
                      onChange={(e) => void handleToggleGroup(grp.key, e.target.checked)}
                      aria-label={`Toggle ${grp.title}`}
                    />
                    <span className={enabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'}>
                      {enabled ? 'ON' : 'OFF'}
                    </span>
                  </label>
                </div>
                <div className="flex flex-wrap gap-2 pt-1 border-t border-border/60">
                  {grp.routes.map((r) => (
                    <Link
                      key={r.to}
                      to={r.to}
                      className="text-[11px] font-medium text-primary hover:underline"
                    >
                      {r.label} →
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Preview-Before-Apply Action Queue */}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Cross-Module Sync Preview ({eligibleVisibleActions.length} ready · {visibleActions.length} total)
            </h3>
            <p className="text-xs text-muted-foreground">
              Review every record before creating or updating. Existing records are marked &ldquo;Skipped&rdquo; and never overwritten.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="h-8 text-xs w-48"
              aria-label="Filter automation previews by group"
            >
              <option value="all">All Automation Groups</option>
              {AUTOMATION_GROUP_META.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.title}
                </option>
              ))}
            </Select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setSelectedKeys(eligibleVisibleActions.map((a) => a.actionKey))}
              disabled={eligibleVisibleActions.length === 0}
            >
              Select All Ready ({eligibleVisibleActions.length})
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleApplySelected()}
              disabled={applying || selectedKeys.length === 0}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{applying ? 'Applying...' : `Apply Selected (${selectedKeys.length})`}</span>
            </Button>
          </div>
        </div>

        {visibleActions.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            No cross-module actions detected for the selected filter yet.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {visibleActions.map((act) => {
              const groupEnabled = Boolean(snapshot.toggles[act.group]);
              const disabled = act.alreadyExists || act.operation === 'skip_existing' || !groupEnabled;
              const checked = selectedKeys.includes(act.actionKey);
              return (
                <label
                  key={act.actionKey}
                  className={`flex items-start justify-between gap-3 px-4 py-2.5 text-xs ${
                    disabled ? 'opacity-65 bg-muted/15' : 'hover:bg-muted/20 cursor-pointer'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      className="mt-0.5 shrink-0"
                      disabled={disabled}
                      checked={checked}
                      onChange={(e) =>
                        setSelectedKeys((prev) =>
                          e.target.checked
                            ? [...prev, act.actionKey]
                            : prev.filter((k) => k !== act.actionKey),
                        )
                      }
                    />
                    <div className="min-w-0">
                      <div className="font-medium text-foreground">{act.title}</div>
                      <div className="text-muted-foreground mt-0.5">{act.detail}</div>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <span
                      className={`text-[11px] font-medium ${
                        act.alreadyExists
                          ? 'text-muted-foreground'
                          : !groupEnabled
                            ? 'text-amber-600 dark:text-amber-400'
                            : act.operation === 'create'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-blue-700 dark:text-blue-400'
                      }`}
                    >
                      {act.alreadyExists
                        ? 'Already exists — skipped'
                        : !groupEnabled
                          ? 'Group OFF'
                          : act.operation === 'create'
                            ? 'Will create'
                            : 'Will update status'}
                    </span>
                    <div className="text-[10px] font-mono text-muted-foreground">{act.targetModule}</div>
                  </div>
                </label>
              );
            })}
          </div>
        )}
      </Card>

      {/* Vehicles RTO Reference + Pantry Use-Up Plan */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Car className="h-4 w-4 text-primary" />
              <span>Vehicles &amp; Inter-State RTO Reference</span>
            </h3>
            <span className="text-xs text-muted-foreground font-mono">
              {snapshot.vehiclePlan.interStateMove ? 'Inter-state' : 'Intra-state'}
            </span>
          </div>
          <p className="text-xs text-foreground leading-relaxed">{snapshot.vehiclePlan.rtoRuleNote}</p>
          <p className="text-[11px] text-muted-foreground">
            Source: {snapshot.vehiclePlan.rtoSource} · Verified {snapshot.vehiclePlan.rtoLastVerified}
            {snapshot.vehiclePlan.rtoVerifyFlag ? ' · Verify current state RTO fee & Form 28 rules before filing.' : ''}
          </p>
        </Card>

        <Card className="p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Utensils className="h-4 w-4 text-primary" />
              <span>Kitchen Pantry Use-Up Plan</span>
            </h3>
            <span className="text-xs text-muted-foreground tabular-nums">
              {snapshot.pantryUseUpItems.length} item(s) · {snapshot.moduleCounts.lpg ?? 0} LPG log(s)
            </span>
          </div>
          {snapshot.pantryUseUpItems.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No expiring or open pantry stock detected before move-out.
            </p>
          ) : (
            <ul className="divide-y divide-border text-xs max-h-44 overflow-y-auto">
              {snapshot.pantryUseUpItems.map((k) => (
                <li key={k.id} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground truncate">{k.name}</span>
                  <span className="font-mono tabular-nums text-muted-foreground shrink-0">
                    {k.quantity} {k.unit}
                    {k.expiryDate ? ` · exp ${k.expiryDate}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* AI Assistant Email Drafts (PII Redaction ON by default) */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Mail className="h-4 w-4 text-primary" />
            <span>Email Drafts (Resignation, HR Escalation, Landlord Notice, Mover Enquiry)</span>
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={redactPii}
              onChange={(e) => setRedactPii(e.target.checked)}
            />
            <span>PII Redaction ON (recommended)</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Select
            value={draftKind}
            onChange={(e) => setDraftKind(e.target.value as RelocationEmailDraftKind)}
            className="w-64 text-xs"
            aria-label="Email draft template"
          >
            <option value="resignation">Resignation Notice</option>
            <option value="hr_escalation">HR Escalation (F&amp;F / Relieving)</option>
            <option value="landlord_notice">Landlord Move-Out Notice</option>
            <option value="mover_enquiry">Packers &amp; Movers Quote Enquiry</option>
          </Select>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={aiPolishing}
              onClick={() => void handlePolishWithAi()}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{aiPolishing ? 'Polishing...' : 'Polish with AI'}</span>
            </Button>
            <Button type="button" size="sm" onClick={() => void handleCopyDraft()}>
              {copiedDraft ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedDraft ? 'Copied' : 'Copy Draft'}</span>
            </Button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">
            Subject: <span className="text-foreground">{draftSubject}</span>
          </div>
          <Textarea
            rows={8}
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            className="font-mono text-xs leading-relaxed"
            aria-label="Email draft body"
          />
          <p className="text-[11px] text-muted-foreground">
            Guidance template only. Never include raw PAN, Aadhaar, UAN, or full bank account numbers.
          </p>
        </div>
      </Card>
    </div>
  );
};
