import React, { useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  ExternalLink,
  Gift,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wallet,
} from 'lucide-react';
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
} from '../../../components/ui/primitives';
import type {
  RelocationBenefitMode,
  RelocationBenefitStatus,
  RelocationBenefitType,
  RoleChangeDetails,
  SalaryTransitionDetails,
} from '../../../lib/relocation-role-pay-engine';
import { formatINR } from '../../../lib/utils';
import {
  BENEFIT_MODE_LABELS,
  BENEFIT_STATUS_LABELS,
  BENEFIT_TYPE_LABELS,
  ROLE_PAY_CROSS_MODULE_LINKS,
  type RelocationBenefitDto,
} from './rolePayTypes';

interface RolePayBenefitsTransitionPanelProps {
  mode: 'role_change' | 'benefits' | 'salary_transition';
  roleChange: RoleChangeDetails;
  salaryTransition: SalaryTransitionDetails;
  benefits: RelocationBenefitDto[];
  busyAction: string | null;
  onChangeRoleChange: (next: RoleChangeDetails) => void;
  onChangeSalaryTransition: (next: SalaryTransitionDetails) => void;
  onSeedBenefits: () => void;
  onCreateBenefit: (payload: {
    benefit_type: RelocationBenefitType;
    label: string;
    mode: RelocationBenefitMode;
    limit_amount: number;
    unit_note: string;
    eligibility: string;
    claim_deadline: string | null;
    documents_needed: string[];
    taxability_note: string;
  }) => Promise<boolean>;
  onPatchBenefit: (id: string, patch: Partial<RelocationBenefitDto>) => Promise<void>;
  onDeleteBenefit: (id: string) => Promise<void>;
  onSyncBenefitToCost: (benefitId: string, whoPays: 'self' | 'employer' | 'shared', reimbursable: boolean) => Promise<void>;
}

