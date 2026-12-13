import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select, Textarea } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import {
  ANCHOR_DATE_LABELS,
  DEFAULT_RELOCATION_SCENARIO,
  EMPTY_RELOCATION_ANCHORS,
  INDIAN_STATES_AND_UTS,
  RELOCATION_PHASES,
  RELOCATION_SCENARIO_PRESETS,
  detectUnmaskedIndianId,
  matchesAppliesIf,
  type AnchorDateKey,
  type DestinationMode,
  type HouseholdGoodsMode,
  type OldHomeTenure,
  type RelocationAnchors,
  type RelocationPolicyMode,
  type RelocationScenario,
  type RelocationTemplateRecord,
} from '../../../lib/relocation-engine';

interface RelocationWizardModalProps {
  open: boolean;
  templates: RelocationTemplateRecord[];
  onClose: () => void;
  onCreated: (planId: string) => void;
}

const TOTAL_STEPS = 10;

const ANCHOR_ORDER: AnchorDateKey[] = [
  'decision_on',
  'notice_given_on',
  'last_working_day',
  'relieving_date',
  'move_out_date',
  'move_in_date',
  'joining_date',
];

export const RelocationWizardModal: React.FC<RelocationWizardModalProps> = ({
  open,
  templates,
  onClose,
  onCreated,
}) => {
  const [step, setStep] = useState(1);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [originCity, setOriginCity] = useState('');
  const [originState, setOriginState] = useState('');
  const [destCity, setDestCity] = useState('');
  const [destState, setDestState] = useState('');
  const [scenario, setScenario] = useState<RelocationScenario>({ ...DEFAULT_RELOCATION_SCENARIO });
  const [anchors, setAnchors] = useState<RelocationAnchors>({ ...EMPTY_RELOCATION_ANCHORS });
  const [budgetTotal, setBudgetTotal] = useState('150000');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const matchingTemplates = useMemo(
    () => templates.filter((t) => matchesAppliesIf(t.applies_if ?? {}, scenario)),
    [templates, scenario],
  );

  const phasePreviewCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const t of matchingTemplates) {
      counts.set(t.phase, (counts.get(t.phase) ?? 0) + 1);
    }
    return counts;
  }, [matchingTemplates]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const applyPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const preset = RELOCATION_SCENARIO_PRESETS.find((p) => p.id === presetId);
    if (preset) {
      setScenario({ ...DEFAULT_RELOCATION_SCENARIO, ...preset.scenario });
    }
  };

  const derivedTitle =
    title.trim() ||
    (originCity.trim() && destCity.trim()
      ? `${originCity.trim()} to ${destCity.trim()} Move`
      : destCity.trim()
        ? `Move to ${destCity.trim()}`
        : 'India Relocation Plan');

  const piiError = detectUnmaskedIndianId(notes);

  const handleSubmit = async () => {
    if (piiError) {
      toast.error(piiError);
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch('/api/relocation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate_plan',
          title: derivedTitle,
          status: 'planning',
          origin_city: originCity.trim(),
          origin_state: originState,
          dest_city: destCity.trim(),
          dest_state: destState,
          scenario,
          anchors,
          budget_total: Number(budgetTotal) || 0,
          notes: notes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not create relocation plan.');
        return;
      }
      toast.success(
        `Created "${data.plan.title}" with ${Array.isArray(data.tasks) ? data.tasks.length : 0} tailored tasks.`,
      );
      onCreated(String(data.plan.id));
    } catch {
      toast.error('Network error while generating relocation plan.');
    } finally {
      setSubmitting(false);
    }
  };

  const goNext = () => setStep((s) => Math.min(TOTAL_STEPS, s + 1));
  const goBack = () => setStep((s) => Math.max(1, s - 1));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Relocation Setup Wizard"
    >
      <Card className="w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden bg-card">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div>
            <p className="text-xs font-medium text-muted-foreground tabular-nums">
              Question {step} of {TOTAL_STEPS} · Everything can be skipped or edited later
            </p>
            <h2 className="text-lg font-semibold text-foreground mt-0.5">
              Plan Your Domestic Move (India)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Close wizard"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Progress bar */}
        <div className="h-1 w-full bg-muted">
          <div
            className="h-full bg-primary transition-all duration-200"
            style={{ width: `${(step / TOTAL_STEPS) * 100}%` }}
          />
        </div>

        {/* Body — One plain-language question per screen */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-5">
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">
                  1. Which preset best matches your move?
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Pick a starting preset to pre-fill common choices, or skip to answer step by step.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {RELOCATION_SCENARIO_PRESETS.map((preset) => {
                  const active = selectedPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset.id)}
                      className={`text-left rounded-lg border p-3.5 transition-colors ${
                        active
                          ? 'border-primary bg-primary/5'
                          : 'border-border hover:border-foreground/30 hover:bg-muted/30'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-foreground">{preset.label}</span>
                        {active && <Check className="h-4 w-4 text-primary shrink-0" />}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">
                  2. Where are you moving from and to within India?
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Enter any city and select the state or union territory. Both can be updated later.
                </p>
              </div>
              <div className="space-y-3">
                <div>
                  <Label htmlFor="reloc-plan-title">Plan Name (optional)</Label>
                  <Input
                    id="reloc-plan-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g., Bengaluru to Pune Q3 Move"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="reloc-origin-city">Origin City</Label>
                    <Input
                      id="reloc-origin-city"
                      value={originCity}
                      onChange={(e) => setOriginCity(e.target.value)}
                      placeholder="e.g., Kolkata"
                    />
                  </div>
                  <div>
                    <Label htmlFor="reloc-origin-state">Origin State / UT</Label>
                    <Select
                      id="reloc-origin-state"
                      value={originState}
                      onChange={(e) => setOriginState(e.target.value)}
                    >
                      <option value="">Select state or UT...</option>
                      {INDIAN_STATES_AND_UTS.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="reloc-dest-city">Destination City</Label>
                    <Input
                      id="reloc-dest-city"
                      value={destCity}
                      onChange={(e) => setDestCity(e.target.value)}
                      placeholder="e.g., Hyderabad"
                    />
                  </div>
                  <div>
                    <Label htmlFor="reloc-dest-state">Destination State / UT</Label>
                    <Select
                      id="reloc-dest-state"
                      value={destState}
                      onChange={(e) => setDestState(e.target.value)}
                    >
                      <option value="">Select state or UT...</option>
                      {INDIAN_STATES_AND_UTS.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">
                  3. Are you changing employers or Indian legal entities?
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  This determines whether notice period, F&amp;F settlement, Form 12B, and EPF transfer tasks are included.
                </p>
              </div>
              <div className="space-y-3">
                <label className="flex items-start gap-3 rounded-lg border border-border p-3.5 cursor-pointer hover:bg-muted/30">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4"
                    checked={scenario.employer_change}
                    onChange={(e) =>
                      setScenario((prev) => ({
                        ...prev,
                        employer_change: e.target.checked,
                        legal_entity_change: e.target.checked ? true : prev.legal_entity_change,
                      }))
                    }
                  />
                  <div>
                    <div className="text-sm font-medium text-foreground">
                      Yes, I am switching to a new employer
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Adds resignation, handover, F&amp;F settlement, relieving letter, and onboarding tasks.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-3 rounded-lg border border-border p-3.5 cursor-pointer hover:bg-muted/30">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4"
                    checked={scenario.legal_entity_change}
                    onChange={(e) =>
                      setScenario((prev) => ({ ...prev, legal_entity_change: e.target.checked }))
                    }
                  />
                  <div>
                    <div className="text-sm font-medium text-foreground">
                      My payroll / Indian legal entity (TAN / EPF establishment) is changing
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      True for job switches and intra-group entity transfers. Adds Form 12B, EPF transfer, and group health continuity checks.
                    </p>
                  </div>
                </label>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">
                  4. Who is moving with you?
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Adds school transfer certificates, elder medical continuity, or pet travel tasks only when needed.
                </p>
              </div>
              <div className="max-w-xs">
                <Label htmlFor="reloc-household-size">Total people moving</Label>
                <Input
                  id="reloc-household-size"
                  type="number"
                  min={1}
                  max={20}
                  value={scenario.household_size}
                  onChange={(e) =>
                    setScenario((prev) => ({
                      ...prev,
                      household_size: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                    }))
                  }
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  {
                    key: 'has_children_school' as const,
                    label: 'School-going children',
                    hint: 'Transfer certificate & admissions',
                  },
                  {
                    key: 'has_elders' as const,
                    label: 'Elderly family members',
                    hint: 'Doctor & prescription continuity',
                  },
                  {
                    key: 'has_pets' as const,
                    label: 'Pets',
                    hint: 'Vaccination & transit fitness cert',
                  },
                ].map((item) => (
                  <label
                    key={item.key}
                    className="flex items-start gap-2.5 rounded-lg border border-border p-3 cursor-pointer hover:bg-muted/30"
                  >
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4"
                      checked={scenario[item.key]}
                      onChange={(e) =>
                        setScenario((prev) => ({ ...prev, [item.key]: e.target.checked }))
                      }
                    />
                    <div>
                      <div className="text-sm font-medium text-foreground">{item.label}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">{item.hint}</div>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">
                  5. What is your current home arrangement?
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  If you currently rent, we include lease notice, handover checklist, and security deposit recovery tasks.
                </p>
              </div>
              <div className="space-y-2.5">
                {(
                  [
                    {
                      value: 'rent',
                      title: 'Rented home',
                      desc: 'Give written lease notice, settle utilities, and document handover for deposit refund.',
                    },
                    {
                      value: 'own',
                      title: 'Self-owned home',
                      desc: 'Keep society dues updated, plan caretaker/tenancy if letting out.',
                    },
                    {
                      value: 'family',
                      title: 'Living with family',
                      desc: 'No lease termination or deposit settlement needed at origin.',
                    },
                  ] as Array<{ value: OldHomeTenure; title: string; desc: string }>
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      setScenario((prev) => ({ ...prev, owns_or_rents_old_home: opt.value }))
                    }
                    className={`w-full text-left rounded-lg border p-3.5 transition-colors ${
                      scenario.owns_or_rents_old_home === opt.value
                        ? 'border-primary bg-primary/5'
                        : 'border-border hover:bg-muted/30'
                    }`}
                  >
                    <div className="text-sm font-medium text-foreground">{opt.title}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 6 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">
                  6. How do you plan to stay at the destination?
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Choose whether you will rent directly, stay in temporary accommodation first, use company housing, or move into your own place.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    {
                      value: 'rent',
                      title: 'Rent a home directly',
                      desc: 'Shortlist localities, review rental agreement, register/notarise.',
                    },
                    {
                      value: 'temporary_first',
                      title: 'Temporary stay first, then rent',
                      desc: 'Book 2–4 weeks interim stay while house-hunting locally.',
                    },
                    {
                      value: 'company_housing',
                      title: 'Company-provided housing',
                      desc: 'Coordinate allotment letter, perquisite tax rules, and possession.',
                    },
                    {
                      value: 'own',
                      title: 'Own home at destination',
                      desc: 'Focus on society onboarding, maintenance, and utility activation.',
                    },
                  ] as Array<{ value: DestinationMode; title: string; desc: string }>
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      setScenario((prev) => ({ ...prev, destination_mode: opt.value }))
                    }
                    className={`text-left rounded-lg border p-3.5 transition-colors ${
                      scenario.destination_mode === opt.value
                        ? 'border-primary bg-primary/5'
                        : 'border-border hover:bg-muted/30'
                    }`}
                  >
                    <div className="text-sm font-medium text-foreground">{opt.title}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 7 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">
                  7. How much household goods are you shifting, and do you own a vehicle?
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Determines packer-mover quotes, transit insurance, and interstate vehicle NOC/RTO guidance.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {(
                  [
                    { value: 'full', title: 'Full household', desc: 'Furniture, appliances, full truckload.' },
                    { value: 'partial', title: 'Partial load', desc: 'Boxes & essentials via shared carrier.' },
                    { value: 'fresh_start', title: 'Fresh start', desc: 'Suitcases only; buy/rent locally.' },
                  ] as Array<{ value: HouseholdGoodsMode; title: string; desc: string }>
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setScenario((prev) => ({ ...prev, household_goods: opt.value }))}
                    className={`text-left rounded-lg border p-3.5 transition-colors ${
                      scenario.household_goods === opt.value
                        ? 'border-primary bg-primary/5'
                        : 'border-border hover:bg-muted/30'
                    }`}
                  >
                    <div className="text-sm font-medium text-foreground">{opt.title}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>
              <label className="flex items-start gap-3 rounded-lg border border-border p-3.5 cursor-pointer hover:bg-muted/30">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4"
                  checked={scenario.owns_vehicle}
                  onChange={(e) =>
                    setScenario((prev) => ({ ...prev, owns_vehicle: e.target.checked }))
                  }
                />
                <div>
                  <div className="text-sm font-medium text-foreground">
                    I am shifting a car or two-wheeler
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Adds carrier booking, pre-transit inspection photos, and interstate RTO/NOC &amp; road-tax checklist.
                  </p>
                </div>
              </label>
            </div>
          )}

          {step === 8 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">
                  8. Does your employer offer a relocation allowance or reimbursement?
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  If reimbursed on actuals or lump sum, we add policy clarification, GST bill capture, and claim submission tasks.
                </p>
              </div>
              <div className="space-y-2.5">
                {(
                  [
                    {
                      value: 'none',
                      title: 'Self-funded (no relocation policy)',
                      desc: 'Track personal budget and receipts only.',
                    },
                    {
                      value: 'lump_sum',
                      title: 'Lump-sum relocation bonus',
                      desc: 'Check clawback period and tax treatment on lump-sum payout.',
                    },
                    {
                      value: 'actuals',
                      title: 'Reimbursement on actual bills',
                      desc: 'Keep GST invoices, boarding passes, and claim deadlines in one place.',
                    },
                  ] as Array<{ value: RelocationPolicyMode; title: string; desc: string }>
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      setScenario((prev) => ({ ...prev, company_relocation_policy: opt.value }))
                    }
                    className={`w-full text-left rounded-lg border p-3.5 transition-colors ${
                      scenario.company_relocation_policy === opt.value
                        ? 'border-primary bg-primary/5'
                        : 'border-border hover:bg-muted/30'
                    }`}
                  >
                    <div className="text-sm font-medium text-foreground">{opt.title}</div>
                    <div className="text-xs text-muted-foreground mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 9 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">
                  9. Enter any key anchor dates you already know
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Leave unknown dates blank — tasks anchored to them stay undated until you fill them in later and preview the recomputed schedule.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {ANCHOR_ORDER.map((key) => (
                  <div key={key}>
                    <Label htmlFor={`anchor-${key}`}>{ANCHOR_DATE_LABELS[key]}</Label>
                    <Input
                      id={`anchor-${key}`}
                      type="date"
                      value={anchors[key] ?? ''}
                      onChange={(e) =>
                        setAnchors((prev) => ({
                          ...prev,
                          [key]: e.target.value ? e.target.value : null,
                        }))
                      }
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 10 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">
                  10. Target budget &amp; playbook preview
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Review your tailored checklist size across all 9 phases before generating.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="reloc-budget">Target Move Budget (₹ INR)</Label>
                  <Input
                    id="reloc-budget"
                    type="number"
                    min={0}
                    step={5000}
                    value={budgetTotal}
                    onChange={(e) => setBudgetTotal(e.target.value)}
                  />
                </div>
                <div className="rounded-lg border border-border bg-muted/30 p-3 flex flex-col justify-center">
                  <div className="text-xs text-muted-foreground">Plan Summary</div>
                  <div className="text-sm font-semibold text-foreground truncate mt-0.5">
                    {derivedTitle}
                  </div>
                  <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
                    {matchingTemplates.length} tailored tasks across{' '}
                    {Array.from(phasePreviewCounts.values()).filter((n) => n > 0).length} active phases
                  </div>
                </div>
              </div>

              <div>
                <Label htmlFor="reloc-notes">Notes (optional — do not enter full PAN/Aadhaar/UAN)</Label>
                <Textarea
                  id="reloc-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Key constraints, school term dates, or landlord preferences..."
                />
                {piiError && (
                  <p className="text-xs text-red-600 dark:text-red-400 mt-1">{piiError}</p>
                )}
              </div>

              <div className="rounded-lg border border-border p-3.5">
                <div className="text-xs font-medium text-muted-foreground mb-2">
                  Generated Tasks by Phase
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-1.5 text-xs">
                  {RELOCATION_PHASES.map((ph) => {
                    const count = phasePreviewCounts.get(ph.id) ?? 0;
                    return (
                      <div key={ph.id} className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground truncate">
                          {ph.id}. {ph.shortTitle}
                        </span>
                        <span className="font-mono tabular-nums text-foreground font-medium">
                          {count}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-border px-6 py-4 bg-muted/20">
          <Button variant="outline" size="sm" onClick={step === 1 ? onClose : goBack}>
            {step === 1 ? (
              'Cancel'
            ) : (
              <>
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </>
            )}
          </Button>

          <div className="flex items-center gap-2">
            {step < TOTAL_STEPS && (
              <>
                <Button variant="ghost" size="sm" onClick={goNext}>
                  Skip
                </Button>
                <Button size="sm" onClick={goNext}>
                  <span>Next</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </>
            )}
            {step === TOTAL_STEPS && (
              <Button
                size="sm"
                onClick={() => void handleSubmit()}
                disabled={submitting || Boolean(piiError)}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{submitting ? 'Generating...' : 'Generate Playbook'}</span>
              </Button>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
};
