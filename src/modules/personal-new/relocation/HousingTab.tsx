import React, { useCallback, useEffect, useState } from 'react';
import { Home, Info } from 'lucide-react';
import { toast } from 'sonner';
import { Card, SegmentedTabs } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import {
  AGREEMENT_CLAUSE_KEYS,
  computeDepositSummary,
  computeNoticeDueDate,
  type AgreementMoveInState,
  type BudgetConfig,
  type DecisionAidState,
  type OldHomeExitState,
  type ScamSafetyState,
  type SearchWeights,
} from '../../../lib/relocation-housing-engine';
import { formatINR } from '../../../lib/utils';
import { HousingAgreementDecisionPanel } from './HousingAgreementDecisionPanel';
import { HousingOldExitPanel } from './HousingOldExitPanel';
import { HousingSearchPanel } from './HousingSearchPanel';
import type { HousingBundleResponse } from './housingTypes';
import type { RelocationPlanDto } from './types';

type HousingSubTab = 'old_exit' | 'search' | 'agreement' | 'decision';

interface HousingTabProps {
  plan: RelocationPlanDto;
}

export const HousingTab: React.FC<HousingTabProps> = ({ plan }) => {
  const [subTab, setSubTab] = useState<HousingSubTab>('old_exit');
  const [loading, setLoading] = useState(true);
  const [bundle, setBundle] = useState<HousingBundleResponse | null>(null);
  const [savingPlan, setSavingPlan] = useState(false);
  const [syncingNetWorth, setSyncingNetWorth] = useState(false);

  // Local editable mirrors of housingPlan JSONB sections
  const [oldHomeExit, setOldHomeExit] = useState<OldHomeExitState | null>(null);
  const [searchWeights, setSearchWeights] = useState<SearchWeights | null>(null);
  const [budgetConfig, setBudgetConfig] = useState<BudgetConfig | null>(null);
  const [scamSafety, setScamSafety] = useState<ScamSafetyState | null>(null);
  const [agreementMoveIn, setAgreementMoveIn] = useState<AgreementMoveInState | null>(null);
  const [decisionAid, setDecisionAid] = useState<DecisionAidState | null>(null);

  const loadHousing = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(
        `/api/relocation/housing?planId=${encodeURIComponent(plan.id)}`,
        { method: 'GET' },
      );
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Unable to load Relocation Housing data.');
        return;
      }
      const typed = data as HousingBundleResponse;
      setBundle(typed);
      setOldHomeExit(typed.housingPlan.old_home_exit);
      setSearchWeights(typed.housingPlan.search_weights);
      setBudgetConfig(typed.housingPlan.budget_config);
      setScamSafety(typed.housingPlan.scam_safety);
      setAgreementMoveIn(typed.housingPlan.agreement_move_in);
      setDecisionAid(typed.housingPlan.decision_aid);
    } catch {
      toast.error('Network error loading Housing tab.');
    } finally {
      setLoading(false);
    }
  }, [plan.id]);

  useEffect(() => {
    void loadHousing();
  }, [loadHousing]);

  const handleSaveHousingPlan = async (overrides?: {
    old_home_exit?: OldHomeExitState;
    search_weights?: SearchWeights;
    budget_config?: BudgetConfig;
    scam_safety?: ScamSafetyState;
    agreement_move_in?: AgreementMoveInState;
    decision_aid?: DecisionAidState;
  }) => {
    if (!oldHomeExit || !searchWeights || !budgetConfig || !scamSafety || !agreementMoveIn || !decisionAid) {
      return;
    }
    setSavingPlan(true);
    try {
      const res = await apiFetch('/api/relocation/housing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_housing_plan',
          planId: plan.id,
          old_home_exit: overrides?.old_home_exit ?? oldHomeExit,
          search_weights: overrides?.search_weights ?? searchWeights,
          budget_config: overrides?.budget_config ?? budgetConfig,
          scam_safety: overrides?.scam_safety ?? scamSafety,
          agreement_move_in: overrides?.agreement_move_in ?? agreementMoveIn,
          decision_aid: overrides?.decision_aid ?? decisionAid,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not save Housing plan.');
        return;
      }
      toast.success('Saved Housing plan.');
      await loadHousing();
    } catch {
      toast.error('Network error saving Housing plan.');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleSyncDepositToNetWorth = async () => {
    setSyncingNetWorth(true);
    try {
      // Save latest deposit edits first so sync uses up-to-date numbers
      await handleSaveHousingPlan();
      const res = await apiFetch('/api/relocation/housing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'sync_deposit_to_net_worth',
          planId: plan.id,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not sync deposit receivable to Net Worth.');
        return;
      }
      toast.success(
        `Synced deposit receivable (${formatINR(data.outstandingReceivableInr)}) to Net Worth.`,
      );
      await loadHousing();
    } catch {
      toast.error('Network error syncing receivable to Net Worth.');
    } finally {
      setSyncingNetWorth(false);
    }
  };

  const handleCreateListing = async (payload: Record<string, unknown>): Promise<boolean> => {
    try {
      const res = await apiFetch('/api/relocation/housing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create_listing', planId: plan.id, ...payload }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not create listing.');
        return false;
      }
      toast.success('Added home listing.');
      await loadHousing();
      return true;
    } catch {
      toast.error('Network error adding listing.');
      return false;
    }
  };

  const handlePatchListing = async (payload: Record<string, unknown>): Promise<boolean> => {
    try {
      const res = await apiFetch('/api/relocation/housing', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not update listing.');
        return false;
      }
      await loadHousing();
      return true;
    } catch {
      toast.error('Network error updating listing.');
      return false;
    }
  };

  const handleDeleteListing = async (id: string) => {
    try {
      const res = await apiFetch(`/api/relocation/housing?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        toast.error('Could not archive listing.');
        return;
      }
      toast.success('Archived listing.');
      await loadHousing();
    } catch {
      toast.error('Network error archiving listing.');
    }
  };

  const handleScheduleVisitCalendar = async (payload: {
    listingId: string;
    visit_scheduled_at: string;
    duration_minutes: number;
    location: string;
    notes: string;
  }): Promise<boolean> => {
    try {
      const res = await apiFetch('/api/relocation/housing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'schedule_visit_calendar',
          planId: plan.id,
          ...payload,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not schedule visit on Calendar.');
        return false;
      }
      toast.success('Scheduled home visit on Calendar.');
      await loadHousing();
      return true;
    } catch {
      toast.error('Network error scheduling visit.');
      return false;
    }
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-3 animate-pulse">
        <div className="h-20 rounded-lg bg-muted" />
        <div className="h-64 rounded-lg bg-muted" />
      </div>
    );
  }

  if (
    !bundle ||
    !oldHomeExit ||
    !searchWeights ||
    !budgetConfig ||
    !scamSafety ||
    !agreementMoveIn ||
    !decisionAid
  ) {
    return null;
  }

  const notice = computeNoticeDueDate({
    moveOutDate: bundle.planAnchors.moveOutDate,
    leaseNoticePeriodDays: oldHomeExit.leaseNoticePeriodDays,
    customNoticeDueDate: oldHomeExit.customNoticeDueDate,
    noticeSentDate: oldHomeExit.noticeSentDate,
    noticeAcknowledged: oldHomeExit.noticeAcknowledged,
  });
  const deposit = computeDepositSummary(oldHomeExit.deposit);
  const activeListingsCount = bundle.listings.filter((l) => l.stage !== 'rejected').length;
  const chosenListing = bundle.listings.find((l) => l.stage === 'chosen');
  const clausesDone = AGREEMENT_CLAUSE_KEYS.filter((c) => agreementMoveIn.clauses[c.key]).length;

  return (
    <div className="space-y-5">
      {/* Level-2 Guidance & Data Minimisation Strip */}
      <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-4 py-2.5 text-xs text-muted-foreground">
        <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong className="text-foreground">Level 2 Housing Workspace · Guidance only (not legal advice).</strong>{' '}
          State stamp duty &amp; registration notes come from versioned reference data flagged <strong>Verify</strong>. Store signed leases, rent receipts, and inspection media in Vault (linked by ref), and enter only the last 4 digits of landlord PAN.
        </p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-3.5">
          <div className="text-[11px] text-muted-foreground">Landlord Notice Due</div>
          <div className="text-lg font-bold text-foreground font-mono tabular-nums mt-0.5">
            {notice.effectiveDueDate ?? 'Not set'}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5 capitalize">
            {notice.status.replace('_', ' ')}
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-muted-foreground">Deposit Receivable</div>
          <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400 font-mono tabular-nums mt-0.5">
            {formatINR(deposit.outstandingReceivableInr)}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {oldHomeExit.deposit.netWorthAccountId ? 'Linked to Net Worth' : 'Not yet synced to Net Worth'}
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-muted-foreground flex items-center gap-1">
            <Home className="h-3.5 w-3.5" />
            <span>Active Home Pipeline</span>
          </div>
          <div className="text-lg font-bold text-foreground font-mono tabular-nums mt-0.5">
            {activeListingsCount}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5 truncate">
            {chosenListing ? `Chosen: ${chosenListing.title}` : 'No home chosen yet'}
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-muted-foreground">Agreement Checklist</div>
          <div className="text-lg font-bold text-foreground font-mono tabular-nums mt-0.5">
            {clausesDone}/{AGREEMENT_CLAUSE_KEYS.length}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            State ref: {bundle.stampDutyRef.state}
          </div>
        </Card>
      </div>

      {/* Sub-Navigation */}
      <SegmentedTabs<HousingSubTab>
        value={subTab}
        onChange={setSubTab}
        options={[
          { value: 'old_exit', label: 'Old Home Exit' },
          { value: 'search', label: `New Home Search (${bundle.listings.length})` },
          { value: 'agreement', label: 'Agreement & Move-In' },
          { value: 'decision', label: 'Decision Aid' },
        ]}
      />

      {subTab === 'old_exit' && (
        <HousingOldExitPanel
          moveOutDate={bundle.planAnchors.moveOutDate}
          originCity={bundle.planAnchors.originCity}
          state={oldHomeExit}
          saving={savingPlan}
          syncingNetWorth={syncingNetWorth}
          onChange={setOldHomeExit}
          onSave={(next) => handleSaveHousingPlan(next ? { old_home_exit: next } : undefined)}
          onSyncNetWorth={handleSyncDepositToNetWorth}
        />
      )}

      {subTab === 'search' && (
        <HousingSearchPanel
          planId={plan.id}
          destCity={bundle.planAnchors.destCity}
          listings={bundle.listings}
          searchWeights={searchWeights}
          budgetConfig={budgetConfig}
          scamSafety={scamSafety}
          rolePayContext={bundle.rolePayContext}
          vaultContacts={bundle.vaultContacts}
          savingPlan={savingPlan}
          onChangeWeights={setSearchWeights}
          onChangeBudget={setBudgetConfig}
          onChangeScamSafety={setScamSafety}
          onSavePlanConfig={() => handleSaveHousingPlan()}
          onCreateListing={handleCreateListing}
          onPatchListing={handlePatchListing}
          onDeleteListing={handleDeleteListing}
          onScheduleVisitCalendar={handleScheduleVisitCalendar}
        />
      )}

      {(subTab === 'agreement' || subTab === 'decision') && (
        <HousingAgreementDecisionPanel
          mode={subTab}
          destState={bundle.planAnchors.destState}
          agreementState={agreementMoveIn}
          decisionAidState={decisionAid}
          stampDutyRef={bundle.stampDutyRef}
          allStampDutyStates={bundle.allStampDutyStates}
          saving={savingPlan}
          onChangeAgreement={setAgreementMoveIn}
          onChangeDecisionAid={setDecisionAid}
          onSave={() => handleSaveHousingPlan()}
        />
      )}
    </div>
  );
};