export const RolePayBenefitsTransitionPanel: React.FC<RolePayBenefitsTransitionPanelProps> = ({
  mode,
  roleChange,
  salaryTransition,
  benefits,
  busyAction,
  onChangeRoleChange,
  onChangeSalaryTransition,
  onSeedBenefits,
  onCreateBenefit,
  onPatchBenefit,
  onDeleteBenefit,
  onSyncBenefitToCost,
}) => {
  // New question state (Role Change)
  const [newQAudience, setNewQAudience] = useState<'hr' | 'manager'>('hr');
  const [newQText, setNewQText] = useState('');

  // New benefit form state
  const [showAddBenefit, setShowAddBenefit] = useState(false);
  const [bType, setBType] = useState<RelocationBenefitType>('household_shipment');
  const [bLabel, setBLabel] = useState('');
  const [bMode, setBMode] = useState<RelocationBenefitMode>('actuals');
  const [bLimit, setBLimit] = useState('');
  const [bUnitNote, setBUnitNote] = useState('');
  const [bEligibility, setBEligibility] = useState('');
  const [bDeadline, setBDeadline] = useState('');
  const [bDocs, setBDocs] = useState('');
  const [bTaxNote, setBTaxNote] = useState(
    'Ask payroll — taxability depends on employer policy and submitted proofs',
  );

  // ---------------------------------------------------------------------------
  // SUB-TAB 3: ROLE CHANGE, HR/MANAGER QUESTIONS & LETTER CHECKLIST
  // ---------------------------------------------------------------------------
  if (mode === 'role_change') {
    const receivedLetters = roleChange.letter_checklist.filter((l) => l.received).length;
    const askedQuestions = roleChange.questions.filter((q) => q.asked).length;

    return (
      <div className="space-y-5">
        <Card className="p-4 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Briefcase className="h-4 w-4 text-primary" />
              <span>Role Change &amp; Scope Details</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Capture the exact designation, reporting line, KRAs, probation, notice period, and 90-day learning plan.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <Label className="text-xs">Designation</Label>
              <Input
                value={roleChange.designation}
                onChange={(e) => onChangeRoleChange({ ...roleChange, designation: e.target.value })}
                placeholder="e.g. Principal Cloud Architect"
                className="h-8 text-xs mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Grade / Band</Label>
              <Input
                value={roleChange.grade_band}
                onChange={(e) => onChangeRoleChange({ ...roleChange, grade_band: e.target.value })}
                placeholder="e.g. L6 / Band 8"
                className="h-8 text-xs mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Reporting Manager</Label>
              <Input
                value={roleChange.reporting_manager}
                onChange={(e) => onChangeRoleChange({ ...roleChange, reporting_manager: e.target.value })}
                placeholder="Name & role"
                className="h-8 text-xs mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Team / Business Unit</Label>
              <Input
                value={roleChange.team}
                onChange={(e) => onChangeRoleChange({ ...roleChange, team: e.target.value })}
                placeholder="e.g. Platform Reliability"
                className="h-8 text-xs mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Probation / Confirmation Terms</Label>
              <Input
                value={roleChange.probation_terms}
                onChange={(e) => onChangeRoleChange({ ...roleChange, probation_terms: e.target.value })}
                placeholder="e.g. Waived on internal transfer / 6 months"
                className="h-8 text-xs mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Notice Period at New Role (Days)</Label>
              <Input
                type="number"
                min={0}
                max={365}
                value={roleChange.new_notice_period_days}
                onChange={(e) =>
                  onChangeRoleChange({
                    ...roleChange,
                    new_notice_period_days: Math.max(0, Math.min(365, Number(e.target.value) || 0)),
                  })
                }
                className="h-8 text-xs mt-1 tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Role Scope &amp; Ownership</Label>
              <Textarea
                rows={3}
                value={roleChange.scope}
                onChange={(e) => onChangeRoleChange({ ...roleChange, scope: e.target.value })}
                placeholder="Systems, teams, geography, and key responsibilities..."
                className="text-xs mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">KRAs &amp; 30-60-90 Day Goals</Label>
              <Textarea
                rows={3}
                value={roleChange.kras_goals}
                onChange={(e) => onChangeRoleChange({ ...roleChange, kras_goals: e.target.value })}
                placeholder="Measurable deliverables for confirmation and first review..."
                className="text-xs mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Policies to Acknowledge</Label>
              <Textarea
                rows={2}
                value={roleChange.policies_to_acknowledge}
                onChange={(e) =>
                  onChangeRoleChange({ ...roleChange, policies_to_acknowledge: e.target.value })
                }
                placeholder="Hybrid work policy, IP/NDA, moonlighting, travel & expense..."
                className="text-xs mt-1"
              />
            </div>
            <div>
              <Label className="text-xs">Learning &amp; Onboarding Plan</Label>
              <Textarea
                rows={2}
                value={roleChange.learning_plan}
                onChange={(e) => onChangeRoleChange({ ...roleChange, learning_plan: e.target.value })}
                placeholder="Key domain ramp-up, stakeholder 1:1s, certifications..."
                className="text-xs mt-1"
              />
            </div>
          </div>
        </Card>

        {/* Letter Checklist */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-primary" />
                <span>Written Letter &amp; Annexure Checklist</span>
              </h3>
              <p className="text-xs text-muted-foreground">
                Store encrypted PDFs in Vault and record only Vault reference IDs here.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-muted-foreground">
              {receivedLetters}/{roleChange.letter_checklist.length} received
            </span>
          </div>

          <div className="divide-y divide-border">
            {roleChange.letter_checklist.map((item, idx) => (
              <div key={item.key} className="py-2.5 grid grid-cols-1 lg:grid-cols-12 gap-2 items-center text-xs">
                <label className="lg:col-span-5 flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={item.received}
                    onChange={(e) => {
                      const next = [...roleChange.letter_checklist];
                      next[idx] = { ...item, received: e.target.checked };
                      onChangeRoleChange({ ...roleChange, letter_checklist: next });
                    }}
                    className="mt-0.5 rounded border-border"
                  />
                  <span className={item.received ? 'line-through text-muted-foreground' : 'text-foreground font-medium'}>
                    {item.label}
                  </span>
                </label>
                <label className="lg:col-span-2 flex items-center gap-1.5 text-muted-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={item.verified_dates}
                    onChange={(e) => {
                      const next = [...roleChange.letter_checklist];
                      next[idx] = { ...item, verified_dates: e.target.checked };
                      onChangeRoleChange({ ...roleChange, letter_checklist: next });
                    }}
                    className="rounded border-border"
                  />
                  <span>Dates verified</span>
                </label>
                <div className="lg:col-span-2">
                  <Input
                    value={item.vault_ref}
                    onChange={(e) => {
                      const next = [...roleChange.letter_checklist];
                      next[idx] = { ...item, vault_ref: e.target.value };
                      onChangeRoleChange({ ...roleChange, letter_checklist: next });
                    }}
                    placeholder="Vault doc ref"
                    className="h-7 text-xs"
                  />
                </div>
                <div className="lg:col-span-3">
                  <Input
                    value={item.notes}
                    onChange={(e) => {
                      const next = [...roleChange.letter_checklist];
                      next[idx] = { ...item, notes: e.target.value };
                      onChangeRoleChange({ ...roleChange, letter_checklist: next });
                    }}
                    placeholder="Notes / discrepancies..."
                    className="h-7 text-xs"
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Questions to Ask HR & Manager */}
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Questions to Ask HR &amp; My Manager
              </h3>
              <p className="text-xs text-muted-foreground">
                Track verbal &amp; email answers before signing or giving notice.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-muted-foreground">
              {askedQuestions}/{roleChange.questions.length} asked
            </span>
          </div>

          <div className="divide-y divide-border">
            {roleChange.questions.map((q, idx) => (
              <div key={q.id} className="py-2.5 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <label className="flex items-start gap-2 text-xs cursor-pointer flex-1">
                    <input
                      type="checkbox"
                      checked={q.asked}
                      onChange={(e) => {
                        const next = [...roleChange.questions];
                        next[idx] = { ...q, asked: e.target.checked };
                        onChangeRoleChange({ ...roleChange, questions: next });
                      }}
                      className="mt-0.5 rounded border-border"
                    />
                    <span className={q.asked ? 'line-through text-muted-foreground' : 'text-foreground'}>
                      <strong className="uppercase text-[10px] tracking-wide mr-1.5 text-primary">
                        [{q.audience}]
                      </strong>
                      {q.question}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const next = roleChange.questions.filter((_, i) => i !== idx);
                      onChangeRoleChange({ ...roleChange, questions: next });
                    }}
                    className="text-muted-foreground hover:text-destructive p-1"
                    aria-label="Remove question"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <Input
                  value={q.answer_note}
                  onChange={(e) => {
                    const next = [...roleChange.questions];
                    next[idx] = { ...q, answer_note: e.target.value };
                    onChangeRoleChange({ ...roleChange, questions: next });
                  }}
                  placeholder="Record HR / manager answer & email date..."
                  className="h-7 text-xs ml-6 max-w-2xl"
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2 pt-2 border-t border-border">
            <Select
              value={newQAudience}
              onChange={(e) => setNewQAudience(e.target.value as 'hr' | 'manager')}
              className="h-8 text-xs w-28"
            >
              <option value="hr">HR</option>
              <option value="manager">Manager</option>
            </Select>
            <Input
              value={newQText}
              onChange={(e) => setNewQText(e.target.value)}
              placeholder="Add a question to ask HR or your new manager..."
              className="h-8 text-xs flex-1 min-w-[220px]"
            />
            <Button
              size="sm"
              variant="outline"
              disabled={!newQText.trim()}
              onClick={() => {
                onChangeRoleChange({
                  ...roleChange,
                  questions: [
                    ...roleChange.questions,
                    {
                      id: `q-${Date.now()}`,
                      audience: newQAudience,
                      question: newQText.trim(),
                      asked: false,
                      answer_note: '',
                    },
                  ],
                });
                setNewQText('');
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Question</span>
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // SUB-TAB 4: EMPLOYER RELOCATION BENEFITS TRACKER (Feeds relocation_costs)
  // ---------------------------------------------------------------------------
  if (mode === 'benefits') {
    const totalLimit = benefits.reduce((acc, b) => acc + b.limit_amount, 0);
    const totalClaimed = benefits.reduce((acc, b) => acc + b.claimed_amount, 0);

    return (
      <div className="space-y-4">
        <Card className="p-3.5 bg-amber-500/10 border-amber-500/30">
          <div className="flex items-start gap-2 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <strong>Taxability Guardrail ("Ask payroll"):</strong> Employer relocation benefit taxability is
              intentionally recorded as a <strong>free-text note only</strong> and is <strong>never calculated</strong>.
              Syncing a benefit creates or updates a linked row in <strong>Costs &amp; Claims</strong> preserving{' '}
              <code>who_pays</code> and <code>reimbursable</code>.
            </div>
          </div>
        </Card>

        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <Gift className="h-4 w-4 text-primary" />
                <span>Employer Relocation Benefits Tracker</span>
              </h3>
              <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
                {benefits.length} benefit(s) · Total Policy Limit {formatINR(totalLimit)} · Claimed / Paid{' '}
                {formatINR(totalClaimed)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busyAction === 'seed_benefits'}
                onClick={onSeedBenefits}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{busyAction === 'seed_benefits' ? 'Seeding…' : 'Seed 9 Standard Benefits'}</span>
              </Button>
              <Button size="sm" onClick={() => setShowAddBenefit((v) => !v)}>
                <Plus className="h-3.5 w-3.5" />
                <span>Add Benefit</span>
              </Button>
            </div>
          </div>

          {showAddBenefit && (
            <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <div>
                  <Label className="text-xs">Benefit Type</Label>
                  <Select
                    value={bType}
                    onChange={(e) => setBType(e.target.value as RelocationBenefitType)}
                    className="h-8 text-xs mt-1"
                  >
                    {(Object.keys(BENEFIT_TYPE_LABELS) as RelocationBenefitType[]).map((t) => (
                      <option key={t} value={t}>
                        {BENEFIT_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">Label</Label>
                  <Input
                    value={bLabel}
                    onChange={(e) => setBLabel(e.target.value)}
                    placeholder="e.g. Temporary Hotel Stay (15 days)"
                    className="h-8 text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs">Mode</Label>
                  <Select
                    value={bMode}
                    onChange={(e) => setBMode(e.target.value as RelocationBenefitMode)}
                    className="h-8 text-xs mt-1"
                  >
                    {(Object.keys(BENEFIT_MODE_LABELS) as RelocationBenefitMode[]).map((m) => (
                      <option key={m} value={m}>
                        {BENEFIT_MODE_LABELS[m]}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">Policy Limit (₹)</Label>
                  <Input
                    type="number"
                    min={0}
                    value={bLimit}
                    onChange={(e) => setBLimit(e.target.value)}
                    placeholder="0"
                    className="h-8 text-xs mt-1 tabular-nums"
                  />
                </div>
                <div>
                  <Label className="text-xs">Claim Deadline</Label>
                  <Input
                    type="date"
                    value={bDeadline}
                    onChange={(e) => setBDeadline(e.target.value)}
                    className="h-8 text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs">Unit / Travel Class Note</Label>
                  <Input
                    value={bUnitNote}
                    onChange={(e) => setBUnitNote(e.target.value)}
                    placeholder="e.g. 15 nights / Economy air"
                    className="h-8 text-xs mt-1"
                  />
                </div>
                <div className="md:col-span-2">
                  <Label className="text-xs">Eligibility &amp; Documents Needed (comma-separated)</Label>
                  <Input
                    value={bDocs}
                    onChange={(e) => setBDocs(e.target.value)}
                    placeholder="GST invoice, boarding passes, approval mail"
                    className="h-8 text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs">Eligibility Rule</Label>
                  <Input
                    value={bEligibility}
                    onChange={(e) => setBEligibility(e.target.value)}
                    placeholder="Within 90 days of joining"
                    className="h-8 text-xs mt-1"
                  />
                </div>
                <div className="md:col-span-3">
                  <Label className="text-xs">Taxability Note (Free-text — Ask payroll)</Label>
                  <Input
                    value={bTaxNote}
                    onChange={(e) => setBTaxNote(e.target.value)}
                    className="h-8 text-xs mt-1"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setShowAddBenefit(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={!bLabel.trim() || busyAction === 'create_benefit'}
                  onClick={async () => {
                    const ok = await onCreateBenefit({
                      benefit_type: bType,
                      label: bLabel.trim(),
                      mode: bMode,
                      limit_amount: Math.max(0, Number(bLimit) || 0),
                      unit_note: bUnitNote.trim(),
                      eligibility: bEligibility.trim(),
                      claim_deadline: bDeadline || null,
                      documents_needed: bDocs
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                      taxability_note: bTaxNote.trim() || 'Ask payroll',
                    });
                    if (ok) {
                      setBLabel('');
                      setBLimit('');
                      setBUnitNote('');
                      setBEligibility('');
                      setBDeadline('');
                      setBDocs('');
                      setShowAddBenefit(false);
                    }
                  }}
                >
                  Save Benefit
                </Button>
              </div>
            </div>
          )}

          {benefits.length === 0 ? (
            <EmptyState
              title="No relocation benefits tracked yet"
              description="Seed the 9 standard employer relocation benefits (lump sum, shipment, temp stay, travel, house-hunting, brokerage, deposit advance, school support, tax gross-up) or add custom items."
              action={
                <Button size="sm" onClick={onSeedBenefits}>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Seed 9 Standard Benefits</span>
                </Button>
              }
            />
          ) : (
            <div className="space-y-3">
              {benefits.map((b) => (
                <div
                  key={b.id}
                  className="rounded-lg border border-border bg-background p-3.5 space-y-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground">{b.label}</span>
                        <Badge tone="neutral">{BENEFIT_MODE_LABELS[b.mode]}</Badge>
                        {b.linked_cost_id && (
                          <StatusText tone="ok">Synced to Costs &amp; Claims</StatusText>
                        )}
                      </div>
                      {b.unit_note && <div className="text-muted-foreground mt-0.5">{b.unit_note}</div>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyAction === `sync:${b.id}`}
                        onClick={() =>
                          void onSyncBenefitToCost(
                            b.id,
                            b.mode === 'lump_sum' || b.status === 'paid' ? 'employer' : 'self',
                            true,
                          )
                        }
                        title="Create or update linked row in Relocation Costs & Claims"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>{b.linked_cost_id ? 'Re-sync Cost' : 'Sync to Costs'}</span>
                      </Button>
                      <button
                        type="button"
                        onClick={() => void onDeleteBenefit(b.id)}
                        className="p-1.5 text-muted-foreground hover:text-destructive"
                        aria-label={`Delete ${b.label}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                    <div>
                      <Label className="text-[11px]">Policy Limit (₹)</Label>
                      <Input
                        type="number"
                        min={0}
                        defaultValue={b.limit_amount}
                        onBlur={(e) => {
                          const v = Math.max(0, Number(e.target.value) || 0);
                          if (v !== b.limit_amount) void onPatchBenefit(b.id, { limit_amount: v });
                        }}
                        className="h-7 text-xs mt-0.5 tabular-nums"
                      />
                    </div>
                    <div>
                      <Label className="text-[11px]">Claimed / Paid (₹)</Label>
                      <Input
                        type="number"
                        min={0}
                        defaultValue={b.claimed_amount}
                        onBlur={(e) => {
                          const v = Math.max(0, Number(e.target.value) || 0);
                          if (v !== b.claimed_amount) void onPatchBenefit(b.id, { claimed_amount: v });
                        }}
                        className="h-7 text-xs mt-0.5 tabular-nums"
                      />
                    </div>
                    <div>
                      <Label className="text-[11px]">Claim Deadline</Label>
                      <Input
                        type="date"
                        defaultValue={b.claim_deadline ?? ''}
                        onBlur={(e) => {
                          const v = e.target.value || null;
                          if (v !== b.claim_deadline) void onPatchBenefit(b.id, { claim_deadline: v });
                        }}
                        className="h-7 text-xs mt-0.5"
                      />
                    </div>
                    <div>
                      <Label className="text-[11px]">Status</Label>
                      <Select
                        value={b.status}
                        onChange={(e) =>
                          void onPatchBenefit(b.id, { status: e.target.value as RelocationBenefitStatus })
                        }
                        className="h-7 text-xs mt-0.5"
                      >
                        {(Object.keys(BENEFIT_STATUS_LABELS) as RelocationBenefitStatus[]).map((st) => (
                          <option key={st} value={st}>
                            {BENEFIT_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                    <div>
                      <Label className="text-[11px]">Eligibility &amp; Docs Needed</Label>
                      <div className="text-muted-foreground mt-0.5">
                        {b.eligibility || '—'}
                        {b.documents_needed.length > 0 && (
                          <span> · Docs: {b.documents_needed.join(', ')}</span>
                        )}
                      </div>
                    </div>
                    <div>
                      <Label className="text-[11px]">Taxability Note (Ask payroll — never auto-calculated)</Label>
                      <Input
                        defaultValue={b.taxability_note}
                        onBlur={(e) => {
                          if (e.target.value !== b.taxability_note) {
                            void onPatchBenefit(b.id, { taxability_note: e.target.value });
                          }
                        }}
                        className="h-7 text-xs mt-0.5"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // SUB-TAB 5: SALARY TRANSITION & CROSS-MODULE LINKS
  // ---------------------------------------------------------------------------
  return (
    <div className="space-y-5">
      <Card className="p-4 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <Wallet className="h-4 w-4 text-primary" />
            <span>Salary Transition &amp; First Payslip Verification</span>
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Prevent cashflow gaps across payroll cut-offs, verify Form 12B / tax declarations, and check the first payslip against your offer annexure.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <Label className="text-xs">Old Employer Payroll Cut-Off (Day of Month)</Label>
            <Input
              type="number"
              min={1}
              max={31}
              value={salaryTransition.old_payroll_cutoff_day}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  old_payroll_cutoff_day: Math.max(1, Math.min(31, Number(e.target.value) || 1)),
                })
              }
              className="h-8 text-xs mt-1 tabular-nums"
            />
          </div>
          <div>
            <Label className="text-xs">New Employer Payroll Cut-Off (Day of Month)</Label>
            <Input
              type="number"
              min={1}
              max={31}
              value={salaryTransition.new_payroll_cutoff_day}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  new_payroll_cutoff_day: Math.max(1, Math.min(31, Number(e.target.value) || 1)),
                })
              }
              className="h-8 text-xs mt-1 tabular-nums"
            />
          </div>
          <div>
            <Label className="text-xs">First Salary Month at New Place</Label>
            <Input
              type="month"
              value={salaryTransition.first_salary_month_new}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  first_salary_month_new: e.target.value,
                })
              }
              className="h-8 text-xs mt-1"
            />
          </div>

          <div>
            <Label className="text-xs">Overlap or Cashflow Gap</Label>
            <Select
              value={salaryTransition.overlap_or_gap_type}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  overlap_or_gap_type: e.target.value as SalaryTransitionDetails['overlap_or_gap_type'],
                })
              }
              className="h-8 text-xs mt-1"
            >
              <option value="none">No overlap or gap</option>
              <option value="gap_months">Gap month(s) — buffer needed</option>
              <option value="overlap_month">Partial overlap month</option>
            </Select>
          </div>
          <div>
            <Label className="text-xs">New Salary Bank Name</Label>
            <Input
              value={salaryTransition.new_salary_bank_name}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  new_salary_bank_name: e.target.value,
                })
              }
              placeholder="e.g. HDFC Corporate Salary"
              className="h-8 text-xs mt-1"
            />
          </div>
          <div>
            <Label className="text-xs">New Salary Account (Last 4 Digits Only)</Label>
            <Input
              value={salaryTransition.new_bank_account_last4}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  new_bank_account_last4: e.target.value,
                })
              }
              placeholder="XXXX-1234 (auto-masked)"
              className="h-8 text-xs mt-1 font-mono"
            />
          </div>

          <div>
            <Label className="text-xs">New Employer Tax Declaration Due Date</Label>
            <Input
              type="date"
              value={salaryTransition.tax_declaration_due_date}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  tax_declaration_due_date: e.target.value,
                })
              }
              className="h-8 text-xs mt-1"
            />
          </div>
          <div>
            <Label className="text-xs">Investment / Rent Proof Submission Due Date</Label>
            <Input
              type="date"
              value={salaryTransition.tax_proofs_due_date}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  tax_proofs_due_date: e.target.value,
                })
              }
              className="h-8 text-xs mt-1"
            />
          </div>
          <div>
            <Label className="text-xs">Overlap / Gap Cashflow Plan</Label>
            <Input
              value={salaryTransition.overlap_or_gap_notes}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  overlap_or_gap_notes: e.target.value,
                })
              }
              placeholder="e.g. Joined after 20th; arrears paid next month"
              className="h-8 text-xs mt-1"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-border text-xs">
          <label className="flex items-start gap-2 rounded-lg border border-border p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={salaryTransition.tax_declaration_submitted}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  tax_declaration_submitted: e.target.checked,
                })
              }
              className="mt-0.5 rounded border-border"
            />
            <div>
              <div className="font-medium text-foreground">Tax Regime &amp; Declaration Submitted</div>
              <div className="text-muted-foreground mt-0.5">
                Declared Old vs New regime &amp; HRA/80C on new payroll portal.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-2 rounded-lg border border-border p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={salaryTransition.previous_employer_income_shared}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  previous_employer_income_shared: e.target.checked,
                })
              }
              className="mt-0.5 rounded border-border"
            />
            <div>
              <div className="font-medium text-foreground">Previous-Employer Income Shared</div>
              <div className="text-muted-foreground mt-0.5">
                Shared Form 12B / prior YTD salary &amp; TDS to avoid double-exemption tax surprise.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-2 rounded-lg border border-border p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={salaryTransition.first_payslip_verified}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  first_payslip_verified: e.target.checked,
                })
              }
              className="mt-0.5 rounded border-border"
            />
            <div>
              <div className="font-medium text-foreground flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>First Payslip Verified vs Offer</span>
              </div>
              <div className="text-muted-foreground mt-0.5">
                Checked Basic, HRA, PF, PT, NPS &amp; TDS against signed annexure.
              </div>
            </div>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <Label className="text-xs">Previous-Employer Income / Form 12B Notes</Label>
            <Textarea
              rows={2}
              value={salaryTransition.previous_employer_form12b_note}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  previous_employer_form12b_note: e.target.value,
                })
              }
              placeholder="Prior employer YTD taxable salary, TDS deducted, PT paid..."
              className="text-xs mt-1"
            />
          </div>
          <div>
            <Label className="text-xs">First Payslip Discrepancies / Payroll Tickets</Label>
            <Textarea
              rows={2}
              value={salaryTransition.first_payslip_discrepancies}
              onChange={(e) =>
                onChangeSalaryTransition({
                  ...salaryTransition,
                  first_payslip_discrepancies: e.target.value,
                })
              }
              placeholder="e.g. Joining bonus scheduled for Month 2, PT slab mismatch ticket #..."
              className="text-xs mt-1"
            />
          </div>
        </div>
      </Card>

      {/* Cross-Module Links */}
      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
          <Link2 className="h-4 w-4 text-primary" />
          <span>Connected Personal-Record Modules</span>
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {ROLE_PAY_CROSS_MODULE_LINKS.map((link) => (
            <a
              key={link.key}
              href={link.href}
              className="rounded-lg border border-border bg-background p-3 hover:border-primary/60 transition-colors flex flex-col justify-between gap-1.5"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-foreground">{link.label}</span>
                <ExternalLink className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              </div>
              <p className="text-[11px] text-muted-foreground">{link.description}</p>
            </a>
          ))}
        </div>
      </Card>
    </div>
  );
};
