import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, SegmentedTabs } from '../../../components/ui/primitives';
import { DEFAULT_REFERENCE_DATA, type ReferenceDataConfig } from '../../../lib/admin-types';
import { apiFetch } from '../../../lib/csrf-client';
import {
  DEFAULT_COL_SIDE,
  DEFAULT_COMP_SIDE,
  DEFAULT_HRA_DETAILS,
  DEFAULT_ROLE_CHANGE,
  DEFAULT_SALARY_TRANSITION,
  calculateColAndBreakEven,
  calculateOfferComparison,
  type ColMonthlySide,
  type CompSide,
  type HraDetails,
  type RelocationBenefitMode,
  type RelocationBenefitType,
  type RoleChangeDetails,
  type SalaryTransitionDetails,
} from '../../../lib/relocation-role-pay-engine';
import { formatINR } from '../../../lib/utils';
import { RolePayBenefitsTransitionPanel } from './RolePayBenefitsTransitionPanel';
import { RolePayOfferColPanel } from './RolePayOfferColPanel';
import type { RelocationBenefitDto, RolePayBundleResponse } from './rolePayTypes';
import type { RelocationPlanDto } from './types';

type RolePaySubTab = 'offer_tax' | 'col' | 'role_change' | 'benefits' | 'salary_transition';

interface RolePayTabProps {
  plan: RelocationPlanDto;
  onCostsSynced: () => Promise<void>;
}

function formatSignedINR(val: number, suffix = ''): string {
  const sign = val > 0 ? '+' : val < 0 ? '−' : '';
  return `${sign}${formatINR(Math.abs(val))}${suffix}`;
}

