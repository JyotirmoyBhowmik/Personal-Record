import React, { useMemo, useState } from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  ClipboardList,
  Columns3,
  ExternalLink,
  Gauge,
  Pencil,
  Plus,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  SegmentedTabs,
  Select,
  Textarea,
} from '../../../components/ui/primitives';
import {
  DEFAULT_LISTING_SCORES,
  HOUSING_PIPELINE_STAGES,
  SCAM_SAFETY_ITEMS,
  VISIT_CHECKLIST_ITEMS,
  computeHousingBudgetMeter,
  scoreListing,
  type BudgetConfig,
  type FurnishingType,
  type HousingPipelineStage,
  type ListingScores,
  type ListingSource,
  type ScamSafetyState,
  type SearchWeights,
  type VisitChecklistKey,
  type VisitChecklistState,
} from '../../../lib/relocation-housing-engine';
import { formatINR } from '../../../lib/utils';
import type {
  HousingListingDto,
  HousingRolePayContext,
  HousingVaultContactOption,
} from './housingTypes';

type SearchView = 'pipeline' | 'compare' | 'visits' | 'scam_safety';

interface HousingSearchPanelProps {
  planId: string;
  destCity: string;
  listings: HousingListingDto[];
  searchWeights: SearchWeights;
  budgetConfig: BudgetConfig;
  scamSafety: ScamSafetyState;
  rolePayContext: HousingRolePayContext;
  vaultContacts: HousingVaultContactOption[];
  savingPlan: boolean;
  onChangeWeights: (next: SearchWeights) => void;
  onChangeBudget: (next: BudgetConfig) => void;
  onChangeScamSafety: (next: ScamSafetyState) => void;
  onSavePlanConfig: () => Promise<void>;
  onCreateListing: (payload: Record<string, unknown>) => Promise<boolean>;
  onPatchListing: (payload: Record<string, unknown>) => Promise<boolean>;
  onDeleteListing: (id: string) => Promise<void>;
  onScheduleVisitCalendar: (payload: {
    listingId: string;
    visit_scheduled_at: string;
    duration_minutes: number;
    location: string;
    notes: string;
  }) => Promise<boolean>;
}

const STAGE_LABEL: Record<HousingPipelineStage, string> = {
  shortlist: 'Shortlist',
  contacted: 'Contacted',
  visit_scheduled: 'Visit Scheduled',
  visited: 'Visited',
  negotiating: 'Negotiating',
  rejected: 'Rejected',
  chosen: 'Chosen',
};

const BUDGET_TONE: Record<string, 'ok' | 'warn' | 'danger' | 'neutral'> = {
  comfortable: 'ok',
  stretch: 'warn',
  over_budget: 'danger',
  no_income: 'neutral',
};

interface ListingDraft {
  id?: string;
  title: string;
  stage: HousingPipelineStage;
  source: ListingSource;
  rent: number;
  deposit_months: number;
  maintenance: number;
  brokerage: number;
  locality: string;
  size_type: string;
  floor: string;
  furnishing: FurnishingType;
  parking: string;
  pet_policy: string;
  tenant_restrictions: string;
  commute_minutes: number;
  commute_mode: string;
  safety_notes: string;
  water_power_backup: string;
  internet_providers: string;
  nearby_essentials: string;
  society_rules: string;
  available_from: string;
  contact_vault_id: string;
  contact_name: string;
  photoRefInput: string;
  scores: ListingScores;
  notes: string;
}

function emptyDraft(): ListingDraft {
  return {
    title: '',
    stage: 'shortlist',
    source: 'portal',
    rent: 35000,
    deposit_months: 2,
    maintenance: 3500,
    brokerage: 0,
    locality: '',
    size_type: '2 BHK · 1100 sq ft',
    floor: '',
    furnishing: 'semi_furnished',
    parking: '1 covered car',
    pet_policy: '',
    tenant_restrictions: '',
    commute_minutes: 30,
    commute_mode: 'metro',
    safety_notes: '',
    water_power_backup: '',
    internet_providers: '',
    nearby_essentials: '',
    society_rules: '',
    available_from: '',
    contact_vault_id: '',
    contact_name: '',
    photoRefInput: '',
    scores: { ...DEFAULT_LISTING_SCORES },
    notes: '',
  };
}

function draftFromListing(l: HousingListingDto): ListingDraft {
  return {
    id: l.id,
    title: l.title,
    stage: l.stage,
    source: l.source,
    rent: l.rent,
    deposit_months: l.deposit_months,
    maintenance: l.maintenance,
    brokerage: l.brokerage,
    locality: l.locality,
    size_type: l.size_type,
    floor: l.floor,
    furnishing: l.furnishing,
    parking: l.parking,
    pet_policy: l.pet_policy,
    tenant_restrictions: l.tenant_restrictions,
    commute_minutes: l.commute_minutes,
    commute_mode: l.commute_mode,
    safety_notes: l.safety_notes,
    water_power_backup: l.water_power_backup,
    internet_providers: l.internet_providers,
    nearby_essentials: l.nearby_essentials,
    society_rules: l.society_rules,
    available_from: l.available_from ?? '',
    contact_vault_id: l.contact_vault_id ?? '',
    contact_name: l.contact_name,
    photoRefInput: (l.photos ?? [])
      .map((p) => p.vaultRef || '')
      .filter(Boolean)
      .join(', '),
    scores: { ...l.scores },
    notes: l.notes,
  };
}