export const RolePayTab: React.FC<RolePayTabProps> = ({ plan, onCostsSynced }) => {
  const [subTab, setSubTab] = useState<RolePaySubTab>('offer_tax');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [importingPayslips, setImportingPayslips] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [bundle, setBundle] = useState<RolePayBundleResponse | null>(null);

  // Editable draft state
  const [fy, setFy] = useState('2026-27');
  const [currentComp, setCurrentComp] = useState<CompSide>(DEFAULT_COMP_SIDE);
  const [newComp, setNewComp] = useState<CompSide>(DEFAULT_COMP_SIDE);
  const [hraDetails, setHraDetails] = useState<HraDetails>(DEFAULT_HRA_DETAILS);
  const [colCurrent, setColCurrent] = useState<ColMonthlySide>(DEFAULT_COL_SIDE);
  const [colNew, setColNew] = useState<ColMonthlySide>(DEFAULT_COL_SIDE);
  const [roleChange, setRoleChange] = useState<RoleChangeDetails>(DEFAULT_ROLE_CHANGE);
  const [salaryTransition, setSalaryTransition] =
    useState<SalaryTransitionDetails>(DEFAULT_SALARY_TRANSITION);
  const [benefits, setBenefits] = useState<RelocationBenefitDto[]>([]);
  const [dirty, setDirty] = useState(false);

  const hydrateFromBundle = useCallback((data: RolePayBundleResponse) => {
    setBundle(data);
    setFy(data.rolePayPlan.fy);
    setCurrentComp(data.rolePayPlan.current_comp);
    setNewComp(data.rolePayPlan.new_comp);
    setHraDetails(data.rolePayPlan.hra_details);
    setColCurrent(data.rolePayPlan.col_current);
    setColNew(data.rolePayPlan.col_new);
    setRoleChange(data.rolePayPlan.role_change);
    setSalaryTransition(data.rolePayPlan.salary_transition);
    setBenefits(data.benefits);
    setDirty(false);
  }, []);

  const loadRolePay = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/relocation/role-pay?planId=${encodeURIComponent(plan.id)}`, {
        method: 'GET',
      });
      const json = (await res.json()) as RolePayBundleResponse & { error?: { message?: string } };
      if (!res.ok || !json.ok) {
        toast.error(json.error?.message || 'Failed to load Role & Pay data.');
        return;
      }
      hydrateFromBundle(json);
    } catch {
      toast.error('Unable to load Role & Pay workspace.');
    } finally {
      setLoading(false);
    }
  }, [plan.id, hydrateFromBundle]);

  useEffect(() => {
    void loadRolePay();
  }, [loadRolePay]);

  // Build resolved ReferenceDataConfig for instant client-side preview as the user types
  const resolvedRefData = useMemo<ReferenceDataConfig>(() => {
    if (!bundle) return DEFAULT_REFERENCE_DATA;
    return {
      ...DEFAULT_REFERENCE_DATA,
      taxFramework: bundle.referenceData.taxFramework,
      hraCityClassification: bundle.referenceData.hraCityClassification,
      statePayrollDeductions: bundle.referenceData.statePayrollDeductions,
      cessAndRebate: bundle.referenceData.cessAndRebate,
      verificationNotice: bundle.referenceData.verificationNotice,
    };
  }, [bundle]);

  const liveComparison = useMemo(
    () => calculateOfferComparison(currentComp, newComp, hraDetails, resolvedRefData, fy),
    [currentComp, newComp, hraDetails, resolvedRefData, fy],
  );

  const liveColSummary = useMemo(() => {
    const lumpSumBenefits = benefits
      .filter((b) => b.mode === 'lump_sum')
      .reduce((acc, b) => acc + Math.max(b.limit_amount, b.claimed_amount), 0);
    return calculateColAndBreakEven({
      colCurrent,
      colNew,
      currentMonthlyInHand: liveComparison.current.recommendedInHandMonthly,
      newMonthlyInHand: liveComparison.newOffer.recommendedInHandMonthly,
      relocationLumpSumInr: Math.max(newComp.relocation_allowance, lumpSumBenefits),
      estimatedMoveCostInr: bundle?.relocationCostsTotal ?? plan.budget_total ?? 0,
    });
  }, [colCurrent, colNew, liveComparison, newComp.relocation_allowance, benefits, bundle?.relocationCostsTotal, plan.budget_total]);

  const handleSaveRolePay = async () => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/relocation/role-pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_role_pay',
          planId: plan.id,
          fy,
          current_comp: currentComp,
          new_comp: newComp,
          hra_details: hraDetails,
          col_current: colCurrent,
          col_new: colNew,
          role_change: roleChange,
          salary_transition: salaryTransition,
        }),
      });
      const json = (await res.json()) as RolePayBundleResponse & { error?: { message?: string } };
      if (!res.ok || !json.ok) {
        toast.error(json.error?.message || 'Failed to save Role & Pay details.');
        return;
      }
      hydrateFromBundle(json);
      toast.success('Role & Pay plan saved.');
    } catch {
      toast.error('Network error while saving Role & Pay plan.');
    } finally {
      setSaving(false);
    }
  };

  const handleImportPayslips = async () => {
    setImportingPayslips(true);
    try {
      const res = await apiFetch('/api/relocation/role-pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import_from_payslips',
          planId: plan.id,
          applyToPlan: true,
        }),
      });
      const json = (await res.json()) as RolePayBundleResponse & {
        sourceSummary?: { employer: string; payPeriod: string; payslipsScanned: number };
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        toast.error(json.error?.message || 'Could not import figures from Income & Payslips.');
        return;
      }
      hydrateFromBundle(json);
      toast.success(
        json.sourceSummary
          ? `Imported current salary from ${json.sourceSummary.employer || 'latest payslip'} (${json.sourceSummary.payPeriod}).`
          : 'Imported current salary from Income & Payslips.',
      );
    } catch {
      toast.error('Failed to import payslip figures.');
    } finally {
      setImportingPayslips(false);
    }
  };

  const handleSeedBenefits = async () => {
    setBusyAction('seed_benefits');
    try {
      const res = await apiFetch('/api/relocation/role-pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'seed_default_benefits', planId: plan.id }),
      });
      const json = (await res.json()) as RolePayBundleResponse & {
        createdCount?: number;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        toast.error(json.error?.message || 'Failed to seed standard benefits.');
        return;
      }
      setBenefits(json.benefits);
      toast.success(
        json.createdCount
          ? `Added ${json.createdCount} standard relocation benefit(s).`
          : 'All standard relocation benefits are already present.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateBenefit = async (payload: {
    benefit_type: RelocationBenefitType;
    label: string;
    mode: RelocationBenefitMode;
    limit_amount: number;
    unit_note: string;
    eligibility: string;
    claim_deadline: string | null;
    documents_needed: string[];
    taxability_note: string;
  }): Promise<boolean> => {
    setBusyAction('create_benefit');
    try {
      const res = await apiFetch('/api/relocation/role-pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_benefit',
          planId: plan.id,
          ...payload,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; benefit?: RelocationBenefitDto; error?: { message?: string } };
      if (!res.ok || !json.ok || !json.benefit) {
        toast.error(json.error?.message || 'Failed to add relocation benefit.');
        return false;
      }
      setBenefits((prev) => [...prev, json.benefit!]);
      toast.success('Relocation benefit added.');
      return true;
    } finally {
      setBusyAction(null);
    }
  };

  const handlePatchBenefit = async (id: string, patch: Partial<RelocationBenefitDto>) => {
    const res = await apiFetch('/api/relocation/role-pay', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...patch }),
    });
    const json = (await res.json()) as { ok?: boolean; benefit?: RelocationBenefitDto; error?: { message?: string } };
    if (!res.ok || !json.ok || !json.benefit) {
      toast.error(json.error?.message || 'Failed to update benefit.');
      return;
    }
    setBenefits((prev) => prev.map((b) => (b.id === id ? json.benefit! : b)));
  };

  const handleDeleteBenefit = async (id: string) => {
    const res = await apiFetch(`/api/relocation/role-pay?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const json = (await res.json()) as { ok?: boolean; error?: { message?: string } };
    if (!res.ok || !json.ok) {
      toast.error(json.error?.message || 'Failed to delete benefit.');
      return;
    }
    setBenefits((prev) => prev.filter((b) => b.id !== id));
    toast.success('Benefit removed.');
  };

  const handleSyncBenefitToCost = async (
    benefitId: string,
    whoPays: 'self' | 'employer' | 'shared',
    reimbursable: boolean,
  ) => {
    setBusyAction(`sync:${benefitId}`);
    try {
      const res = await apiFetch('/api/relocation/role-pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'sync_benefit_to_cost',
          planId: plan.id,
          benefitId,
          who_pays: whoPays,
          reimbursable,
        }),
      });
      const json = (await res.json()) as RolePayBundleResponse & { error?: { message?: string } };
      if (!res.ok || !json.ok) {
        toast.error(json.error?.message || 'Failed to sync benefit to Relocation Costs.');
        return;
      }
      setBenefits(json.benefits);
      await onCostsSynced();
      toast.success('Synced benefit to Costs & Claims.');
    } finally {
      setBusyAction(null);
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

  const totalBenefitLimit = benefits.reduce((acc, b) => acc + b.limit_amount, 0);
  const totalBenefitClaimed = benefits.reduce((acc, b) => acc + b.claimed_amount, 0);

  return (
    <div className="space-y-5">
      {/* Level 2 + Guidance-Only Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3.5 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-muted-foreground min-w-0">
          <Lock className="h-3.5 w-3.5 text-primary shrink-0" />
          <span>
            <strong className="text-foreground">Level 2 Sensitive · Guidance Only:</strong> Tax, HRA 8-city
            (50%/40%), and State PT estimates read versioned reference data — verify with payroll &amp; a CA before
            acting. IDs stored as last 4 digits only.
          </span>
        </div>
        <Button size="sm" onClick={() => void handleSaveRolePay()} disabled={saving}>
          <Save className="h-3.5 w-3.5" />
          <span>{saving ? 'Saving…' : dirty ? 'Save Changes *' : 'Save Role & Pay'}</span>
        </Button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-3.5">
          <div className="text-xs text-muted-foreground">New Monthly In-Hand ({liveComparison.newOffer.recommendedRegime.toUpperCase()})</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-0.5">
            {formatINR(liveComparison.newOffer.recommendedInHandMonthly)}
          </div>
          <div
            className={`text-xs tabular-nums mt-0.5 ${
              liveComparison.deltas.recommendedInHandMonthlyDelta >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatSignedINR(liveComparison.deltas.recommendedInHandMonthlyDelta, '/mo')} vs current
          </div>
        </Card>

        <Card className="p-3.5">
          <div className="text-xs text-muted-foreground">Real Take-Home Change (After COL)</div>
          <div
            className={`text-xl font-bold tabular-nums mt-0.5 ${
              liveColSummary.monthlyRealTakeHomeDelta >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {formatSignedINR(liveColSummary.monthlyRealTakeHomeDelta, '/mo')}
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
            New surplus {formatINR(liveColSummary.newRealTakeHomeMonthly)}/mo
          </div>
        </Card>

        <Card className="p-3.5">
          <div className="text-xs text-muted-foreground">HRA Exemption After Move</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-0.5">
            {formatINR(liveComparison.newOffer.hraExemptionAnnual)}
            <span className="text-xs font-normal text-muted-foreground">/yr</span>
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
            {liveComparison.newOffer.hraClassification.ratePct}% slab ·{' '}
            {formatSignedINR(liveComparison.deltas.hraExemptionAnnualDelta, '/yr')}
          </div>
        </Card>

        <Card className="p-3.5">
          <div className="text-xs text-muted-foreground">Relocation Benefits Tracked</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-0.5">
            {formatINR(totalBenefitClaimed)}
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
            of {formatINR(totalBenefitLimit)} policy limit ({benefits.length} items)
          </div>
        </Card>
      </div>

      {/* Sub-Tabs */}
      <SegmentedTabs<RolePaySubTab>
        value={subTab}
        onChange={setSubTab}
        options={[
          { value: 'offer_tax', label: 'Offer, Tax & HRA' },
          { value: 'col', label: 'Cost of Living' },
          { value: 'role_change', label: 'Role & Letters' },
          { value: 'benefits', label: `Benefits (${benefits.length})` },
          { value: 'salary_transition', label: 'Salary Transition' },
        ]}
      />

      {(subTab === 'offer_tax' || subTab === 'col') && bundle && (
        <RolePayOfferColPanel
          mode={subTab}
          fy={fy}
          currentComp={currentComp}
          newComp={newComp}
          hraDetails={hraDetails}
          colCurrent={colCurrent}
          colNew={colNew}
          comparison={liveComparison}
          colSummary={liveColSummary}
          payslipCount={bundle.payslipCount}
          importingPayslips={importingPayslips}
          referenceData={bundle.referenceData}
          onChangeCurrentComp={(next) => {
            setCurrentComp(next);
            setDirty(true);
          }}
          onChangeNewComp={(next) => {
            setNewComp(next);
            setDirty(true);
          }}
          onChangeHraDetails={(next) => {
            setHraDetails(next);
            setDirty(true);
          }}
          onChangeColCurrent={(next) => {
            setColCurrent(next);
            setDirty(true);
          }}
          onChangeColNew={(next) => {
            setColNew(next);
            setDirty(true);
          }}
          onImportPayslips={() => void handleImportPayslips()}
        />
      )}

      {(subTab === 'role_change' || subTab === 'benefits' || subTab === 'salary_transition') && (
        <RolePayBenefitsTransitionPanel
          mode={subTab}
          roleChange={roleChange}
          salaryTransition={salaryTransition}
          benefits={benefits}
          busyAction={busyAction}
          onChangeRoleChange={(next) => {
            setRoleChange(next);
            setDirty(true);
          }}
          onChangeSalaryTransition={(next) => {
            setSalaryTransition(next);
            setDirty(true);
          }}
          onSeedBenefits={() => void handleSeedBenefits()}
          onCreateBenefit={handleCreateBenefit}
          onPatchBenefit={handlePatchBenefit}
          onDeleteBenefit={handleDeleteBenefit}
          onSyncBenefitToCost={handleSyncBenefitToCost}
        />
      )}
    </div>
  );
};