export const HousingSearchPanel: React.FC<HousingSearchPanelProps> = ({
  destCity,
  listings,
  searchWeights,
  budgetConfig,
  scamSafety,
  rolePayContext,
  vaultContacts,
  savingPlan,
  onChangeWeights,
  onChangeBudget,
  onChangeScamSafety,
  onSavePlanConfig,
  onCreateListing,
  onPatchListing,
  onDeleteListing,
  onScheduleVisitCalendar,
}) => {
  const [view, setView] = useState<SearchView>('pipeline');
  const [showWeights, setShowWeights] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [draft, setDraft] = useState<ListingDraft>(emptyDraft);
  const [submittingListing, setSubmittingListing] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [activeVisitId, setActiveVisitId] = useState<string>('');
  const [visitDateTimeInput, setVisitDateTimeInput] = useState('');
  const [visitDurationInput, setVisitDurationInput] = useState('60');
  const [schedulingVisit, setSchedulingVisit] = useState(false);
  const [visitPhotoRef, setVisitPhotoRef] = useState('');

  const effectiveMonthlyIncome =
    budgetConfig.useRolePayIncome && rolePayContext.monthlyInHandNewInr > 0
      ? rolePayContext.monthlyInHandNewInr
      : budgetConfig.manualMonthlyInHandInr;

  const computedListings = useMemo(() => {
    return listings.map((l) => {
      const scored = scoreListing(l.scores, searchWeights);
      const meter = computeHousingBudgetMeter({
        monthlyRentInr: l.rent,
        monthlyMaintenanceInr: l.maintenance,
        monthlyUtilitiesInr: budgetConfig.estimatedMonthlyUtilitiesInr,
        monthlyInHandIncomeInr: effectiveMonthlyIncome,
        monthlyHraTaxSavingInr: rolePayContext.monthlyHraTaxSavingInr,
        useHraEffect: budgetConfig.useHraTaxEffect,
        comfortableLimitPct: budgetConfig.comfortableLimitPct,
        stretchLimitPct: budgetConfig.stretchLimitPct,
      });
      return { ...l, weightedScore: scored.weightedScore, budgetMeter: meter };
    });
  }, [listings, searchWeights, budgetConfig, effectiveMonthlyIncome, rolePayContext.monthlyHraTaxSavingInr]);

  const highlightedListing = useMemo(() => {
    const chosen = computedListings.find((l) => l.stage === 'chosen');
    if (chosen) return chosen;
    const active = computedListings.filter((l) => l.stage !== 'rejected');
    if (active.length === 0) return null;
    return active.reduce((best, cur) => (cur.weightedScore > best.weightedScore ? cur : best));
  }, [computedListings]);

  const activeVisitListing = useMemo(() => {
    if (activeVisitId) {
      const found = computedListings.find((l) => l.id === activeVisitId);
      if (found) return found;
    }
    return computedListings.find((l) => l.stage !== 'rejected') ?? computedListings[0] ?? null;
  }, [activeVisitId, computedListings]);

  const comparedListings = useMemo(() => {
    if (compareIds.length > 0) {
      return computedListings.filter((l) => compareIds.includes(l.id));
    }
    return computedListings.filter((l) => l.stage !== 'rejected').slice(0, 4);
  }, [compareIds, computedListings]);

  const scamCheckedCount = SCAM_SAFETY_ITEMS.filter((i) => scamSafety.checks[i.key]).length;

  const handleOpenNewListing = () => {
    setDraft(emptyDraft());
    setShowForm(true);
  };

  const handleOpenEditListing = (l: HousingListingDto) => {
    setDraft(draftFromListing(l));
    setShowForm(true);
  };

  const handleSubmitListing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.title.trim()) {
      toast.error('Listing title is required.');
      return;
    }
    setSubmittingListing(true);
    try {
      const photos = draft.photoRefInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((vaultRef, idx) => ({ id: `ph-${idx + 1}`, label: `Photo ${idx + 1}`, vaultRef }));

      const payload: Record<string, unknown> = {
        title: draft.title.trim(),
        stage: draft.stage,
        source: draft.source,
        rent: draft.rent,
        deposit_months: draft.deposit_months,
        maintenance: draft.maintenance,
        brokerage: draft.brokerage,
        locality: draft.locality,
        size_type: draft.size_type,
        floor: draft.floor,
        furnishing: draft.furnishing,
        parking: draft.parking,
        pet_policy: draft.pet_policy,
        tenant_restrictions: draft.tenant_restrictions,
        commute_minutes: draft.commute_minutes,
        commute_mode: draft.commute_mode,
        safety_notes: draft.safety_notes,
        water_power_backup: draft.water_power_backup,
        internet_providers: draft.internet_providers,
        nearby_essentials: draft.nearby_essentials,
        society_rules: draft.society_rules,
        available_from: draft.available_from || null,
        contact_vault_id: draft.contact_vault_id || null,
        contact_name: draft.contact_name,
        photos,
        scores: draft.scores,
        notes: draft.notes,
      };

      const ok = draft.id
        ? await onPatchListing({ id: draft.id, ...payload })
        : await onCreateListing(payload);
      if (ok) {
        setShowForm(false);
      }
    } finally {
      setSubmittingListing(false);
    }
  };

  const handleUpdateVisitChecklist = async (
    listing: HousingListingDto,
    nextChecklist: VisitChecklistState,
  ) => {
    await onPatchListing({ id: listing.id, visit_checklist: nextChecklist });
  };

  const handleScheduleVisit = async () => {
    if (!activeVisitListing || !visitDateTimeInput) {
      toast.error('Pick a visit date and time first.');
      return;
    }
    setSchedulingVisit(true);
    try {
      const iso = new Date(visitDateTimeInput).toISOString();
      const ok = await onScheduleVisitCalendar({
        listingId: activeVisitListing.id,
        visit_scheduled_at: iso,
        duration_minutes: Math.max(15, Number(visitDurationInput) || 60),
        location: activeVisitListing.locality || destCity,
        notes: `Inspect ${activeVisitListing.title} (${activeVisitListing.size_type || 'flat'})`,
      });
      if (ok) {
        setVisitDateTimeInput('');
      }
    } finally {
      setSchedulingVisit(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            New Home Search {destCity ? `· ${destCity}` : ''}
          </h3>
          <p className="text-xs text-muted-foreground">
            7-stage pipeline, weighted scoring, budget meter with Role &amp; Pay HRA offset, visit inspections, and scam safety.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowWeights((v) => !v)}>
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Scoring Weights</span>
          </Button>
          <Button size="sm" onClick={handleOpenNewListing}>
            <Plus className="h-3.5 w-3.5" />
            <span>Add Listing</span>
          </Button>
        </div>
      </div>

      {/* Budget Meter Card (Rent + Maintenance + Utilities vs Net In-Hand with Role & Pay HRA Effect) */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-primary" />
            <h4 className="text-sm font-semibold text-foreground">
              Housing Budget Meter{' '}
              {highlightedListing ? `· ${highlightedListing.title}` : ''}
            </h4>
            {highlightedListing && (
              <Badge tone={BUDGET_TONE[highlightedListing.budgetMeter.status]}>
                {highlightedListing.budgetMeter.status === 'no_income'
                  ? 'Set income'
                  : `${highlightedListing.budgetMeter.effectiveHousingPctOfIncome}% of net income`}
              </Badge>
            )}
          </div>
          <Button variant="outline" size="sm" disabled={savingPlan} onClick={() => void onSavePlanConfig()}>
            <Save className="h-3.5 w-3.5" />
            <span>{savingPlan ? 'Saving...' : 'Save Budget & Weights'}</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <Label htmlFor="bm-util">Est. Monthly Utilities (₹)</Label>
            <Input
              id="bm-util"
              type="number"
              min={0}
              className="h-8 text-xs font-mono"
              value={budgetConfig.estimatedMonthlyUtilitiesInr}
              onChange={(e) =>
                onChangeBudget({
                  ...budgetConfig,
                  estimatedMonthlyUtilitiesInr: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="bm-income">
              {budgetConfig.useRolePayIncome && rolePayContext.hasRolePayData
                ? `Role & Pay Net In-Hand (${rolePayContext.fy})`
                : 'Manual Monthly Net In-Hand (₹)'}
            </Label>
            <Input
              id="bm-income"
              type="number"
              min={0}
              disabled={budgetConfig.useRolePayIncome && rolePayContext.hasRolePayData}
              className="h-8 text-xs font-mono"
              value={
                budgetConfig.useRolePayIncome && rolePayContext.hasRolePayData
                  ? rolePayContext.monthlyInHandNewInr
                  : budgetConfig.manualMonthlyInHandInr
              }
              onChange={(e) =>
                onChangeBudget({
                  ...budgetConfig,
                  manualMonthlyInHandInr: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
          </div>
          <div className="flex flex-col justify-center gap-1.5">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={budgetConfig.useRolePayIncome}
                onChange={(e) =>
                  onChangeBudget({ ...budgetConfig, useRolePayIncome: e.target.checked })
                }
              />
              <span>Pull net income from Role &amp; Pay</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={budgetConfig.useHraTaxEffect}
                onChange={(e) =>
                  onChangeBudget({ ...budgetConfig, useHraTaxEffect: e.target.checked })
                }
              />
              <span>
                Apply HRA tax offset ({formatINR(rolePayContext.monthlyHraTaxSavingInr)}/mo)
              </span>
            </label>
          </div>
          <div className="rounded-md border border-border bg-muted/20 p-2.5">
            {highlightedListing ? (
              <div className="space-y-0.5 tabular-nums">
                <div className="text-[11px] text-muted-foreground">
                  Gross Housing: <strong className="text-foreground">{formatINR(highlightedListing.budgetMeter.totalMonthlyHousingCostInr)}</strong>/mo
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Net After HRA: <strong className="text-foreground">{formatINR(highlightedListing.budgetMeter.effectiveMonthlyHousingCostInr)}</strong>/mo
                </div>
                <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                  Remaining: {formatINR(highlightedListing.budgetMeter.remainingMonthlyIncomeInr)}/mo
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-muted-foreground">
                Add a listing to gauge rent + maintenance + utilities against your monthly in-hand income.
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* Collapsible Custom Scoring Weights */}
      {showWeights && (
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-foreground">
              Custom Weighted Scoring (Total weight:{' '}
              <span className="font-mono tabular-nums">
                {searchWeights.cost +
                  searchWeights.commute +
                  searchWeights.safety +
                  searchWeights.amenities +
                  searchWeights.space +
                  searchWeights.society}
              </span>
              )
            </div>
            <Button size="sm" variant="outline" disabled={savingPlan} onClick={() => void onSavePlanConfig()}>
              <Save className="h-3.5 w-3.5" />
              <span>Save Weights</span>
            </Button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            {(
              [
                ['cost', 'Cost'],
                ['commute', 'Commute'],
                ['safety', 'Safety'],
                ['amenities', 'Amenities'],
                ['space', 'Space'],
                ['society', 'Society'],
              ] as const
            ).map(([k, lbl]) => (
              <div key={k}>
                <Label>{lbl}</Label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  className="h-8 text-xs font-mono"
                  value={searchWeights[k]}
                  onChange={(e) =>
                    onChangeWeights({
                      ...searchWeights,
                      [k]: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                    })
                  }
                />
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Search Sub-Tabs */}
      <SegmentedTabs<SearchView>
        value={view}
        onChange={setView}
        options={[
          { value: 'pipeline', label: `Pipeline Board (${listings.length})` },
          { value: 'compare', label: 'Side-by-Side Compare' },
          { value: 'visits', label: 'Visit Planner & Checklist' },
          { value: 'scam_safety', label: `Scam Safety (${scamCheckedCount}/${SCAM_SAFETY_ITEMS.length})` },
        ]}
      />

      {/* VIEW 1: 7-STAGE PIPELINE BOARD */}
      {view === 'pipeline' && (
        <>
          {computedListings.length === 0 ? (
            <Card className="p-8">
              <EmptyState
                title="No destination homes shortlisted yet"
                description="Add listings from portals, brokers, or friends to track rent, deposit, manual commute time, weighted scores, and visit inspections."
                action={
                  <Button size="sm" onClick={handleOpenNewListing}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add First Listing</span>
                  </Button>
                }
              />
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              {HOUSING_PIPELINE_STAGES.map((stage) => {
                const items = computedListings.filter((l) => l.stage === stage.key);
                return (
                  <Card key={stage.key} className="p-3 space-y-2.5">
                    <div className="flex items-center justify-between border-b border-border pb-2">
                      <span className="text-xs font-semibold text-foreground">{stage.label}</span>
                      <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                        {items.length}
                      </span>
                    </div>
                    {items.length === 0 ? (
                      <div className="text-[11px] text-muted-foreground py-3 text-center">
                        Empty
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {items.map((l) => (
                          <div
                            key={l.id}
                            className="rounded-md border border-border bg-card p-2.5 space-y-2 text-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-semibold text-foreground truncate">{l.title}</div>
                                <div className="text-[11px] text-muted-foreground truncate">
                                  {l.locality || 'Locality TBD'} · {l.size_type || l.furnishing.replace('_', ' ')}
                                </div>
                              </div>
                              <Badge tone={l.weightedScore >= 75 ? 'ok' : l.weightedScore >= 50 ? 'warn' : 'neutral'}>
                                {l.weightedScore}/100
                              </Badge>
                            </div>

                            <div className="grid grid-cols-2 gap-1 text-[11px] font-mono tabular-nums text-muted-foreground">
                              <span>Rent: {formatINR(l.rent)}</span>
                              <span>Maint: {formatINR(l.maintenance)}</span>
                              <span>Dep: {l.deposit_months} mo</span>
                              <span>
                                Commute: {l.commute_minutes}m ({l.commute_mode})
                              </span>
                            </div>

                            {l.budgetMeter.status !== 'no_income' && (
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-muted-foreground">Budget meter</span>
                                <Badge tone={BUDGET_TONE[l.budgetMeter.status]}>
                                  {l.budgetMeter.effectiveHousingPctOfIncome}%
                                </Badge>
                              </div>
                            )}

                            <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-border/60">
                              <Select
                                className="h-7 text-[11px] flex-1"
                                value={l.stage}
                                aria-label={`Move ${l.title} stage`}
                                onChange={(e) =>
                                  void onPatchListing({
                                    id: l.id,
                                    stage: e.target.value as HousingPipelineStage,
                                  })
                                }
                              >
                                {HOUSING_PIPELINE_STAGES.map((st) => (
                                  <option key={st.key} value={st.key}>
                                    {st.label}
                                  </option>
                                ))}
                              </Select>
                              <button
                                type="button"
                                className="p-1 text-muted-foreground hover:text-foreground"
                                title="Edit listing"
                                onClick={() => handleOpenEditListing(l)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                className="p-1 text-muted-foreground hover:text-primary"
                                title="Open visit checklist"
                                onClick={() => {
                                  setActiveVisitId(l.id);
                                  setView('visits');
                                }}
                              >
                                <ClipboardList className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                className="p-1 text-muted-foreground hover:text-destructive"
                                title="Archive listing"
                                onClick={() => void onDeleteListing(l.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* VIEW 2: SIDE-BY-SIDE COMPARISON */}
      {view === 'compare' && (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-4 py-3 space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <Columns3 className="h-4 w-4 text-primary" />
                <span>Side-by-Side Listing Comparison</span>
              </h4>
              <span className="text-xs text-muted-foreground">
                Select listings below to compare up to 4 side-by-side
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {computedListings.map((l) => {
                const selected = compareIds.includes(l.id);
                return (
                  <label
                    key={l.id}
                    className="inline-flex items-center gap-1.5 rounded border border-border px-2.5 py-1 text-xs cursor-pointer hover:bg-muted/30"
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setCompareIds((prev) => [...prev.slice(-3), l.id]);
                        } else {
                          setCompareIds((prev) => prev.filter((id) => id !== l.id));
                        }
                      }}
                    />
                    <span>{l.title}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {comparedListings.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              Add at least one listing to compare metrics side-by-side.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/30 text-left">
                    <th className="px-3 py-2 font-medium text-muted-foreground w-44">Criterion</th>
                    {comparedListings.map((l) => (
                      <th key={l.id} className="px-3 py-2 font-semibold text-foreground min-w-[170px]">
                        <div>{l.title}</div>
                        <div className="text-[11px] font-normal text-muted-foreground">
                          {STAGE_LABEL[l.stage]} · {l.locality || '—'}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {[
                    ['Weighted Score', (l: HousingListingDto) => `${l.weightedScore} / 100`],
                    ['Monthly Rent', (l: HousingListingDto) => formatINR(l.rent)],
                    ['Maintenance', (l: HousingListingDto) => formatINR(l.maintenance)],
                    [
                      'Total Monthly (incl. utilities)',
                      (l: HousingListingDto) => formatINR(l.budgetMeter.totalMonthlyHousingCostInr),
                    ],
                    [
                      'Budget Meter (% of net)',
                      (l: HousingListingDto) =>
                        l.budgetMeter.status === 'no_income'
                          ? 'Set income'
                          : `${l.budgetMeter.effectiveHousingPctOfIncome}% (${l.budgetMeter.status})`,
                    ],
                    [
                      'Security Deposit',
                      (l: HousingListingDto) =>
                        `${l.deposit_months} mo (${formatINR(l.rent * l.deposit_months)})`,
                    ],
                    ['Brokerage', (l: HousingListingDto) => formatINR(l.brokerage)],
                    ['Size / Floor', (l: HousingListingDto) => `${l.size_type || '—'} · ${l.floor || '—'}`],
                    ['Furnishing', (l: HousingListingDto) => l.furnishing.replace('_', ' ')],
                    ['Commute (manual)', (l: HousingListingDto) => `${l.commute_minutes} min (${l.commute_mode})`],
                    ['Parking / Pets', (l: HousingListingDto) => `${l.parking || '—'} · ${l.pet_policy || '—'}`],
                    ['Water & Power Backup', (l: HousingListingDto) => l.water_power_backup || '—'],
                    ['Internet Providers', (l: HousingListingDto) => l.internet_providers || '—'],
                    ['Tenant Terms (neutral)', (l: HousingListingDto) => l.tenant_restrictions || 'None noted'],
                    ['Available From', (l: HousingListingDto) => l.available_from || '—'],
                  ].map(([label, getter]) => (
                    <tr key={label as string} className="hover:bg-muted/20">
                      <td className="px-3 py-2 font-medium text-muted-foreground">{label as string}</td>
                      {comparedListings.map((l) => (
                        <td key={l.id} className="px-3 py-2 font-mono tabular-nums text-foreground">
                          {(getter as (item: HousingListingDto) => string)(l)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* VIEW 3: VISIT PLANNER & 12-ITEM INSPECTION CHECKLIST */}
      {view === 'visits' && (
        <div className="space-y-4">
          {!activeVisitListing ? (
            <Card className="p-6 text-center text-xs text-muted-foreground">
              Add a listing first to schedule property visits on your Calendar and run the 12-point inspection checklist.
            </Card>
          ) : (
            <>
              <Card className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Label htmlFor="visit-listing-select" className="text-xs">
                      Select Listing:
                    </Label>
                    <Select
                      id="visit-listing-select"
                      className="h-8 text-xs min-w-[220px]"
                      value={activeVisitListing.id}
                      onChange={(e) => setActiveVisitId(e.target.value)}
                    >
                      {computedListings.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.title} ({STAGE_LABEL[l.stage]})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <a
                    href="/personal/plan-learn/calendar"
                    className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                  >
                    <span>Open Calendar</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <div className="sm:col-span-2">
                    <Label htmlFor="visit-dt">Schedule Visit Date &amp; Time</Label>
                    <Input
                      id="visit-dt"
                      type="datetime-local"
                      value={visitDateTimeInput}
                      onChange={(e) => setVisitDateTimeInput(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="visit-dur">Duration (min)</Label>
                    <Input
                      id="visit-dur"
                      type="number"
                      min={15}
                      max={240}
                      value={visitDurationInput}
                      onChange={(e) => setVisitDurationInput(e.target.value)}
                    />
                  </div>
                  <Button
                    size="sm"
                    disabled={schedulingVisit}
                    onClick={() => void handleScheduleVisit()}
                  >
                    <CalendarPlus className="h-3.5 w-3.5" />
                    <span>{schedulingVisit ? 'Scheduling...' : 'Add to Calendar'}</span>
                  </Button>
                </div>

                {activeVisitListing.visit_scheduled_at && (
                  <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      Scheduled for{' '}
                      <strong className="font-mono">
                        {activeVisitListing.visit_scheduled_at.slice(0, 16).replace('T', ' ')} UTC
                      </strong>
                      {activeVisitListing.visit_calendar_event_id ? ' · Synced to Calendar' : ''}
                    </span>
                  </div>
                )}
              </Card>

              {/* 12-Point Visit Inspection Checklist */}
              <Card className="p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-border pb-2.5">
                  <h4 className="text-sm font-semibold text-foreground">
                    12-Point On-Site Inspection Checklist · {activeVisitListing.title}
                  </h4>
                  <span className="text-xs text-muted-foreground font-mono tabular-nums">
                    {
                      Object.values(activeVisitListing.visit_checklist.checks).filter(
                        (v) => v === 'pass',
                      ).length
                    }
                    /12 passed
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {VISIT_CHECKLIST_ITEMS.map((item) => {
                    const currentVal = activeVisitListing.visit_checklist.checks[item.key] ?? 'pending';
                    return (
                      <div
                        key={item.key}
                        className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-3 py-2 text-xs"
                      >
                        <span className="text-foreground">{item.label}</span>
                        <Select
                          className="h-7 text-[11px] w-24 shrink-0"
                          value={currentVal}
                          onChange={(e) => {
                            const next: VisitChecklistState = {
                              ...activeVisitListing.visit_checklist,
                              checks: {
                                ...activeVisitListing.visit_checklist.checks,
                                [item.key as VisitChecklistKey]: e.target.value as
                                  | 'pending'
                                  | 'pass'
                                  | 'issue',
                              },
                            };
                            void handleUpdateVisitChecklist(activeVisitListing, next);
                          }}
                        >
                          <option value="pending">Pending</option>
                          <option value="pass">Pass</option>
                          <option value="issue">Issue</option>
                        </Select>
                      </div>
                    );
                  })}
                </div>

                {/* Visit Photos & Notes */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                  <div className="space-y-2">
                    <Label>Link Visit Photo Ref (Vault)</Label>
                    <div className="flex gap-2">
                      <Input
                        value={visitPhotoRef}
                        onChange={(e) => setVisitPhotoRef(e.target.value)}
                        placeholder="e.g., vault:visit-balcony-photo"
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          if (!visitPhotoRef.trim()) return;
                          const next: VisitChecklistState = {
                            ...activeVisitListing.visit_checklist,
                            photos: [
                              ...activeVisitListing.visit_checklist.photos,
                              {
                                id: `vp-${Date.now()}`,
                                label: `Visit photo ${activeVisitListing.visit_checklist.photos.length + 1}`,
                                vaultRef: visitPhotoRef.trim(),
                              },
                            ],
                          };
                          setVisitPhotoRef('');
                          void handleUpdateVisitChecklist(activeVisitListing, next);
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add</span>
                      </Button>
                    </div>
                    {activeVisitListing.visit_checklist.photos.length > 0 && (
                      <ul className="text-xs text-muted-foreground space-y-1 font-mono">
                        {activeVisitListing.visit_checklist.photos.map((p) => (
                          <li key={p.id}>· {p.vaultRef}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label>Visit Notes</Label>
                    <Textarea
                      rows={3}
                      defaultValue={activeVisitListing.visit_checklist.visitNotes}
                      onBlur={(e) => {
                        if (e.target.value === activeVisitListing.visit_checklist.visitNotes) return;
                        void handleUpdateVisitChecklist(activeVisitListing, {
                          ...activeVisitListing.visit_checklist,
                          visitNotes: e.target.value,
                        });
                      }}
                      placeholder="Water pressure, sunlight timing, broker comments..."
                    />
                  </div>
                </div>
              </Card>
            </>
          )}
        </div>
      )}

      {/* VIEW 4: SCAM-SAFETY CHECKLIST */}
      {view === 'scam_safety' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div>
              <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <ShieldAlert className="h-4 w-4 text-amber-500" />
                <span>Rental Scam-Safety Checklist</span>
              </h4>
              <p className="text-xs text-muted-foreground">
                Complete every verification step before transferring any token amount or sharing KYC documents.
              </p>
            </div>
            <Button size="sm" disabled={savingPlan} onClick={() => void onSavePlanConfig()}>
              <Save className="h-3.5 w-3.5" />
              <span>{savingPlan ? 'Saving...' : 'Save Checklist'}</span>
            </Button>
          </div>
          <div className="space-y-2">
            {SCAM_SAFETY_ITEMS.map((item) => (
              <label
                key={item.key}
                className="flex items-start gap-2.5 rounded-md border border-border/70 px-3 py-2.5 text-xs hover:bg-muted/20 cursor-pointer"
              >
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={Boolean(scamSafety.checks[item.key])}
                  onChange={(e) =>
                    onChangeScamSafety({
                      ...scamSafety,
                      checks: { ...scamSafety.checks, [item.key]: e.target.checked },
                    })
                  }
                />
                <span className="text-foreground leading-relaxed">{item.label}</span>
              </label>
            ))}
          </div>
          <div>
            <Label htmlFor="scam-notes">Verification Notes (ownership proof checked, owner bank match)</Label>
            <Textarea
              id="scam-notes"
              rows={2}
              value={scamSafety.notes}
              onChange={(e) => onChangeScamSafety({ ...scamSafety, notes: e.target.value })}
              placeholder="Do not enter full PAN/Aadhaar numbers here — record verification outcome only."
            />
          </div>
        </Card>
      )}

      {/* ADD / EDIT LISTING MODAL */}
      {showForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={draft.id ? 'Edit Housing Listing' : 'Add Housing Listing'}
        >
          <Card className="w-full max-w-3xl max-h-[90vh] overflow-y-auto p-5 bg-card space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h4 className="text-sm font-semibold text-foreground">
                {draft.id ? 'Edit Housing Listing' : 'Add New Home Listing'}
              </h4>
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground"
                onClick={() => setShowForm(false)}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitListing(e)} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <Label htmlFor="lst-title">Property / Society Title *</Label>
                  <Input
                    id="lst-title"
                    required
                    value={draft.title}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                    placeholder="e.g., Prestige Lakeside 2BHK Tower B"
                  />
                </div>
                <div>
                  <Label htmlFor="lst-stage">Pipeline Stage</Label>
                  <Select
                    id="lst-stage"
                    value={draft.stage}
                    onChange={(e) => setDraft({ ...draft, stage: e.target.value as HousingPipelineStage })}
                  >
                    {HOUSING_PIPELINE_STAGES.map((st) => (
                      <option key={st.key} value={st.key}>
                        {st.label}
                      </option>
                    ))}
                  </Select>
                </div>

                <div>
                  <Label htmlFor="lst-source">Source</Label>
                  <Select
                    id="lst-source"
                    value={draft.source}
                    onChange={(e) => setDraft({ ...draft, source: e.target.value as ListingSource })}
                  >
                    <option value="portal">Portal</option>
                    <option value="broker">Broker</option>
                    <option value="friend">Friend / Referral</option>
                    <option value="direct">Direct Owner</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="lst-locality">Locality</Label>
                  <Input
                    id="lst-locality"
                    value={draft.locality}
                    onChange={(e) => setDraft({ ...draft, locality: e.target.value })}
                    placeholder="e.g., Indiranagar / Wakad"
                  />
                </div>
                <div>
                  <Label htmlFor="lst-avail">Available From</Label>
                  <Input
                    id="lst-avail"
                    type="date"
                    value={draft.available_from}
                    onChange={(e) => setDraft({ ...draft, available_from: e.target.value })}
                  />
                </div>

                <div>
                  <Label htmlFor="lst-rent">Monthly Rent (₹)</Label>
                  <Input
                    id="lst-rent"
                    type="number"
                    min={0}
                    value={draft.rent}
                    onChange={(e) => setDraft({ ...draft, rent: Math.max(0, Number(e.target.value) || 0) })}
                  />
                </div>
                <div>
                  <Label htmlFor="lst-dep">Deposit (months)</Label>
                  <Input
                    id="lst-dep"
                    type="number"
                    step="0.5"
                    min={0}
                    value={draft.deposit_months}
                    onChange={(e) =>
                      setDraft({ ...draft, deposit_months: Math.max(0, Number(e.target.value) || 0) })
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="lst-maint">Maintenance (₹/mo)</Label>
                  <Input
                    id="lst-maint"
                    type="number"
                    min={0}
                    value={draft.maintenance}
                    onChange={(e) =>
                      setDraft({ ...draft, maintenance: Math.max(0, Number(e.target.value) || 0) })
                    }
                  />
                </div>

                <div>
                  <Label htmlFor="lst-brok">Brokerage (₹)</Label>
                  <Input
                    id="lst-brok"
                    type="number"
                    min={0}
                    value={draft.brokerage}
                    onChange={(e) =>
                      setDraft({ ...draft, brokerage: Math.max(0, Number(e.target.value) || 0) })
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="lst-size">Size &amp; Type</Label>
                  <Input
                    id="lst-size"
                    value={draft.size_type}
                    onChange={(e) => setDraft({ ...draft, size_type: e.target.value })}
                    placeholder="2 BHK · 1150 sq ft"
                  />
                </div>
                <div>
                  <Label htmlFor="lst-floor">Floor</Label>
                  <Input
                    id="lst-floor"
                    value={draft.floor}
                    onChange={(e) => setDraft({ ...draft, floor: e.target.value })}
                    placeholder="e.g., 7th of 14"
                  />
                </div>

                <div>
                  <Label htmlFor="lst-furn">Furnishing</Label>
                  <Select
                    id="lst-furn"
                    value={draft.furnishing}
                    onChange={(e) =>
                      setDraft({ ...draft, furnishing: e.target.value as FurnishingType })
                    }
                  >
                    <option value="unfurnished">Unfurnished</option>
                    <option value="semi_furnished">Semi-Furnished</option>
                    <option value="fully_furnished">Fully Furnished</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="lst-commute-min">Commute to Office (min, manual)</Label>
                  <Input
                    id="lst-commute-min"
                    type="number"
                    min={0}
                    value={draft.commute_minutes}
                    onChange={(e) =>
                      setDraft({ ...draft, commute_minutes: Math.max(0, Number(e.target.value) || 0) })
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="lst-commute-mode">Commute Mode</Label>
                  <Select
                    id="lst-commute-mode"
                    value={draft.commute_mode}
                    onChange={(e) => setDraft({ ...draft, commute_mode: e.target.value })}
                  >
                    <option value="walk">Walk</option>
                    <option value="metro">Metro / Rail</option>
                    <option value="cab">Cab / Auto</option>
                    <option value="car">Car</option>
                    <option value="two_wheeler">Two-Wheeler</option>
                    <option value="bus">Bus / Shuttle</option>
                    <option value="hybrid">Hybrid / WFH</option>
                  </Select>
                </div>

                <div>
                  <Label htmlFor="lst-parking">Parking</Label>
                  <Input
                    id="lst-parking"
                    value={draft.parking}
                    onChange={(e) => setDraft({ ...draft, parking: e.target.value })}
                    placeholder="Covered car + 2W"
                  />
                </div>
                <div>
                  <Label htmlFor="lst-pets">Pet Policy</Label>
                  <Input
                    id="lst-pets"
                    value={draft.pet_policy}
                    onChange={(e) => setDraft({ ...draft, pet_policy: e.target.value })}
                    placeholder="Pets allowed / society NOC"
                  />
                </div>
                <div>
                  <Label htmlFor="lst-tenant">Tenant Preferences / Restrictions (neutral)</Label>
                  <Input
                    id="lst-tenant"
                    value={draft.tenant_restrictions}
                    onChange={(e) => setDraft({ ...draft, tenant_restrictions: e.target.value })}
                    placeholder="Landlord / society occupancy notes"
                  />
                </div>

                <div>
                  <Label htmlFor="lst-wpb">Water &amp; Power Backup</Label>
                  <Input
                    id="lst-wpb"
                    value={draft.water_power_backup}
                    onChange={(e) => setDraft({ ...draft, water_power_backup: e.target.value })}
                    placeholder="Municipal + 100% DG backup"
                  />
                </div>
                <div>
                  <Label htmlFor="lst-net">Internet Providers Available</Label>
                  <Input
                    id="lst-net"
                    value={draft.internet_providers}
                    onChange={(e) => setDraft({ ...draft, internet_providers: e.target.value })}
                    placeholder="ACT / Airtel Xstream / JioFiber"
                  />
                </div>
                <div>
                  <Label htmlFor="lst-safety">Safety Notes</Label>
                  <Input
                    id="lst-safety"
                    value={draft.safety_notes}
                    onChange={(e) => setDraft({ ...draft, safety_notes: e.target.value })}
                    placeholder="Gated, well-lit approach road"
                  />
                </div>

                <div className="sm:col-span-2">
                  <Label htmlFor="lst-essentials">Nearby Essentials</Label>
                  <Input
                    id="lst-essentials"
                    value={draft.nearby_essentials}
                    onChange={(e) => setDraft({ ...draft, nearby_essentials: e.target.value })}
                    placeholder="Metro 600m, clinic, groceries, park"
                  />
                </div>
                <div>
                  <Label htmlFor="lst-society">Society Rules</Label>
                  <Input
                    id="lst-society"
                    value={draft.society_rules}
                    onChange={(e) => setDraft({ ...draft, society_rules: e.target.value })}
                    placeholder="Move-in fee, visitor app, quiet hours"
                  />
                </div>

                <div>
                  <Label htmlFor="lst-contact-vault">Link Vault Contact</Label>
                  <Select
                    id="lst-contact-vault"
                    value={draft.contact_vault_id}
                    onChange={(e) => {
                      const chosen = vaultContacts.find((c) => c.id === e.target.value);
                      setDraft({
                        ...draft,
                        contact_vault_id: e.target.value,
                        contact_name: chosen ? chosen.name : draft.contact_name,
                      });
                    }}
                  >
                    <option value="">None (enter name below)</option>
                    {vaultContacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.relationship})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="lst-contact-name">Contact Name (Owner / Broker)</Label>
                  <Input
                    id="lst-contact-name"
                    value={draft.contact_name}
                    onChange={(e) => setDraft({ ...draft, contact_name: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="lst-photos">Photo Vault Refs (comma-separated)</Label>
                  <Input
                    id="lst-photos"
                    value={draft.photoRefInput}
                    onChange={(e) => setDraft({ ...draft, photoRefInput: e.target.value })}
                    placeholder="vault:flat-a-1, vault:flat-a-2"
                  />
                </div>
              </div>

              {/* Criterion Scores (0–5) */}
              <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-2">
                <div className="font-semibold text-foreground">
                  Personal Ratings (0–5) · Live Weighted Score:{' '}
                  <span className="font-mono tabular-nums">
                    {scoreListing(draft.scores, searchWeights).weightedScore}/100
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                  {(
                    [
                      ['cost', 'Cost'],
                      ['commute', 'Commute'],
                      ['safety', 'Safety'],
                      ['amenities', 'Amenities'],
                      ['space', 'Space'],
                      ['society', 'Society'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <div key={k}>
                      <Label>{lbl}</Label>
                      <Input
                        type="number"
                        step="0.5"
                        min={0}
                        max={5}
                        className="h-8 text-xs font-mono"
                        value={draft.scores[k]}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            scores: {
                              ...draft.scores,
                              [k]: Math.max(0, Math.min(5, Number(e.target.value) || 0)),
                            },
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <Label htmlFor="lst-notes">Notes</Label>
                <Textarea
                  id="lst-notes"
                  rows={2}
                  value={draft.notes}
                  onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-border">
                <Button variant="outline" size="sm" onClick={() => setShowForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={submittingListing}>
                  {submittingListing ? 'Saving...' : draft.id ? 'Update Listing' : 'Save Listing'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
};
